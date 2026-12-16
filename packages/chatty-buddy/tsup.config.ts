import { defineConfig } from 'tsup';

export default defineConfig([
  // Browser entry (React component)
  {
    entry: ['src/browser.ts'],
    format: ['esm', 'cjs'],
    dts: true,
    outDir: 'dist',
    external: ['react', 'react-dom', 'react-markdown'],
    clean: true,
    sourcemap: false,
    css: false,
    // Next.js App Router needs this to treat the hook-based component as a client component
    banner: { js: '"use client";' },
  },
  // Server entry (full exports including server)
  {
    entry: ['src/index.ts'],
    format: ['esm', 'cjs'],
    dts: true,
    outDir: 'dist',
    outExtension: ({ format }) => ({ js: format === 'cjs' ? '.server.cjs' : '.server.js' }),
    external: [
      'react',
      'react-dom',
      'react-markdown',
      'express',
      'cors',
      'better-sqlite3',
      'mammoth',
      'pdf-parse',
      'chromadb',
    ],
    sourcemap: false,
    splitting: false,
    css: false,
  },
  // Next.js / fetch-style handler entry: must not pull in express, sqlite or react
  {
    entry: ['src/next.ts'],
    format: ['esm', 'cjs'],
    dts: true,
    outDir: 'dist',
    platform: 'node',
    target: 'node18',
    sourcemap: false,
    splitting: false,
  },
  // `chatty-buddy index` CLI
  {
    entry: { cli: 'bin/cli.ts' },
    format: ['esm'],
    dts: false,
    outDir: 'dist',
    platform: 'node',
    target: 'node18',
    external: ['mammoth', 'pdf-parse'],
    sourcemap: false,
    splitting: false,
    banner: { js: '#!/usr/bin/env node' },
  },
  // CLI server entry (bundled, with runtime deps as external)
  {
    entry: ['bin/server.ts'],
    format: ['esm'],
    dts: false,
    outDir: 'dist',
    outExtension: () => ({ js: '.cli.js' }),
    platform: 'node',
    target: 'node18',
    external: [
      'better-sqlite3',
      'express',
      'cors',
      'mammoth',
      'pdf-parse',
      'chromadb',
    ],
    sourcemap: false,
    splitting: false,
    banner: {
      js: '#!/usr/bin/env node',
    },
    css: false,
  },
]);
