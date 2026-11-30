/**
 * Authoritative JWT secret resolver with production fail-fast enforcement.
 *
 * In production (NODE_ENV === 'production'):
 * - Requires process.env.JWT_SECRET to be defined.
 * - Forbids default/placeholder secrets ('dev-jwt-secret-change-in-production').
 * - Requires a minimum length of 32 characters for HMAC SHA-256 cryptographic security.
 *
 * In non-production (development, test):
 * - Falls back to a deterministic development secret if not provided.
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  const isProduction = process.env.NODE_ENV === 'production';

  if (isProduction) {
    if (!secret) {
      throw new Error(
        'CRITICAL CONFIGURATION ERROR: JWT_SECRET environment variable is missing in production mode. ' +
          'A cryptographically secure secret (at least 32 characters) must be defined.',
      );
    }
    if (secret === 'dev-jwt-secret-change-in-production') {
      throw new Error(
        'CRITICAL SECURITY ERROR: Default development JWT_SECRET is not permitted in production. ' +
          'Configure a strong random secret via environment variables.',
      );
    }
    if (secret.length < 32) {
      throw new Error(
        `CRITICAL SECURITY ERROR: JWT_SECRET is too short (${secret.length} chars). ` +
          'Production JWT secrets must be at least 32 characters long.',
      );
    }
    return secret;
  }

  return secret || 'dev-jwt-secret-change-in-production';
}
