import type { LLMProvider } from '../types.ts';
import type { ChatIndex } from './build-index.ts';
import { InMemoryStore } from './services/stores/inmemory.ts';
import { createProvider } from './providers.ts';
import { sanitizeMessages, buildChatMessages, type MessageLimits } from './rag.ts';

export interface ChatHandlerOptions extends MessageLimits {
  /** The index written by `npx chatty-buddy index` (import the JSON file). */
  index: unknown;
  /** Provider id (default: RAG_PROVIDER env, else the provider the index was built with) or a provider instance. */
  provider?: string | LLMProvider;
  /** Default: RAG_API_KEY, else <PROVIDER>_API_KEY (e.g. NVIDIA_API_KEY). */
  apiKey?: string;
  /** Chat model. Default: RAG_MODEL env, else the provider's default. */
  model?: string;
  systemPrompt?: string;
  topK?: number;
  temperature?: number;
  maxTokens?: number;
  /** Origins allowed to call the handler from a browser. Default: same origin only. */
  allowedOrigins?: string[];
  /** Per-IP limit. Default: 20 requests per minute. `false` disables it. */
  rateLimit?: { requests: number; windowMs: number } | false;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function validateIndex(index: unknown): ChatIndex {
  const i = (index as { default?: unknown })?.default ?? index; // tolerate `import * as index`
  const candidate = i as ChatIndex;
  if (!candidate || typeof candidate !== 'object' || !Array.isArray(candidate.chunks) || !candidate.provider) {
    throw new Error('`index` is not a chatty-buddy index. Run `npx chatty-buddy index` and import the JSON it writes.');
  }
  return candidate;
}

/**
 * A chat endpoint as a standard `(Request) => Promise<Response>` function.
 * Use it directly as a Next.js App Router `POST` export, or from any fetch-style framework.
 */
export function createChatHandler(options: ChatHandlerOptions): (req: Request) => Promise<Response> {
  const index = validateIndex(options.index);
  const env = globalThis.process?.env ?? {};
  const providerId = typeof options.provider === 'string' ? options.provider : env.RAG_PROVIDER || index.provider;
  const limit = options.rateLimit === undefined ? { requests: 20, windowMs: 60_000 } : options.rateLimit;
  // shortcut: in-memory counts are per server instance; on serverless each instance limits separately. Use a shared store (e.g. Redis) if abuse gets past it.
  const hits = new Map<string, { count: number; reset: number }>();

  let provider: LLMProvider | undefined;
  let store: Promise<InMemoryStore> | undefined;
  const getStore = () =>
    (store ??= (async () => {
      const s = new InMemoryStore();
      await s.add({
        collection: 'documents',
        ids: index.chunks.map((c) => c.id),
        embeddings: index.chunks.map((c) => c.embedding),
        documents: index.chunks.map((c) => c.text),
        metadatas: index.chunks.map((c) => ({ filename: c.filename })),
      });
      return s;
    })());

  return async function POST(req: Request): Promise<Response> {
    // Same-origin by default: browsers always send Origin on cross-site POSTs.
    const origin = req.headers.get('origin');
    if (origin) {
      const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
      const allowed = options.allowedOrigins
        ? options.allowedOrigins.includes(origin)
        : (() => {
            try {
              return new URL(origin).host === host;
            } catch {
              return false;
            }
          })();
      if (!allowed) return json(403, { error: 'Origin not allowed' });
    }

    if (limit) {
      // Hosts like Vercel and Netlify set X-Forwarded-For themselves; behind no proxy a client can spoof it.
      const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown';
      const now = Date.now();
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
      const entry = hits.get(ip);
      if (!entry || entry.reset < now) hits.set(ip, { count: 1, reset: now + limit.windowMs });
      else if (++entry.count > limit.requests) {
        return new Response(JSON.stringify({ error: 'Too many messages. Try again in a minute.' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': String(Math.ceil((entry.reset - now) / 1000)) },
        });
      }
    }

    let body: { messages?: unknown };
    try {
      body = await req.json();
    } catch {
      return json(400, { error: 'Invalid JSON body' });
    }
    const messages = sanitizeMessages(body?.messages, options);
    if (typeof messages === 'string') return json(400, { error: messages });

    provider ??=
      typeof options.provider === 'object'
        ? options.provider
        : createProvider({
            provider: providerId,
            apiKey: options.apiKey,
            model: options.model || env.RAG_MODEL,
            embeddingModel: index.embeddingModel,
          });
    if (!provider) {
      console.error(`chatty-buddy: no API key for "${providerId}". Set ${providerId.toUpperCase()}_API_KEY or RAG_API_KEY.`);
      return json(500, { error: 'Chat is not configured on the server' });
    }
    if (provider.id !== index.provider) {
      console.error(`chatty-buddy: index was built with "${index.provider}" but the handler uses "${provider.id}". Re-run \`npx chatty-buddy index\`.`);
      return json(500, { error: 'Chat is not configured on the server' });
    }

    let chatMessages;
    try {
      chatMessages = await buildChatMessages(provider, await getStore(), messages, options);
    } catch (error) {
      console.error('chatty-buddy:', error);
      return json(500, { error: 'Chat failed' });
    }

    const encoder = new TextEncoder();
    const llm = provider;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (frame: string) => controller.enqueue(encoder.encode(frame));
        try {
          for await (const chunk of llm.chat(chatMessages, {
            temperature: options.temperature,
            maxTokens: options.maxTokens,
          })) {
            send(`data: ${JSON.stringify({ content: chunk })}\n\n`);
          }
          send('data: [DONE]\n\n');
        } catch (error) {
          console.error('chatty-buddy: model error:', error);
          send(`event: error\ndata: ${JSON.stringify({ error: 'The model failed to respond' })}\n\n`);
        }
        controller.close();
      },
    });
    return new Response(stream, {
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' },
    });
  };
}
