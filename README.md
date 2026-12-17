# Chatty-Buddy

A drop-in React component for RAG-powered chatbots with multi-provider LLM support.

> 📚 **New to the codebase?** Read the [Codebase Wiki](./wiki/Home.md) — architecture, request flows, component/function reference, and design decisions explained for beginners.


## Features

- 🤖 Multiple LLM providers (NVIDIA, Ollama, OpenAI, Anthropic, Google)
- ⚡ Next.js setup in one route file: documents indexed at build time, no database
- 🗄️ Built-in SQLite vector store for the standalone server
- 📄 Smart incremental document ingestion with change detection
- 🗑️ Automatic vector cleanup on file delete/update
- 💬 Embeddable, responsive chat interface with markdown rendering
- 🎨 Customizable themes and positions
- 📝 Markdown support (code blocks, lists, tables, etc.)

## Quick Start (Next.js)

Install it, add your documents, and the chatbot answers from them. No database and no separate server: the chat endpoint runs inside your Next.js app (App Router).

### 1. Install

```bash
npm install @chatty-buddy/react
```

**Using pnpm?** Run `pnpm add @chatty-buddy/react`, and `pnpm exec chatty-buddy index` in step 3. In a pnpm project, `npm install` fails with *"Cannot read properties of null (reading 'matches')"*. If pnpm installs an older version than the latest on npm, that is pnpm holding back newly published versions for safety: ask for the version by number, e.g. `pnpm add @chatty-buddy/react@0.5.1`.

### 2. Add documents and an API key

