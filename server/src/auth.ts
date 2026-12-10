import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { NextFunction, Request, Response } from 'express';
import { db, newId, nowIso } from './db.js';
import { env } from './env.js';

const scrypt = promisify(scryptCb) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

const KEYLEN = 64;
export const SESSION_COOKIE = 'vl_session';

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, KEYLEN);
  return `scrypt$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const salt = Buffer.from(saltB64, 'base64');
  const expected = Buffer.from(hashB64, 'base64');
  const derived = await scrypt(password, salt, expected.length);
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

export type UserRow = { id: string; email: string; created_at: string };

export function createSession(userId: string): { id: string; expiresAt: string } {
  const id = newId() + newId();
  const expires = new Date(Date.now() + env.sessionDays * 86_400_000);
  db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    id,
    userId,
    nowIso(),
    expires.toISOString(),
  );
  return { id, expiresAt: expires.toISOString() };
}

export function destroySession(id: string): void {
  db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
}

/** Resolve the signed-in user from the session cookie, or null. */
export function userFromRequest(req: Request): UserRow | null {
  const raw = (req as Request & { cookies?: Record<string, string> }).cookies?.[SESSION_COOKIE];
  if (!raw) return null;
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.created_at, s.expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = ?`,
    )
    .get(raw) as (UserRow & { expires_at: string }) | undefined;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    destroySession(raw);
    return null;
  }
  return { id: row.id, email: row.email, created_at: row.created_at };
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: UserRow;
  }
}

/** Every /api route below this middleware is scoped to req.user.id. */
export function requireUser(req: Request, res: Response, next: NextFunction): void {
  const user = userFromRequest(req);
  if (!user) {
    res.status(401).json({ error: 'not_signed_in' });
    return;
  }
  req.user = user;
  next();
}

export function setSessionCookie(res: Response, sessionId: string, expiresAt: string): void {
  res.cookie(SESSION_COOKIE, sessionId, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.nodeEnv === 'production' && process.env.COOKIE_INSECURE !== '1',
    expires: new Date(expiresAt),
    path: '/',
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}
