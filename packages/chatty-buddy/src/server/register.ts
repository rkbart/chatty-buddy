import type { RagChatbotConfig } from '../types.ts';
import { registry } from './services/llm/registry.ts';
import { vectorRegistry } from './services/stores/registry.ts';
import { SQLiteStore } from './services/stores/sqlite.ts';
import { InMemoryStore } from './services/stores/inmemory.ts';
import { ChromaDBStore } from './services/stores/chromadb.ts';
import { createProvider } from './providers.ts';

/**
 * Register the configured built-in provider and the built-in vector stores.
 * Idempotent: anything already registered (including custom ones) is left alone.
 */
export function registerBuiltins(config: RagChatbotConfig): void {
  if (!registry.has(config.provider)) {
    const provider = createProvider(config);
    if (provider) registry.register(provider);
  }
  if (!vectorRegistry.has('sqlite')) {
    vectorRegistry.register({ id: 'sqlite', name: 'SQLite', create: (cfg) => new SQLiteStore(cfg) });
  }
  if (!vectorRegistry.has('inmemory')) {
    vectorRegistry.register({ id: 'inmemory', name: 'In-Memory', create: () => new InMemoryStore() });
  }
  // ChromaDBStore imports the optional `chromadb` package lazily in init(), so registering it is free.
  if (!vectorRegistry.has('chromadb')) {
    vectorRegistry.register({ id: 'chromadb', name: 'ChromaDB', create: (cfg) => new ChromaDBStore(cfg) });
  }
}
