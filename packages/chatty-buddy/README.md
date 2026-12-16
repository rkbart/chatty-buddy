# @chatty-buddy/react

A drop-in React component for RAG-powered chatbots with multi-provider LLM support.

## Installation

```bash
npm install @chatty-buddy/react
# or
pnpm add @chatty-buddy/react
```

## Quick Start

The component is a client for a Chatty-Buddy server. LLM provider, API key and documents are configured on the **server**, never in browser code.

**1. Start the server** (reads `./docs`, listens on `http://localhost:3000`):

```bash
npx chatty-buddy-server --provider nvidia --api-key $NVIDIA_API_KEY --documents ./docs
```

**2. Render the component** and import its CSS (the JS bundle does not inject styles):

```tsx
import { RagChatbot } from '@chatty-buddy/react';
import '@chatty-buddy/react/styles.css';

function App() {
  return <RagChatbot apiUrl="http://localhost:3000" />;
}
```

Works in Next.js App Router pages without a `"use client"` wrapper.

## Backend contract

The component calls `GET /health`, `POST /api/chat` (Server-Sent Events) and, only when `autoIngest` is set, `POST /api/documents/ingest`. See the [main README](https://github.com/rkbart/chatty-buddy#readme) for the full SSE format and for mounting the routes in your own Express app via `@chatty-buddy/react/server`.

The built-in server is a **localhost development server**: it has no auth or rate limiting and allows any CORS origin. Do not expose it publicly without putting your own auth/rate-limiting proxy in front of it.

## Features

- Multiple LLM providers
- Pluggable vector stores
- Smart document ingestion
- Responsive chat interface
- Customizable themes

## License

MIT
