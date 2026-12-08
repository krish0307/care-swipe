import { randomInt } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import {
  createOtpCookieValue,
  formatCookie,
  isEmailAllowed,
  isSecureRequest,
  OTP_COOKIE,
  OTP_TTL_SECONDS,
  readJsonBody,
  sendJson,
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
  const email = typeof (body as { email?: unknown })?.email === 'string'
    ? (body as { email: string }).email.trim().toLowerCase()
    : '';
  if (!email || !email.includes('@')) return sendJson(res, 400, { error: 'Valid email is required' });
  if (!isEmailAllowed(email)) return sendJson(res, 403, { error: 'Email not authorized' });

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return sendJson(res, 500, { error: 'Email service is not configured' });
  const code = randomInt(100000, 1000000).toString();
  const from = process.env.RESEND_FROM || 'Care Swipe <onboarding@resend.dev>';
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [email],
      subject: `Your Care Swipe sign-in code: ${code}`,
      text: `Your Care Swipe sign-in code is ${code}. It expires in 5 minutes. If you did not request it, you can ignore this email.`,
      html: `<p>Your Care Swipe sign-in code is <strong style="font-size:24px;letter-spacing:4px">${code}</strong>.</p><p>It expires in 5 minutes. If you did not request it, you can ignore this email.</p>`,
    }),
  });
  if (!response.ok) return sendJson(res, 502, { error: 'Could not send sign-in email' });

  const cookie = formatCookie(OTP_COOKIE, createOtpCookieValue(email, code), OTP_TTL_SECONDS, isSecureRequest(req));
  return sendJson(res, 200, { ok: true }, { 'set-cookie': cookie });
}
