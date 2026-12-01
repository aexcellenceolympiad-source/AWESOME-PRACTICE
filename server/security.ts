import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import { db, getSetting, setSetting } from './db.ts';

let cachedSessionSecret: string | null = null;

function getSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length > 0) {
    return envSecret;
  }
  if (cachedSessionSecret) {
    return cachedSessionSecret;
  }
  const stored = getSetting('runtime_session_secret', '');
  if (stored && stored.length >= 32) {
    cachedSessionSecret = stored;
    return stored;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  setSetting('runtime_session_secret', generated);
  cachedSessionSecret = generated;
  return generated;
}

function getFirebaseProjectId(): string {
  const fromEnv = process.env.FIREBASE_PROJECT_ID?.trim();
  if (fromEnv) return fromEnv;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      if (parsed.projectId) return parsed.projectId;
    }
  } catch {
    // Ignore parse failures and fall back
  }
  return '';
}

export interface SessionPayload {
  role: 'student' | 'admin';
  sub: string;
  studentId?: number;
  sid?: string;
  did?: string;
  exp: number;
}

export interface GoogleRegistrationPayload {
  purpose: 'google_signup';
  email: string;
  name: string;
  googleUid: string;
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

export function signToken(payload: Omit<SessionPayload, 'exp'>, ttlSeconds = 60 * 60 * 24 * 7): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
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

export function signGoogleRegistrationToken(
  payload: Omit<GoogleRegistrationPayload, 'purpose' | 'exp'>,
  ttlSeconds = 60 * 20
): string {
  const fullPayload: GoogleRegistrationPayload = {
    ...payload,
    purpose: 'google_signup',
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyGoogleRegistrationToken(token: string): GoogleRegistrationPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as GoogleRegistrationPayload;
    if (parsed.purpose !== 'google_signup' || !parsed.email || !parsed.googleUid) {
      return null;
    }
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function fetchGoogleFirebaseCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedGoogleCerts && now < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!resp.ok) {
    throw new Error(`Unable to fetch Google Auth certificates (HTTP ${resp.status}).`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await resp.json()) as Record<string, string>;
  cachedGoogleCerts = {
    certs,
    expiresAt: now + Math.max(60, maxAgeSec) * 1000,
  };
  return certs;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<{
  uid: string;
  email: string;
  name: string;
}> {
  const projectId = getFirebaseProjectId();
  if (!projectId) {
    throw new Error('Google Sign-In project ID is not configured on the server.');
  }

  const segments = idToken.split('.');
  if (segments.length !== 3) {
    throw new Error('Invalid Google ID token format.');
  }
  const [encodedHeader, encodedPayload, encodedSig] = segments;
  if (!encodedHeader || !encodedPayload || !encodedSig) {
    throw new Error('Incomplete Google ID token.');
  }

  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  try {
    header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
  } catch {
    throw new Error('Malformed Google ID token.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Google token signing algorithm.');
  }

  let certs = await fetchGoogleFirebaseCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await fetchGoogleFirebaseCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Google token signing key not recognized.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${encodedHeader}.${encodedPayload}`);
  verifier.end();
  const signatureValid = verifier.verify(certPem, Buffer.from(encodedSig, 'base64url'));
  if (!signatureValid) {
    throw new Error('Google ID token signature verification failed.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) {
    throw new Error('Google token audience does not match this portal.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Google token issuer mismatch.');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new Error('Google token subject is invalid.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Google sign-in token expired. Please try again.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Google sign-in token issue time is invalid.');
  }
  if (typeof payload.auth_time !== 'number' || payload.auth_time > nowSec + 300) {
    throw new Error('Google sign-in auth time is invalid.');
  }
  if (typeof payload.email !== 'string' || !payload.email.includes('@') || payload.email_verified !== true) {
    throw new Error('A verified Google email account is required.');
  }

  return {
    uid: payload.sub,
    email: payload.email.trim().toLowerCase(),
    name: typeof payload.name === 'string' ? payload.name.trim() : '',
  };
}

export function extractBearer(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  return authHeader.slice(7).trim();
}

export function requireStudent(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in with Google.' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload || payload.role !== 'student' || !payload.studentId) {
    res.status(401).json({ error: 'Invalid or expired student session. Please sign in with Google.' });
    return;
  }

  const studentRow = db
    .prepare('SELECT id, active_session_id, active_device_id FROM students WHERE id = ?')
    .get(payload.studentId) as { id: number; active_session_id: string; active_device_id: string } | undefined;

  if (!studentRow) {
    res.status(401).json({ error: 'Student account not found. Please sign in with Google again.', code: 'STUDENT_NOT_FOUND' });
    return;
  }

  const sameActiveDevice = Boolean(
    payload.did && studentRow.active_device_id && studentRow.active_device_id === payload.did
  );
  const sameActiveSession = Boolean(
    studentRow.active_session_id && payload.sid && studentRow.active_session_id === payload.sid
  );

  if (!studentRow.active_session_id || (!sameActiveSession && !sameActiveDevice)) {
    res.status(401).json({
      error: 'Session closed because you signed out or logged in from another device. Please Sign in with Google again.',
      code: 'SESSION_REPLACED',
    });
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