Put your files (`.md`, `.txt`, `.html`, `.csv`, `.pdf`, `.docx`) in a `docs/` folder, subfolders included. Get a free API key at [build.nvidia.com](https://build.nvidia.com) and add it to `.env.local`:

```bash
NVIDIA_API_KEY=nvapi-...
```

### 3. Index your documents

```bash
npx chatty-buddy index
```

**Only index what visitors may see.** The chatbot answers anyone from every indexed file, contact details included. If your project's `docs/` folder holds internal notes (plans, runbooks, backlogs), put the public files in their own folder and index that instead: `npx chatty-buddy index --documents ./chatbot-docs`.

This writes `chatty-buddy.index.json`. Re-run it whenever your documents change, or let every build do it by adding `"prebuild": "chatty-buddy index"` to your `package.json` scripts. PDF and Word files need `npm install pdf-parse mammoth`.

### 4. Add the chat route

`app/api/chat/route.ts`:

```ts
import { createChatHandler } from '@chatty-buddy/react/next';
import index from '../../../chatty-buddy.index.json';

export const POST = createChatHandler({ index });
```

### 5. Show the chatbot

```tsx
// app/layout.tsx
import '@chatty-buddy/react/styles.css';

// any page (works in server components, no "use client" needed)
import { RagChatbot } from '@chatty-buddy/react';

export default function Page() {
  return <RagChatbot title="Help" />;
}
```

### 6. Deploy

Set `NVIDIA_API_KEY` in your host's environment variables (e.g. Vercel → Settings → Environment Variables). The key stays on the server; the browser never sees it.

### Safe by default

The chat route only accepts requests from your own site, allows 20 messages per minute per visitor, caps message length and history, and ignores attempts to override the system prompt. Adjust with `createChatHandler` options: `allowedOrigins`, `rateLimit`, `maxMessages`, `maxMessageLength`, `systemPrompt`, `topK`, `model`, `temperature`, `maxTokens`.

The rate limit is kept in memory per server instance and identifies visitors by the `X-Forwarded-For` header, which hosts like Vercel and Netlify set. On a self-hosted server without a reverse proxy, put one in front or add your own limiter.

### Other providers

`npx chatty-buddy index --provider openai` (uses `OPENAI_API_KEY`) or `--provider ollama` (local, free; uses `OLLAMA_HOST`). The route uses the provider the index was built with. Anthropic and Google can't create embeddings, so they can't index documents.

### Other frameworks

`createChatHandler` returns a standard `(Request) => Promise<Response>` function, so it also works in Remix, SvelteKit, Hono, Astro and similar. Mount it at `/api/chat`, or point the component at another base URL with `apiUrl`.

## Standalone Server (Vite, plain React, local development)

For apps without a server of their own, run the bundled Express server. It is a **localhost development server**: no auth, no rate limiting, any CORS origin.

Create `.chatty-buddy.json` in your project root (or use CLI flags / `RAG_*` environment variables):

```json
{
  "provider": "nvidia",
  "apiKey": "your-api-key",
  "documentsPath": "./docs"
}
```

Then start the server and point the component at it:

```bash
npx chatty-buddy-server
```

```tsx
import { RagChatbot } from '@chatty-buddy/react';
import '@chatty-buddy/react/styles.css';

<RagChatbot apiUrl="http://localhost:3000" title="Support Bot" theme="dark" />;
```

## Document Management

### Update Documents

When you add, modify, or delete files in your `docs/` folder, re-sync the bot:

```bash
# Re-ingest changed files
curl -X POST http://localhost:3000/api/documents/ingest

# Force re-ingest ALL files (ignore hash)
curl -X POST "http://localhost:3000/api/documents/ingest?force=true"
```

The server detects changes via SHA-256 content hashing. On re-ingest:
- **Changed files**: Old vectors deleted, new ones inserted
- **Deleted files**: Vectors removed from vector store
- **Unchanged files**: Skipped (no work done)

### Delete a Document

```bash
curl -X DELETE http://localhost:3000/api/documents/faq.md
```

### List Ingested Documents

```bash
curl http://localhost:3000/api/documents
```

## Component Props

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `apiUrl` | `string` | `''` (same site) | Base URL; the component calls `${apiUrl}/api/chat` |
| `position` | `string` | `bottom-right` | Widget position |
| `theme` | `string` | `light` | `light` or `dark` |
| `title` | `string` | `AI Assistant` | Chat header title |
| `primaryColor` | `string` | `#007bff` | Accent color |
| `placeholder` | `string` | `Ask me anything...` | Input placeholder |
| `showAbout` | `boolean` | `true` | Show ⓘ About button in header |
| `buyMeACoffeeUrl` | `string` | `https://buymeacoffee.com/rkbart` | Support link in About panel (`''` hides it) |
| `githubUrl` | `string` | `https://github.com/rkbart/chatty-buddy` | Repo link in About panel (`''` hides it) |
| `about` | `string` | - | Custom About panel text |
| `className` | `string` | - | Additional CSS class |
| `style` | `CSSProperties` | - | Inline styles |
| `onMessage` | `(msg) => void` | - | Callback on response |
| `headers` | `Record<string, string>` | - | Extra headers on every request (e.g. `Authorization`) |
| `autoIngest` | `boolean` | `false` | `POST /api/documents/ingest` on mount (the server already ingests on startup) |
| `onError` | `(err: Error) => void` | - | Called on connection, ingest, or chat errors |

The component is a client only: never pass an LLM API key to it. Import `@chatty-buddy/react/styles.css` once; the JS bundle does not inject styles. It works in Next.js App Router pages without a `"use client"` wrapper.

## Server Configuration

### Config File (`.chatty-buddy.json`)

```json
{
  "provider": "nvidia",
  "apiKey": "your-api-key",
  "model": "nvidia/nemotron-3.5-bolt-e4b",
  "vectorStore": "sqlite",
  "documentsPath": "./docs",
  "embeddingModel": "nvidia/nemotron-3.5-embed-1b",
  "chunkSize": 500,
  "chunkOverlap": 50,
  "port": 3000,
  "systemPrompt": "Answer based on the provided documents only."
}
```

### CLI Arguments

```bash
npx chatty-buddy-server \
  --provider nvidia \
  --api-key your-key \
  --model nvidia/nemotron-3.5-bolt-e4b \
  --embedding-model nvidia/nemotron-3.5-embed-1b \
  --documents ./docs \
  --port 3000
```

### Environment Variables

```bash
RAG_PROVIDER=nvidia
RAG_API_KEY=your-api-key
RAG_MODEL=nvidia/nemotron-3.5-bolt-e4b
RAG_EMBEDDING_MODEL=nvidia/nemotron-3.5-embed-1b
RAG_DOCUMENTS_PATH=./docs
RAG_SERVER_PORT=3000
```

## Free Options

### Ollama (100% Free)

```bash
# Install Ollama
curl -fsSL https://ollama.com/install.sh | sh

# Pull a model
ollama pull llama3.1
```

```json
{
  "provider": "ollama",
  "model": "llama3.1",
  "documentsPath": "./docs"
}
```

### NVIDIA (Free Tier)

Get free API key at https://build.nvidia.com

```json
{
  "provider": "nvidia",
  "apiKey": "nvapi-xxx",
  "model": "nvidia/nemotron-3.5-bolt-e4b",
  "documentsPath": "./docs"
}
```

### Google Gemini (Free Tier)

Get free API key at https://aistudio.google.com

```json
{
  "provider": "google",
  "apiKey": "xxx",
  "model": "<a current Gemini model from aistudio.google.com>",
  "documentsPath": "./docs"
}
```

Google can't create embeddings, so index your documents with another provider (NVIDIA or Ollama).

## Supported Providers

| Provider | Free? | Embeddings (can index docs)? | Default chat model |
|----------|-------|-------------|--------|
| NVIDIA | ✅ (free tier) | ✅ `nvidia/nemotron-3.5-embed-1b` | `nvidia/nemotron-3.5-bolt-e4b` |
| Ollama | ✅ (local) | ✅ `nomic-embed-text` | `llama3.1` |
| OpenAI | ❌ | ✅ `text-embedding-3-small` | `gpt-4o-mini` |
| Anthropic | ❌ | ❌ | `claude-opus-5-5` |
| Google | ✅ (free tier) | ❌ | `gemini-1.5-flash` (likely retired; set `model`) |

Providers retire models regularly. If you see an error like "model … has reached its end of life", set a current model with `--model` / `RAG_MODEL` / the `model` option (and `--embedding-model` for indexing), and check the provider's model list.

## Supported Document Types

- PDF
- DOCX
- TXT
- Markdown (MD)
- HTML
- CSV

## Integration

### Standalone Server (Quick Start)

```bash
npx chatty-buddy-server --provider nvidia --api-key your-key --documents ./docs
```

> **Localhost only.** The built-in server has no auth or rate limiting and allows any CORS origin; `POST /api/documents/ingest` and `DELETE /api/documents/:filename` change the index. For a public deployment, put it behind your own auth/rate-limiting reverse proxy.

### Express Middleware (Recommended for Production)

Mount Chatty-Buddy routes in your existing Express app:

```ts
import express from 'express';
import {
  createChatRouter,
  createDocumentsRouter,
  createConfigRouter,
  ingestDocuments,
} from '@chatty-buddy/react/server';

const app = express();
app.use(express.json());

const config = {
  provider: 'nvidia',
  apiKey: process.env.NVIDIA_API_KEY,
  documentsPath: './docs',
};

// Mount Chatty-Buddy routes (built-in providers and stores register themselves)
app.use('/api', createChatRouter(config));
app.use('/api', createDocumentsRouter(config));
app.use('/api', createConfigRouter(config));

// The React component checks this before chatting
app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// Ingest documents on startup
await ingestDocuments(config);

app.listen(3000);
```

### Other Backends (Rails, Python, Go, etc.)

The React component is backend-agnostic — it just needs these endpoints:

#### `POST /api/chat`

Sends messages and receives a streamed response via Server-Sent Events (SSE).

**Request:**
```json
{
  "messages": [
    { "role": "user", "content": "What is the return policy?" }
  ]
}
```

**Response:** `Content-Type: text/event-stream`

The built-in server sends one `data:` frame per token and ends with `[DONE]`:

```
data: {"content":"The"}

data: {"content":" return"}

data: {"content":" policy"}

data: [DONE]
```

The component also accepts this named-event format, so either is fine for a custom backend:

```
event: token
data: {"token":"The"}

event: done
data: {"fullReply":"The return policy allows..."}
```

`fullReply` replaces the streamed text with the final reply.

**Implementation notes:**
- Embed the last user message using your embedding provider
- Query your vector store for the most similar chunks
- Build a system prompt with the retrieved context
- Stream LLM tokens as SSE frames in either format above
- End the stream with `data: [DONE]` or an `event: done` frame
- To report a failure after streaming started, send `event: error` with `data: {"error":"..."}`
- Errors before streaming: a JSON `{"error": "..."}` body. For `400` and `429` the component shows that message to the user

#### `GET /health`

Optional. The built-in server provides it for monitoring; the component does not call it.

#### `GET /api/documents`

Returns all ingested documents.

**Response:**
```json
{
  "documents": [
    {
      "filename": "faq.md",
      "hash": "abc123...",
      "chunks": 4,
      "size": 1415,
      "ingestedAt": "2026-09-04T02:37:15.057Z"
    }
  ]
}
```

#### `POST /api/documents/ingest`

Triggers document ingestion from the configured `documentsPath`. Optional `?force=true` to re-ingest all files.

**Query params:** `force` (optional, default `false`)

**Response:**
```json
{
  "ingested": ["new-file.md"],
  "skipped": ["unchanged.md"],
  "deleted": ["removed.md"],
  "updated": ["modified.md"],
  "errors": []
}
```

#### `DELETE /api/documents/:filename`

Deletes a document and its vectors.

**Response:**
```json
{
  "success": true,
  "deleted": "faq.md"
}
```

**Implementation notes for other backends:**
- The chat endpoint must support SSE streaming (`text/event-stream`)
- Vector store must support: `add`, `query` (with metadata filter), `delete`
- Document ingestion needs: file reading, text parsing (PDF/DOCX/MD/TXT/HTML/CSV), chunking, embedding generation
- SHA-256 file hashing for change detection (compare against stored hash)

## Database

Chatty-Buddy uses SQLite as its built-in vector store:

- **Persistent**: Documents survive server restarts
- **No external DB**: No ChromaDB, Pinecone, or Postgres required
- **Automatic**: Database is created automatically on first run
- **Location**: `.chatty-buddy/data.db`
- **Change detection**: SHA-256 content hashing (not mtime)
- **Vector cleanup**: Old vectors auto-deleted on file update/delete

## Development

```bash
# Clone the repository
git clone https://github.com/rkbart/chatty-buddy.git
cd chatty-buddy

# Install dependencies
pnpm install

# Build
pnpm build

# Run tests
pnpm test
```

## License

MIT
