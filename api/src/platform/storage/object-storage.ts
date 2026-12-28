export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');
export const MAX_SIGNED_URL_TTL_SECONDS = 300;

export interface ObjectStorage {
  putObject(key: string, body: Buffer, contentType: string): Promise<void>;
  getObject(key: string): Promise<Buffer>;
  getSignedUrl(key: string, ttlSeconds: number): Promise<string>;
}

interface StoredObject {
  body: Buffer;
  contentType: string;
}

export class InMemoryObjectStorage implements ObjectStorage {
  private readonly objects = new Map<string, StoredObject>();
  /** Test helper: number of upcoming putObject calls that should fail. */
  failPutsRemaining = 0;

  async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    if (this.failPutsRemaining > 0) {
      this.failPutsRemaining -= 1;
      throw new Error('Storage put failed (simulated)');
    }
    this.objects.set(key, { body: Buffer.from(body), contentType });
  }

  async getObject(key: string): Promise<Buffer> {
    const stored = this.objects.get(key);
    if (!stored) {
      throw new Error(`Object not found: ${key}`);
    }
    return Buffer.from(stored.body);
  }

  async getSignedUrl(key: string, ttlSeconds: number): Promise<string> {
    if (!this.objects.has(key)) {
      throw new Error(`Object not found: ${key}`);
    }
    const ttl = Math.max(1, Math.min(ttlSeconds, MAX_SIGNED_URL_TTL_SECONDS));
    const expires = Math.floor(Date.now() / 1000) + ttl;
    return `https://storage.invalid/${encodeURIComponent(key)}?expires=${expires}`;
  }

  hasObject(key: string): boolean {
    return this.objects.has(key);
  }

  clear(): void {
    this.objects.clear();
    this.failPutsRemaining = 0;
  }
}
