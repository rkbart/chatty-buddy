import { Router, type Request, type Response } from 'express';
import type { RagChatbotConfig, Message, VectorStore } from '../../types.ts';
import { registry } from '../services/llm/registry.ts';
import { vectorRegistry } from '../services/stores/registry.ts';
import { registerBuiltins } from '../register.ts';

export function createChatRouter(config: RagChatbotConfig): Router {
  registerBuiltins(config);
  const router = Router();

  // One store per router: opening a new SQLite connection per message leaks handles.
  let storePromise: Promise<VectorStore> | null = null;
  const getStore = () =>
    (storePromise ??= (async () => {
      const store = vectorRegistry.create(config.vectorStore || 'sqlite', config.vectorStoreConfig || {});
      await store.init({ collection: 'documents' });
      return store;
    })().catch((error) => {
      storePromise = null; // allow retry after a failed init
      throw error;
    }));

  router.post('/chat', async (req: Request, res: Response) => {
    try {
      const { messages } = req.body as { messages: Message[] };

      if (!messages || !Array.isArray(messages)) {
        return res.status(400).json({ error: 'Messages array is required' });
      }

      // Get LLM provider
      const provider = registry.get(config.provider);
      if (!provider) {
        return res.status(400).json({
          error: `Provider "${config.provider}" is not configured. Set an API key for it (not needed for ollama) or register a custom provider.`,
        });
      }

      const store = await getStore();

      // Query for relevant context
      const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user');
      if (!lastUserMessage) {
        return res.status(400).json({ error: 'No user message found' });
      }

      let contextText = '';

      // Only do RAG if we have embeddings
      if (provider.embed) {
        try {
          const queryEmbedding = (await provider.embed([lastUserMessage.content]))[0]!;
          const results = await store.query({
            collection: 'documents',
            embedding: queryEmbedding,
            topK: config.topK || 5,
          });

          if (results.length > 0) {
            contextText = results.map((r) => r.document).join('\n\n');
          }
        } catch (error) {
          console.error('RAG query error:', error);
          // Continue without context
        }
      }

      // Build system prompt with context
      const defaultPrompt = `You are a helpful assistant. Use the CONTEXT below to answer the question. If the context is empty, say No documents available.`;

      const systemPrompt = config.systemPrompt || defaultPrompt;
      const systemMessage: Message = {
        role: 'system',
        content: contextText
          ? `${systemPrompt}\n\nCONTEXT:\n${contextText}`
          : `${systemPrompt}\n\nCONTEXT:\nNo documents provided.`,
      };

      // Stream response
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');

      const chatMessages = [systemMessage, ...messages];

      for await (const chunk of provider.chat(chatMessages, {
        temperature: config.temperature,
        maxTokens: config.maxTokens,
      })) {
        res.write(`data: ${JSON.stringify({ content: chunk })}\n\n`);
      }

      res.write('data: [DONE]\n\n');
      res.end();
    } catch (error) {
      console.error('Chat error:', error);
      if (!res.headersSent) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        res.status(500).json({ error: 'Internal server error', details: errorMessage });
      }
    }
  });

  return router;
}
