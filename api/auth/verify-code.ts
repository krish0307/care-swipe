import type { ServerResponse } from 'node:http';
import {
  createSessionCookieValue,
  formatCookie,
  isSecureRequest,
  OTP_COOKIE,
  parseCookies,
  readJsonBody,
  sendJson,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  verifyOtpCookieValue,
  type ApiRequest,
} from '../_lib/auth.js';

export default async function handler(req: ApiRequest, res: ServerResponse) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
  let body: unknown;
  try {
    body = await readJsonBody(req);
  } catch {
    return sendJson(res, 400, { error: 'Invalid JSON body' });
  }
  const code = typeof (body as { code?: unknown })?.code === 'string' ? (body as { code: string }).code : '';
  const session = verifyOtpCookieValue(parseCookies(req)[OTP_COOKIE], code);
  if (!session) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return sendJson(res, 401, { error: 'Invalid or expired code' });
  }
  const secure = isSecureRequest(req);
  return sendJson(res, 200, { authenticated: true, email: session.email }, {
    'set-cookie': [
      formatCookie(SESSION_COOKIE, createSessionCookieValue(session.email), SESSION_TTL_SECONDS, secure),
      formatCookie(OTP_COOKIE, '', 0, secure),
    ],
  });
}
