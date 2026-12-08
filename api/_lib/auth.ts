import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export interface ApiRequest extends IncomingMessage {
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}

export const OTP_COOKIE = 'cs_otp';
export const SESSION_COOKIE = 'cs_session';
export const OTP_TTL_SECONDS = 300;
export const SESSION_TTL_SECONDS = 2_592_000;

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function authSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET is not configured');
  return secret;
}

function base64Url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

function sign(value: string): string {
  return createHmac('sha256', authSecret()).update(value).digest('base64url');
}

function equalSignature(actual: string, expected: string): boolean {
  const actualBuffer = Buffer.from(actual, 'base64url');
  const expectedBuffer = Buffer.from(expected, 'base64url');
  if (actualBuffer.length !== expectedBuffer.length) return false;
  return timingSafeEqual(actualBuffer, expectedBuffer);
}

function encodePayload(payload: object): string {
  return base64Url(JSON.stringify(payload));
}

function decodePayload<T extends { exp: number }>(payloadB64: string): T | null {
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as T;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.exp !== 'number') return null;
    if (parsed.exp <= nowSeconds()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isEmailAllowed(email: string): boolean {
  const allowed = (process.env.ALLOWED_EMAIL ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(email.trim().toLowerCase());
}

export function parseCookies(req: IncomingMessage): Record<string, string> {
  const header = req.headers.cookie;
  const raw = Array.isArray(header) ? header.join(';') : header ?? '';
  const cookies: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}

export async function readJsonBody(req: ApiRequest): Promise<unknown> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') return req.body.trim() ? JSON.parse(req.body) : {};
    return req.body;
  }
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return raw.trim() ? JSON.parse(raw) : {};
}

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string | string[]> = {},
): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  for (const [name, value] of Object.entries(extraHeaders)) res.setHeader(name, value);
  res.end(JSON.stringify(body));
}

export function formatCookie(name: string, value: string, maxAge: number, secure: boolean): string {
  return `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

export function isSecureRequest(req: IncomingMessage): boolean {
  if (Boolean(process.env.VERCEL)) return true;
  const proto = req.headers['x-forwarded-proto'];
  return Array.isArray(proto) ? proto.includes('https') : proto === 'https';
}

export function createOtpCookieValue(email: string, code: string): string {
  const payload = {
    email: email.trim().toLowerCase(),
    exp: nowSeconds() + OTP_TTL_SECONDS,
    nonce: randomBytes(16).toString('base64url'),
  };
  const payloadB64 = encodePayload(payload);
  return `${payloadB64}.${sign(`${payloadB64}:${code.trim()}`)}`;
}

export function verifyOtpCookieValue(token: string | undefined, code: string): { email: string } | null {
  if (!token) return null;
  const [payloadB64, signature, extra] = token.split('.');
  if (!payloadB64 || !signature || extra !== undefined) return null;
  const payload = decodePayload<{ email: string; exp: number; nonce: string }>(payloadB64);
  if (!payload || typeof payload.email !== 'string' || typeof payload.nonce !== 'string') return null;
  const expected = sign(`${payloadB64}:${code.trim()}`);
  if (!equalSignature(signature, expected)) return null;
  return { email: payload.email };
}

export function createSessionCookieValue(email: string): string {
  const payload = {
    email: email.trim().toLowerCase(),
    exp: nowSeconds() + SESSION_TTL_SECONDS,
  };
  const payloadB64 = encodePayload(payload);
  return `${payloadB64}.${sign(payloadB64)}`;
}

export function verifySessionCookieValue(token: string | undefined): { email: string } | null {
  if (!token) return null;
  const [payloadB64, signature, extra] = token.split('.');
  if (!payloadB64 || !signature || extra !== undefined) return null;
  const payload = decodePayload<{ email: string; exp: number }>(payloadB64);
  if (!payload || typeof payload.email !== 'string') return null;
  if (!equalSignature(signature, sign(payloadB64))) return null;
  return { email: payload.email };
}

export function requireSession(req: ApiRequest, res: ServerResponse): { email: string } | null {
  const session = verifySessionCookieValue(parseCookies(req)[SESSION_COOKIE]);
  if (!session) {
    sendJson(res, 401, { error: 'Unauthorized' });
    return null;
  }
  return session;
}
