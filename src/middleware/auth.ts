import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';

const IN_MEMORY_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env['SESSION_SECRET']?.trim() || IN_MEMORY_SESSION_SECRET;
}

export function getAdminEmailAllowlist(): Set<string> {
  const configured = (process.env['ADMIN_EMAILS'] || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return new Set([
    'amanupad1@gmail.com',
    'shakeelrais.sr@gmail.com',
    ...configured,
  ]);
}

export function createSignedToken(payload: Record<string, unknown>, ttlSeconds = 60 * 60 * 12): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = Buffer.from(JSON.stringify({ ...payload, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifySignedToken<T extends Record<string, unknown>>(token: string): T | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T & { exp?: number };
    if (typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, storedHash: string, salt: string): boolean {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  dbUser?: typeof users.$inferSelect;
  isAdmin?: boolean;
  adminEmail?: string;
}

export async function upsertUserFromToken(decoded: DecodedIdToken) {
  const email = (decoded.email || '').toLowerCase();
  const isDefaultAdmin = getAdminEmailAllowlist().has(email);
  const name = typeof decoded.name === 'string' ? decoded.name : '';

  const existing = await db.select().from(users).where(eq(users.uid, decoded.uid)).limit(1);
  if (existing[0]) {
    const nextRole = isDefaultAdmin ? 'admin' : existing[0].role;
    const updated = await db
      .update(users)
      .set({
        email: email || existing[0].email,
        name: name || existing[0].name,
        role: nextRole,
        updatedAt: new Date(),
      })
      .where(eq(users.uid, decoded.uid))
      .returning();
    return updated[0];
  }

  const inserted = await db
    .insert(users)
    .values({
      uid: decoded.uid,
      email: email || `${decoded.uid}@cutzone.local`,
      name,
      role: isDefaultAdmin ? 'admin' : 'customer',
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: {
        email: email || `${decoded.uid}@cutzone.local`,
        updatedAt: new Date(),
      },
    })
    .returning();
  return inserted[0];
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing authentication token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty authentication token' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    req.dbUser = await upsertUserFromToken(decoded);
    req.isAdmin = req.dbUser.role === 'admin' || getAdminEmailAllowlist().has((decoded.email || '').toLowerCase());
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid authentication token' });
  }
};

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next();
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    next();
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    req.dbUser = await upsertUserFromToken(decoded);
    req.isAdmin = req.dbUser.role === 'admin' || getAdminEmailAllowlist().has((decoded.email || '').toLowerCase());
  } catch {
    // Ignore invalid optional auth
  }
  next();
};

export const requireAdmin = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Admin authentication required' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }

  // 1. Check custom HMAC-signed admin session token (for passcode admin login)
  const adminSession = verifySignedToken<{ type?: string; email?: string }>(token);
  if (adminSession && adminSession.type === 'admin_session') {
    req.isAdmin = true;
    req.adminEmail = adminSession.email || 'admin@cutzone';
    next();
    return;
  }

  // 2. Otherwise verify Firebase ID token and check admin role
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    req.dbUser = await upsertUserFromToken(decoded);
    const isAllowed =
      req.dbUser.role === 'admin' ||
      getAdminEmailAllowlist().has((decoded.email || '').toLowerCase());
    if (!isAllowed) {
      res.status(403).json({ error: 'Forbidden: Admin access required' });
      return;
    }
    req.isAdmin = true;
    req.adminEmail = decoded.email || '';
    next();
  } catch (error) {
    console.error('Admin auth verification error:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid admin token' });
  }
};
