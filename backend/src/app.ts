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
