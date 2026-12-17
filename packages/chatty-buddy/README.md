# @chatty-buddy/react

A drop-in React component for RAG-powered chatbots with multi-provider LLM support.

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

### Without Next.js

Run the bundled development server (`npx chatty-buddy-server`) and render `<RagChatbot apiUrl="http://localhost:3000" />`. It has no auth or rate limiting; keep it on localhost. See the [main README](https://github.com/rkbart/chatty-buddy#readme) for details and the backend contract.

## Features

- Multiple LLM providers
- Pluggable vector stores
- Smart document ingestion
- Responsive chat interface
- Customizable themes

## License

MIT
