import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { requestContextMiddleware } from './common/request-context';

// Nạp .env đơn giản (không cần thêm thư viện).
const envFile = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Chỉ tin X-Forwarded-For khi request đi qua proxy trên chính máy này (ngrok, Vite dev) để lấy IP thật của người dùng.
  app.set('trust proxy', 'loopback');
  app.use(requestContextMiddleware);
  app.setGlobalPrefix('api');
  app.useBodyParser('json', { limit: '15mb' }); // tệp kết quả gửi dạng base64
  app.enableCors();

  const webDist = path.resolve(__dirname, '..', '..', 'web', 'dist');
  if (fs.existsSync(webDist)) {
    // Bản build của giao diện được phục vụ cùng cổng; mọi đường dẫn không phải /api trả về index.html.
    app.useStaticAssets(webDist);
    app.use((req: any, res: any, next: any) => {
      if (req.method === 'GET' && !req.path.startsWith('/api')) return res.sendFile(path.join(webDist, 'index.html'));
      next();
    });
  }

  SwaggerModule.setup(
    'api/docs',
    app,
    SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('Phòng khám API').addBearerAuth().build()),
  );

  const port = Number(process.env.PORT) || 3000;
  await app.listen(port);
  console.log(`Máy chủ chạy tại http://localhost:${port}  (API: /api, tài liệu: /api/docs)`);
}
bootstrap();
