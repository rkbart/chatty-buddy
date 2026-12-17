import type { LLMProvider, Message, ChatOptions, ModelInfo } from '../../../types.ts';
import { readSSEData, tryJSON, errorDetail } from './stream.ts';

const ANTHROPIC_ENDPOINT = 'https://api.anthropic.com/v1/messages';

export class AnthropicProvider implements LLMProvider {
  id = 'anthropic';
  name = 'Anthropic';
  models: ModelInfo[] = [
    { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', maxTokens: 1000000, supportsStreaming: true, supportsEmbeddings: false },
    { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', maxTokens: 1000000, supportsStreaming: true, supportsEmbeddings: false },
    { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', maxTokens: 1000000, supportsStreaming: true, supportsEmbeddings: false },
  ];
  requiresApiKey = true;
  isLocal = false;

  private apiKey: string;
  private model: string;

  constructor(config: { apiKey: string; model?: string }) {
    this.apiKey = config.apiKey;
    this.model = config.model || 'claude-opus-5-5';
  }

  async *chat(messages: Message[], options: ChatOptions): AsyncGenerator<string> {
    // Extract system message
    const systemMessage = messages.find((m) => m.role === 'system');
    const otherMessages = messages.filter((m) => m.role !== 'system');

    const response = await fetch(ANTHROPIC_ENDPOINT, {
      method: 'POST',
      headers: {
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.model,
        // Current models always think before answering, and thinking counts toward max_tokens.
        max_tokens: options.maxTokens ?? 16000,
        // No temperature: current Claude models reject sampling parameters with a 400.
        system: systemMessage?.content,
        messages: otherMessages,
        stream: true,
      }),
    });

    if (!response.ok) {
      throw new Error(`Anthropic API error: ${response.status} ${await errorDetail(response)}`);
    }

    for await (const data of readSSEData(response)) {
      const parsed = tryJSON(data);
      if (parsed?.type === 'content_block_delta' && parsed.delta?.text) yield parsed.delta.text;
    }
  }
}
