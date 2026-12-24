import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import authRouter from './routes/auth.js';
import { createHealthRouter } from './routes/health.js';
import { createStoresRouter } from './routes/stores.js';
import { createChatRouter } from './routes/chat.js';
import { createActivityRouter } from './routes/activity.js';

export function createApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors({ origin: config.CORS_ORIGIN, credentials: true }));
  app.use(express.json({ limit: '1mb' }));

  app.use('/', createHealthRouter());
  app.use('/api/auth', authRouter);
  app.use('/api/stores', createStoresRouter());
  app.use('/api/chat', createChatRouter());
  app.use('/api/activity', createActivityRouter());

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[server] Unhandled error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: config.NODE_ENV === 'production' ? 'Internal server error' : err.message },
    });
  });
  return app;
}
