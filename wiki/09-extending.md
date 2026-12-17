# 09 — Extending & Contributing

## How to add a new LLM provider (e.g. Mistral)

**Step 1 — create the file** `packages/chatty-buddy/src/server/services/llm/mistral.ts` (copy `nvidia.ts` as a template):

```ts
import type { LLMProvider, Message, ChatOptions, ModelInfo } from '../../../types.ts';
import { readSSEData, tryJSON } from './stream.ts';

export class MistralProvider implements LLMProvider {
  id = 'mistral';
  name = 'Mistral';
  models: ModelInfo[] = [ /* { id, name, maxTokens, supportsStreaming, supportsEmbeddings } */ ];
  requiresApiKey = true;
  isLocal = false;

  constructor(private config: { apiKey: string; model?: string }) {}

  async *chat(messages: Message[], options: ChatOptions): AsyncGenerator<string> {
    // 1. const res = await fetch(ENDPOINT, { method:'POST', headers: { Authorization: `Bearer ...` }, body })
    // 2. if (!res.ok) throw new Error(...)
    // 3. for await (const data of readSSEData(res)) { ... yield piece }
    //    (use readLines(res) for newline-delimited JSON; never split raw chunks yourself)
  }

  async embed(texts: string[]): Promise<number[][]> { /* optional */ }
}
```

**Step 2 — wire it up** in one place: add a `case 'mistral':` to `createProvider()` in `src/server/providers.ts`. The CLI, the Next.js handler and the standalone server all go through it, and the key is found automatically as `MISTRAL_API_KEY` (or `RAG_API_KEY`).

Optionally export it from `src/index.ts` so library users can construct it. Next.js users can also skip all of this and pass an instance: `createChatHandler({ index, provider: new MistralProvider({...}) })`; the index must have been built with a provider that has the same `id`.

**Step 3 — test it**: add `tests/providers/mistral.test.ts`. `tests/server.test.ts` shows how to stub `fetch` with a stream split into small pieces (`splitResponse`), so you can check no tokens are lost. Run `pnpm test`, then try it live: `npx chatty-buddy index --provider mistral`.

That's it — the routes, the handler, ingestion and the component need **zero changes**.

## How to add a new vector store (e.g. Qdrant)

1. Create `services/stores/qdrant.ts` implementing `VectorStore` (`init/add/query/delete/clear/stats/destroy`; implement `saveDocument` too if you want FK-style parent records).
2. Register a factory in `registerBuiltins()` (`src/server/register.ts`) — follow the `chromadb` pattern (import the client lazily inside `init()`) if it should be optional.
3. Users select it with `--vector-store qdrant` or `{ "vectorStore": "qdrant" }`.
4. Add `tests/stores/qdrant.test.ts`; `inmemory.test.ts` is your template.

Vector stores only apply to the standalone server. The Next.js path always searches the index file in memory.

## How to support a new document type

Edit `src/utils/parsers.ts` only — two functions: add a `case` in `parseDocument` and add the extension to the `isSupportedFile` array. Ingestion picks it up automatically.

## Configuration cheat sheet (where does a value come from?)

Precedence: **CLI args > env vars > `.chatty-buddy.json` > defaults** (implemented by spread order in `resolveConfig`, `src/server/config.ts`).

## Running & testing

```bash
pnpm install                 # pnpm workspace
pnpm test                    # vitest run (packages/*/tests/**/*.test.{ts,tsx})
pnpm test:watch              # watch mode
pnpm lint                    # oxlint
cd packages/chatty-buddy && npx tsc --noEmit -p tsconfig.json   # typecheck (see note below)
cd packages/chatty-buddy && pnpm build   # tsup → the five dist bundles
```

> ⚠️ **Known repo issue:** the root `typecheck`, `build` and `build:lib` scripts reference a root `tsconfig.json` that doesn't exist (only `tsconfig.base.json` does), and `build:web` has no `index.html`. Use the package-level commands above until fixed.

### Test layout

Tests live in `packages/chatty-buddy/tests/` and follow the pattern:
```
tests/
├── setup.ts                  # shared setup
├── sse.test.ts               # client SSE parser: split frames, \r\n, multibyte, both formats, errors
├── server.test.ts            # stream readers, provider streaming, sanitizeMessages,
│                             #   createChatHandler (origin, rate limit, errors), buildIndex
├── providers/                # nvidia, ollama metadata
├── stores/                   # inmemory
└── utils/                    # manifest
```

### Manual end-to-end check (Next.js)

The automated tests don't run a real app. Before a release, it's worth checking the real flow once in a scratch Next.js app: `npm install` the packed tarball (`pnpm pack`), add a `docs/` folder and `NVIDIA_API_KEY` in `.env.local`, run `npx chatty-buddy index`, add the three-line route and `<RagChatbot />`, then `next build && next start` and ask a question whose answer is only in the docs.

## Build outputs (what lands in `packages/chatty-buddy/dist/`)

| File | From | Purpose |
|------|------|---------|
| `browser.js/.cjs/.d.ts/.d.cts`, `browser.css` | `src/browser.ts` | The React component + styles (`"use client"` banner) |
| `next.js/.cjs/.d.ts/.d.cts` | `src/next.ts` | `@chatty-buddy/react/next` — the Next.js chat handler |
| `index.server.js/.cjs`, `index.d.ts/.d.cts` | `src/index.ts` | `@chatty-buddy/react/server` — Express routers + library for Node |
| `cli.js` | `bin/cli.ts` | The `chatty-buddy` bin (`chatty-buddy index`) |
| `server.cli.js` | `bin/server.ts` | The `chatty-buddy-server` bin (shebang via tsup banner) |

The `bin` paths in `package.json` are written without a leading `./` (`dist/cli.js`): npm 11 rejects `./dist/...` in `bin` and silently drops the command at publish time.

The `files: ["dist", "src"]` field means published packages ship both compiled output and sources (sources are useful for the `.ts`-import style).

## Contribution workflow

1. Read `CONTRIBUTING.md` at the repo root.
2. Branch → small PR → `pnpm lint && pnpm test` green.
3. Commits are enforced by `lefthook.yml` (conventional-commit style) and formatting by `.editorconfig`.

## Good first issues (from the wiki's analysis)

- Create the missing root `tsconfig.json` (fixes `pnpm typecheck`) or point the root scripts at the package.
- Add `deleteByMetadata(filter)` to `VectorStore` and replace the query-and-delete workaround.
- Give the standalone server the same protections as the Next.js handler (origin allowlist, rate limit, opt-in API key).
- Add chunker, SQLite store, Express route and React component tests.
- Detect an embedding-model mismatch between the index and the handler (compare vector lengths).
- Make the widget draggable.
