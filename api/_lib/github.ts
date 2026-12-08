import type { Provider } from '../../src/types';

export type ProviderRecord = Provider;

const filePath = 'data/providers.json';
export const validStatuses = ['pending', 'approved', 'priority', 'passed', 'calling', 'booked', 'failed'] as const;

function repo(): string {
  return process.env.GITHUB_REPO || 'krish0307/care-swipe';
}

function branch(): string {
  return process.env.GITHUB_BRANCH || 'main';
}

function token(): string {
  const value = process.env.GITHUB_TOKEN;
  if (!value) throw new Error('GITHUB_TOKEN is not configured');
  return value;
}

function contentsUrl(): string {
  return `https://api.github.com/repos/${repo()}/contents/${filePath}`;
}

function githubHeaders(): Record<string, string> {
  return {
    Authorization: `Bearer ${token()}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'care-swipe',
  };
}

async function githubError(response: Response, action: string): Promise<Error> {
  const text = await response.text().catch(() => '');
  let detail = text;
  try {
    const parsed = JSON.parse(text) as { message?: string };
    detail = parsed.message ?? text;
  } catch {}
  return new Error(`GitHub ${action} failed with HTTP ${response.status}${detail ? `: ${detail.slice(0, 180)}` : ''}`);
}

export async function fetchProvidersFromGitHub(): Promise<{ providers: ProviderRecord[]; sha: string }> {
  const response = await fetch(`${contentsUrl()}?ref=${encodeURIComponent(branch())}`, {
    headers: githubHeaders(),
    cache: 'no-store',
  });
  if (!response.ok) throw await githubError(response, 'read');
  const payload = await response.json() as { content?: string; sha?: string };
  if (!payload.content || !payload.sha) throw new Error('GitHub read returned an unexpected contents payload');
  const text = Buffer.from(payload.content.replace(/\n/g, ''), 'base64').toString('utf8');
  return { providers: JSON.parse(text) as ProviderRecord[], sha: payload.sha };
}

export async function patchProviderInGitHub(
  id: string,
  patch: { status?: string; notes?: string; selectedSlot?: string | null },
): Promise<{ kind: 'not_found' } | { kind: 'invalid_slot' } | { kind: 'ok'; provider: ProviderRecord }> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { providers, sha } = await fetchProvidersFromGitHub();
    const index = providers.findIndex((provider) => provider.id === id);
    if (index < 0) return { kind: 'not_found' };
    if (typeof patch.selectedSlot === 'string' && !(providers[index].availability.slots ?? []).includes(patch.selectedSlot)) {
      return { kind: 'invalid_slot' };
    }
    const now = new Date().toISOString();
    const updated = {
      ...providers[index],
      ...(patch.status !== undefined ? { status: patch.status as ProviderRecord['status'] } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      ...(patch.selectedSlot !== undefined ? { selectedSlot: patch.selectedSlot } : {}),
      updatedAt: now,
    };
    providers[index] = updated;
    if (typeof patch.selectedSlot === 'string') {
      for (let otherIndex = 0; otherIndex < providers.length; otherIndex += 1) {
        const other = providers[otherIndex];
        if (other.id !== id && other.category === updated.category && other.selectedSlot) {
          providers[otherIndex] = { ...other, selectedSlot: null, updatedAt: now };
        }
      }
    }
    const content = Buffer.from(`${JSON.stringify(providers, null, 2)}\n`, 'utf8').toString('base64');
    const response = await fetch(contentsUrl(), {
      method: 'PUT',
      headers: {
        ...githubHeaders(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        message: patch.selectedSlot !== undefined
          ? (patch.selectedSlot ? `ui: select ${id} ${patch.selectedSlot}` : `ui: clear selection ${id}`)
          : `ui: ${id} → ${updated.status}`,
        content,
        sha,
        branch: branch(),
      }),
    });
    if (response.status === 409 && attempt === 0) continue;
    if (!response.ok) throw await githubError(response, 'write');
    return { kind: 'ok', provider: updated };
  }
  throw new Error('GitHub write failed after SHA conflict retry');
}
