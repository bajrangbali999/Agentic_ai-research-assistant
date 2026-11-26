import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ResearchStreamEvent } from './src/types/research.ts';
import { runResearchAgent } from './server/researchAgent.ts';
import { AgentWorkflowError } from './server/tavilyClient.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/research', async (req, res) => {
    const rawQuery = typeof req.body?.query === 'string' ? req.body.query.trim() : '';

    if (rawQuery.length < 3) {
      res.status(400).json({
        error: 'Please enter a research question with at least 3 characters.',
      });
      return;
    }

    if (rawQuery.length > 1000) {
      res.status(400).json({
        error: 'Research questions must be 1,000 characters or fewer.',
      });
      return;
    }

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const emit = (event: ResearchStreamEvent) => {
      if (!res.writableEnded && !abortController.signal.aborted) {
        res.write(`${JSON.stringify(event)}\n`);
      }
    };

    try {
      await runResearchAgent(rawQuery, emit, abortController.signal);
    } catch (err) {
      if (abortController.signal.aborted) {
        return;
      }
      if (err instanceof AgentWorkflowError) {
        emit({
          type: 'error',
          code: err.code,
          message: err.message,
          recoverable: err.recoverable,
        });
      } else {
        emit({
          type: 'error',
          code: 'UNEXPECTED_ERROR',
          message: 'An unexpected error occurred while running the research agent. Please try again.',
          recoverable: true,
        });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
