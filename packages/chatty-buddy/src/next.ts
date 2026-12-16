// Server-only entry: no Express, SQLite or React. Works in Next.js route handlers
// and any framework that takes a (Request) => Response function.
export { createChatHandler } from './server/handler.ts';
export type { ChatHandlerOptions } from './server/handler.ts';
export type { ChatIndex, ChatIndexChunk } from './server/build-index.ts';
export type { LLMProvider, Message, ChatOptions } from './types.ts';
