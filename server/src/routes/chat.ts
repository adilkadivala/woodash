import { Router } from 'express';
import { z } from 'zod/v4';
import { requireAuth } from '../auth/middleware.js';
import { prisma } from '../db/client.js';
import { runAgentTurn } from '../agent/agent.js';
import { RateLimiter } from '../security/rateLimit.js';

/** Agent turns per user per minute: each turn can make many paid model calls. */
const turnLimiter = new RateLimiter(Number(process.env.CHAT_RATE_LIMIT_PER_MIN ?? 10), 60_000);
const running = new Set<string>();

export function createChatRouter(): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/conversations', async (req, res) => {
    const conversations = await prisma.conversation.findMany({
      where: { userId: req.principal!.userId },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, userId: true, title: true, createdAt: true, updatedAt: true },
    });
    res.json({ conversations });
  });

  router.post('/conversations', async (req, res) => {
    const title = typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim().slice(0, 80) : 'New chat';
    const conversation = await prisma.conversation.create({
      data: { userId: req.principal!.userId, title },
      select: { id: true, userId: true, title: true, createdAt: true, updatedAt: true },
    });
    res.status(201).json({ conversation });
  });

  router.delete('/conversations/:id', async (req, res) => {
    await prisma.conversation.deleteMany({ where: { id: req.params.id, userId: req.principal!.userId } });
    res.status(204).end();
  });

  router.get('/conversations/:id/messages', async (req, res) => {
    const conv = await prisma.conversation.findFirst({ where: { id: req.params.id, userId: req.principal!.userId } });
    if (!conv) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Conversation not found' } });
      return;
    }
    const messages = await prisma.message.findMany({ where: { conversationId: conv.id }, orderBy: { createdAt: 'asc' } });
    res.json({ messages });
  });

  /** Send a message; the reply streams back as server-sent events. */
  router.post('/conversations/:id/messages', async (req, res) => {
    const body = z.object({ message: z.string().min(1).max(8000) }).safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Message must be 1-8000 characters' } });
      return;
    }
    const userId = req.principal!.userId;
    const conv = await prisma.conversation.findFirst({ where: { id: req.params.id, userId } });
    if (!conv) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Conversation not found' } });
      return;
    }
    if (running.has(conv.id)) {
      res.status(409).json({ error: { code: 'BUSY', message: 'The agent is still working on this conversation' } });
      return;
    }
    if (!turnLimiter.hit(userId)) {
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many messages. Wait a minute.' } });
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    // Comments keep proxies from closing the stream while a slow tool runs (shop creation).
    const keepAlive = setInterval(() => res.write(': keep-alive\n\n'), 15_000);
    running.add(conv.id);
    try {
      await runAgentTurn(userId, conv.id, body.data.message, res);
    } finally {
      clearInterval(keepAlive);
      running.delete(conv.id);
    }
  });

  return router;
}
