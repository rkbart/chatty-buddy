import type { LLMProvider, Message, VectorStore } from '../types.ts';

export const DEFAULT_SYSTEM_PROMPT =
  'You are a helpful assistant. Answer using the CONTEXT below. If the answer is not in the context, say you do not know.';

export interface MessageLimits {
  maxMessages?: number;
  maxMessageLength?: number;
}

/**
 * Validate chat history from the client. Only user/assistant turns are accepted:
 * a client-supplied `system` message would let anyone override the system prompt.
 * Returns the cleaned messages, or an error string.
 */
export function sanitizeMessages(input: unknown, limits: MessageLimits = {}): Message[] | string {
  const { maxMessages = 20, maxMessageLength = 4000 } = limits;
  if (!Array.isArray(input) || input.length === 0) return 'Messages array is required';
  const messages: Message[] = [];
  for (const m of input.slice(-maxMessages)) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') {
      return 'Each message needs role "user" or "assistant" and string content';
    }
    if (m.content.length > maxMessageLength) return `Message too long (max ${maxMessageLength} characters)`;
    messages.push({ role: m.role, content: m.content });
  }
  if (messages[messages.length - 1]!.role !== 'user') return 'The last message must be from the user';
  return messages;
}

/** Retrieve context for the last user message and prepend the system prompt. */
export async function buildChatMessages(
  provider: LLMProvider,
  store: VectorStore,
  messages: Message[],
  opts: { topK?: number; systemPrompt?: string } = {}
): Promise<Message[]> {
  const query = messages[messages.length - 1]!.content;
  let context = '';
  if (provider.embed) {
    try {
      const embedding = (await provider.embed([query]))[0]!;
      const results = await store.query({ collection: 'documents', embedding, topK: opts.topK || 5 });
      context = results.map((r) => r.document).join('\n\n');
    } catch (error) {
      console.error('RAG query error:', error); // answer without context rather than fail the chat
    }
  }
  const system: Message = {
    role: 'system',
    content: `${opts.systemPrompt || DEFAULT_SYSTEM_PROMPT}\n\nCONTEXT:\n${context || 'No documents provided.'}`,
  };
  return [system, ...messages];
}
