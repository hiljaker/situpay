#!/usr/bin/env node
/**
 * Mengukur ukuran bundle client hasil `pnpm --filter @situpay/web build`.
 * Output JSON: ukuran shared root chunks (gzip/raw), total seluruh chunk JS, dan chunk terbesar.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const webDir = path.resolve(process.cwd(), 'web');
const nextDir = path.join(webDir, '.next');
const manifestPath = path.join(nextDir, 'build-manifest.json');
if (!existsSync(manifestPath)) {
  console.error('Jalankan "pnpm --filter @situpay/web build" terlebih dahulu.');
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const chunksDir = path.join(nextDir, 'static', 'chunks');

function collectJsFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(full);
    }
  }
  return files;
}

function sizeOf(relativeFiles) {
  let raw = 0;
  let gzip = 0;
  for (const file of relativeFiles) {
    const full = path.join(nextDir, file);
    if (!existsSync(full)) continue;
    const buffer = readFileSync(full);
    raw += buffer.length;
    gzip += gzipSync(buffer, { level: 9 }).length;
  }
  return { rawBytes: raw, gzipBytes: gzip };
}

const rootFiles = [...(manifest.rootMainFiles ?? []), ...(manifest.polyfillFiles ?? [])];
const rootSize = sizeOf(rootFiles);
const allFiles = collectJsFiles(chunksDir);
const allSize = sizeOf(
  allFiles.map((file) => path.relative(nextDir, file).split(path.sep).join('/')),
);
const largest = allFiles
  .map((file) => {
    const buffer = readFileSync(file);
    return {
      file: path.relative(nextDir, file).split(path.sep).join('/'),
      rawBytes: buffer.length,
      gzipBytes: gzipSync(buffer, { level: 9 }).length,
    };
  })
  .sort((a, b) => b.gzipBytes - a.gzipBytes)[0];

const report = {
  timestamp: new Date().toISOString(),
  rootMainChunks: {
    count: rootFiles.length,
    ...rootSize,
    rawKb: Number((rootSize.rawBytes / 1024).toFixed(1)),
    gzipKb: Number((rootSize.gzipBytes / 1024).toFixed(1)),
  },
  allClientJsChunks: {
    count: allFiles.length,
    ...allSize,
    rawKb: Number((allSize.rawBytes / 1024).toFixed(1)),
    gzipKb: Number((allSize.gzipBytes / 1024).toFixed(1)),
  },
  largestChunk: largest
    ? {
        ...largest,
        rawKb: Number((largest.rawBytes / 1024).toFixed(1)),
        gzipKb: Number((largest.gzipBytes / 1024).toFixed(1)),
      }
    : null,
};
console.log(JSON.stringify(report, null, 2));
