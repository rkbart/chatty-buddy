# 05 — Services Reference

The "engine room": LLM providers, vector stores, registries, and the ingestion service.

## Registries

### `ProviderRegistry` — `services/llm/registry.ts`

A thin wrapper over `Map<string, LLMProvider>` exposed as the **singleton** `registry`.

| Method | What it does |
|--------|--------------|
| `register(provider)` | Stores by `provider.id` (last one wins) |
| `get(id)` | Returns the provider or `undefined` |
| `list()` / `has(id)` | Introspection (used by `/api/providers`) |

### `VectorStoreRegistry` — `services/stores/registry.ts`

Stores **factories** (`VectorStoreFactory = { id, name, create(cfg) => VectorStore }`), singleton `vectorRegistry`.

| Method | What it does |
|--------|--------------|
| `register(factory)` | Adds a factory |
| `create(id, cfg)` | Calls the factory → a **new store instance** per call; throws `Unknown vector store: id` if unregistered |
| `list()` / `has(id)` | Introspection (used by `/api/stores`) |

### `EmbeddingRegistry` — `services/embeddings/registry.ts`

Same `Map` pattern, singleton `embeddingRegistry`. Currently unused scaffolding for a future design where chat-LLM and embedding-model are separate pluggables.

---

## LLM providers (`services/llm/`)

Every provider implements `LLMProvider` from `src/types.ts`:

```ts
interface LLMProvider {
  id: string; name: string; models: ModelInfo[];
  requiresApiKey: boolean; isLocal: boolean;
  chat(messages, options): AsyncGenerator<string>;  // streaming
  embed?(texts: string[]): Promise<number[][]>;     // optional
}
```

If `embed` is absent, documents can't be searched. This applies to **Anthropic** and **Google** — they support chat but not embeddings. The indexer (`chatty-buddy index`) refuses them with a clear error. The standalone server still runs **without RAG** in that case (ingestion skips storing; chat skips retrieval), silently.

Providers are created in one place: `createProvider()` in `src/server/providers.ts` (see [04](./04-server-reference.md)).

### Provider implementations

| Provider (`id`) | Chat endpoint | Streaming format | `embed()` | Notes |
|------------------|---------------|------------------|-----------|-------|
| `NvidiaProvider` (`nvidia`) | `https://integrate.api.nvidia.com/v1/chat/completions` | OpenAI-style SSE: lines `data: {...}`, token at `choices[0].delta.content`, `[DONE]` sentinel | Yes — `/v1/embeddings`, model `nvidia/nemotron-3.5-embed-1b` (2048 numbers per text), all texts in **one request** | Auth: `Authorization: Bearer <key>`. Default chat model `nvidia/nemotron-3.5-bolt-e4b`. |
| `OllamaProvider` (`ollama`) | `http://localhost:11434/api/chat` | **NDJSON**: one JSON object per line, `message.content` | Yes — `/api/embeddings`, model `nomic-embed-text` unless `embeddingModel` is set, **one request per text** (sequential loop) | No key; `isLocal`; base URL from `OLLAMA_HOST` or constructor `baseUrl` |
| `OpenAIProvider` (`openai`) | OpenAI `/v1/chat/completions` | OpenAI SSE (same parser as NVIDIA) | Yes — `/v1/embeddings` | — |
| `AnthropicProvider` (`anthropic`) | `https://api.anthropic.com/v1/messages` | Anthropic SSE (`content_block_delta` events); **system prompt passed as top-level `system` field**, not as a message | No | Auth headers: `x-api-key` + `anthropic-version`. Default model `claude-opus-5-5`; sends no `temperature` (current Claude models reject it) and defaults `max_tokens` to 16000 because thinking counts toward it. |
| `GoogleProvider` (`google`) | `https://generativelanguage.googleapis.com/v1beta/models/...` | Gemini `streamGenerateContent?alt=sse` (SSE frames; without `alt=sse` Gemini streams one big JSON array); **system prompt becomes `systemInstruction`**; roles mapped `assistant`→`model` | No | Auth: `?key=` query param (`GOOGLE_API_KEY`) |

**The streaming-parse pattern** (the same shape in every `chat()`):

```ts
async *chat(messages, options) {          // async generator
  const res = await fetch(ENDPOINT, { method: 'POST', body: JSON.stringify({...}) });
  if (!res.ok) throw new Error(`${Provider} API error: ${res.status} ...`);
  for await (const data of readSSEData(res)) {     // or readLines(res) for Ollama's NDJSON
    if (data === '[DONE]') return;
    const piece = tryJSON(data)?.choices?.[0]?.delta?.content;  // provider-specific path
    if (piece) yield piece;               // ← hand one piece to the caller
  }
}
```

The readers live in `services/llm/stream.ts`:

