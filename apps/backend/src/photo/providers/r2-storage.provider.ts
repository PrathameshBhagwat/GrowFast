import { Injectable, Logger } from '@nestjs/common';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { PhotoStorageService } from '../photo-storage.service';

export interface R2StorageProviderOptions {
  accountId?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  bucketName?: string;
  endpoint?: string;
  region?: string;
}

/**
 * R2StorageProvider — Cloudflare R2 S3-compatible private object storage.
 *
 * Implements PhotoStorageService:
 * - Stores files in a private Cloudflare R2 bucket
 * - Persists stable, tenant-safe object keys in PostgreSQL
 * - Resolves short-lived presigned GET URLs (1-hour expiry) on demand
 * - Handles best-effort deletion cleanup
 *
 * Security:
 * - Bucket remains strictly private (public access is disabled)
 * - R2 credentials remain strictly server-side
 * - No credentials or secrets are logged
 */
@Injectable()
export class R2StorageProvider extends PhotoStorageService {
  private readonly logger = new Logger(R2StorageProvider.name);
  private readonly s3Client: S3Client;
  private readonly bucket: string;
  private readonly endpointHostname: string | null;
  private readonly publicBaseUrl: URL | null;

  constructor(options?: R2StorageProviderOptions) {
    super();

    const accountId = options?.accountId || process.env.R2_ACCOUNT_ID;
    const accessKeyId = options?.accessKeyId || process.env.R2_ACCESS_KEY_ID;
    const secretAccessKey = options?.secretAccessKey || process.env.R2_SECRET_ACCESS_KEY;
    const bucket = options?.bucketName || process.env.R2_BUCKET_NAME || 'growfast-photos-dev';
    const region = options?.region || process.env.R2_REGION || 'auto';
    const endpoint =
      options?.endpoint ||
      process.env.R2_ENDPOINT ||
      (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : undefined);

    if (!accessKeyId || !secretAccessKey || !endpoint) {
      const missing: string[] = [];
      if (!accessKeyId) missing.push('R2_ACCESS_KEY_ID');
      if (!secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
      if (!endpoint) missing.push('R2_ENDPOINT (or R2_ACCOUNT_ID)');
      throw new Error(
        `Cloudflare R2 configuration missing required environment variables: ${missing.join(', ')}`,
      );
    }

    this.bucket = bucket;
    try {
      this.endpointHostname = new URL(endpoint).hostname.toLowerCase();
    } catch {
      this.endpointHostname = null;
    }
    const rawPublicUrl = process.env.R2_PUBLIC_URL?.trim();
    if (rawPublicUrl) {
      try {
        this.publicBaseUrl = new URL(rawPublicUrl);
      } catch {
        this.publicBaseUrl = null;
      }
    } else {
      this.publicBaseUrl = null;
    }

    this.s3Client = new S3Client({
      region,
      endpoint,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });

    this.logger.log(`Initialized Cloudflare R2 storage provider (bucket: ${this.bucket})`);
  }

  /**
   * Store a photo binary in the private Cloudflare R2 bucket.
   *
   * @param key - The deterministic, tenant-safe object key
   * @param buffer - The raw image data
   * @param mimeType - The validated MIME type
   * @returns The stable storage key to persist in the database
   */
  async store(key: string, buffer: Buffer, mimeType: string): Promise<string> {
    try {
      const command = new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: buffer,
        ContentType: mimeType,
      });

      await this.s3Client.send(command);
      this.logger.log(`Successfully stored photo in R2: ${key}`);
      return key;
    } catch (error) {
      this.logger.error(
        `Failed to store photo in R2 (${key})`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Resolve a raw R2 object key or signed/bucket R2 URL into its private object key.
   * Returns null for local proxy paths (`/api/photos/local/...`) and external/public
   * third-party URLs unless they match this bucket's R2 host or configured R2_PUBLIC_URL.
   */
  resolveObjectKey(storedRef: string): string | null {
    const trimmed = storedRef?.trim();
    if (!trimmed) return null;

    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      if (trimmed.startsWith('/') || trimmed.includes('?')) {
        return null;
      }
      if (trimmed.split('/').some((seg) => seg === '..' || seg === '.')) {
        return null;
      }
      return trimmed;
    }

    try {
      const parsed = new URL(trimmed);
      const host = parsed.hostname.toLowerCase();
      const rawPath = decodeURIComponent(parsed.pathname).replace(/^\/+/, '');
      if (!rawPath || rawPath.split('/').some((seg) => seg === '..' || seg === '.')) {
        return null;
      }

      // 1. Configured R2_PUBLIC_URL (if explicitly configured for this bucket)
      if (this.publicBaseUrl && parsed.origin === this.publicBaseUrl.origin) {
        const basePath = this.publicBaseUrl.pathname.replace(/^\/+|\/+$/g, '');
        if (!basePath) return rawPath;
        if (rawPath.startsWith(`${basePath}/`)) {
          return rawPath.slice(basePath.length + 1) || null;
        }
        return null;
      }

      // 2. Path-style URL targeting configured R2 endpoint (https://<account>.r2.../bucket/key)
      if (this.endpointHostname && host === this.endpointHostname) {
        if (rawPath.startsWith(`${this.bucket}/`)) {
          return rawPath.slice(this.bucket.length + 1) || null;
        }
        return null;
      }

      // 3. Virtual-hosted R2 URL (https://<bucket>.<account>.r2.cloudflarestorage.com/key or *.r2.cloudflarestorage.com/key)
      if (
        (this.endpointHostname && host === `${this.bucket}.${this.endpointHostname}`) ||
        host.endsWith('.r2.cloudflarestorage.com')
      ) {
        if (rawPath.startsWith(`${this.bucket}/`)) {
          return rawPath.slice(this.bucket.length + 1) || null;
        }
        return rawPath;
      }

      return null;
    } catch {
      return null;
    }
  }

  /**
   * Generate a time-limited presigned GET URL for controlled, private access.
   *
   * @param storedUrl - The object key stored in the database
   * @returns Short-lived signed URL (valid for 1 hour)
   */
  async getAccessUrl(storedUrl: string, maxExpirySeconds?: number): Promise<string> {
    if (!storedUrl) return '';

    // If storedUrl is a local development mock path, return as-is
    if (storedUrl.startsWith('/api/photos/local')) {
      return storedUrl;
    }

    let objectKey: string | null = storedUrl;
    if (storedUrl.startsWith('http://') || storedUrl.startsWith('https://')) {
      // Only re-sign HTTP URLs if they are signed URLs belonging to our R2 bucket
      const isSignedR2Url = storedUrl.includes('X-Amz-Signature=');
      const resolvedKey = isSignedR2Url ? this.resolveObjectKey(storedUrl) : null;
      if (!resolvedKey) {
        return storedUrl;
      }
      objectKey = resolvedKey;
    }

    try {
      const command = new GetObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
      });

      // Default 3600 seconds (1 hour), but clamp to maxExpirySeconds so signed URLs cannot exceed retention
      const expiry = maxExpirySeconds ? Math.min(3600, Math.max(60, maxExpirySeconds)) : 3600;
      return await getSignedUrl(this.s3Client, command, { expiresIn: expiry });
    } catch (error) {
      this.logger.error(
        `Failed to generate signed URL for R2 key (${objectKey})`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Delete a photo from the R2 bucket.
   * Missing objects (NoSuchKey / 404) are handled idempotently; transient or
   * permission failures are rethrown so callers retain database metadata for retry.
   *
   * @param storedUrl - The object key or R2 URL to delete
   */
  async delete(storedUrl: string): Promise<void> {
    if (!storedUrl || !storedUrl.trim()) return;

    const key = this.resolveObjectKey(storedUrl);
    if (!key) {
      this.logger.warn(`Skipping R2 deletion for unmanaged external/local reference: ${storedUrl}`);
      return;
    }

    try {
      const command = new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      });

      await this.s3Client.send(command);
      this.logger.log(`Deleted photo from R2: ${key}`);
    } catch (error: any) {
      const isMissing =
        error?.name === 'NoSuchKey' ||
        error?.Code === 'NoSuchKey' ||
        error?.$metadata?.httpStatusCode === 404;

      if (isMissing) {
        this.logger.log(`R2 object already missing during delete (idempotent): ${key}`);
        return;
      }

      this.logger.error(
        `Failed to delete photo from R2 (${key})`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }
}
