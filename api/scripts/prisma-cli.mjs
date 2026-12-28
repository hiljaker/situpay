import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rootDir = path.resolve(apiDir, '..');

config({ path: path.join(rootDir, '.env'), quiet: true });

const args = process.argv.slice(2);
const result = spawnSync('pnpm', ['exec', 'prisma', ...args], {
  cwd: apiDir,
  env: process.env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
