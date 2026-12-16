import { existsSync } from 'fs';
import { writeFile } from 'fs/promises';
import { resolveConfig } from '../src/server/config.ts';
import { createProvider } from '../src/server/providers.ts';
import { buildIndex } from '../src/server/build-index.ts';

const HELP = `Usage: chatty-buddy index [options]

Reads your documents and writes chatty-buddy.index.json for createChatHandler().

Options:
  --documents <dir>       Documents folder (default: ./docs)
  --out <file>            Output file (default: ./chatty-buddy.index.json)
  --provider <id>         nvidia (default), openai or ollama
  --api-key <key>         Default: NVIDIA_API_KEY / OPENAI_API_KEY / RAG_API_KEY,
                          also read from .env.local and .env
  --embedding-model <id>  Override the provider's embedding model`;

const args = process.argv.slice(2);
if (args[0] !== 'index' || args.includes('--help') || args.includes('-h')) {
  console.log(HELP);
  process.exit(args[0] === 'index' || args.length === 0 || args.includes('--help') ? 0 : 1);
}

// Next.js projects keep keys in .env.local; load it the same way Next does (existing env wins).
for (const file of ['.env.local', '.env']) {
  if (existsSync(file)) process.loadEnvFile?.(file);
}

const outIndex = args.indexOf('--out');
const out = (outIndex !== -1 && args[outIndex + 1]) || 'chatty-buddy.index.json';
const config = resolveConfig(args.slice(1));
const provider = createProvider(config);
if (!provider) {
  console.error(`No API key for "${config.provider}". Set ${config.provider.toUpperCase()}_API_KEY (e.g. in .env.local) or pass --api-key.`);
  process.exit(1);
}

try {
  console.log(`Indexing ${config.documentsPath} with ${config.provider}...`);
  const index = await buildIndex({
    documentsPath: config.documentsPath,
    provider,
    embeddingModel: config.embeddingModel,
    chunkSize: config.chunkSize,
    chunkOverlap: config.chunkOverlap,
    onFile: (file, n) => console.log(`  ${file}: ${n} chunk(s)`),
  });
  await writeFile(out, JSON.stringify(index));
  console.log(`Wrote ${out} (${index.chunks.length} chunks)`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
