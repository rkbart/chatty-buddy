# 03 — Request Flows (step-by-step)

Follow these flows and you'll have read ~90% of the meaningful code paths. Flows A and B are the **Next.js path**; Flows 1–5 are the **standalone Express server**. Both share the provider and chat logic.

---

## Flow A — Build-time indexing (`npx chatty-buddy index`)

```
$ npx chatty-buddy index            # bin/cli.ts
│
1. Load .env.local, then .env (process.loadEnvFile; variables already set win)
2. config = resolveConfig(args)      # same resolver as the server: --provider, --documents, ...
3. provider = createProvider(config) # src/server/providers.ts
     API key: --api-key, else RAG_API_KEY, else <PROVIDER>_API_KEY (e.g. NVIDIA_API_KEY)
     none found → print which variable to set, exit 1
4. buildIndex({ documentsPath, provider, ... })   # src/server/build-index.ts
   ├── provider has no embed()? → error ("use nvidia, openai or ollama")
   ├── walk docs/ recursively, skip dotfiles, keep supported types (pdf, docx, md, txt, html, csv)
   ├── per file: parseDocument → chunkText (500/50) → drop empty chunks
   └── embed chunks in batches of 32; round each number to 6 decimals (≈ half the file size)
5. write chatty-buddy.index.json:
   { version: 1, provider, embeddingModel, createdAt,
     chunks: [{ id, filename, text, embedding }] }
```

Key ideas:
- **Indexing happens once per build, not per request.** Developers re-run it when documents change, or add `"prebuild": "chatty-buddy index"`.
- **The index records which provider made it.** Query embeddings must come from the same model, or the numbers aren't comparable; the handler checks this (Flow B).
- Filenames in the index are relative paths (`policies/warranty.txt`), so subfolders work.

## Flow B — A chat message on the Next.js path (`createChatHandler`)

The developer's route file is three lines:

```ts
import { createChatHandler } from '@chatty-buddy/react/next';
import index from '../../../chatty-buddy.index.json';
export const POST = createChatHandler({ index });
```

