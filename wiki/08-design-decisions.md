# 08 — Design Decisions (the "why" behind the code)

Each decision: **what** the code does, **why**, and the **trade-off** to be aware of. These are the conversations reviewers will have with you.

## D1. Registry + interface pattern for providers and stores

- **What:** `LLMProvider` / `VectorStore` interfaces, `Map`-based singletons `registry` / `vectorRegistry`, one registration site at startup.
- **Why:** Adding e.g. a `MistralProvider` is one new file + one `register()` call; `chat.ts` never changes. Routes depend on abstractions, so tests can inject fakes. Also, only the configured provider is instantiated, so unused API keys aren't loaded.
- **Trade-off:** Two registration styles coexist (providers = **instances** because they hold config; stores = **factories** so each router can create its own store). Slightly confusing at first. Registration itself now lives in one function, `registerBuiltins()`, called idempotently by the server and every router; the old duplicate copies in `bin/server.ts` and `src/server.ts` are gone. The Next.js handler doesn't use the registries at all (see D12).

## D2. SSE (Server-Sent Events) instead of WebSockets

- **What:** Chat responses stream as `data: {...}` lines over a plain POST response.
- **Why:** One-directional server→client text is all that's needed; SSE works through most proxies (the `X-Accel-Buffering: no` header exists specifically for nginx), needs no socket server or sticky sessions, and `fetch` + `getReader()` suffices on the client.
- **Trade-off:** No push outside a request lifecycle; a broken connection mid-stream isn't retried (the widget shows an error bubble). Readers must buffer across network chunks (see "One trap" in [01](./01-concepts.md)); every reader in the codebase now does.

## D3. SQLite as the default vector store (no external DB)

- **What:** `better-sqlite3` file DB at `./.chatty-buddy/data.db`; WAL mode; embeddings as float32 BLOBs; cosine similarity computed in JS.
- **Why:** Beginners get persistence with **zero infrastructure** — no Docker, no account. `better-sqlite3` is synchronous, keeping transactional inserts simple and fast.
- **Trade-off:** k-NN search is **brute-force** (full scan per query). Great to ~10k–100k chunks; beyond that latency grows linearly — that's what ChromaDB is for.

## D4. `manifest.json` alongside the vector store (double bookkeeping)

- **What:** Ingestion state (per-file SHA-256 hash, chunk count, size) lives in a JSON file, not only in the DB.
- **Why:** Survives store swaps; makes `GET /api/documents` trivial (no DB access); keeps change-detection logic pure and unit-testable (`tests/utils/manifest.test.ts`).
- **Trade-off:** Manifest and DB can drift if a write fails between `store.add()` and `saveManifest()`. `?force=true` re-ingest is the manual repair. (SQLite partially mitigates: the `documents` table duplicates the same metadata.)

## D5. Delete-by-filter workaround (`deleteVectorsForFile`)

- **What:** To remove a file's vectors, it queries with `embedding: [0]`, `topK: 10000`, `filter: { filename }`, then `store.delete(ids)`.
- **Why:** The `VectorStore` interface has no `deleteWhere(metadata)` — this keeps the interface minimal and works across all three stores.
- **Trade-off:** Full scan per delete and a silent 10,000-chunk cap per file. Cleaner fix: extend the interface with `deleteByMetadata(filter)` (SQLite already has the exact `DELETE FROM chunks WHERE filename = ?` query internally).

## D6. One store instance per chat router (cached)

- **What:** The chat router creates and `init()`s its vector store on the first message, then reuses it (`getStore()` in `routes/chat.ts`). A failed init is not cached, so the next request retries.
- **Why:** It used to create a new store on **every** message, which opened a new SQLite connection each time and never closed it.
- **Trade-off:** One long-lived connection per router. Ingestion and deletion still create their own short-lived store instances.

## D7. Lazy `chromadb` client

- **What:** `registerBuiltins` always registers the `chromadb` factory, but `ChromaDBStore` imports the `chromadb` package only inside `init()`.
- **Why:** `chromadb` is an optional dependency; registering the class is free, and the client only loads for users who select it.
- **Trade-off:** A missing `chromadb` package surfaces at first use, not at startup.

## D8. Embeddings come from the chat provider (`provider.embed`)

