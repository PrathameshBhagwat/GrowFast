import { validateCorsOrigin, getAllowedCorsOrigins } from './cors.util';

describe('CORS validation utility', () => {
  const allowedOrigins = ['https://growfast.pages.dev', 'http://localhost:5173'];

  describe('validateCorsOrigin', () => {
    it('allows non-browser requests with no origin header', () => {
      const cb = jest.fn();
      validateCorsOrigin(undefined, allowedOrigins, false, cb);
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('allows explicitly configured origins in production', () => {
      const cb = jest.fn();
      validateCorsOrigin('https://growfast.pages.dev', allowedOrigins, false, cb);
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('rejects unauthorized external origin in production', () => {
      const cb = jest.fn();
      validateCorsOrigin('https://evil-phishing.com', allowedOrigins, false, cb);
      expect(cb).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining('evil-phishing.com') }),
        false,
      );
    });

    it('allows localhost and LAN private IPs in development mode', () => {
      const cbLocalhost = jest.fn();
      validateCorsOrigin('http://localhost:8080', allowedOrigins, true, cbLocalhost);
      expect(cbLocalhost).toHaveBeenCalledWith(null, true);

      const cbLan = jest.fn();
      validateCorsOrigin('http://192.168.1.50:5173', allowedOrigins, true, cbLan);
      expect(cbLan).toHaveBeenCalledWith(null, true);

      const cbExpo = jest.fn();
      validateCorsOrigin('exp://192.168.1.50:8081', allowedOrigins, true, cbExpo);
      expect(cbExpo).toHaveBeenCalledWith(null, true);
    });

    it('rejects unauthorized localhost/LAN origins in production mode if not configured', () => {
      const cb = jest.fn();
      validateCorsOrigin('http://localhost:9999', allowedOrigins, false, cb);
      expect(cb).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining('localhost:9999') }),
        false,
      );
    });
  });

  describe('getAllowedCorsOrigins', () => {
    const originalEnv = process.env;

    beforeEach(() => {
      process.env = { ...originalEnv };
    });

    afterAll(() => {
      process.env = originalEnv;
    });

    it('parses comma-separated origins from CORS_ORIGIN env in non-production with localhost defaults', () => {
      process.env.NODE_ENV = 'development';
      process.env.CORS_ORIGIN = 'https://app.growfast.in, https://growfast.pages.dev';
      const origins = getAllowedCorsOrigins();
      expect(origins).toContain('https://app.growfast.in');
      expect(origins).toContain('https://growfast.pages.dev');
      expect(origins).toContain('http://localhost:5173');
    });

    it('returns default localhost origins in non-production when CORS_ORIGIN is unset', () => {
      process.env.NODE_ENV = 'test';
      delete process.env.CORS_ORIGIN;
      const origins = getAllowedCorsOrigins();
      expect(origins).toEqual([
        'http://localhost:5173',
        'http://localhost:3000',
        'http://127.0.0.1:5173',
      ]);
    });

    it('excludes localhost defaults in production mode and only allows explicit CORS_ORIGIN', () => {
      process.env.NODE_ENV = 'production';
      process.env.CORS_ORIGIN = 'https://growfast-staging.pages.dev';
      const origins = getAllowedCorsOrigins();
      expect(origins).toEqual(['https://growfast-staging.pages.dev']);
      expect(origins).not.toContain('http://localhost:5173');
      expect(origins).not.toContain('http://localhost:3000');
      expect(origins).not.toContain('http://127.0.0.1:5173');
    });

    it('returns empty array in production when CORS_ORIGIN is unset and ignores wildcard entries', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.CORS_ORIGIN;
      expect(getAllowedCorsOrigins()).toEqual([]);

      process.env.CORS_ORIGIN = '*, https://growfast-staging.pages.dev';
      expect(getAllowedCorsOrigins()).toEqual(['https://growfast-staging.pages.dev']);
    });
  });
});
