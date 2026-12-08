import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import type { Connect, Plugin } from 'vite';
import type { Status } from './types';

const statuses: Status[] = ['pending', 'approved', 'priority', 'passed', 'calling', 'booked', 'failed'];
const pullIntervalMs = 30_000;
const pushDebounceMs = 4_000;
const gitTimeoutMs = 15_000;

function send(res: ServerResponse, code: number, body: unknown) {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
}

function readBody(req: Connect.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('invalid json')); }
    });
    req.on('error', reject);
  });
}

export function providerApiPlugin(): Plugin {
  const root = process.cwd();
  const dataDir = path.resolve(root, 'data');
  const dataFile = path.join(dataDir, 'providers.json');
  const sampleFile = path.join(dataDir, 'providers.sample.json');
  const providerGitPath = 'data/providers.json';

  let gitSyncEnabled = false;
  let lastPullAt = 0;
  let pushTimer: NodeJS.Timeout | null = null;
  const pendingChanges = new Map<string, string>();
  let gitQueue: Promise<void> = Promise.resolve();

  const runGit = (args: string[], timeout = gitTimeoutMs) => new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    execFile('git', args, { cwd: root, timeout, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const detail = (stderr || stdout || error.message).trim().replace(/\s+/g, ' ');
        reject(new Error(`git ${args[0]} failed: ${detail || error.message}`));
      } else {
        resolve({ stdout, stderr });
      }
    });
  });

  const enqueueGit = <T>(job: () => Promise<T>): Promise<T> => {
    const result = gitQueue.then(job, job);
    gitQueue = result.then(() => undefined, () => undefined);
    return result;
  };

  const oneLine = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 300);
  const warn = (message: string) => console.warn(`[care-swipe git] ${message}`);

  const abortRebaseIfNeeded = async () => {
    await runGit(['rebase', '--abort']).catch(() => undefined);
  };

  const pullRebase = async () => {
    try {
      await runGit(['pull', '--rebase', '--autostash', '-q', 'origin', 'main']);
    } catch (error) {
      await abortRebaseIfNeeded();
      throw error;
    }
  };

  const remoteMainExists = async () => {
    const result = await runGit(['ls-remote', '--heads', 'origin', 'main']);
    return result.stdout.trim().length > 0;
  };

  const pullBeforeRead = async () => {
    await gitSyncDetection;
    if (!gitSyncEnabled || Date.now() - lastPullAt < pullIntervalMs) return;
    lastPullAt = Date.now();
    await enqueueGit(async () => {
      try {
        if (!await remoteMainExists()) return;
        await pullRebase();
      } catch (error) {
        warn(`pull failed; serving local providers.json (${oneLine(error)})`);
      }
    });
  };

  const pushPendingChanges = async (changes: [string, string][]) => {
    await gitSyncDetection;
    if (!gitSyncEnabled || changes.length === 0) return;
    await enqueueGit(async () => {
      try {
        const dirty = await runGit(['status', '--porcelain', '--', providerGitPath]);
        if (!dirty.stdout.trim()) return;
        const message = `ui: ${changes.map(([, change]) => change).join(', ')}`;
        await runGit(['add', '--', providerGitPath]);
        await runGit([
          '-c', 'user.name=Care Swipe',
          '-c', 'user.email=care-swipe@localhost',
          'commit', '-m', message, '--', providerGitPath,
        ]);
        if (await remoteMainExists()) await pullRebase();
        await runGit(['push', '-q', 'origin', 'HEAD:main']);
      } catch (error) {
        await abortRebaseIfNeeded();
        warn(`push failed; keeping local providers.json and retrying on the next cycle (${oneLine(error)})`);
      }
    });
  };

  const schedulePush = (id: string, status: Status, selectedSlot?: string | null, hasSelection = false) => {
    if (!gitSyncEnabled) return;
    const change = hasSelection
      ? (selectedSlot ? `select ${id} ${selectedSlot}` : `clear selection ${id}`)
      : `${id} → ${status}`;
    pendingChanges.set(id, change);
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => {
      pushTimer = null;
      const changes = [...pendingChanges.entries()];
      pendingChanges.clear();
      void pushPendingChanges(changes);
    }, pushDebounceMs);
  };

  const detectGitSync = async () => {
    if (process.env.CARE_SWIPE_GIT_SYNC === '0') return;
    try {
      await runGit(['remote', 'get-url', 'origin']);
      gitSyncEnabled = true;
    } catch {
      gitSyncEnabled = false;
    }
  };
  const gitSyncDetection = detectGitSync();

  const ensureFile = () => {
    if (!fs.existsSync(dataFile) && fs.existsSync(sampleFile)) fs.copyFileSync(sampleFile, dataFile);
  };
  const readProviders = () => {
    ensureFile();
    return JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  };
  const writeProviders = (providers: unknown) => {
    const tmp = `${dataFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(providers, null, 2)}\n`);
    fs.renameSync(tmp, dataFile);
  };

  return {
    name: 'care-swipe-provider-api',
    configureServer(server) {
      ensureFile();
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (url.pathname !== '/api/auth/me' && url.pathname !== '/api/providers' && !url.pathname.startsWith('/api/providers/')) return next();
        try {
          if (req.method === 'GET' && url.pathname === '/api/auth/me') {
            return send(res, 200, { authenticated: true, authRequired: false, email: 'local' });
          }
          if (req.method === 'GET' && url.pathname === '/api/providers') {
            await pullBeforeRead();
            return send(res, 200, readProviders());
          }
          const match = url.pathname.match(/^\/api\/providers\/([^/]+)$/);
          if (req.method === 'PATCH' && match) {
            const id = decodeURIComponent(match[1]);
            const patch = await readBody(req) as { status?: unknown; notes?: unknown; selectedSlot?: unknown };
            if (patch.status !== undefined && (typeof patch.status !== 'string' || !statuses.includes(patch.status as Status))) {
              return send(res, 400, { error: 'invalid status' });
            }
            if (patch.notes !== undefined && typeof patch.notes !== 'string') {
              return send(res, 400, { error: 'notes must be a string' });
            }
            if (patch.selectedSlot !== undefined && patch.selectedSlot !== null && typeof patch.selectedSlot !== 'string') {
              return send(res, 400, { error: 'invalid selectedSlot' });
            }
            const providers = readProviders();
            const index = providers.findIndex((provider: { id: string }) => provider.id === id);
            if (index < 0) return send(res, 404, { error: 'provider not found' });
            if (typeof patch.selectedSlot === 'string' && !(providers[index].availability.slots ?? []).includes(patch.selectedSlot)) {
              return send(res, 400, { error: 'invalid selectedSlot' });
            }
            const now = new Date().toISOString();
            const updated = {
              ...providers[index],
              ...(patch.status !== undefined ? { status: patch.status } : {}),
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
            writeProviders(providers);
            schedulePush(id, updated.status, typeof patch.selectedSlot === 'string' ? patch.selectedSlot : null, patch.selectedSlot !== undefined);
            return send(res, 200, updated);
          }
          return send(res, 405, { error: 'method not allowed' });
        } catch (error) {
          return send(res, 500, { error: error instanceof Error ? error.message : 'server error' });
        }
      });
    },
  };
}
