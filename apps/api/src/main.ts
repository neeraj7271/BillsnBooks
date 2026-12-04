import './common/config/load-env';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import * as cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { json, urlencoded } from 'express';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/domain-exception.filter';
import { assertSecretsConfigured } from './common/config/secrets';

async function bootstrap() {
  const logger = new Logger('ApiBootstrap');

  // Fail fast if security-critical secrets are missing or weak.
  assertSecretsConfigured();

  const app = await NestFactory.create(AppModule);

  const isProduction = process.env.NODE_ENV === 'production';

  // Security headers. The API serves JSON, files and report HTML, so its CSP
  // allows nothing to run except on the Swagger docs, which need their own
  // scripts and styles. The resource policy is same-site so the web app
  // (a sibling subdomain, or another localhost port in development) can still
  // load images and files from the API.
  const apiHelmet = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        imgSrc: ["'self'", 'data:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'same-site' },
  });
  const docsHelmet = helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-site' },
  });
  app.use((req: any, res: any, next: any) =>
    String(req.path || req.url).startsWith('/v1/docs') ? docsHelmet(req, res, next) : apiHelmet(req, res, next),
  );
  const allowedOrigins = (process.env.CORS_ORIGINS || process.env.CORS_ORIGIN || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.enableCors({
    origin: (origin, callback) => {
      // Non-browser clients (curl, server-to-server) send no Origin header.
      if (!origin) {
        callback(null, true);
        return;
      }
      if (allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      // Localhost is permitted only outside production, for local development.
      if (!isProduction && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
  });

  // Support high-resolution company logos, signatures, and document payloads (up to 25MB)
  // Registered after enableCors so malformed JSON (400) / payload too large (413) still include CORS headers.
  app.use(
    json({
      limit: '25mb',
      // Payment webhooks are signed over the exact bytes received, so keep them.
      verify: (req: any, _res, buf) => {
        const url = String(req.originalUrl || req.url || '');
        if (url.startsWith('/v1/billing/webhooks/') || url.startsWith('/v1/whatsapp/webhook')) {
          req.rawBody = buf.toString('utf8');
        }
      },
    }),
  );
  app.use(urlencoded({ extended: true, limit: '25mb' }));

  // Request logger for QA audit trail
  const fs = await import('fs');
  const path = await import('path');
  const logDir = fs.existsSync(path.resolve(process.cwd(), 'docs'))
    ? path.resolve(process.cwd(), 'docs/production-test')
    : path.resolve(process.cwd(), '../../docs/production-test');
  if (!fs.existsSync(logDir)) {
    fs.mkdirSync(logDir, { recursive: true });
  }
  const logFile = path.join(logDir, 'api-requests.log');

  app.use((req: any, res: any, next: any) => {
    const start = Date.now();
    res.on('finish', () => {
      const duration = Date.now() - start;
      const logLine = `[${new Date().toISOString()}] ${req.method} ${req.originalUrl || req.url} ${res.statusCode} ${duration}ms\n`;
      fs.appendFile(logFile, logLine, () => {});
    });
    next();
  });

  const cookieMiddleware = typeof cookieParser === 'function' ? cookieParser : (cookieParser as any).default;
  if (typeof cookieMiddleware === 'function') {
    app.use(cookieMiddleware());
  }

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  app.useGlobalFilters(new GlobalExceptionFilter());

  // Swagger OpenAPI Setup
  const config = new DocumentBuilder()
    .setTitle('End-to-End Accounting Platform API')
    .setDescription('Authoritative Double-Entry Accounting, GST Compliance & Tally Integration API')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('v1/docs', app, document);

  const port = process.env.PORT || 4000;
  await app.listen(port);
  logger.log(`Accounting API running on http://localhost:${port}`);
  logger.log(`OpenAPI documentation available on http://localhost:${port}/v1/docs`);
}

bootstrap().catch((err) => {
  console.error('Failed to start API:', err);
  process.exit(1);
});

