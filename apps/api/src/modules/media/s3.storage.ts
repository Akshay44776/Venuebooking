import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable } from '@nestjs/common';
import type { StorageService } from '@sjbit/shared';
import { ENV, type Env } from '../../common/env';
import { ApiException } from '../../common/errors';

type Bucket = 'private' | 'public';

/** Injection token for the real S3 / MinIO storage. (STORAGE_SERVICE is still Phase 0's mock; see the contract request.) */
export const MEDIA_STORAGE = 'MediaStorage';

const MISSING = 'File storage is not configured on this server.';

/**
 * S3-compatible storage (MinIO in development). Two buckets:
 *   private  S3_BUCKET         quarantine uploads and permission letters. Never public.
 *   public   S3_PUBLIC_BUCKET  validated venue photos and site art, served from MEDIA_BASE_URL.
 */
@Injectable()
export class S3StorageService implements StorageService {
  private s3?: S3Client;

  constructor(@Inject(ENV) private readonly env: Env) {}

  private client(): S3Client {
    if (!this.env.S3_BUCKET || !this.env.S3_PUBLIC_BUCKET) throw new ApiException('INTERNAL', MISSING);
    this.s3 ??= new S3Client({
      region: 'us-east-1',
      ...(this.env.S3_ENDPOINT ? { endpoint: this.env.S3_ENDPOINT, forcePathStyle: true } : {}),
      ...(this.env.S3_ACCESS_KEY && this.env.S3_SECRET_KEY ? { credentials: { accessKeyId: this.env.S3_ACCESS_KEY, secretAccessKey: this.env.S3_SECRET_KEY } } : {}),
    });
    return this.s3;
  }

  private bucketName(bucket: Bucket): string {
    return bucket === 'public' ? this.env.S3_PUBLIC_BUCKET : this.env.S3_BUCKET;
  }

  async presignUpload(input: { bucket: Bucket; key: string; mime: string; maxBytes: number }) {
    const expiresIn = 600;
    const post = await createPresignedPost(this.client(), {
      Bucket: this.bucketName(input.bucket),
      Key: input.key,
      // The storage service itself refuses a body that is empty, too large, or a different type than requested.
      Conditions: [['content-length-range', 1, input.maxBytes], ['eq', '$Content-Type', input.mime]],
      Fields: { 'Content-Type': input.mime },
      Expires: expiresIn,
    });
    return { uploadUrl: post.url, fields: post.fields, expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString() };
  }

  signedReadUrl(key: string, ttlSeconds: number): Promise<string> {
    return getSignedUrl(this.client(), new GetObjectCommand({ Bucket: this.bucketName('private'), Key: key }), { expiresIn: ttlSeconds });
  }

  publicUrl(key: string, version?: string | number): string {
    const base = (this.env.MEDIA_BASE_URL || `${this.env.S3_ENDPOINT.replace(/\/$/, '')}/${this.env.S3_PUBLIC_BUCKET}`).replace(/\/$/, '');
    return `${base}/${key}${version !== undefined ? `?v=${encodeURIComponent(String(version))}` : ''}`;
  }

  async remove(bucket: Bucket, key: string): Promise<void> {
    await this.client().send(new DeleteObjectCommand({ Bucket: this.bucketName(bucket), Key: key }));
  }

  /** Size and content type of an object, or null when it does not exist. */
  async head(bucket: Bucket, key: string): Promise<{ size: number; contentType: string } | null> {
    try {
      const res = await this.client().send(new HeadObjectCommand({ Bucket: this.bucketName(bucket), Key: key }));
      return { size: Number(res.ContentLength ?? 0), contentType: res.ContentType ?? '' };
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404 || (err as { name?: string }).name === 'NotFound') return null;
      throw err;
    }
  }

  /** Reads a whole object, refusing anything larger than maxBytes (checked before and while reading). */
  async read(bucket: Bucket, key: string, maxBytes: number): Promise<Buffer> {
    const res = await this.client().send(new GetObjectCommand({ Bucket: this.bucketName(bucket), Key: key }));
    if (Number(res.ContentLength ?? 0) > maxBytes || !res.Body) throw new ApiException('VALIDATION_FAILED', 'That file is too large.');
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of res.Body as AsyncIterable<Uint8Array>) {
      total += chunk.length;
      if (total > maxBytes) throw new ApiException('VALIDATION_FAILED', 'That file is too large.');
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  async write(bucket: Bucket, key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client().send(
      new PutObjectCommand({
        Bucket: this.bucketName(bucket),
        Key: key,
        Body: body,
        ContentType: contentType,
        // Keys are random and never reused, so the file can be cached forever.
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
  }
}
