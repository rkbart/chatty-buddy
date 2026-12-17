import type { LLMProvider, Message, ChatOptions, ModelInfo } from '../../../types.ts';
import { readLines, tryJSON, errorDetail } from './stream.ts';

const OLLAMA_BASE = 'http://localhost:11434';

export class OllamaProvider implements LLMProvider {
  id = 'ollama';
  name = 'Ollama (Local)';
  models: ModelInfo[] = [
    {
      id: 'llama3.1',
      name: 'Llama 3.1',
      maxTokens: 4096,
      supportsStreaming: true,
      supportsEmbeddings: true,
    },
    {
      id: 'mistral',
      name: 'Mistral',
      maxTokens: 4096,
      supportsStreaming: true,
      supportsEmbeddings: true,
    },
    {
      id: 'codellama',
      name: 'Code Llama',
      maxTokens: 4096,
      supportsStreaming: true,
      supportsEmbeddings: true,
    },
    {
      id: 'phi3',
      name: 'Phi-3',
      maxTokens: 4096,
      supportsStreaming: true,
      supportsEmbeddings: true,
    },
  ];
  requiresApiKey = false;
  isLocal = true;

  private model: string;
  private baseUrl: string;
  private embeddingModel: string;

  constructor(config: { model?: string; baseUrl?: string; embeddingModel?: string }) {
    this.model = config.model || 'llama3.1';
    this.embeddingModel = config.embeddingModel || 'nomic-embed-text';
    this.baseUrl = config.baseUrl || OLLAMA_BASE;
  }

  async *chat(messages: Message[], options: ChatOptions): AsyncGenerator<string> {
    const response = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        messages,
        stream: true,
        options: {
          temperature: options.temperature ?? 0.7,
          num_predict: options.maxTokens ?? 1024,
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Ollama API error: ${response.status} ${await errorDetail(response)}`);
    }

    for await (const line of readLines(response)) {
      const content = tryJSON(line)?.message?.content;
      if (content) yield content;
    }
  }

  async embed(texts: string[]): Promise<number[][]> {
    const embeddings: number[][] = [];

    for (const text of texts) {
      const response = await fetch(`${this.baseUrl}/api/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.embeddingModel,
          prompt: text,
        }),
      });

      if (!response.ok) {
        throw new Error(`Ollama embedding error: ${response.status} ${await errorDetail(response)}`);
      }

      const data = await response.json();
      embeddings.push(data.embedding);
    }

    return embeddings;
  }
}
