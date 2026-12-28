/**
 * Resolves whether an incoming Origin header is allowed by GrowFast CORS policy.
 *
 * Rules:
 * 1. Non-browser clients (React Native, curl, cron jobs, server-to-server) do not provide
 *    an Origin header; these are permitted (`!origin`).
 * 2. Origins explicitly enumerated in `allowedOrigins` (or `CORS_ORIGIN` env) are permitted.
 * 3. In non-production (`NODE_ENV !== 'production'`), localhost, LAN private IPs, and Expo schemes are permitted.
 * 4. All other unapproved origins are rejected with an Error.
 */
export function validateCorsOrigin(
  origin: string | undefined,
  allowedOrigins: string[],
  isDevelopment: boolean,
  callback: (err: Error | null, allow?: boolean) => void,
): void {
  // Allow requests with no origin (React Native mobile clients, background tasks, curl, health probes)
  if (!origin) {
    return callback(null, true);
  }

  // Allow explicitly configured origins
  if (allowedOrigins.includes(origin)) {
    return callback(null, true);
  }

  // In non-production, allow localhost with any port, local private networks, and Expo dev schemes
  if (
    isDevelopment &&
    (/^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/.test(
      origin,
    ) ||
      origin.startsWith('exp://'))
  ) {
    return callback(null, true);
  }

  // Reject all other unapproved origins
  return callback(new Error(`Origin '${origin}' not allowed by CORS policy`), false);
}

export function getAllowedCorsOrigins(): string[] {
  const isProduction = process.env.NODE_ENV === 'production';
  const defaultOrigins = isProduction
    ? []
    : ['http://localhost:5173', 'http://localhost:3000', 'http://127.0.0.1:5173'];
  const configuredOrigins = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',')
        .map((o) => o.trim())
        .filter((o) => Boolean(o) && o !== '*')
    : [];
  return Array.from(new Set([...defaultOrigins, ...configuredOrigins]));
}
