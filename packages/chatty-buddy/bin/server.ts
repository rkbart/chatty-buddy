import { startEmbeddedServer } from '../src/server/index.ts';
import { resolveConfig } from '../src/server/config.ts';

// Resolve configuration from args, env, file, and defaults
// (startEmbeddedServer registers the built-in providers and stores)
const config = resolveConfig(process.argv.slice(2));

// Start server
console.log('🚀 Starting Chatty-Buddy server...');
console.log(`   Provider: ${config.provider}`);
console.log(`   Model: ${config.model}`);
console.log(`   Vector Store: ${config.vectorStore}`);
console.log(`   Documents: ${config.documentsPath}`);
console.log(`   Database: ${config.dataDir}`);

const server = await startEmbeddedServer(config);

console.log(`✅ Server running on http://localhost:${server.port}`);
console.log('   Press Ctrl+C to stop');

// Handle shutdown
const shutdown = async () => {
  console.log('\n🛑 Shutting down...');
  await server.close();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// Ignore SIGHUP (sent when terminal closes) — keep running in background
process.on('SIGHUP', () => {});
