import { Router } from 'express';
import { stringifySetCookie } from 'cookie';
import { prisma } from '../db/client.js';
import { config } from '../config.js';
import { parseCookie } from 'cookie';
import { verifyPassword } from '../auth/passwords.js';
import { createSession, deleteSession } from '../auth/sessions.js';
import { requireAuth } from '../auth/middleware.js';
import { loginLimiter } from '../security/rateLimit.js';

const router = Router();

/**
 * POST /login - Email + password login
 * Sets HttpOnly session cookie on success.
 */
router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Email and password are required' } });
    return;
  }

  const limitKey = `${req.ip}|${String(email).toLowerCase()}`;
  if (!loginLimiter.hit(limitKey)) {
    res.setHeader('Retry-After', String(loginLimiter.retryAfterSec(limitKey)));
    res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many login attempts. Try again later.' } });
    return;
  }

  // Find user by email
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  if (!user) {
    res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } });
    return;
  }

  // Verify password
  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } });
    return;
  }

  // Create session
  const sessionId = await createSession(user.id);

  // Set cookie
  res.setHeader('Set-Cookie', stringifySetCookie({
    name: 'sid',
    value: sessionId,
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60,
    secure: config.COOKIE_SECURE,
  }));

  res.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
    },
  });
});

/**
 * POST /logout - Clear session and cookie
 */
router.post('/logout', async (req, res) => {
  const cookies = parseCookie(req.headers.cookie || '');
  if (cookies.sid) {
    await deleteSession(cookies.sid).catch(() => undefined);
  }

  // Clear cookie
  res.setHeader('Set-Cookie', stringifySetCookie({
    name: 'sid',
    value: '',
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
    secure: config.COOKIE_SECURE,
  }));

  res.status(204).end();
});

/**
 * GET /me - Get current user info
 */
router.get('/me', requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.principal!.userId },
    select: {
      id: true,
      email: true,
      name: true,
      createdAt: true,
    },
  });

  if (!user) {
    res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'User not found' } });
    return;
  }

  res.json({ user });
});

export default router;
