import type { ServerResponse } from 'node:http';
import { formatCookie, isSecureRequest, OTP_COOKIE, sendJson, SESSION_COOKIE, type ApiRequest } from '../_lib/auth.js';

export default async function handler(req: ApiRequest, res: ServerResponse) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
  const secure = isSecureRequest(req);
  return sendJson(res, 200, { ok: true }, {
    'set-cookie': [
      formatCookie(SESSION_COOKIE, '', 0, secure),
      formatCookie(OTP_COOKIE, '', 0, secure),
    ],
  });
}
