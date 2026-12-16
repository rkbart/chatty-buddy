import type { LLMProvider, RagChatbotConfig } from '../types.ts';
import { registry } from './services/llm/registry.ts';
import { vectorRegistry } from './services/stores/registry.ts';
import { NvidiaProvider } from './services/llm/nvidia.ts';
import { OllamaProvider } from './services/llm/ollama.ts';
import { OpenAIProvider } from './services/llm/openai.ts';
import { AnthropicProvider } from './services/llm/anthropic.ts';
import { GoogleProvider } from './services/llm/google.ts';
import { SQLiteStore } from './services/stores/sqlite.ts';
import { InMemoryStore } from './services/stores/inmemory.ts';
import { ChromaDBStore } from './services/stores/chromadb.ts';

function createProvider(config: RagChatbotConfig): LLMProvider | undefined {
  const { provider, apiKey, model } = config;
  if (provider === 'ollama') return new OllamaProvider({ model });
  if (!apiKey) return undefined;
  switch (provider) {
    case 'nvidia':
      return new NvidiaProvider({ apiKey, model, embeddingModel: config.embeddingModel });
    case 'openai':
      return new OpenAIProvider({ apiKey, model });
    case 'anthropic':
      return new AnthropicProvider({ apiKey, model });
    case 'google':
      return new GoogleProvider({ apiKey, model });
  }
  return undefined;
}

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
