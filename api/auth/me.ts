import type { ServerResponse } from 'node:http';
import { parseCookies, sendJson, SESSION_COOKIE, verifySessionCookieValue, type ApiRequest } from '../_lib/auth.js';

export default async function handler(req: ApiRequest, res: ServerResponse) {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
  const session = verifySessionCookieValue(parseCookies(req)[SESSION_COOKIE]);
  if (!session) return sendJson(res, 200, { authenticated: false, authRequired: true });
  return sendJson(res, 200, { authenticated: true, authRequired: true, email: session.email });
}
