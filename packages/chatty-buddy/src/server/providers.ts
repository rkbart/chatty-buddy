import type { LLMProvider, RagChatbotConfig } from '../types.ts';
import { NvidiaProvider } from './services/llm/nvidia.ts';
import { OllamaProvider } from './services/llm/ollama.ts';
import { OpenAIProvider } from './services/llm/openai.ts';
import { AnthropicProvider } from './services/llm/anthropic.ts';
import { GoogleProvider } from './services/llm/google.ts';

/** RAG_API_KEY, else the provider's conventional variable (NVIDIA_API_KEY, OPENAI_API_KEY, ...). */
export function apiKeyFromEnv(provider: string): string | undefined {
  const env = globalThis.process?.env ?? {};
  return env.RAG_API_KEY || env[`${provider.toUpperCase()}_API_KEY`] || undefined;
}

export function createProvider(
  config: Pick<RagChatbotConfig, 'provider' | 'apiKey' | 'model' | 'embeddingModel'>
): LLMProvider | undefined {
  const { provider, model } = config;
  if (provider === 'ollama') {
    // OLLAMA_HOST is Ollama's own convention; it may omit the scheme (e.g. 127.0.0.1:11434)
    const host = globalThis.process?.env?.OLLAMA_HOST;
    const baseUrl = host ? (host.includes('://') ? host : `http://${host}`) : undefined;
    return new OllamaProvider({ model, embeddingModel: config.embeddingModel, baseUrl });
  }
  const apiKey = config.apiKey || apiKeyFromEnv(provider);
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