`createChatHandler(options)` (`src/server/handler.ts`) validates the index once (throws a helpful error if it isn't one), then returns a standard `(Request) => Promise<Response>` function. Per request:

```
1. Origin check: if the browser sent an Origin header, it must match this site's host
   (X-Forwarded-Host or Host), or be listed in options.allowedOrigins. Else 403.
2. Rate limit: per IP (first X-Forwarded-For entry, else X-Real-IP), default 20 per minute.
   Over the limit → 429 + Retry-After.
3. Parse JSON (bad JSON → 400), then sanitizeMessages():           # src/server/rag.ts
   only user/assistant roles, ≤ 4000 chars each, last 20 turns, last turn from the user.
   Anything else → 400 with a message the widget shows to the user.
4. First request only: provider = createProvider(...) — provider id from options,
   else RAG_PROVIDER, else the index's provider. No key → 500 (details in server log).
   Provider differs from the one that built the index → 500 (re-run the indexer).
5. First request only: load the index chunks into an InMemoryStore.
6. buildChatMessages(): embed the question, top-K search, system prompt + CONTEXT.
7. Return a ReadableStream response: data: {"content": ...} frames, then data: [DONE].
   If the model throws mid-stream: event: error + data: {"error": ...}.
```

Key ideas:
- **Same-origin by default.** Browsers always send `Origin` on cross-site POSTs, so another website can't use your API key through your route. Non-browser clients (curl) can omit it; the rate limit covers them.
- The rate limit lives in memory **per server instance**. On serverless, each warm instance counts separately; it slows abuse rather than guaranteeing a global limit.
- Setup work (provider, store) is lazy and cached, so cold starts don't pay for it until the first message.

---

## Flow 1 — Startup (`bin/server.ts`)

```
$ npx chatty-buddy-server --provider nvidia --api-key nvapi-xxx
│
1. resolveConfig(process.argv.slice(2))          # src/server/config.ts
2. startEmbeddedServer(config)                   # src/server/index.ts
   ├── registerBuiltins(config)                  # src/server/register.ts
   │     ├── configured provider (if it has a key; ollama needs none)
   │     └── store factories: sqlite, inmemory, chromadb
   ├── app.use(cors()), app.use(express.json())
   ├── mount chat / documents / config routers under /api
   ├── GET /health → { status: 'ok' }
   ├── findAvailablePort(config.serverPort || 3000)
   │     └─ probes 3000, then 3001, ... by trying to bind a net.Server
   ├── server.listen(port)
   └── ingestDocuments(config)        ← AUTO-INGEST after boot
3. SIGINT/SIGTERM handlers → server.close() → exit(0)
```

Key ideas:
- **Only one LLM provider is registered** — the one you configured. If you forget the API key, registration is skipped and chat returns a 400 explaining that the provider isn't configured.
- **Auto-ingest on boot** means editing a doc in `docs/` then restarting is enough.

## Flow 2 — Config resolution (`src/server/config.ts`)

`resolveConfig(args)` merges four sources; **later spreads override earlier**:

```ts
const provider = args/env/file provider || 'nvidia';
return {
  provider,               // no default model: each provider class has its own
  vectorStore: 'sqlite', documentsPath: './docs',
  temperature: 0.7, maxTokens: 1024, serverPort: 3000,
  dataDir: './.chatty-buddy',
  ...fileConfig,   // 3rd priority: .chatty-buddy.json in CWD
  ...envConfig,    // 2nd priority: RAG_* environment variables
  ...argsConfig,   // 1st priority: --provider, --api-key, --port, ...
};
```

| Source | Function | Notes |
|--------|----------|-------|
| JSON file | `loadConfig()` | `.chatty-buddy.json` in the current working directory; missing/invalid → `{}` |
| Env vars | `getConfigFromEnv()` | `RAG_PROVIDER`, `RAG_API_KEY`, `RAG_MODEL`, `RAG_VECTOR_STORE`, `RAG_DOCUMENTS_PATH`, `RAG_SYSTEM_PROMPT`, `RAG_TEMPERATURE`, `RAG_MAX_TOKENS`, `RAG_SERVER_PORT`, `RAG_DATA_DIR`, `RAG_EMBEDDING_MODEL` |
| CLI args | `getConfigFromArgs()` | Simple `--name value` scanner (`getArg`) — no parsing library needed |

There is no default model in the config: each provider class has its own (NVIDIA `nvidia/nemotron-3.5-bolt-e4b`, Ollama `llama3.1`, ...). An earlier version put an NVIDIA model name here for every provider, so `--provider ollama` got a 404.

---

## Flow 3 — A chat message (standalone server)

`POST /api/chat` with body `{ messages: Message[] }`:

```
1. sanitizeMessages(req.body.messages)              # src/server/rag.ts — same rules as Flow B
   (only user/assistant, length limits, last turn from user). Else 400.
2. provider = registry.get(config.provider)         # missing → 400 "not configured"
3. store = await getStore()                         # created + init()ed ONCE per router, then cached
4. chatMessages = buildChatMessages(provider, store, messages, config):
   a. queryEmbedding = (await provider.embed([question]))[0]   (only if provider.embed exists)
   b. results = store.query({ collection, embedding, topK: config.topK || 5 })
        SQLite: SELECT all chunks → cosine similarity each → sort desc → slice
   c. system message = <systemPrompt or default> + "\n\nCONTEXT:\n" + chunks
   └─ any retrieval error is caught+logged; chat continues WITHOUT context
5. SSE headers: text/event-stream, no-cache, keep-alive, X-Accel-Buffering: no
6. for await (chunk of provider.chat(chatMessages, opts)):
      res.write(`data: ${JSON.stringify({ content: chunk })}\n\n`)
7. res.write('data: [DONE]\n\n')   — or, if the model throws mid-stream,
   `event: error` + `data: {"error":"The model failed to respond"}`; then res.end()
```

Details worth noticing:

- **The whole conversation** (last 20 turns) is forwarded; only the *last user message* is embedded. The LLM keeps short-term memory, but retrieval reflects only the newest question.
- **Client-sent `system` messages are rejected.** Before this check, any visitor could send their own system prompt and override yours.
- **Graceful degradation**: if embeddings or the store fail, the user still gets an LLM answer (without context) instead of a 500.
- `provider.chat` is an **async generator** — `for await` pulls one token-batch at a time from the upstream API and re-streams it immediately. The full answer is never buffered.

---

## Flow 4 — Ingestion (`src/server/services/ingestion.ts`)

Runs at server startup, via `POST /api/documents/ingest[?force=true]`, or from the widget on mount **only if** it has `autoIngest` set (off by default).

```
1. documentsPath exists? else return empty result
2. files = readdir(documentsPath) filtered by isSupportedFile()  # pdf,docx,txt,md,html,csv
3. store = vectorRegistry.create(...); store.init()
4. manifest = loadManifest(dataDir)
5. DELETED files (in manifest but not on disk):
     deleteVectorsForFile() + removeFileFromManifest() → results.deleted
6. Per file on disk:
   a. hash = calculateFileHash(buffer)                 # SHA-256
   b. !force && !hasFileChanged() → results.skipped, continue
   c. hash changed → deleteVectorsForFile() first → results.updated
   d. parsed = parseDocument(buffer, filename)         # utils/parsers.ts
   e. chunks = chunkText(content, filename, 500, 50)   # utils/chunker.ts
   f. embeddings = provider.embed(chunks.map(c => c.content))
   g. store.saveDocument?.(...)    # SQLite parent row in `documents` (FK target)
   h. store.add({ ids, embeddings, documents, metadatas })
   i. addFileToManifest(...); results.ingested (or updated)
7. saveManifest(dataDir, manifest)
```

**How deletion-by-file works** (`deleteVectorsForFile`) — a documented workaround: the interface has `delete(ids)` but no delete-by-metadata, so the code *queries* vectors with `filter: { filename }`, `embedding: [0]`, `topK: 10000`, then deletes the returned ids. See [08-design-decisions.md](./08-design-decisions.md).

Per-file failures land in `results.errors` — one bad file doesn't abort the batch.

---

## Flow 5 — Delete / list / inspect

| Call | What happens |
|------|--------------|
| `DELETE /api/documents/:filename` | `deleteDocument()`: query-and-delete that file's vectors, remove manifest entry, save manifest. (The physical file stays on disk.) |
| `GET /api/documents` | Reads the manifest only — no vector DB access. |
| `POST /api/documents/ingest` | Flow 4 again; `?force=true` re-embeds everything. |
| `GET /health` | Static OK for monitoring. The widget no longer calls it. |
| `GET /api/config` | Current provider/model/store; `hasApiKey` boolean (never the key itself). |
| `GET /api/providers`, `/api/stores` | Lists registered implementations. |