- **What:** One object does both chat and embeddings. When `embed` is missing, the indexer refuses with an error; the standalone server silently runs without RAG.
- **Why:** Simple mental model, fewer config knobs; most built-in providers expose embeddings (Anthropic and Google do not, so RAG is silently disabled for them).
- **Trade-off:** Can't mix (e.g. Anthropic chat + OpenAI embeddings) — the gap `EmbeddingRegistry` was scaffolded for. Ollama embeds sequentially, one request per text (model configurable via `embeddingModel`). Switching embedding models **invalidates existing vectors** (dimension mismatch): re-run `chatty-buddy index`, or re-ingest with `?force=true`. The Next.js handler refuses to run if its provider differs from the one that built the index; a different *model* of the same provider is not detected.

## D9. "distance" that is actually a similarity

- **What:** `QueryResult.distance` holds cosine **similarity** (higher = more similar) in SQLite and in-memory stores.
- **Why:** Both implementations share the same helper and semantics.
- **Trade-off:** Misleading name, and semantics differ from real distances in ChromaDB. If you filter by score, know which store you're on.

## D10. `.ts` extension imports + ESM everywhere

- **What:** All relative imports end in `.ts` (`from './types.ts'`), `"type": "module"`.
- **Why:** Runs natively under Node 18+ / tsx; bundlers resolve it cleanly.
- **Trade-off:** Requires a bundler or tsx to execute TS directly.

## D11. A build-time index file instead of a database (Next.js path)

- **What:** `npx chatty-buddy index` writes all chunks and embeddings to `chatty-buddy.index.json`. The route imports it; the handler searches it in memory.
- **Why:** The target user is an independent developer deploying to a serverless host. Serverless functions have no persistent disk, may not build native modules like `better-sqlite3`, and start cold. A JSON file imported into the route is bundled by Next.js on every host, needs no infrastructure, and makes the deployed app read-only (nothing at runtime can change the index).
- **Trade-off:** Brute-force search over everything in memory: fine for hundreds or a few thousand chunks, not for very large document sets. Changing documents needs a rebuild. Embeddings are rounded to 6 decimals to keep the file small. The file contains the documents' full text, so it should be treated like the documents themselves (it isn't served publicly unless someone puts it in `public/`).

## D12. A web-standard handler with safe defaults

- **What:** `createChatHandler` returns `(Request) => Response` and, by default, accepts only same-origin browser requests, rate-limits per IP (20/min), caps history and message length, and rejects client `system` messages.
- **Why:** A public chat route spends the developer's API credits. "Install and it works" has to include "and strangers can't drain your key". Web-standard `Request`/`Response` means the same function works in Next.js and other modern frameworks without adapters.
- **Trade-off:** The rate limit is in memory, so on serverless each instance counts separately, and it trusts `X-Forwarded-For`, which hosts like Vercel and Netlify set but a bare self-hosted server doesn't. Same-origin is the default; cross-site setups must list `allowedOrigins`. It's protection against abuse, not user authentication.

## D13. Heavy dependencies are optional

- **What:** `express`, `cors`, `better-sqlite3`, `pdf-parse` and `mammoth` are `optionalDependencies`; the parsers are imported lazily.
- **Why:** A frontend developer shouldn't have their install fail because a native SQLite module can't compile in their CI. Optional dependencies still install by default, but a failure is tolerated.
- **Trade-off:** Install size is unchanged. If one of them failed to install, the standalone server or PDF/Word indexing fails at first use with an install hint. Newer npm versions (11.20+) may also hold back install scripts until approved (`npm install-scripts approve better-sqlite3`), which affects the SQLite path only.

## Known limitations (be aware before deploying)

1. **Standalone server: wide-open CORS** (`app.use(cors())`) and **no authentication or rate limiting** — fine for localhost, not for a public host. Anyone could chat (spending your API credits) or `DELETE /api/documents/*`. The Next.js handler has the protections in D12; the standalone server does not.
2. **API key in `.chatty-buddy.json`** is plaintext; prefer environment variables (`NVIDIA_API_KEY`, `RAG_API_KEY`) and never commit the file.
3. **Ingestion and indexing are sequential** (await per file / per embed batch) — fine for small doc sets; a worker queue is the scale path.
4. **Rate limiting is per instance** and trusts `X-Forwarded-For` (D12).
5. **Build tooling duplication**: root `tsdown`/`vite` configs vs package `tsup`; the root `typecheck` and `build:lib` scripts reference a root `tsconfig.json` that doesn't exist.
6. **Test coverage**: providers' streaming, stores, manifest, SSE parsing, the Next.js handler and the indexer are tested. The React component (beyond manual browser tests), the Express routes and the ingestion pipeline have no automated tests.
7. **Anthropic and Google can't index documents** (no embeddings; D8).
8. **The widget is fixed to a corner** and can't be dragged.

Each limitation is a self-contained, beginner-sized contribution opportunity.
