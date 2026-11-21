import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getSetting, setSetting } from './db.ts';

const RUNTIME_SESSION_SECRET = process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length > 0
  ? process.env.SESSION_SECRET.trim()
  : crypto.randomBytes(32).toString('hex');

export interface SessionPayload {
  role: 'student' | 'admin';
  sub: string;
  studentId?: number;
  exp: number;
}

export interface AuthedRequest extends Request {
  auth?: SessionPayload;
}

export function hashSecret(raw: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(raw, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyHashedSecret(raw: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(raw, salt, 64);
  const storedBuf = Buffer.from(hashHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function hashOtp(otp: string, challengeId: string): string {
  return crypto.createHmac('sha256', RUNTIME_SESSION_SECRET).update(`${challengeId}:${otp}`).digest('hex');
}

export function verifyOtpHash(otp: string, challengeId: string, expectedHex: string): boolean {
  const actual = Buffer.from(hashOtp(otp, challengeId), 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function signToken(payload: Omit<SessionPayload, 'exp'>, ttlSeconds = 60 * 60 * 24 * 7): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto.createHmac('sha256', RUNTIME_SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', RUNTIME_SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractBearer(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  return authHeader.slice(7).trim();
}

export function requireStudent(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload || payload.role !== 'student' || !payload.studentId) {
    res.status(401).json({ error: 'Invalid or expired student session.' });
    return;
  }
  req.auth = payload;
  next();
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Admin authentication required.' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload || payload.role !== 'admin') {
    res.status(401).json({ error: 'Invalid or expired admin session.' });
    return;
  }
  req.auth = payload;
  next();
}

export function getAdminAuthStatus(): { setupRequired: boolean; usesEnvPasscode: boolean } {
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass && envPass.length > 0) {
    return { setupRequired: false, usesEnvPasscode: true };
  }
  const dbHash = getSetting('admin_password_hash', '');
  return { setupRequired: dbHash.length === 0, usesEnvPasscode: false };
}

export function claimFirstAdminPassword(password: string): boolean {
  const status = getAdminAuthStatus();
  if (!status.setupRequired) {
    return false;
  }
  setSetting('admin_password_hash', hashSecret(password));
  return true;
}

export function verifyAdminPassword(password: string): boolean {
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass && envPass.length > 0) {
    const a = crypto.createHash('sha256').update(password).digest();
    const b = crypto.createHash('sha256').update(envPass).digest();
    return crypto.timingSafeEqual(a, b);
  }
  const dbHash = getSetting('admin_password_hash', '');
  if (!dbHash) return false;
  return verifyHashedSecret(password, dbHash);
}
