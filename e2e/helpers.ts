import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  expect,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';

export const WEB_URL = process.env.E2E_WEB_URL ?? 'http://localhost:3000';
export const API_URL = process.env.E2E_API_URL ?? 'http://localhost:8080';

export const DEMO_PASSWORD = 'SitupayDemo123!';

export function webHeaders(): Record<string, string> {
  return { Origin: WEB_URL, 'X-Requested-With': 'situpay-web' };
}

export function uniqueSuffix(): string {
  return randomUUID().slice(0, 8);
}

export interface ApiResult<T = unknown> {
  status: number;
  body: T;
}

export async function apiCall<T = unknown>(
  request: APIRequestContext,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  cookie: string | null,
  options: { body?: object; idempotent?: boolean } = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method !== 'GET') {
    Object.assign(headers, webHeaders());
  }
  if (cookie) {
    headers.Cookie = cookie;
  }
  if (options.idempotent) {
    headers['Idempotency-Key'] = `idem-e2e-${randomUUID()}`;
  }
  const response = await request.fetch(`${API_URL}${path}`, {
    method,
    headers,
    data: options.body,
  });
  let body: unknown = null;
  const text = await response.text();
  if (text.length > 0) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = text;
    }
  }
  return { status: response.status(), body: body as T };
}

export function extractCookie(setCookieHeader: string | undefined): string {
  if (!setCookieHeader) {
    throw new Error('Header set-cookie tidak ditemukan');
  }
  const match = /situpay_session=[^;]+/.exec(setCookieHeader);
  if (!match) {
    throw new Error(`Cookie sesi tidak ditemukan pada: ${setCookieHeader}`);
  }
  return match[0];
}

const AUTH_CACHE_FILE = path.join(
  os.tmpdir(),
  `situpay-e2e-auth-${createHash('sha1').update(API_URL).digest('hex').slice(0, 8)}.json`,
);

function readAuthCache(): Record<string, string> {
  if (!existsSync(AUTH_CACHE_FILE)) {
    return {};
  }
  try {
    return JSON.parse(readFileSync(AUTH_CACHE_FILE, 'utf8')) as Record<string, string>;
  } catch {
    return {};
  }
}

function writeAuthCache(cache: Record<string, string>): void {
  writeFileSync(AUTH_CACHE_FILE, JSON.stringify(cache), 'utf8');
}

async function sessionIsValid(request: APIRequestContext, cookie: string): Promise<boolean> {
  const response = await request.get(`${API_URL}/api/v1/auth/me`, {
    headers: { Accept: 'application/json', Cookie: cookie },
  });
  await response.dispose();
  return response.status() === 200;
}

export async function apiLoginCookie(
  request: APIRequestContext,
  email: string,
  password = DEMO_PASSWORD,
): Promise<string> {
  const cache = readAuthCache();
  const cached = cache[email];
  if (cached && (await sessionIsValid(request, cached))) {
    return cached;
  }
  const response = await request.post(`${API_URL}/api/v1/auth/login`, {
    headers: { ...webHeaders(), 'Content-Type': 'application/json' },
    data: { email, password },
  });
  expect(response.status(), `API login ${email}`).toBe(200);
  const headers = response.headers();
  const setCookie = headers['set-cookie'];
  const extracted = extractCookie(setCookie);
  await response.dispose();
  cache[email] = extracted;
  writeAuthCache(cache);
  return extracted;
}

export async function authenticatedPage(
  browser: Browser,
  cookie: string,
  viewport: { width: number; height: number } = { width: 1280, height: 900 },
): Promise<{ context: BrowserContext; page: Page }> {
  const url = new URL(WEB_URL);
  const context = await browser.newContext({ viewport });
  const [name, value] = cookie.split('=');
  await context.addCookies([
    {
      name: name ?? 'situpay_session',
      value: value ?? '',
      domain: url.hostname,
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      secure: url.protocol === 'https:',
    },
  ]);
  const page = await context.newPage();
  return { context, page };
}

export async function loginViaUi(
  page: Page,
  email: string,
  password = DEMO_PASSWORD,
): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(/Email/).fill(email);
  await page.getByLabel(/Kata sandi/).fill(password);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15_000 });
}
