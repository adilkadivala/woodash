import { Router } from 'express';
import { requireAuth } from '../auth/middleware.js';
import { prisma } from '../db/client.js';

export function createActivityRouter(): Router {
  const router = Router();

  /** Agent actions, newest first, cursor-paginated by id. */
  router.get('/', requireAuth, async (req, res) => {
    const limit = Math.min(parseInt(String(req.query.limit ?? '50')) || 50, 200);
    const cursor = req.query.cursor ? parseInt(String(req.query.cursor)) : undefined;
    const where: Record<string, unknown> = { userId: req.principal!.userId };
    if (req.query.store) where.storeSlug = String(req.query.store);
    if (req.query.outcome) where.outcome = String(req.query.outcome);

    const logs = await prisma.activityLog.findMany({
      where,
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      orderBy: { id: 'desc' },
    });
    let next: number | undefined;
    if (logs.length > limit) {
      logs.pop();
      next = logs[logs.length - 1].id;
    }
    res.json({ logs, cursor: next });
  });

  return router;
}
