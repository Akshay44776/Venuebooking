import { Inject, Injectable } from '@nestjs/common';
import type { StorageService } from '@sjbit/shared';
import { ENV, type Env } from '../env';

/** Phase 0 mock storage service. Phase 1 replaces this with S3/MinIO presigning. */
@Injectable()
export class MockStorageService implements StorageService {
  constructor(@Inject(ENV) private readonly env: Env) {}

  async presignUpload(input: { bucket: 'private' | 'public'; key: string; mime: string; maxBytes: number }) {
    const base = this.env.S3_ENDPOINT || 'http://localhost:9000';
    const bucketName = input.bucket === 'public' ? this.env.S3_PUBLIC_BUCKET || 'venue-public' : this.env.S3_BUCKET || 'venue-private';
    return {
      uploadUrl: `${base}/${bucketName}`,
      fields: { key: input.key, 'Content-Type': input.mime },
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    };
  }

  async signedReadUrl(key: string, _ttlSeconds: number): Promise<string> {
    const base = this.env.S3_ENDPOINT || 'http://localhost:9000';
    const bucketName = this.env.S3_BUCKET || 'venue-private';
    return `${base}/${bucketName}/${key}`;
  }

  publicUrl(key: string, version?: string | number): string {
    const base = (this.env.MEDIA_BASE_URL || 'http://localhost:9000/venue-public').replace(/\/$/, '');
    const suffix = version !== undefined ? `?v=${encodeURIComponent(String(version))}` : '';
    return `${base}/${key}${suffix}`;
  }

  async remove(_bucket: 'private' | 'public', _key: string): Promise<void> {
    // No-op in Phase 0 mock.
  }
}
