#!/usr/bin/env node
/**
 * Satu perintah untuk menjalankan seluruh aplikasi Situpay:
 * Docker (PostgreSQL + S3Mock) → migrasi → seed (jika kosong) → API + worker + web.
 *
 * Pemakaian:
 *   pnpm dev                      # env local (default): .env + .env.local
 *   pnpm dev --env local          # sama seperti di atas
 *   pnpm dev --env staging        # baca .env.staging (+ .env.staging.local)
 *   pnpm dev --env-file .env.foo  # file env tertentu
 *   pnpm dev --list-envs          # daftar profil env yang tersedia
 *
 * Opsi:
 *   --no-docker     jangan jalankan `docker compose up`
 *   --no-migrate    lewati `prisma migrate deploy`
 *   --migrate       paksa migrasi (default: aktif hanya untuk env local)
 *   --no-seed       lewati seed demo
 *   --seed          paksa seed demo (default: aktif hanya untuk env local)
 *   --stop-docker   hentikan container compose saat aplikasi dihentikan
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WIN = process.platform === 'win32';
const COLORS = {
  run: '\u001b[36m',
  api: '\u001b[32m',
  worker: '\u001b[35m',
  web: '\u001b[33m',
  reset: '\u001b[0m',
};
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;

function log(tag, message) {
  const color = useColor ? (COLORS[tag] ?? '') : '';
  const reset = useColor ? COLORS.reset : '';
  process.stdout.write(`${color}[${tag}]${reset} ${message}\n`);
}

function fail(message) {
  process.stderr.write(`[run] ${message}\n`);
  process.exit(1);
}

function printHelp() {
  const text = readFileSync(new URL(import.meta.url), 'utf8');
  const match = /\/\*\*([\s\S]*?)\*\//.exec(text);
  process.stdout.write(
    `${match ? match[1].replace(/^\s*\* ?/gm, '').trim() : 'Situpay app runner'}\n`,
  );
}

function parseArgs(argv) {
  const options = {
    env: process.env.APP_ENV ?? 'local',
    envFile: null,
    noDocker: false,
    noMigrate: false,
    noSeed: false,
    migrate: null,
    seed: null,
    stopDocker: false,
    listEnvs: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '--env') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) fail('--env butuh nama environment (mis. --env local)');
      options.env = value;
      i += 1;
    } else if (arg.startsWith('--env=')) {
      options.env = arg.slice('--env='.length);
    } else if (arg === '--env-file') {
      const value = argv[i + 1];
      if (!value) fail('--env-file butuh path file');
      options.envFile = value;
      i += 1;
    } else if (arg.startsWith('--env-file=')) {
      options.envFile = arg.slice('--env-file='.length);
    } else if (arg === '--no-docker') {
      options.noDocker = true;
    } else if (arg === '--no-migrate') {
      options.noMigrate = true;
    } else if (arg === '--migrate') {
      options.migrate = true;
    } else if (arg === '--no-seed') {
      options.noSeed = true;
    } else if (arg === '--seed') {
      options.seed = true;
    } else if (arg === '--stop-docker') {
      options.stopDocker = true;
    } else if (arg === '--list-envs') {
      options.listEnvs = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else {
      fail(`argumen tidak dikenal: ${arg} (lihat --help)`);
    }
  }
  return options;
}

function listEnvProfiles() {
  const entries = readdirSync(ROOT_DIR)
    .filter((name) => /^\.env(\..+)?$/.test(name))
    .filter((name) => name !== '.env.example')
    .filter((name) => !name.endsWith('.local'))
    .sort();
  const profiles = [];
  if (entries.includes('.env')) profiles.push('local');
  for (const name of entries) {
    if (name === '.env') continue;
    profiles.push(name.slice('.env.'.length));
  }
  return { profiles: [...new Set(profiles)], files: entries };
}

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) return {};
  try {
    return parseEnv(readFileSync(filePath, 'utf8'));
  } catch (error) {
    fail(
      `gagal membaca ${path.relative(ROOT_DIR, filePath)}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function resolveEnv(options) {
  const files = [];
  if (options.envFile) {
    const explicit = path.resolve(ROOT_DIR, options.envFile);
    if (!existsSync(explicit)) fail(`file env tidak ditemukan: ${options.envFile}`);
    files.push(explicit);
  } else if (options.env === 'local') {
    for (const name of ['.env', '.env.local']) {
      const file = path.join(ROOT_DIR, name);
      if (existsSync(file)) files.push(file);
    }
    if (files.length === 0) {
      fail('File .env tidak ditemukan. Salin dulu: cp .env.example .env');
    }
  } else {
    const base = path.join(ROOT_DIR, `.env.${options.env}`);
    const override = path.join(ROOT_DIR, `.env.${options.env}.local`);
    if (!existsSync(base) && !existsSync(override)) {
      const available = listEnvProfiles().profiles;
      fail(
        `Profil env "${options.env}" tidak ditemukan (.env.${options.env}). Tersedia: ${available.join(', ') || 'tidak ada'}. Buat file .env.${options.env} atau pakai --env-file.`,
      );
    }
    if (existsSync(base)) files.push(base);
    if (existsSync(override)) files.push(override);
  }

  const merged = { ...process.env };
  for (const file of files) {
    // Nilai dari file menimpa process.env shell? Shell tetap prioritas utama.
    const parsed = loadEnvFile(file);
    for (const [key, value] of Object.entries(parsed)) {
      if (process.env[key] === undefined) {
        merged[key] = value;
      }
    }
  }
  if (process.env !== undefined) {
    // process.env sudah ada di merged awal; pastikan nilai shell tetap menang.
    Object.assign(merged, process.env);
  }

  const isLocal = options.env === 'local' && !options.envFile;
  merged.APP_ENV = options.env;
  if (!merged.NODE_ENV) {
    merged.NODE_ENV =
      options.env === 'production' ? 'production' : options.env === 'test' ? 'test' : 'development';
  }
  if (isLocal) {
    merged.PORT ??= '8080';
    merged.WEB_PORT ??= '3000';
    merged.WEB_URL ??= `http://localhost:${merged.WEB_PORT}`;
    merged.NEXT_PUBLIC_API_URL ??= `http://localhost:${merged.PORT}`;
    merged.WEB_ORIGINS ??= merged.WEB_URL;
  }
  merged.PORT ??= '8080';
  merged.WEB_PORT ??= '3000';
  merged.WEB_URL ??= `http://localhost:${merged.WEB_PORT}`;
  merged.NEXT_PUBLIC_API_URL ??= `http://localhost:${merged.PORT}`;
  return { merged, files, isLocal };
}

function redactUrl(raw) {
  if (!raw) return '(tidak diset)';
  try {
    const url = new URL(raw);
    return `${url.protocol}//${url.hostname}${url.port ? `:${url.port}` : ''}${url.pathname}`;
  } catch {
    return '(tidak valid)';
  }
}

function runStep(label, command, args, env, options = {}) {
  log('run', `${label}…`);
  const result = spawnSync(command, args, {
    cwd: ROOT_DIR,
    env,
    stdio: options.inherit === false ? 'pipe' : 'inherit',
    encoding: 'utf8',
    shell: IS_WIN,
  });
  if (result.error) {
    return { ok: false, message: result.error.message };
  }
  if (result.status !== 0) {
    return {
      ok: false,
      message: (result.stderr || result.stdout || '')
        .trim()
        .split('\n')
        .slice(-3)
        .join(' ')
        .slice(0, 500),
    };
  }
  return { ok: true, message: '' };
}

function waitForHttp(url, timeoutMs, shouldAbort) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const attempt = async () => {
      if (shouldAbort()) {
        resolve(false);
        return;
      }
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1500);
        const response = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (response.status < 500) {
          resolve(true);
          return;
        }
      } catch {
        // belum siap
      }
      if (Date.now() >= deadline) {
        resolve(false);
        return;
      }
      setTimeout(() => void attempt(), 500);
    };
    void attempt();
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (options.listEnvs) {
    const { profiles, files } = listEnvProfiles();
    console.log(`Profil env tersedia (file di root repo): ${files.join(', ') || 'tidak ada'}`);
    for (const profile of profiles) {
      const label =
        profile === 'local'
          ? 'local (.env + .env.local)'
          : `.env.${profile} (+ .env.${profile}.local)`;
      console.log(`  ${profile.padEnd(14)} → ${label}`);
    }
    return;
  }

  const { merged: env, files, isLocal } = resolveEnv(options);
  log(
    'run',
    `env: ${options.env}${files.length > 0 ? ` (${files.map((f) => path.relative(ROOT_DIR, f)).join(', ')})` : ''}`,
  );
  log('run', `database: ${redactUrl(env.DATABASE_URL)}`);

  if (!env.DATABASE_URL) {
    fail('DATABASE_URL belum diset di environment/file env.');
  }

  const runDocker = isLocal && !options.noDocker;
  const runMigrate = options.noMigrate ? false : options.migrate === true ? true : isLocal;
  const runSeed = options.noSeed ? false : options.seed === true ? true : isLocal;
  if (!isLocal && options.migrate !== true) {
    log(
      'run',
      'migrasi tidak dijalankan otomatis untuk env non-local (pakai --migrate bila perlu).',
    );
  }
  if (!isLocal && options.seed !== true) {
    log('run', 'seed tidak dijalankan otomatis untuk env non-local (pakai --seed bila perlu).');
  }

  if (runDocker) {
    const dockerCheck = spawnSync('docker', ['compose', 'version'], {
      cwd: ROOT_DIR,
      env,
      encoding: 'utf8',
      shell: IS_WIN,
    });
    if (dockerCheck.status !== 0) {
      fail(
        'Docker Compose tidak tersedia. Jalankan `docker compose up -d postgres s3mock` manual atau pakai --no-docker.',
      );
    }
    const up = spawnSync('docker', ['compose', 'up', '-d', '--wait', 'postgres', 's3mock'], {
      cwd: ROOT_DIR,
      env,
      stdio: 'inherit',
      shell: IS_WIN,
    });
    if (up.status !== 0) {
      fail('Gagal menjalankan Docker Compose (postgres + s3mock).');
    }
    log('run', 'docker postgres + s3mock siap.');
  }

  if (runMigrate) {
    const migrated = runStep(
      'migrasi database (prisma migrate deploy)',
      'pnpm',
      ['--filter', '@situpay/api', 'exec', 'prisma', 'migrate', 'deploy'],
      env,
    );
    if (!migrated.ok) fail(`migrasi gagal: ${migrated.message}`);
  }

  if (runSeed) {
    const seeded = runStep(
      'seed demo (idempotent)',
      'pnpm',
      ['--filter', '@situpay/api', 'seed'],
      env,
      {
        inherit: false,
      },
    );
    if (seeded.ok) {
      log('run', 'seed selesai (atau data demo sudah ada).');
    } else {
      log('run', `seed dilewati: ${seeded.message || 'database tidak kosong / bukan data demo'}`);
    }
  }

  const apiPort = env.PORT ?? '8080';
  const webPort = env.WEB_PORT ?? '3000';
  const localWebUrl = `http://localhost:${webPort}`;
  const localApiUrl = `http://localhost:${apiPort}`;

  const children = [];
  let shuttingDown = false;

  function startProcess(tag, command, args, processEnv) {
    const child = spawn(command, args, {
      cwd: ROOT_DIR,
      env: processEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: IS_WIN,
      detached: !IS_WIN,
    });
    children.push({ tag, child });
    const prefix = (line) => {
      if (line.length === 0) return;
      const color = useColor ? (COLORS[tag] ?? '') : '';
      const reset = useColor ? COLORS.reset : '';
      process.stdout.write(`${color}[${tag}]${reset} ${line}\n`);
    };
    let bufferOut = '';
    let bufferErr = '';
    child.stdout.on('data', (chunk) => {
      bufferOut += chunk.toString();
      const lines = bufferOut.split(/\r?\n/);
      bufferOut = lines.pop() ?? '';
      for (const line of lines) prefix(line);
    });
    child.stderr.on('data', (chunk) => {
      bufferErr += chunk.toString();
      const lines = bufferErr.split(/\r?\n/);
      bufferErr = lines.pop() ?? '';
      for (const line of lines) prefix(line);
    });
    child.on('exit', (code, signal) => {
      if (bufferOut.trim()) prefix(bufferOut.trim());
      if (bufferErr.trim()) prefix(bufferErr.trim());
      bufferOut = '';
      bufferErr = '';
      if (!shuttingDown) {
        log(
          'run',
          `proses ${tag} berhenti (code=${code ?? 'null'}${signal ? `, signal=${signal}` : ''}).`,
        );
      }
    });
    child.on('error', (error) => {
      if (!shuttingDown) log('run', `gagal menjalankan ${tag}: ${error.message}`);
    });
    return child;
  }

  const webEnv = { ...env, NEXT_PUBLIC_API_URL: env.NEXT_PUBLIC_API_URL ?? localApiUrl };
  startProcess('api', 'pnpm', ['--filter', '@situpay/api', 'dev'], env);
  startProcess('worker', 'pnpm', ['--filter', '@situpay/api', 'dev:worker'], env);
  startProcess(
    'web',
    'pnpm',
    ['--filter', '@situpay/web', 'exec', 'next', 'dev', '--port', webPort],
    webEnv,
  );

  async function shutdown(exitCode = 0, signalName = 'SIGINT') {
    if (shuttingDown) return;
    shuttingDown = true;
    log('run', `menghentikan proses (${signalName})…`);
    for (const { tag, child } of children) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      try {
        if (!IS_WIN && child.pid) {
          process.kill(-child.pid, 'SIGTERM');
        } else {
          child.kill('SIGTERM');
        }
      } catch {
        try {
          child.kill('SIGTERM');
        } catch {
          // proses sudah berhenti
        }
        void tag;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
    for (const { child } of children) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      try {
        if (!IS_WIN && child.pid) {
          process.kill(-child.pid, 'SIGKILL');
        } else {
          child.kill('SIGKILL');
        }
      } catch {
        // abaikan
      }
    }
    if (options.stopDocker && runDocker) {
      spawnSync('docker', ['compose', 'stop', 'postgres', 's3mock'], {
        cwd: ROOT_DIR,
        env,
        stdio: 'inherit',
        shell: IS_WIN,
      });
    }
    process.exit(exitCode);
  }

  process.on('SIGINT', () => void shutdown(0, 'SIGINT'));
  process.on('SIGTERM', () => void shutdown(0, 'SIGTERM'));
  process.on('SIGHUP', () => void shutdown(0, 'SIGHUP'));

  const [apiReady, webReady] = await Promise.all([
    waitForHttp(`${localApiUrl}/healthz`, 45_000, () => shuttingDown),
    waitForHttp(localWebUrl, 45_000, () => shuttingDown),
  ]);
  if (shuttingDown) return;

  if (apiReady) {
    log(
      'run',
      `API siap: ${localApiUrl} (health: ${localApiUrl}/healthz, ready: ${localApiUrl}/readyz)`,
    );
  } else {
    log('run', `API belum merespons di ${localApiUrl}; cek log [api] di atas.`);
  }
  if (webReady) {
    log('run', `Web siap: ${localWebUrl}`);
  } else {
    log('run', `Web belum merespons di ${localWebUrl}; cek log [web] di atas.`);
  }
  log('run', 'Seluruh proses berjalan. Tekan Ctrl+C untuk menghentikan.');
}

main().catch((error) => {
  fail(error instanceof Error ? (error.stack ?? error.message) : String(error));
});