| Helper | What it does |
|--------|--------------|
| `readSSEData(res)` | Yields the `data` of each SSE event. Buffers text across network chunks with `createSSEParser()` from `src/sse.ts`, and decodes with `{ stream: true }` so split multibyte characters survive. |
| `readLines(res)` | Same for newline-delimited JSON: yields complete lines only, plus a final unterminated line. |
| `tryJSON(text)` | `JSON.parse` that returns `undefined` instead of throwing (keep-alive lines and junk are skipped). |

Before these helpers, every provider split each network chunk on `\n` directly. Whenever the upstream API's chunk boundary fell inside a line, that token was silently dropped. `tests/server.test.ts` feeds deliberately split streams to the NVIDIA and Ollama providers to keep this fixed.

The route does `for await (const chunk of provider.chat(...))` and writes SSE — so backpressure flows naturally and memory stays flat regardless of answer length.

Every provider's HTTP errors include the API's own explanation (`errorDetail()` in `stream.ts`), e.g. *"The model '…' has reached its end of life"*. NVIDIA retired all three of this package's original default models in 2026; that message is what tells a developer to change `--model` / `--embedding-model`.

`ChatOptions` mapping: `temperature`, `maxTokens` (→ `num_predict` for Ollama, `maxOutputTokens`-style fields elsewhere), `topP`.

---

## Vector stores (`services/stores/`)

All implement `VectorStore` from `types.ts`: `init / add / query / delete / clear / stats / destroy`, plus optional `saveDocument` (and extra methods on the SQLite class).

### `SQLiteStore` — the default, most instructive implementation

- **Schema** (created idempotently in `init`):
  ```sql
  documents(filename PK, hash, ingested_at, chunk_count, file_size)
  chunks(id PK, filename FK→documents ON DELETE CASCADE, chunk_index,
         content, embedding BLOB, metadata TEXT)
  CREATE INDEX idx_chunks_filename ON chunks(filename);
  ```
- `init` opens `./.chatty-buddy/data.db` (configurable via `VectorStoreConfig.path`), enables **WAL mode** (`journal_mode = WAL`) for safe concurrent reads.
- **Embeddings are stored as BLOBs**: `float32ToBuffer()` packs `number[]` into a 4-byte-per-float `Buffer`; `bufferToFloat32()` reverses it. Compact and exact — JSON floats would bloat the DB ~2×.
- `add()` wraps all inserts in one `better-sqlite3` **transaction** (fast: one disk sync per file, not per chunk).
- `query()` is **brute-force k-NN**: `SELECT` every row (optionally `WHERE filename = ?`), compute `cosineSimilarity` in JS, sort **descending**, `slice(0, topK)`. Note: the field is called `distance` but holds *similarity* (higher = better).
- `saveDocument/getDocument/deleteDocument/getAllDocuments` maintain the parent `documents` table — required because `chunks.filename` is a real FOREIGN KEY.
- `destroy()` closes the DB handle.

### `InMemoryStore`

`Map<collection, Vector[]>` with the same cosine sort. `isPersistent=false`. Perfect for unit tests (see `tests/stores/inmemory.test.ts`) and ephemeral demos; data vanishes on restart.

### `ChromaDBStore` (`chromadb.ts`)

Adapter over the `chromadb` npm client (an **optionalDependency** — skipped at install unless present). Selected via `--vector-store chromadb`. The store class is always registered, but it imports the `chromadb` client lazily inside `init()`, so users who never select it never load it.

---

## Shared chat logic (`src/server/rag.ts`)

| Export | Purpose |
|--------|---------|
| `sanitizeMessages(input, { maxMessages = 20, maxMessageLength = 4000 })` | Returns cleaned `Message[]` or an error string. Only `user`/`assistant` roles; last turn must be the user; extra fields dropped. This is the trust boundary for chat input. |
| `buildChatMessages(provider, store, messages, { topK, systemPrompt })` | Embeds the last user message, queries the store, and returns `[system message with CONTEXT, ...messages]`. Retrieval errors are logged and the chat continues without context. |
| `DEFAULT_SYSTEM_PROMPT` | Tells the model to answer from the context and to say so when the answer isn't there. |

Used by both the Next.js handler and the Express chat route, so the two backends behave the same.

## Ingestion service (`services/ingestion.ts`)

| Export | Purpose |
|--------|---------|
| `ingestDocuments(config, force=false)` | The pipeline from [03, Flow 4](./03-request-flow.md); returns `IngestResult` |
| `listDocuments(config)` | Manifest → `{ filename, hash, ingestedAt, chunks, size }[]` |
| `deleteDocument(config, filename)` | Vectors + manifest cleanup for one file |
| `deleteVectorsForFile(store, filename)` (private) | Filter-query + delete-by-ids workaround |

This is the standalone server's pipeline. The Next.js path uses `buildIndex()` in `src/server/build-index.ts` instead ([03, Flow A](./03-request-flow.md)): same parser and chunker, but no manifest and no store — it returns one JSON object.

