import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rootDir = path.resolve(apiDir, '..');

config({ path: path.join(rootDir, '.env'), quiet: true });

const testUrl =
  process.env.TEST_DATABASE_URL ??
  'postgresql://situpay:situpay@localhost:54320/situpay_test?schema=public';
const env = { ...process.env, NODE_ENV: 'test', DATABASE_URL: testUrl };

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: apiDir,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

run('pnpm', ['exec', 'prisma', 'migrate', 'deploy']);
run('pnpm', ['exec', 'jest', '--config', 'jest.integration.config.cjs', '--runInBand']);
