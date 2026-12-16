import { Router, type Request, type Response } from 'express';
import type { RagChatbotConfig, VectorStore } from '../../types.ts';
import { registry } from '../services/llm/registry.ts';
import { vectorRegistry } from '../services/stores/registry.ts';
import { registerBuiltins } from '../register.ts';
import { sanitizeMessages, buildChatMessages } from '../rag.ts';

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
      const messages = sanitizeMessages(req.body?.messages);
      if (typeof messages === 'string') return res.status(400).json({ error: messages });

      const provider = registry.get(config.provider);
      if (!provider) {
        return res.status(400).json({
          error: `Provider "${config.provider}" is not configured. Set an API key for it (not needed for ollama) or register a custom provider.`,
        });
      }

      const chatMessages = await buildChatMessages(provider, await getStore(), messages, config);

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');

      try {
        for await (const chunk of provider.chat(chatMessages, {
          temperature: config.temperature,
          maxTokens: config.maxTokens,
        })) {
          res.write(`data: ${JSON.stringify({ content: chunk })}\n\n`);
        }
        res.write('data: [DONE]\n\n');
      } catch (error) {
        console.error('Chat stream error:', error);
        res.write(`event: error\ndata: ${JSON.stringify({ error: 'The model failed to respond' })}\n\n`);
      }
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
