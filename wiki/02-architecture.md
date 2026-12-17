# 02 — Architecture

## High-level picture

The browser half is always the same React component. It only talks HTTP, so it doesn't care which of the **two backends** answers it:

```
┌────────────────────────── BROWSER ──────────────────────────┐
│   Your React app                                            │
│     └── <RagChatbot />  (src/component.tsx + styles.css)    │
│           │  fetch: POST {apiUrl}/api/chat  (apiUrl '' = same site)
└───────────┼─────────────────────────────────────────────────┘
            │ HTTP (JSON request, SSE response)
     ┌──────┴───────────────────────────────┐
     ▼                                      ▼
┌─ A. NEXT.JS APP (recommended) ──────┐  ┌─ B. STANDALONE EXPRESS SERVER ──────────┐
│ app/api/chat/route.ts               │  │ src/server/index.ts (startEmbeddedServer)│
│   POST = createChatHandler({index}) │  │ ├── routes/chat.ts      → POST /api/chat │
│ src/server/handler.ts               │  │ ├── routes/documents.ts → list/ingest/del│
│ ├── origin check, rate limit        │  │ ├── routes/config.ts    → /config ...    │
│ ├── rag.ts (validate, retrieve)     │  │ ├── services/ingestion.ts                │
│ └── InMemoryStore ← index JSON      │  │ └── services/stores/ (SQLite default)    │
│                                     │  │                                          │
│ index JSON comes from               │  │ ingests docs/ on startup                 │
│ `npx chatty-buddy index` (bin/cli)  │  │                                          │
└─────────────────────────────────────┘  └──────────────────────────────────────────┘
              Shared by both: services/llm/ (providers), rag.ts, utils/
```

The **React component is deliberately dumb**: it knows only `apiUrl` and renders a chat window. All AI logic lives server-side so an API key never reaches the browser.

**Why two backends?** Path A fits how independent developers ship apps today: a Next.js app on a serverless host. Serverless functions have no persistent disk and may not build native modules, so a SQLite file doesn't fit; one JSON file imported into the route does. Path B predates it and still suits apps without a server of their own (Vite, plain React) and local development.

## The five entry points

The package builds **five bundles** from `tsup.config.ts`:

| Entry file | Built to | Who uses it | Contains |
|-----------|----------|-------------|----------|
| `src/browser.ts` | `dist/browser.js/.cjs/.d.ts` + CSS | Frontend devs (`import { RagChatbot } from '@chatty-buddy/react'`) | Component + CSS + types only. Starts with `"use client"` so Next.js server components can render it. |
| `src/next.ts` | `dist/next.js/.cjs/.d.ts` | Next.js route files (`@chatty-buddy/react/next`) | `createChatHandler` + providers + in-memory search. **No Express, SQLite, React or `fs`** — safe for serverless bundles. |
| `src/index.ts` | `dist/index.server.js/.cjs` + `dist/index.d.ts` | Node devs embedding the Express routes (`@chatty-buddy/react/server`) | Server, routers, providers, stores, utils. **Not** the React component. |
| `bin/cli.ts` | `dist/cli.js` | `npx chatty-buddy index` | Config resolution + `buildIndex()` |
| `bin/server.ts` | `dist/server.cli.js` | `npx chatty-buddy-server` | Config resolution + `startEmbeddedServer()` |

Why separate bundles? **Each consumer must only load what it can run.** The browser can't run `express` or `better-sqlite3`; a serverless function shouldn't carry them either. The entries are cut so that importing one never drags in another's dependencies.

