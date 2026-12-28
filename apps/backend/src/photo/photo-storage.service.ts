/**
 * PhotoStorageService — provider-independent storage abstraction.
 *
 * The application layer depends on this abstract class rather than
 * directly depending on S3/GCS/local filesystem implementations.
 *
 * Concrete providers (LocalStorageProvider, S3StorageProvider, etc.)
 * extend this class and are injected via the PhotoModule factory.
 */
export abstract class PhotoStorageService {
  /**
   * Store a photo in the configured storage backend.
   *
   * @param key - The generated object key (path/filename without provider prefix)
   * @param buffer - The raw file data
   * @param mimeType - The validated MIME type of the file
   * @returns The storage reference to persist in the database (e.g., relative path or full URL)
   */
  abstract store(key: string, buffer: Buffer, mimeType: string): Promise<string>;

  /**
   * Produce a controlled-access URL for a stored photo.
   *
   * For local dev: returns the relative path as-is.
   * For S3/GCS: returns a presigned URL with time-limited access.
   *
   * @param storedUrl - The storage reference from the database
   * @param maxExpirySeconds - Optional upper bound on presigned URL lifetime (seconds)
   * @returns A URL the client can use to display the photo
   */
  abstract getAccessUrl(storedUrl: string, maxExpirySeconds?: number): Promise<string>;

  /**
   * Resolve a stored reference (raw key, signed URL, or local proxy path) into its
   * canonical provider-managed storage key/path, or return null for external/unmanaged URLs.
   *
   * Never matches external third-party URLs unless configured as a bucket public URL.
   */
  resolveObjectKey?(storedRef: string): string | null;

  /**
   * Delete a stored photo. Used for retention cleanup and rollback when database
   * persistence fails after a successful storage write.
   *
   * Implementations MUST handle already-missing objects idempotently (no error on
   * ENOENT / NoSuchKey / 404) and MUST rethrow transient or permission failures so
   * callers can retain database metadata for retry.
   *
   * @param storedUrl - The storage reference to delete
   */
  abstract delete(storedUrl: string): Promise<void>;
}
