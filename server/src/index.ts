import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import multer from 'multer';
import { env } from './env.js';
import { providerInfo } from './llm/provider.js';
import { router } from './routes/index.js';

const app = express();

app.use(
  cors({
    origin: (origin, cb) => cb(null, true),
    credentials: true,
  }),
);
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

app.get('/api/health', (_req, res) => {
  const info = providerInfo();
  res.json({ ok: true, provider: info.name, model: info.model, embeddings: info.embeddings });
});

app.use('/api', router);

app.use((_req, res) => {
  res.status(404).json({ error: 'not_found' });
});

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof multer.MulterError) {
    const tooBig = err.code === 'LIMIT_FILE_SIZE';
    res.status(tooBig ? 413 : 400).json({
      error: tooBig ? 'file_too_large' : 'upload_failed',
      detail: tooBig ? `Max upload is ${env.ingest.maxUploadBytes / (1024 * 1024)} MB.` : err.message,
    });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'internal_error' });
});

app.listen(env.port, () => {
  const info = providerInfo();
  console.log(`[api] listening on http://localhost:${env.port}`);
  console.log(`[api] provider=${info.name} model=${info.model} embeddings=${info.embeddings}`);
  console.log(`[api] data dir: ${env.dataDir}`);
});
