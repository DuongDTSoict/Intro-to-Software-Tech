import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import express from 'express';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { loadEnvFile } from './common/env';
import { requestContextMiddleware } from './common/request-context';

loadEnvFile();

function assertRequiredEnv() {
  const missing: string[] = [];
  if (!process.env.DATABASE_URL?.trim()) missing.push('DATABASE_URL');
  if (!process.env.JWT_SECRET?.trim()) missing.push('JWT_SECRET');
  if (!process.env.JWT_REFRESH_SECRET?.trim()) missing.push('JWT_REFRESH_SECRET');
  if (missing.length) {
    throw new Error(`Thiếu biến môi trường bắt buộc trong server/.env: ${missing.join(', ')}`);
  }
  if (process.env.NODE_ENV === 'production') {
    if (/doi-chuoi|dev/i.test(process.env.JWT_SECRET!)) {
      throw new Error('JWT_SECRET đang là giá trị mẫu — không được chạy ở môi trường production');
    }
    if (/doi-chuoi|dev/i.test(process.env.JWT_REFRESH_SECRET!)) {
      throw new Error('JWT_REFRESH_SECRET đang là giá trị mẫu — không được chạy ở môi trường production');
    }
    if (!process.env.DATA_KEY?.trim() || process.env.DATA_KEY.length < 32) {
      throw new Error('DATA_KEY phải được đặt (≥ 32 ký tự) ở môi trường production');
    }
  }
}

async function bootstrap() {
  assertRequiredEnv();

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.TRUST_PROXY || 'loopback');
  app.use(requestContextMiddleware);

  // Header bảo mật cơ bản
  app.use((_req: any, res: any, next: any) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Chỉ mở giới hạn 15MB cho endpoint upload kết quả cận lâm sàng; các route khác tối đa 1MB.
  app.use('/api/doctor/lab-orders', express.json({ limit: '15mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  app.setGlobalPrefix('api');

  const corsOrigin = process.env.CORS_ORIGIN?.trim();
  app.enableCors(
    corsOrigin
      ? { origin: corsOrigin.split(',').map((s) => s.trim()).filter(Boolean) }
      : undefined,
  );

  const webDist = path.resolve(__dirname, '..', '..', 'web', 'dist');
  if (fs.existsSync(webDist)) {
    // Cache dài hạn cho bundle có hash trong /assets; index.html luôn kiểm tra mới.
    app.useStaticAssets(webDist, {
      setHeaders: (res: any, filePath: string) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (path.basename(filePath) === 'index.html') {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    });
    app.use((req: any, res: any, next: any) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
      if (req.path.startsWith('/assets/') || path.extname(req.path)) {
        return res.status(404).end();
      }
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  if (process.env.NODE_ENV !== 'production' || process.env.ENABLE_SWAGGER === 'true') {
    SwaggerModule.setup(
      'api/docs',
      app,
      SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('Phòng khám API').addBearerAuth().build()),
    );
  }

  const port = Number(process.env.PORT) || 3000;
  await app.listen(port);
  console.log(`Máy chủ chạy tại http://localhost:${port}  (API: /api${process.env.NODE_ENV !== 'production' || process.env.ENABLE_SWAGGER === 'true' ? ', tài liệu: /api/docs' : ''})`);
}

bootstrap().catch((e) => {
  console.error('Khởi động máy chủ thất bại:', e?.message ?? e);
  process.exit(1);
});
