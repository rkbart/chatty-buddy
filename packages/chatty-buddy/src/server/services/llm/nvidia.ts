import type { LLMProvider, Message, ChatOptions, ModelInfo } from '../../../types.ts';
import { readSSEData, tryJSON, errorDetail } from './stream.ts';

const NVIDIA_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';
const NVIDIA_EMBED_ENDPOINT = 'https://integrate.api.nvidia.com/v1/embeddings';

export class NvidiaProvider implements LLMProvider {
  id = 'nvidia';
  name = 'NVIDIA/Nemotron';
  // NVIDIA retires models often (the Llama 3.x defaults ended in 2026); check build.nvidia.com when changing these.
  models: ModelInfo[] = [
    {
      id: 'nvidia/nemotron-3.5-bolt-e4b',
      name: 'Nemotron 3.5 Bolt',
      maxTokens: 4096,
      supportsStreaming: true,
      supportsEmbeddings: true,
    },
    {
      id: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      name: 'Nemotron 3.5 Lightning 30B (reasoning)',
      maxTokens: 4096,
      supportsStreaming: true,
      supportsEmbeddings: true,
    },
  ];
  requiresApiKey = true;
  isLocal = false;

  private apiKey: string;
  private model: string;
  private embeddingModel: string;

  constructor(config: { apiKey: string; model?: string; embeddingModel?: string }) {
    this.apiKey = config.apiKey;
    this.model = config.model || 'nvidia/nemotron-3.5-bolt-e4b';
    this.embeddingModel = config.embeddingModel || 'nvidia/nemotron-3.5-embed-1b';
  }

  async embed(texts: string[]): Promise<number[][]> {
    const response = await fetch(NVIDIA_EMBED_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.embeddingModel,
        input: texts,
        input_type: 'query',
      }),
    });

    if (!response.ok) {
      throw new Error(`NVIDIA embedding error: ${response.status} ${await errorDetail(response)}`);
    }

    const data = await response.json();
    return data.data.map((item: { embedding: number[] }) => item.embedding);
  }

  async *chat(messages: Message[], options: ChatOptions): AsyncGenerator<string> {
    const response = await fetch(NVIDIA_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.model,
        messages,
        temperature: options.temperature ?? 0.7,
        max_tokens: options.maxTokens ?? 1024,
        stream: true,
      }),
    });

    if (!response.ok) {
      throw new Error(`NVIDIA API error: ${response.status} ${await errorDetail(response)}`);
    }

    for await (const data of readSSEData(response)) {
      if (data === '[DONE]') return;
      const content = tryJSON(data)?.choices?.[0]?.delta?.content;
      if (content) yield content;
    }
  }
}
