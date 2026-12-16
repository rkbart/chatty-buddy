import { readdir, readFile } from 'fs/promises';
import { join, relative } from 'path';
import type { LLMProvider } from '../types.ts';
import { parseDocument, isSupportedFile } from '../utils/parsers.ts';
import { chunkText } from '../utils/chunker.ts';

export interface ChatIndexChunk {
  id: string;
  filename: string;
  text: string;
  embedding: number[];
}

/** The file `chatty-buddy index` writes and `createChatHandler({ index })` reads. */
export interface ChatIndex {
  version: number;
  provider: string;
  embeddingModel?: string;
  createdAt: string;
  chunks: ChatIndexChunk[];
}

export interface BuildIndexOptions {
  documentsPath: string;
  provider: LLMProvider;
  embeddingModel?: string;
  chunkSize?: number;
  chunkOverlap?: number;
  onFile?: (filename: string, chunks: number) => void;
}

const EMBED_BATCH = 32;

async function listFiles(dir: string, root = dir): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(full, root)));
    else if (isSupportedFile(entry.name)) files.push(relative(root, full).split('\\').join('/'));
  }
  return files.sort();
}

export async function buildIndex(opts: BuildIndexOptions): Promise<ChatIndex> {
  const { provider } = opts;
  if (!provider.embed) {
    throw new Error(
      `Provider "${provider.id}" can't create embeddings, so it can't index documents. Use nvidia, openai or ollama.`
    );
  }
  const files = await listFiles(opts.documentsPath);
  if (files.length === 0) {
    throw new Error(`No supported documents (pdf, docx, md, txt, html, csv) found in ${opts.documentsPath}`);
  }

  const chunks: ChatIndexChunk[] = [];
  for (const filename of files) {
    const parsed = await parseDocument(await readFile(join(opts.documentsPath, filename)), filename);
    const pieces = chunkText(parsed.content, filename, opts.chunkSize || 500, opts.chunkOverlap || 50).filter(
      (c) => c.content.trim()
    );
    for (let i = 0; i < pieces.length; i += EMBED_BATCH) {
      const batch = pieces.slice(i, i + EMBED_BATCH);
      const embeddings = await provider.embed(batch.map((c) => c.content));
      batch.forEach((c, j) =>
        chunks.push({
          id: c.id,
          filename,
          text: c.content,
          // 6 decimals keeps retrieval identical in practice and roughly halves the file size
          embedding: embeddings[j]!.map((x) => Math.round(x * 1e6) / 1e6),
        })
      );
    }
    opts.onFile?.(filename, pieces.length);
  }

  return {
    version: 1,
    provider: provider.id,
    embeddingModel: opts.embeddingModel,
    createdAt: new Date().toISOString(),
    chunks,
  };
}