`bin/server.ts` resolves config (CLI args / env / file / defaults), calls `startEmbeddedServer` (which registers the built-in providers and stores itself), and handles SIGINT/SIGTERM (ignoring SIGHUP so closing a terminal doesn't kill background runs).

## The registry pattern (the heart of the design)

Every swappable piece is behind an **interface + registry**:

```
        LLMProvider (interface)             VectorStore (interface)
        ├── NvidiaProvider                  ├── SQLiteStore
        ├── OllamaProvider                  ├── InMemoryStore
        ├── OpenAIProvider                  └── ChromaDBStore
        ├── AnthropicProvider
        └── GoogleProvider

   ProviderRegistry                     VectorStoreRegistry
   (services/llm/registry.ts)           (services/stores/registry.ts)
   Map<id, LLMProvider instance>        Map<id, factory: (cfg) => VectorStore>
```

Flow (Express path): `registerBuiltins(config)` in `src/server/register.ts` registers the configured LLM provider (built by `createProvider()` in `providers.ts`) and the `sqlite`, `inmemory` and `chromadb` store factories. It is **idempotent** and called by `startEmbeddedServer` *and* by each `create*Router`, so mounting the routers in your own Express app needs no manual setup. Anything you registered yourself first (e.g. a custom provider with the same id) is left alone. At **request time**, routes ask `registry.get(config.provider)`.

The Next.js handler skips the registries entirely: it calls `createProvider()` directly (or takes a provider instance you pass in) and builds one `InMemoryStore` from the index file.

Benefits (the pattern is **dependency injection** via registry):
- Adding a provider = one file + one `register()` call. No `if/else` chains to touch.
- Routes depend on the *interface*, never concrete classes — easy to mock in tests.
- Only the configured provider is instantiated (keys aren't loaded for unused providers).

Note the asymmetry: LLM providers are registered as **instances** (they hold the API key), stores as **factories**. The chat router calls its factory **once** and caches the store for the router's lifetime (see D6 in [08-design-decisions.md](./08-design-decisions.md)).

`EmbeddingRegistry` (`services/embeddings/registry.ts`) exists but is currently **scaffolding** — nothing registers into it; embeddings come from `provider.embed()`.

## Layered responsibilities

| Layer | Folder | Rule of thumb |
|-------|--------|---------------|
| Types (contracts) | `src/types.ts` | Pure interfaces, zero runtime code. Read this first when lost. |
| HTTP | `src/server/routes/`, `src/server/handler.ts` | Validate input, call services, shape responses. No business logic. |
| Chat logic | `src/server/rag.ts` | Shared by both backends: `sanitizeMessages`, `buildChatMessages` (retrieve + system prompt). |
| Services | `src/server/services/` | The actual work (ingestion, chat orchestration, providers, stores). |
| Utilities | `src/utils/` | Pure, reusable functions (chunking, parsing, hashing) with no server knowledge. |
| UI | `src/component.tsx`, `src/sse.ts` | Component state + rendering; SSE parsing lives in `sse.ts` so it can be unit-tested without React. Talks only HTTP. |

## Dependencies and why they're there

| Package | Kind | Role |
|---------|------|------|
| `react-markdown` | dependency | Render assistant replies as markdown |
| `express`, `cors` | optional | Standalone HTTP server; CORS lets a browser on another port call it |
| `better-sqlite3` | optional | Synchronous SQLite driver — default store for the standalone server (native module) |
| `pdf-parse` | optional | Extract text from PDFs (loaded only when a PDF is indexed) |
| `mammoth` | optional | Extract text from `.docx` (loaded only when a `.docx` is indexed) |
| `chromadb` | optional | Client for the ChromaDB vector server, loaded only on demand |
| `react`/`react-dom` | peer | Provided by the *host app*, never bundled |

**Optional dependencies** still install by default, but a failure (e.g. `better-sqlite3` failing to compile) no longer fails the whole install. The Next.js path needs none of them unless you index PDF or Word files.

## Build system

The publishable package uses `tsup` with the five targets above (`cd packages/chatty-buddy && pnpm build`). Tests run on `vitest` (config: `vitest.config.ts` at the repo root, pattern `packages/*/tests/**/*.test.{ts,tsx}`). The repo root also has `tsdown`/`vite` configs and `build:lib` / `typecheck` scripts that are currently broken (they reference a root `tsconfig.json` that doesn't exist); use the package-level commands.
