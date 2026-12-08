import type { ServerResponse } from 'node:http';
import { readJsonBody, requireSession, sendJson, type ApiRequest } from '../_lib/auth.js';
import { patchProviderInGitHub, validStatuses } from '../_lib/github.js';

function providerId(req: ApiRequest): string {
  const queryId = req.query?.id;
  if (typeof queryId === 'string' && queryId) return queryId;
  const match = (req.url ?? '').match(/\/api\/providers\/([^/?]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

export default async function handler(req: ApiRequest, res: ServerResponse) {
  if (req.method !== 'PATCH') return sendJson(res, 405, { error: 'Method not allowed' });
  if (!requireSession(req, res)) return;
  const id = providerId(req);
  if (!id) return sendJson(res, 400, { error: 'Provider id is required' });
  let body: unknown;
  try {
    body = await readJsonBody(req);
  } catch {
    return sendJson(res, 400, { error: 'Invalid JSON body' });
  }
  const patch = body as { status?: unknown; notes?: unknown; selectedSlot?: unknown };
  if (patch.status !== undefined && (typeof patch.status !== 'string' || !validStatuses.includes(patch.status as typeof validStatuses[number]))) {
    return sendJson(res, 400, { error: 'invalid status' });
  }
  if (patch.notes !== undefined && typeof patch.notes !== 'string') {
    return sendJson(res, 400, { error: 'notes must be a string' });
  }
  if (patch.selectedSlot !== undefined && patch.selectedSlot !== null && typeof patch.selectedSlot !== 'string') {
    return sendJson(res, 400, { error: 'invalid selectedSlot' });
  }
  try {
    const result = await patchProviderInGitHub(id, {
      ...(patch.status !== undefined ? { status: patch.status as string } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes as string } : {}),
      ...(patch.selectedSlot !== undefined ? { selectedSlot: patch.selectedSlot as string | null } : {}),
    });
    if (result.kind === 'not_found') return sendJson(res, 404, { error: 'provider not found' });
    if (result.kind === 'invalid_slot') return sendJson(res, 400, { error: 'invalid selectedSlot' });
    return sendJson(res, 200, result.provider);
  } catch {
    return sendJson(res, 502, { error: 'Could not update provider in GitHub' });
  }
}
