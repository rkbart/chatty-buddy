# 📚 Chatty-Buddy Wiki

Welcome! This wiki explains **how the Chatty-Buddy codebase works**, piece by piece, in plain language. It is written for **beginners**: every file, function, and design decision is explained with the *why*, not just the *what*.

> **TL;DR of the project:** Chatty-Buddy is a drop-in React chat widget that answers questions **using your own documents** (a technique called **RAG** — Retrieval-Augmented Generation). The chat backend runs in one of two ways:
>
> 1. **Inside a Next.js app (the recommended path):** `npx chatty-buddy index` turns your `docs/` folder into one JSON file at build time, and a three-line route file (`app/api/chat/route.ts`) serves the chat. No database, no separate server.
> 2. **As a standalone Express server** (`npx chatty-buddy-server`) with a SQLite vector database, for Vite/plain React apps and local development.
>
> It supports multiple LLM providers (NVIDIA by default, plus Ollama, OpenAI, Anthropic and Google).

## How to read this wiki

If you're brand new, read in order. If you already know RAG basics, jump to `02-architecture.md`.

| # | Page | What you'll learn |
|---|------|-------------------|
| 01 | [Core Concepts](./01-concepts.md) | RAG, embeddings, vector stores, chunking, SSE — explained from zero |
| 02 | [Architecture](./02-architecture.md) | Big picture: layers, folders, entry points, the registry pattern |
| 03 | [Request Flows](./03-request-flow.md) | Step-by-step walkthroughs: build-time indexing, Next.js chat, standalone startup, chat, ingestion, deletion |
| 04 | [Server Reference](./04-server-reference.md) | `createChatHandler` (Next.js), the `chatty-buddy` CLI, `startEmbeddedServer`, all HTTP routes, config resolution |
| 05 | [Services Reference](./05-services-reference.md) | LLM providers, vector stores, registries, ingestion service |
| 06 | [Utilities Reference](./06-utilities-reference.md) | Chunker, manifest, document parsers |
| 07 | [UI Component](./07-ui-component.md) | The `<RagChatbot />` React component in detail |
| 08 | [Design Decisions](./08-design-decisions.md) | Why the code is built this way — trade-offs and known limitations |
| 09 | [Extending & Contributing](./09-extending.md) | Add your own provider/store/parser; testing and building |

## The 60-second version

**Next.js path** (indexing happens once, at build time):

```
npx chatty-buddy index:   docs/ ─► parse ─► chunk ─► embed ─► chatty-buddy.index.json

Your browser                          Your Next.js app
┌──────────────────┐   POST /api/chat  ┌───────────────────────────────┐
│ <RagChatbot />   │ ────────────────► │ app/api/chat/route.ts         │
│ (React widget)   │ ◄──────────────── │  = createChatHandler({index}) │
└──────────────────┘   SSE stream      │  1. check origin + rate limit │
                                       │  2. embed the question        │
                                       │  3. search the index (memory) │
                                       │  4. stream LLM answer back    │
                                       └───────────────────────────────┘
```

**Standalone server path:**

```
Your browser                          Your Node server
┌──────────────────┐   POST /api/chat  ┌───────────────────────────────┐
│ <RagChatbot />   │ ────────────────► │ chat route:                   │
│ (React widget)   │ ◄──────────────── │  1. embed the question        │
└──────────────────┘   SSE stream      │  2. find similar doc chunks   │
                                       │  3. stuff context into prompt │
                                       │  4. stream LLM answer back    │
                                       └──────────────┬────────────────┘
                                                      │
                                       ┌──────────────▼────────────────┐
                                       │ SQLite vector DB (./.chatty-  │
                                       │ buddy/data.db) + manifest.json│
                                       └───────────────────────────────┘
```

In both paths, documents from your `docs/` folder are **parsed → chunked → embedded → stored** (in the index file or in the vector DB). At chat time, the most similar chunks are retrieved and given to the LLM as context, so answers are grounded in your files.

## Key file map (repository root)

```
chatty-buddy/
├── package.json                  # Root workspace: scripts (dev, build, test)
├── pnpm-workspace.yaml           # pnpm monorepo definition
├── tsconfig.base.json            # Shared TypeScript settings
├── tsdown.config.ts              # Root bundler config (library build via tsdown)
├── vitest.config.ts              # Test runner config
└── packages/
    └── chatty-buddy/             # The publishable package: @chatty-buddy/react
        ├── package.json          # Package manifest (bin, exports, deps)
        ├── tsup.config.ts        # Bundler config (5 build targets)
        ├── bin/
        │   ├── cli.ts            # `npx chatty-buddy index` (build-time indexer)
        │   └── server.ts         # `npx chatty-buddy-server` (standalone server)
        ├── tests/                # vitest suites (providers, stores, SSE, handler, indexer)
        └── src/
            ├── browser.ts        # Browser entry (React component + CSS only)
            ├── next.ts           # Next.js entry → `@chatty-buddy/react/next`
            ├── index.ts          # Node library entry → `@chatty-buddy/react/server`
            ├── types.ts          # ⭐ ALL shared TypeScript interfaces
            ├── component.tsx     # <RagChatbot /> React component
            ├── sse.ts            # Buffered SSE parser used by the component
            ├── styles.css        # Component styling
            ├── server/
            │   ├── handler.ts    # createChatHandler() — Next.js / fetch-style chat endpoint
            │   ├── build-index.ts# buildIndex() — docs → index JSON
            │   ├── rag.ts        # Shared chat logic: message validation, retrieval, prompt
            │   ├── providers.ts  # createProvider() + API key lookup from env
            │   ├── register.ts   # registerBuiltins() — fills the registries (Express path)
            │   ├── index.ts      # startEmbeddedServer() — Express app
            │   ├── config.ts     # Config resolution (CLI > env > file > default)
            │   ├── routes/       # chat.ts, documents.ts, config.ts (HTTP API)
            │   └── services/     # llm/ providers + stream readers, stores/, ingestion.ts
            └── utils/            # chunker.ts, parsers.ts, manifest.ts
```

## Where do I start?

- **To use it:** see the [main README](../README.md).
- **To understand it:** start at [01-concepts.md](./01-concepts.md).
- **To change/extend it:** go straight to [09-extending.md](./09-extending.md).
