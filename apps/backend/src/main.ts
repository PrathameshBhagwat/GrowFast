import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { validateCorsOrigin, getAllowedCorsOrigins } from './auth/cors.util';

// Ensure root .env is loaded into process.env
try {
  (process as any).loadEnvFile?.();
} catch {
  try {
    (process as any).loadEnvFile?.('../../.env');
  } catch {
    // Ignore if not present or unsupported
  }
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true });

  // Honor single reverse proxy headers (Railway / Cloudflare) for accurate rate-limit IP tracking
  const httpAdapter = app.getHttpAdapter();
  const instance = httpAdapter?.getInstance?.();
  if (typeof instance?.set === 'function') {
    instance.set('trust proxy', 1);
  }

  // Global prefix for all API routes
  app.setGlobalPrefix('api');

  // Enable CORS with secure origin validation for web, LAN, and mobile app clients
  const allowedOrigins = getAllowedCorsOrigins();
  const isDevelopment = process.env.NODE_ENV !== 'production';

  app.enableCors({
    origin: (origin, callback) => {
      validateCorsOrigin(origin, allowedOrigins, isDevelopment, callback);
    },
    credentials: true,
  });

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Enable graceful shutdown hooks for clean database disconnections and resource cleanup
  app.enableShutdownHooks();

  const port = process.env.PORT || 3000;
  const host = process.env.HOST || '0.0.0.0';
  await app.listen(port, host);
  console.log(
    `🚀 Backend running on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/api (listening on ${host} for mobile/LAN access)`,
  );
}

bootstrap();
