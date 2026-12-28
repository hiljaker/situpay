import { InMemoryObjectStorage } from '../../src/platform/storage/object-storage';
import { S3ObjectStorage } from '../../src/platform/storage/s3-object-storage';

describe('object storage adapters', () => {
  it('signs S3 URLs with expiry capped at 5 minutes', async () => {
    const storage = new S3ObjectStorage({
      endpoint: 'http://localhost:9010',
      region: 'us-east-1',
      bucket: 'situpay-documents',
      accessKeyId: 'situpay',
      secretAccessKey: 'situpay-secret',
      forcePathStyle: true,
    });
    const capped = await storage.getSignedUrl(
      'org/contract/PAYMENT_CERTIFICATE/PC-KTR-001-1-r1.pdf',
      600,
    );
    expect(capped).toContain('http://localhost:9010');
    expect(capped).toContain('X-Amz-Expires=300');
    expect(capped).toContain('X-Amz-Signature=');
    const short = await storage.getSignedUrl('key.pdf', 120);
    expect(short).toContain('X-Amz-Expires=120');
  });

  it('stores objects in memory and signs URLs with <= 5 minutes expiry', async () => {
    const storage = new InMemoryObjectStorage();
    await storage.putObject('a/b.pdf', Buffer.from('%PDF-1.4 test'), 'application/pdf');
    expect(await storage.getObject('a/b.pdf')).toEqual(Buffer.from('%PDF-1.4 test'));
    const before = Math.floor(Date.now() / 1000);
    const url = await storage.getSignedUrl('a/b.pdf', 999);
    const expires = Number(new URL(url).searchParams.get('expires'));
    expect(expires - before).toBeGreaterThanOrEqual(295);
    expect(expires - before).toBeLessThanOrEqual(305);
    await expect(storage.getSignedUrl('missing.pdf', 60)).rejects.toThrow(/not found/);
  });
});
