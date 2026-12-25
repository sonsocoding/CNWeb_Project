import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import hpp from 'hpp';
import { prisma } from './db';


import { errorMiddleware } from './middlewares/error.middleware';
import { dbLoggerMiddleware } from './middlewares/logger.middleware';
import { setupSwagger } from './config/swagger';

export const app = express();
app.set('etag', false);

// If running behind a reverse proxy (Nginx/Traefik/Cloudflare), set TRUST_PROXY=true
// so `req.protocol` and secure cookies work correctly.
if (String(process.env.TRUST_PROXY ?? '').toLowerCase() === 'true') {
  app.set('trust proxy', 1);
}

app.use(helmet());

// 1. Khai báo danh sách các domain được phép gọi vào API
const allowedOrigins = [
  process.env.CLIENT_URL ? process.env.CLIENT_URL.trim().replace(/\/$/, '') : null, // Link Production (CloudFront, strip trailing slash)
  'http://localhost:4200',               // Link Local (Angular)
  'http://localhost:3000'                // Đôi khi cần cho Swagger/Postman
].filter(Boolean);

// 2. Kích hoạt Middleware CORS
app.use(cors({
  origin: function (origin, callback) {
    // Cho phép các request không có origin (như Postman hoặc Mobile App)
    if (!origin) return callback(null, true);

    if (allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      // Log ra để biết thằng nào đang bị chặn nếu cần debug
      console.warn(`CORS blocked for origin: ${origin}`);
      callback(new Error('CORS policy: Origin not allowed'));
    }
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  credentials: true // BẮT BUỘC phải là true vì bác đang dùng Cookie/Refresh Token
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(hpp());
app.use(cookieParser());
app.use(dbLoggerMiddleware);

setupSwagger(app);

const success = (data: unknown, message = 'OK', meta: unknown = null) => ({
  success: true,
  message,
  data,
  meta,
});

app.get('/api/health', async (_req: Request, res: Response) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json(success(null, 'Server and database are running.'));
  } catch (error) {
    res.status(500).json({ success: false, message: 'Database connection failed', error });
  }
});


app.use(errorMiddleware);
