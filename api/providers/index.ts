import type { ServerResponse } from 'node:http';
import { requireSession, sendJson, type ApiRequest } from '../_lib/auth.js';
import { fetchProvidersFromGitHub } from '../_lib/github.js';

export default async function handler(req: ApiRequest, res: ServerResponse) {
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
  if (!requireSession(req, res)) return;
  try {
    const { providers } = await fetchProvidersFromGitHub();
    return sendJson(res, 200, providers);
  } catch {
    return sendJson(res, 502, { error: 'Could not load providers from GitHub' });
  }
}
