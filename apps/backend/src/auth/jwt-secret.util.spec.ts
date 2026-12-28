import { getJwtSecret } from './jwt-secret.util';

describe('getJwtSecret', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('in development / test mode', () => {
    it('returns custom JWT_SECRET when configured', () => {
      process.env.NODE_ENV = 'development';
      process.env.JWT_SECRET = 'my-development-secret-key';
      expect(getJwtSecret()).toBe('my-development-secret-key');
    });

    it('falls back to development placeholder when JWT_SECRET is unset', () => {
      process.env.NODE_ENV = 'development';
      delete process.env.JWT_SECRET;
      expect(getJwtSecret()).toBe('dev-jwt-secret-change-in-production');
    });
  });

  describe('in production mode', () => {
    it('throws when JWT_SECRET is unset', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.JWT_SECRET;
      expect(() => getJwtSecret()).toThrow('JWT_SECRET environment variable is missing');
    });

    it('throws when JWT_SECRET is the development placeholder', () => {
      process.env.NODE_ENV = 'production';
      process.env.JWT_SECRET = 'dev-jwt-secret-change-in-production';
      expect(() => getJwtSecret()).toThrow('Default development JWT_SECRET is not permitted');
    });

    it('throws when JWT_SECRET is shorter than 32 characters', () => {
      process.env.NODE_ENV = 'production';
      process.env.JWT_SECRET = 'too-short-secret';
      expect(() => getJwtSecret()).toThrow('JWT_SECRET is too short');
    });

    it('succeeds when a secure secret of at least 32 characters is provided', () => {
      process.env.NODE_ENV = 'production';
      const validSecret = 'super-secure-production-jwt-secret-32-chars-long';
      process.env.JWT_SECRET = validSecret;
      expect(getJwtSecret()).toBe(validSecret);
    });
  });
});
