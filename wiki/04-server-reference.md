# 04 — Server Reference

Everything below lives in `packages/chatty-buddy/src/server/` unless noted.

## `createChatHandler(options)` — `handler.ts` (Next.js path)

Exported from `@chatty-buddy/react/next`. Returns `(req: Request) => Promise<Response>`, which Next.js accepts directly as a route's `POST` export. Any framework built on web-standard `Request`/`Response` (Remix, SvelteKit, Hono, Astro) can call it too. Step-by-step behavior is in [03, Flow B](./03-request-flow.md).

| Option | Default | Meaning |
|--------|---------|---------|
| `index` | **required** | The imported `chatty-buddy.index.json`. Validated when the handler is created. |
| `provider` | `RAG_PROVIDER`, else the index's provider | Provider id, or an `LLMProvider` instance (handy for tests and custom providers) |
| `apiKey` | `RAG_API_KEY`, else `<PROVIDER>_API_KEY` | e.g. `NVIDIA_API_KEY` |
| `model` | `RAG_MODEL`, else the provider's default | Chat model |
| `systemPrompt`, `topK`, `temperature`, `maxTokens` | built-in defaults | Same meaning as in the server config |
| `allowedOrigins` | same origin only | Browser origins allowed to call the route |
| `rateLimit` | `{ requests: 20, windowMs: 60000 }` | Per-IP, in memory, per instance; `false` turns it off |
| `maxMessages` | `20` | Only the last N turns are kept |
| `maxMessageLength` | `4000` | Longer messages get a 400 |

Responses: `200` SSE stream; `400` bad JSON or messages (message shown to the user); `403` other origin; `429` rate-limited (with `Retry-After`); `500` misconfiguration (missing key, provider/index mismatch). The real reason for a 500 goes to the server log, not the browser.

## `chatty-buddy index` — `bin/cli.ts` + `build-index.ts`

```bash
npx chatty-buddy index [--documents ./docs] [--out ./chatty-buddy.index.json]
                       [--provider nvidia|openai|ollama] [--api-key KEY] [--embedding-model ID]
```

Loads `.env.local` and `.env` first (as Next.js does), then reuses `resolveConfig` (so `.chatty-buddy.json` and `RAG_*` variables work too). The work is done by `buildIndex(options)`, which returns the `ChatIndex` object; the CLI writes it as JSON. Walkthrough: [03, Flow A](./03-request-flow.md).

## `createProvider(config)` / `apiKeyFromEnv(provider)` — `providers.ts`

The one place that turns a provider id into an instance. Used by the CLI, the Next.js handler and `registerBuiltins`. Returns `undefined` when a key is needed but missing. Ollama gets `OLLAMA_HOST` (scheme optional) and `embeddingModel` passed through.

## `registerBuiltins(config)` — `register.ts`

Registers the configured provider and the `sqlite`, `inmemory` and `chromadb` store factories, skipping anything already registered. Called by `startEmbeddedServer` and by every `create*Router`, so the Express routers work without manual setup.

## `startEmbeddedServer(config)` — `index.ts`

Creates and runs the Express app. Signature: `(config: RagChatbotConfig) => Promise<ServerInstance>` where `ServerInstance = { port: number; close(): Promise<void> }`.

Order of operations:
1. `registerBuiltins(config)`, then `app.use(cors())` and `app.use(express.json())`.
2. Mounts the three routers (see below) under `/api`.
3. Adds `GET /health` → `{ status: 'ok', timestamp }`.
4. Picks a port: `config.serverPort` if set, else `findAvailablePort(3000)` — a small recursive helper that tries to `net.createServer().listen(port)`; on bind error it retries with `port + 1`.
5. Listens, then runs `ingestDocuments(config)` once (auto-ingest). Ingest errors are logged, never crash the server.
6. Returns `{ port, close }`. `close()` wraps `server.close()` in a promise (needed because the callback API is old-style).

Being **embeddable** is the point: another Express app can call `startEmbeddedServer()` (or import just the routers via `createChatRouter(config)` etc. from `src/index.ts`) and mount them into its own app.

## Routes

### `routes/chat.ts` — `createChatRouter(config)`

`POST /api/chat` — full walkthrough in [03, Flow 3](./03-request-flow.md). Validates `messages` with `sanitizeMessages` (no client `system` messages), runs RAG retrieval when `provider.embed` exists, then streams SSE `data: {"content":"..."}` chunks terminated by `data: [DONE]`. Errors before headers are sent → JSON 400/500; errors mid-stream → an `event: error` frame. The vector store is opened once per router and reused.

### `routes/documents.ts` — `createDocumentsRouter(config)`

| Endpoint | Handler | Response |
|----------|---------|----------|
| `GET /api/documents` | `listDocuments(config)` — manifest read | `{ documents: [{ filename, hash, ingestedAt, chunks, size }] }` |
| `POST /api/documents/ingest` | `ingestDocuments(config, force)` — `force` from `?force=true` | `IngestResult` (see 03) |
| `DELETE /api/documents/:filename` | `deleteDocument(config, filename)` — filename is URI-decoded first | `{ success: true, deleted }` |

### `routes/config.ts` — `createConfigRouter(config)`

| Endpoint | Response |
|----------|----------|
| `GET /api/config` | `{ provider, providerName, model, vectorStore, documentsPath, hasApiKey, models }` — never leaks the actual key |
| `GET /api/providers` | All *registered* providers with `id, name, requiresApiKey, isLocal, models` |
| `GET /api/stores` | All *registered* store factories with `id, name` |

Note: these list what's **registered in the process**, not what exists in the codebase. `registerBuiltins` registers `sqlite`, `inmemory` and `chromadb` (the ChromaDB client itself is only loaded when that store is used), plus the one configured provider.

## Config module (`config.ts`)

| Export | Purpose |
|--------|---------|
| `loadConfig(cwd?)` | Reads `.chatty-buddy.json` from cwd; returns `{}` when absent; logs and returns `{}` on parse errors |
| `getConfigFromArgs(args)` | Scans for `--provider, --api-key, --model, --vector-store, --documents, --system-prompt, --temperature, --max-tokens, --port, --data-dir, --embedding-model` |
| `getConfigFromEnv()` | Maps `RAG_*` env vars (full list in 03, Flow 2) |
| `resolveConfig(args)` | Defaults ← file ← env ← args; returns the final `RagChatbotConfig` |

Defaults chosen in `resolveConfig`: provider `nvidia`, no model (each provider class has its own default), store `sqlite`, docs `./docs`, temp `0.7`, maxTokens `1024`, port `3000`, dataDir `./.chatty-buddy`.



## Security of the standalone server

`startEmbeddedServer` is a **localhost development server**: `cors()` allows every origin, and no route has authentication or rate limiting. `POST /api/documents/ingest` and `DELETE /api/documents/:filename` change the index. For a public deployment, use the Next.js handler or put the server behind your own auth/rate-limiting reverse proxy.
