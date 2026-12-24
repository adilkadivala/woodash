import type { Request, Response, NextFunction } from 'express';
import { parseCookie } from 'cookie';
import { verifySession } from './sessions.js';
import type { Principal } from './principal.js';

declare global {
  namespace Express {
    interface Request {
      principal?: Principal;
    }
  }
}

/** Require a valid session cookie ('sid'). */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const sid = parseCookie(req.headers.cookie || '').sid;
    const session = sid ? await verifySession(sid) : null;
    if (!session) {
      res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Sign in required' } });
      return;
    }
    req.principal = { userId: session.userId };
    next();
  } catch (error) {
    next(error);
  }
}
