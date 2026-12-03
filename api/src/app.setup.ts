import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

/** HTTP settings shared by main.ts and the e2e tests, so tests hit the real setup. */
export function configureApp(app: INestApplication) {
  app.setGlobalPrefix('api/v1');
  // Security headers on every API answer: no MIME sniffing, never shown inside another
  // site's frame, no full URLs leaked to other sites, and no "X-Powered-By: Express".
  app.getHttpAdapter().getInstance().disable?.('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true, // apply DTO defaults and @Type conversions (dates, numbers)
    }),
  );
  app.enableCors({
    origin: (process.env.CORS_ORIGINS ?? 'http://localhost:3000')
      .split(',')
      .map((o) => o.trim()),
  });
}
