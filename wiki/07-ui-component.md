# 07 — UI Component (`src/component.tsx`)

One self-contained React function component: **`<RagChatbot />`** (~320 lines + `styles.css`). It owns the entire chat UX: message state, streaming, error display, markdown rendering, keyboard and screen-reader support. SSE parsing lives next door in `src/sse.ts`.

## Props (from `RagChatbotProps` in `types.ts`)

| Prop | Type | Default | Purpose |
|------|------|---------|---------|
| `apiUrl` | `string` | `''` (same site) | Backend base URL; the component calls `${apiUrl}/api/chat`. Set it to `http://localhost:3000` for the standalone server. |
| `position` | `'bottom-right' \| 'bottom-left' \| 'top-right' \| 'top-left' \| 'full'` | `bottom-right` | CSS class `rag-chatbot--{position}` |
| `theme` | `'light' \| 'dark'` | `light` | CSS class `rag-chatbot--{theme}` |
| `title` | `string` | `AI Assistant` | Header text |
| `primaryColor` | `string` | `#007bff` | Set as CSS var `--primary-color` |
| `placeholder` | `string` | `Ask me anything...` | Input placeholder |
| `showAbout` | `boolean` | `true` | Show ⓘ About button in header |
| `buyMeACoffeeUrl` | `string` | `https://buymeacoffee.com/rkbart` | Support link in About panel (`''` hides it) |
| `githubUrl` | `string` | `https://github.com/rkbart/chatty-buddy` | Repo link in About panel (`''` hides it) |
| `about` | `string` | - | Custom About panel text |
| `className`, `style` | — | — | Escape hatches for host apps |
| `onMessage` | `(msg: Message) => void` | — | Fired with each *complete* assistant reply |
| `headers` | `Record<string, string>` | — | Extra headers on every request (e.g. `Authorization` for an authenticated backend) |
| `autoIngest` | `boolean` | `false` | `POST /api/documents/ingest` on mount. Off by default: a write request on every page load is unsafe, and indexing normally happens at build time or server startup. |
| `onError` | `(err: Error) => void` | — | Called on ingest or chat errors |

`headers`, `onError` and `onMessage` can be passed inline (`headers={{...}}`): the component keeps them in refs, so a new object on every render doesn't re-run effects.

## Internal state

| State | Meaning |
|-------|---------|
| `isOpen` | Widget toggle (floating 💬 button ↔ chat window) |
| `messages` | The conversation (`Message[]`), including the streaming assistant bubble |
| `input` | Controlled input value |
| `isLoading` | A request is in flight (shows typing dots, disables input) |
| `serverError` | Set when the chat request can't reach the server at all → banner "Can't reach the chat server at …/api/chat." Cleared on the next send. |
| `isIngesting` | True while the optional `autoIngest` request runs ("📚 Indexing...") |
| `showAboutPanel` | The ⓘ About panel is open |

There is **no connection check on mount** any more. The component used to call `GET /health` and disable chat until it answered, but a Next.js app has no `/health` route. Problems now surface when the user sends a message.

## Behaviors, effect by effect

1. **On mount, only if `autoIngest`** — `POST {apiUrl}/api/documents/ingest`; failures go to `console.error` and `onError`. Without `autoIngest`, mounting makes **no requests at all**.
2. **On `messages` change** — `messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })` (auto-scroll).
3. **On open** — focus the input.

## `handleSend()` — sending a message and consuming SSE

```ts
1. Guards: non-empty input, not already loading.
2. Optimistic UI: append user message, clear input, clear serverError, setIsLoading(true).
3. fetch(`${apiUrl}/api/chat`, { method:'POST', headers: {...headers, JSON},
                                 body: { messages: [...messages, userMessage] } })
4. !response.ok → read the JSON { error }. For 400 and 429 that text is shown to the user
   (e.g. "Too many messages. Try again in a minute."); other statuses show a generic message.
5. Append an EMPTY assistant message — this bubble is filled as tokens arrive.
6. Read response.body: decoder.decode(value, { stream: true }) → parser.push(text)
   → complete events → interpretChatEvent(ev):           # src/sse.ts
       { content } or { token }  → append to the bubble
       { fullReply }             → replace the bubble's text
       [DONE] or event: done     → stop reading, cancel the reader
       event: error / { error }  → throw (handled in step 8)
   At end of stream: flush the decoder and the parser (a final event without a blank line).
7. Call onMessage({ role:'assistant', content }) once, with the FULL text.
8. On error: onError(error); a network failure (TypeError) also sets the serverError banner.
   The error text replaces the empty placeholder bubble instead of adding a second one.
9. finally: setIsLoading(false)
```

Why a streaming bubble matters: the user sees tokens appear in real time — perceived latency drops from "seconds of nothing" to "instant typing".

Why the parser accepts two formats: the built-in servers send `data: {"content"}` … `data: [DONE]`, while the README documents `event: token` / `{"token"}` … `event: done` / `{"fullReply"}` for custom backends. Accepting both means any backend following either works.

## Keyboard and screen readers

- The toggle button has `aria-expanded` and `aria-controls` pointing at the window.
- The window is `role="dialog"` with `aria-labelledby` → the title. It is **not** `aria-modal`: there is no focus trap and the page stays usable behind it, so claiming modal would mislead screen readers.
- **Escape** inside the window closes it and returns focus to the toggle button.
- The message list is `aria-live="polite"`, so streamed answers are announced.
- Enter sends (`onKeyDown`, skipped during IME composition so Japanese/Chinese input isn't sent half-typed).

## Rendering details

- Assistant bubbles render through **`<Markdown>` (react-markdown)** → code blocks, lists, tables work. User bubbles are plain text (no injection surface).
- Empty conversation → welcome message ("👋 Hi! Ask me anything about your documents.").
- While loading with no assistant tokens yet → three-dot typing animation (`.rag-chatbot__typing`).
- Widget shell classes follow a BEM-ish convention: `rag-chatbot`, `rag-chatbot__toggle`, `rag-chatbot__window`, `rag-chatbot__header`, `rag-chatbot__messages`, `rag-chatbot__message--user/--assistant`, `rag-chatbot__input`, plus modifiers `--{position}` and `--{theme}`. Theming flows through one CSS variable: `style={{ '--primary-color': primaryColor }}`.
- Buttons carry `aria-label`s; input and send are disabled while a reply is loading.

## The browser entry (`src/browser.ts`)

```ts
import './styles.css';                 // side-effect import → emitted as browser.css
export { RagChatbot } from './component.tsx';
export type { Message, ChatOptions, RagChatbotProps } from './types.ts';
```

That's the whole file — and its whole job: guarantee the published browser bundle contains **only** React-facing code. Host apps import it as `@chatty-buddy/react` and styles as `@chatty-buddy/react/styles.css` (see the `exports` map in `packages/chatty-buddy/package.json`). The built JS does **not** inject the CSS; the host app must import `styles.css` once (in Next.js, in `app/layout.tsx`).

The build adds `"use client";` to the top of `browser.js`/`browser.cjs` (tsup `banner` option). The component uses hooks, so Next.js App Router needs that directive; with it, developers can render `<RagChatbot />` straight from a server component without writing their own wrapper.

