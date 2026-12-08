import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, animate, motion, useDragControls, useMotionValue, useReducedMotion, useTransform } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  CalendarClock,
  Check,
  Clock3,
  ExternalLink,
  Globe,
  Languages,
  LogOut,
  MapPin,
  Phone,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  Sparkles,
  Star,
  Stethoscope,
  Undo2,
  X,
} from 'lucide-react';
import type { Category, Provider, Status } from './types';
import { afterLeaveSlots, bookedTime, categories, categoryMeta, cleanCallSummary, cx, fullDateTime, headlineCost, initials, money, openingLabel, ratingSummary, selectableSlots, slotDayLabel, slotLabel } from './lib';

type AuthState =
  | { status: 'loading' }
  | { status: 'ready'; authRequired: boolean; authenticated: boolean; email?: string };

class UnauthorizedError extends Error {}

async function patchProvider(id: string, patch: { status?: Status; notes?: string; selectedSlot?: string | null }): Promise<Provider> {
  const response = await fetch(`/api/providers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (response.status === 401) throw new UnauthorizedError('Unauthorized');
  if (!response.ok) throw new Error(`Save failed (${response.status})`);
  return response.json();
}

function App() {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [category, setCategory] = useState<Category>('dental');
  const [view, setView] = useState<'plan' | 'discover'>('plan');
  const [detailId, setDetailId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [history, setHistory] = useState<{ id: string; status: Status }[]>([]);
  const [command, setCommand] = useState<{ id: string; status: Extract<Status, 'approved' | 'passed' | 'priority'>; nonce: number } | null>(null);
  const toastTimer = useRef<number | null>(null);
  const [confirming, setConfirming] = useState<{ provider: Provider; slot: string } | null>(null);
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' });
  const canUseApi = auth.status === 'ready' && (!auth.authRequired || auth.authenticated);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const markUnauthenticated = useCallback(() => {
    setAuth({ status: 'ready', authRequired: true, authenticated: false });
  }, []);

  const checkAuth = useCallback(async () => {
    try {
      const response = await fetch('/api/auth/me', { cache: 'no-store' });
      if (!response.ok) throw new Error('Auth check failed');
      const data = await response.json() as { authenticated?: boolean; authRequired?: boolean; email?: string };
      setAuth({
        status: 'ready',
        authRequired: Boolean(data.authRequired),
        authenticated: Boolean(data.authenticated),
        ...(data.email ? { email: data.email } : {}),
      });
    } catch {
      setAuth({ status: 'ready', authRequired: true, authenticated: false });
    }
  }, []);

  const handleUnauthorized = useCallback((error: unknown) => {
    if (!(error instanceof UnauthorizedError)) return false;
    markUnauthenticated();
    return true;
  }, [markUnauthenticated]);

  const load = useCallback(async () => {
    if (!canUseApi) return;
    try {
      const response = await fetch('/api/providers', { cache: 'no-store' });
      if (response.status === 401) {
        markUnauthenticated();
        return;
      }
      if (!response.ok) throw new Error('Could not load providers');
      const data = await response.json() as Provider[];
      setProviders(data);
    } catch {
      showToast('Could not load provider data');
    }
  }, [canUseApi, markUnauthenticated, showToast]);

  useEffect(() => { void checkAuth(); }, [checkAuth]);
  useEffect(() => { if (canUseApi) void load(); }, [canUseApi, load]);
  useEffect(() => {
    const onFocus = () => { if (canUseApi) void load(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [canUseApi, load]);
  useEffect(() => {
    if (!canUseApi) return;
    const timer = window.setInterval(() => void load(), view === 'plan' ? 10000 : 30000);
    return () => window.clearInterval(timer);
  }, [canUseApi, view, load]);

  const decide = useCallback(async (id: string, status: Extract<Status, 'approved' | 'passed' | 'priority'>) => {
    const original = providers.find((provider) => provider.id === id);
    if (!original) return;
    setHistory((items) => [...items, { id, status }]);
    setProviders((items) => items.map((provider) => provider.id === id ? { ...provider, status, updatedAt: new Date().toISOString() } : provider));
    if ('vibrate' in navigator) navigator.vibrate(10);
    try {
      const updated = await patchProvider(id, { status });
      setProviders((items) => items.map((provider) => provider.id === id ? updated : provider));
    } catch (error) {
      if (handleUnauthorized(error)) return;
      setProviders((items) => items.map((provider) => provider.id === id ? original : provider));
      setHistory((items) => items.filter((item, index) => !(item.id === id && index === items.length - 1)));
      showToast('Decision did not save — card restored');
    }
  }, [handleUnauthorized, providers, showToast]);

  const undo = useCallback(async () => {
    const last = history[history.length - 1];
    if (!last) return;
    const original = providers.find((provider) => provider.id === last.id);
    setHistory((items) => items.slice(0, -1));
    setProviders((items) => items.map((provider) => provider.id === last.id ? { ...provider, status: 'pending' as Status } : provider));
    try {
      const updated = await patchProvider(last.id, { status: 'pending' });
      setProviders((items) => items.map((provider) => provider.id === last.id ? updated : provider));
      if ('vibrate' in navigator) navigator.vibrate(10);
    } catch (error) {
      if (handleUnauthorized(error)) return;
      if (original) setProviders((items) => items.map((provider) => provider.id === last.id ? original : provider));
      setHistory((items) => [...items, last]);
      showToast('Undo did not save');
    }
  }, [handleUnauthorized, history, providers, showToast]);

  const saveNotes = useCallback(async (id: string, notes: string) => {
    try {
      const updated = await patchProvider(id, { notes });
      setProviders((items) => items.map((provider) => provider.id === id ? updated : provider));
    } catch (error) {
      if (handleUnauthorized(error)) return;
      showToast('Notes did not save');
    }
  }, [handleUnauthorized, showToast]);

  const restoreToDeck = useCallback(async (id: string) => {
    const original = providers.find((provider) => provider.id === id);
    setProviders((items) => items.map((provider) => provider.id === id ? { ...provider, status: 'pending' as Status } : provider));
    try {
      const updated = await patchProvider(id, { status: 'pending' });
      setProviders((items) => items.map((provider) => provider.id === id ? updated : provider));
    } catch (error) {
      if (handleUnauthorized(error)) return;
      if (original) setProviders((items) => items.map((provider) => provider.id === id ? original : provider));
      showToast('Could not move provider back');
    }
  }, [handleUnauthorized, providers, showToast]);

  const pendingInCategory = useMemo(() => providers.filter((provider) => provider.category === category && provider.status === 'pending'), [providers, category]);
  const requestDecision = useCallback((status: Extract<Status, 'approved' | 'passed' | 'priority'>) => {
    const top = pendingInCategory[0];
    if (top) setCommand({ id: top.id, status, nonce: Date.now() });
  }, [pendingInCategory]);

  const completeDecision = useCallback((id: string, status: Extract<Status, 'approved' | 'passed' | 'priority'>) => {
    setCommand(null);
    void decide(id, status);
  }, [decide]);

  const detailProvider = detailId ? providers.find((provider) => provider.id === detailId) ?? null : null;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('textarea, input, select, [contenteditable="true"]')) return;
      if (detailProvider) {
        if (event.key === 'Escape') setDetailId(null);
        return;
      }
      if (confirming) {
        if (event.key === 'Escape') setConfirming(null);
        return;
      }
      if (view !== 'discover') return;
      const top = pendingInCategory[0];
      if (!top) return;
      if (event.key === 'ArrowLeft') { event.preventDefault(); requestDecision('passed'); }
      if (event.key === 'ArrowRight') { event.preventDefault(); requestDecision('approved'); }
      if (event.key === 'ArrowUp') { event.preventDefault(); requestDecision('priority'); }
      if (event.key.toLowerCase() === 'z') void undo();
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setDetailId(top.id); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirming, detailProvider, pendingInCategory, requestDecision, undo, view]);

  const requestSelection = useCallback(async (provider: Provider, slot: string) => {
    try {
      await patchProvider(provider.id, { selectedSlot: slot });
      setConfirming(null);
      await load();
      showToast(`Requested — Fo will book ${provider.name} for ${slotLabel(slot)}`);
    } catch (error) {
      if (handleUnauthorized(error)) return;
      showToast('Could not request that time');
    }
  }, [handleUnauthorized, load, showToast]);

  const cancelSelection = useCallback(async (provider: Provider) => {
    try {
      await patchProvider(provider.id, { selectedSlot: null });
      await load();
      showToast(`Cancelled the request for ${provider.name}`);
    } catch (error) {
      if (handleUnauthorized(error)) return;
      showToast('Could not cancel the request');
    }
  }, [handleUnauthorized, load, showToast]);

  const signOut = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      setProviders([]);
      setDetailId(null);
      setAuth({ status: 'ready', authRequired: true, authenticated: false });
    }
  };

  if (auth.status === 'loading') {
    return (
      <div className="app-shell auth-shell">
        <div className="ambient ambient-one" />
        <div className="ambient ambient-two" />
        <div className="auth-loading-card">
          <div className="brand-mark"><Stethoscope size={20} strokeWidth={2.2} /></div>
          <p>Opening Care Swipe…</p>
        </div>
      </div>
    );
  }

  if (auth.authRequired && !auth.authenticated) {
    return <AuthGate onAuthenticated={(email) => setAuth({ status: 'ready', authRequired: true, authenticated: true, email })} />;
  }

  return (
    <div className="app-shell">
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      <header className="topbar">
        <div className="brand-row">
          <div className="brand-lockup">
            <div className="brand-mark"><Stethoscope size={20} strokeWidth={2.2} /></div>
            <div>
              <p className="eyebrow">care decisions, distilled</p>
              <h1>Care Swipe</h1>
            </div>
          </div>
          <div className="topbar-actions">
            {auth.authRequired && (
              <button className="signout-button" onClick={() => void signOut()} aria-label="Sign out" title="Sign out">
                <LogOut size={16} />
              </button>
            )}
          </div>
        </div>
        <nav className="main-nav" aria-label="Care Swipe sections">
          {(['plan', 'discover'] as const).map((item) => (
            <button key={item} className={cx('main-nav-tab', view === item && 'active')} onClick={() => setView(item)}>
              {view === item && <motion.span layoutId="main-nav-pill" className="segment-pill" transition={{ type: 'spring', stiffness: 520, damping: 38 }} />}
              <span>{item === 'plan' ? 'Plan' : 'Discover'}</span>
            </button>
          ))}
        </nav>
        {view === 'discover' && (
          <nav className="segmented" aria-label="Provider category">
            {categories.map((item) => {
              const count = providers.filter((provider) => provider.category === item && provider.status === 'pending').length;
              const active = category === item;
              return (
                <button
                  key={item}
                  className={cx('segment', active && 'active')}
                  style={{ '--accent': categoryMeta[item].accent } as React.CSSProperties}
                  onClick={() => setCategory(item)}
                >
                  {active && <motion.span layoutId="segment-pill" className="segment-pill" transition={{ type: 'spring', stiffness: 520, damping: 38 }} />}
                  <span>{categoryMeta[item].label}</span>
                  <em>{count}</em>
                </button>
              );
            })}
          </nav>
        )}
      </header>

      <main className={cx('main-stage', view === 'plan' && 'wide')}>
        {view === 'discover' ? (
          <Deck
            category={category}
            providers={pendingInCategory}
            canUndo={history.length > 0}
            command={command}
            onRequestDecision={requestDecision}
            onDecisionComplete={completeDecision}
            onUndo={() => void undo()}
            onOpen={(id) => setDetailId(id)}
            onShortlist={() => setView('plan')}
          />
        ) : (
          <PlanScreen
            providers={providers}
            onOpen={(id) => setDetailId(id)}
            onSelect={(provider, slot) => setConfirming({ provider, slot })}
            onCancelRequest={(provider) => void cancelSelection(provider)}
            onDiscover={(item) => { setCategory(item); setView('discover'); }}
          />
        )}
      </main>

      <AnimatePresence>
        {detailProvider && (
          <DetailSheet
            key={detailProvider.id}
            provider={detailProvider}
            onClose={() => setDetailId(null)}
            onSaveNotes={saveNotes}
            onSelectSlot={(provider, slot) => setConfirming({ provider, slot })}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {confirming && (
          <ConfirmSelectionSheet
            key={`${confirming.provider.id}-${confirming.slot}`}
            provider={confirming.provider}
            slot={confirming.slot}
            providers={providers}
            onCancel={() => setConfirming(null)}
            onConfirm={() => void requestSelection(confirming.provider, confirming.slot)}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {toast && <motion.div className="toast" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}>{toast}</motion.div>}
      </AnimatePresence>
    </div>
  );
}


const planCategories: Category[] = ['dental', 'vision', 'health'];
const planLabels: Record<Category, string> = { dental: 'Dental', vision: 'Eye exam', health: 'Physical' };

function latestCall(provider: Provider): { at: string; text: string; source: string } | null {
  const entry = [...(provider.callLog ?? [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  if (!entry) return null;
  return { at: entry.at, ...cleanCallSummary(entry.summary) };
}

function ratingValue(provider: Provider): number {
  const score = Number(ratingSummary(provider).score);
  return Number.isFinite(score) ? score : 0;
}

function earliestSelectable(provider: Provider): number {
  const slots = selectableSlots(provider);
  return slots.length ? Date.parse(slots[0]) : Number.MAX_SAFE_INTEGER;
}

function compareContenders(a: Provider, b: Provider): number {
  const booked = Number(b.status === 'booked') - Number(a.status === 'booked');
  if (booked) return booked;
  const selected = Number(Boolean(b.selectedSlot)) - Number(Boolean(a.selectedSlot));
  if (selected) return selected;
  const selectable = Number(selectableSlots(b).length > 0) - Number(selectableSlots(a).length > 0);
  if (selectable) return selectable;
  const earliest = earliestSelectable(a) - earliestSelectable(b);
  if (earliest) return earliest;
  return ratingValue(b) - ratingValue(a) || a.name.localeCompare(b.name);
}

function PlanScreen({ providers, onOpen, onSelect, onCancelRequest, onDiscover }: {
  providers: Provider[];
  onOpen: (id: string) => void;
  onSelect: (provider: Provider, slot: string) => void;
  onCancelRequest: (provider: Provider) => void;
  onDiscover: (category: Category) => void;
}) {
  const bookedCount = planCategories.filter((category) => providers.some((provider) => provider.category === category && provider.status === 'booked')).length;
  return (
    <section className="plan-view">
      <div className="plan-hero">
        <div>
          <p className="eyebrow">one step at a time</p>
          <h2>Your care plan</h2>
          <span>{bookedCount} of 3 booked</span>
        </div>
        <div className="plan-progress" aria-label="Care plan progress">
          {planCategories.map((category) => {
            const booked = providers.find((provider) => provider.category === category && provider.status === 'booked');
            const requested = providers.find((provider) => provider.category === category && provider.selectedSlot);
            const state = booked ? 'booked' : requested ? 'requested' : 'choose';
            return (
              <button key={category} className={cx('progress-pill', state)} onClick={() => document.getElementById(`plan-${category}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                {state === 'booked' ? <Check size={14} /> : state === 'requested' ? <i /> : <Clock3 size={14} />}
                <span>{planLabels[category]}</span>
              </button>
            );
          })}
        </div>
      </div>
      {planCategories.map((category) => (
        <PlanSection
          key={category}
          category={category}
          providers={providers}
          onOpen={onOpen}
          onSelect={onSelect}
          onCancelRequest={onCancelRequest}
          onDiscover={onDiscover}
        />
      ))}
    </section>
  );
}

function PlanSection({ category, providers, onOpen, onSelect, onCancelRequest, onDiscover }: {
  category: Category;
  providers: Provider[];
  onOpen: (id: string) => void;
  onSelect: (provider: Provider, slot: string) => void;
  onCancelRequest: (provider: Provider) => void;
  onDiscover: (category: Category) => void;
}) {
  const inCategory = providers.filter((provider) => provider.category === category);
  const booked = inCategory.find((provider) => provider.status === 'booked');
  const requested = inCategory.find((provider) => provider.selectedSlot);
  const contenders = inCategory
    .filter((provider) => provider.status !== 'passed' && provider.status !== 'pending' && provider.network.verified === 'phone')
    .sort(compareContenders);
  const contenderIds = new Set(contenders.map((provider) => provider.id));
  const backups = inCategory.filter((provider) => provider.status !== 'passed' && !contenderIds.has(provider.id));
  const state = booked ? 'booked' : requested ? 'requested' : 'choose';

  return (
    <section className="plan-section" id={`plan-${category}`} style={{ '--accent': categoryMeta[category].accent } as React.CSSProperties}>
      <div className="plan-section-head">
        <div>
          <p className="eyebrow">{categoryMeta[category].plural}</p>
          <h3>{planLabels[category]}</h3>
        </div>
        <span className={cx('plan-state', state)}>{state === 'booked' ? 'Booked' : state === 'requested' ? 'Requested' : 'Choose a time'}</span>
      </div>

      {booked && (
        <div className="booked-banner">
          <Check size={19} />
          <div><b>{booked.name}</b><span>{bookedTime(booked) ? `Booked for ${bookedTime(booked)}` : 'Appointment booked'}</span></div>
        </div>
      )}
      {!booked && requested?.selectedSlot && (
        <div className="requested-banner">
          <div>
            <b>Requested: {requested.name} · {slotLabel(requested.selectedSlot)}</b>
            <p>Fo will call to book it. We'll mark it Booked here once confirmed.</p>
          </div>
          <div className="requested-actions">
            <button onClick={(event) => event.currentTarget.closest('.plan-section')?.querySelector('.time-chip-list')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>Change time</button>
            <button onClick={() => onCancelRequest(requested)}>Cancel request</button>
          </div>
        </div>
      )}

      {contenders.length === 0 ? (
        <div className="plan-empty">
          <p>No phone-verified options yet. Swipe through more choices or wait for Fo to finish verification.</p>
          <button onClick={() => onDiscover(category)}>Swipe through more options</button>
        </div>
      ) : (
        <div className="contender-list">
          {contenders.map((provider, index) => (
            <PlanProviderCard
              key={provider.id}
              provider={provider}
              featured={index === 0}
              onOpen={() => onOpen(provider.id)}
              onSelect={(slot) => onSelect(provider, slot)}
            />
          ))}
        </div>
      )}

      {backups.length > 0 && (
        <details className="backup-list">
          <summary>{backups.length} backup{backups.length === 1 ? '' : 's'} not yet called</summary>
          {backups.map((provider) => (
            <button key={provider.id} onClick={() => onOpen(provider.id)}>
              <span><b>{provider.name}</b><small>★ {ratingSummary(provider).score} · {provider.driveMin ?? '—'} min</small></span>
              <ExternalLink size={14} />
            </button>
          ))}
          <button className="backup-discover" onClick={() => onDiscover(category)}>Swipe through more options</button>
        </details>
      )}
      {backups.length === 0 && <button className="backup-discover standalone" onClick={() => onDiscover(category)}>Swipe through more options</button>}
    </section>
  );
}

function PlanProviderCard({ provider, featured, onOpen, onSelect }: {
  provider: Provider;
  featured: boolean;
  onOpen: () => void;
  onSelect: (slot: string) => void;
}) {
  const [expanded, setExpanded] = useState(featured);
  const rating = ratingSummary(provider);
  const selectable = selectableSlots(provider);
  const afterLeave = afterLeaveSlots(provider)[0];
  const call = latestCall(provider);
  const reason = call?.text ?? provider.flags?.find((flag) => !flag.startsWith('In directory')) ?? provider.availability.nextOpen ?? 'Phone-verified option';

  if (!expanded) {
    return (
      <button className="compare-card collapsed" onClick={() => setExpanded(true)}>
        <span>
          <b>{provider.name}</b>
          <small>{selectable[0] ? slotLabel(selectable[0]) : afterLeave ? `${slotLabel(afterLeave)} · after you leave` : openingLabel(provider)} · {reason}</small>
        </span>
        <em>Compare</em>
      </button>
    );
  }

  return (
    <motion.article className={cx('plan-card', featured && 'featured')} layout initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}>
      {featured && <div className="best-fit"><Sparkles size={13} />Best fit</div>}
      <div className="plan-card-title">
        <div><h4>{provider.name}</h4><p>{provider.practice}</p></div>
        {!featured && <button className="collapse-card" onClick={() => setExpanded(false)}>Collapse</button>}
      </div>
      <div className="plan-facts">
        <span><Star size={13} fill="currentColor" />{rating.score} <small>({rating.count})</small></span>
        <span><MapPin size={13} />{provider.driveMin ?? '—'} min</span>
        <span><ShieldCheck size={13} />{provider.network.plan} ✓</span>
        <span className="plan-cost"><b>{headlineCost(provider)}</b></span>
      </div>
      {call && (
        <div className="office-said">
          <div><span>{call.source}</span><time>{fullDateTime(call.at)}</time></div>
          <p>{call.text}</p>
        </div>
      )}
      <WatchOuts provider={provider} />
      <TimeChips provider={provider} onSelect={onSelect} />
      <button className="details-link" onClick={onOpen}>Details</button>
    </motion.article>
  );
}

function WatchOuts({ provider }: { provider: Provider }) {
  const flags = (provider.flags ?? []).filter((flag) => !flag.startsWith('In directory'));
  if (!flags.length) return null;
  return (
    <div className="watch-outs">
      <b>Watch-outs</b>
      {flags.map((flag) => <p key={flag}><AlertTriangle size={13} />{flag}</p>)}
    </div>
  );
}

function TimeChips({ provider, onSelect, title = 'Pick a time' }: { provider: Provider; onSelect?: (slot: string) => void; title?: string }) {
  const slots = selectableSlots(provider);
  const disabled = slots.length ? [] : afterLeaveSlots(provider);
  const renderChip = (slot: string) => {
    const selected = provider.selectedSlot === slot;
    return (
      <button key={slot} className={cx('time-chip', selected && 'selected')} onClick={() => onSelect?.(slot)} disabled={!onSelect}>
        {selected && <Check size={14} />}{slotLabel(slot)}
      </button>
    );
  };
  return (
    <div className="time-chip-list">
      {title && <h5>{title}</h5>}
      {slots.length > 0 && slots.length <= 4 && <div className="time-chip-row">{slots.map(renderChip)}</div>}
      {slots.length > 4 && Object.entries(slots.reduce<Record<string, string[]>>((groups, slot) => {
        const key = slotDayLabel(slot);
        groups[key] = [...(groups[key] ?? []), slot];
        return groups;
      }, {})).map(([day, daySlots]) => (
        <div className="time-day" key={day}><span>{day}</span><div className="time-chip-row">{daySlots.map(renderChip)}</div></div>
      ))}
      {slots.length === 0 && (
        <div className="no-slots">
          <p>No exact times yet{provider.availability.nextOpen ? ` · Earliest: ${fullDateTime(provider.availability.nextOpen)}` : ''}</p>
          {disabled.map((slot) => <button key={slot} className="time-chip disabled" disabled>{slotLabel(slot)} <small>after you leave</small></button>)}
        </div>
      )}
    </div>
  );
}

function ConfirmSelectionSheet({ provider, slot, providers, onCancel, onConfirm }: {
  provider: Provider;
  slot: string;
  providers: Provider[];
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const replacement = providers.find((item) => item.category === provider.category && item.id !== provider.id && item.selectedSlot);
  const watchOut = provider.flags?.find((flag) => !flag.startsWith('In directory'));
  return (
    <motion.div className="sheet-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onCancel}>
      <motion.section className="confirm-sheet" initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '105%' }} transition={{ type: 'spring', stiffness: 380, damping: 38 }} onClick={(event) => event.stopPropagation()}>
        <div className="sheet-handle" />
        <p className="eyebrow">confirm appointment request</p>
        <h2>Book this appointment?</h2>
        <div className="confirm-main">
          <b>{provider.name}</b>
          <span>{provider.practice}</span>
          <strong>{slotLabel(slot)} CT</strong>
          <small><MapPin size={13} />{provider.address}</small>
        </div>
        <div className="confirm-cost"><span>Estimated cost</span><b>{headlineCost(provider)}</b></div>
        {watchOut && <p className="confirm-warning"><AlertTriangle size={14} />{watchOut}</p>}
        {replacement && <p className="replace-note">This replaces your request for {replacement.name}{replacement.selectedSlot ? ` · ${slotLabel(replacement.selectedSlot)}` : ''}.</p>}
        <p className="confirm-note">Fo will call the office to book this time. Nothing is booked until it shows Booked here.</p>
        <div className="confirm-actions">
          <button className="auth-primary" onClick={onConfirm}>Request this time</button>
          <button className="confirm-cancel" onClick={onCancel}>Cancel</button>
        </div>
      </motion.section>
    </motion.div>
  );
}


function AuthGate({ onAuthenticated }: { onAuthenticated: (email: string) => void }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState<'send' | 'verify' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const responseError = async (response: Response, fallback: string) => {
    try {
      const body = await response.json() as { error?: string };
      return body.error || fallback;
    } catch {
      return fallback;
    }
  };

  const sendCode = async () => {
    setBusy('send');
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/auth/request-code', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      if (!response.ok) throw new Error(await responseError(response, 'Could not send the sign-in code'));
      setStep('code');
      setNotice(`A 6-digit code was sent to ${email.trim()}. It expires in 5 minutes.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send the sign-in code');
    } finally {
      setBusy(null);
    }
  };

  const verify = async () => {
    setBusy('verify');
    setError(null);
    try {
      const response = await fetch('/api/auth/verify-code', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      if (!response.ok) throw new Error(await responseError(response, 'Invalid or expired code'));
      const body = await response.json() as { email: string };
      onAuthenticated(body.email);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Invalid or expired code');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="app-shell auth-shell">
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      <motion.section className="auth-card" initial={{ opacity: 0, y: 24, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 320, damping: 30 }}>
        <div className="brand-lockup">
          <div className="brand-mark"><Stethoscope size={20} strokeWidth={2.2} /></div>
          <div>
            <p className="eyebrow">care decisions, distilled</p>
            <h1>Care Swipe</h1>
          </div>
        </div>
        <div className="auth-copy">
          <h2>{step === 'email' ? 'Sign in to review care options' : 'Enter your sign-in code'}</h2>
          <p>{step === 'email' ? 'Use your approved email address and we will send you a one-time sign-in code.' : `We sent a 6-digit code to ${email}. It expires in 5 minutes.`}</p>
        </div>
        {step === 'email' ? (
          <form className="auth-form" onSubmit={(event) => { event.preventDefault(); if (!busy) void sendCode(); }}>
            <label>
              <span>Email address</span>
              <input value={email} onChange={(event) => setEmail(event.target.value)} type="email" autoComplete="email" placeholder="you@example.com" required autoFocus />
            </label>
            <button className="auth-primary" type="submit" disabled={busy !== null}>{busy === 'send' ? 'Sending code…' : 'Send sign-in code'}</button>
          </form>
        ) : (
          <form className="auth-form" onSubmit={(event) => { event.preventDefault(); if (!busy) void verify(); }}>
            <label>
              <span>Sign-in code</span>
              <input className="code-input" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" required autoFocus />
            </label>
            <button className="auth-primary" type="submit" disabled={busy !== null || code.length !== 6}>{busy === 'verify' ? 'Verifying…' : 'Verify & open'}</button>
            <div className="auth-links">
              <button type="button" onClick={() => void sendCode()} disabled={busy !== null}>Resend code</button>
              <button type="button" onClick={() => { setStep('email'); setCode(''); setError(null); setNotice(null); }}>Different email</button>
            </div>
          </form>
        )}
        {notice && <p className="auth-notice">{notice}</p>}
        {error && <p className="auth-error">{error}</p>}
      </motion.section>
    </div>
  );
}

function Deck({ category, providers, canUndo, command, onRequestDecision, onDecisionComplete, onUndo, onOpen, onShortlist }: {
  category: Category;
  providers: Provider[];
  canUndo: boolean;
  command: { id: string; status: Extract<Status, 'approved' | 'passed' | 'priority'>; nonce: number } | null;
  onRequestDecision: (status: Extract<Status, 'approved' | 'passed' | 'priority'>) => void;
  onDecisionComplete: (id: string, status: Extract<Status, 'approved' | 'passed' | 'priority'>) => void;
  onUndo: () => void;
  onOpen: (id: string) => void;
  onShortlist: () => void;
}) {
  const meta = categoryMeta[category];
  const visible = providers.slice(0, 3);

  return (
    <section className="deck-view" style={{ '--accent': meta.accent, '--accent-soft': meta.soft } as React.CSSProperties}>
      <div className="deck-zone">
        {visible.length === 0 ? (
          <motion.div className="empty-state" initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }}>
            <div className="empty-orbit"><BadgeCheck size={38} /></div>
            <p className="eyebrow">{meta.label} deck</p>
            <h2>You've reviewed every {meta.plural.replace(/s$/, '')}</h2>
            <p>Your picks are on the Plan.</p>
            <button className="primary-action" onClick={onShortlist}>Go to Plan</button>
          </motion.div>
        ) : visible.map((provider, index) => (
          <SwipeCard
            key={provider.id}
            provider={provider}
            index={index}
            isTop={index === 0}
            onOpen={() => onOpen(provider.id)}
            command={command?.id === provider.id ? command : null}
            onDecisionComplete={(status) => onDecisionComplete(provider.id, status)}
          />
        ))}
      </div>
      {providers.length > 0 && (
        <div className="action-row" aria-label="Decision actions">
          <button className="deck-action pass" onClick={() => onRequestDecision('passed')} aria-label="Pass"><X size={25} /></button>
          <button className="deck-action undo" onClick={onUndo} disabled={!canUndo} aria-label="Undo"><Undo2 size={21} /></button>
          <button className="deck-action priority" onClick={() => onRequestDecision('priority')} aria-label="Top pick"><Star size={23} fill="currentColor" /></button>
          <button className="deck-action book" onClick={() => onRequestDecision('approved')} aria-label="Book"><Check size={28} strokeWidth={3} /></button>
        </div>
      )}
    </section>
  );
}

function SwipeCard({ provider, index, isTop, command, onDecisionComplete, onOpen }: {
  provider: Provider;
  index: number;
  isTop: boolean;
  command: { status: Extract<Status, 'approved' | 'passed' | 'priority'>; nonce: number } | null;
  onDecisionComplete: (status: Extract<Status, 'approved' | 'passed' | 'priority'>) => void;
  onOpen: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotate = useTransform(x, [-260, 260], [-13, 13]);
  const approveOpacity = useTransform(x, [24, 125], [0, 1]);
  const approveScale = useTransform(x, [24, 125], [0.74, 1]);
  const passOpacity = useTransform(x, [-125, -24], [1, 0]);
  const passScale = useTransform(x, [-125, -24], [1, 0.74]);
  const priorityOpacity = useTransform(y, [-125, -28], [1, 0]);
  const priorityScale = useTransform(y, [-125, -28], [1, 0.74]);
  const rating = ratingSummary(provider);
  const verification = provider.network.verified;
  const depth = Math.min(index, 2);
  const exitStarted = useRef(false);

  const performExit = useCallback((status: Extract<Status, 'approved' | 'passed' | 'priority'>, velocityX = 0, velocityY = 0) => {
    if (!isTop || exitStarted.current) return;
    exitStarted.current = true;
    const width = Math.max(window.innerWidth, 430);
    const targetX = status === 'approved' ? width * 0.82 : status === 'passed' ? -width * 0.82 : x.get() * 0.28;
    const targetY = status === 'priority' ? -Math.max(window.innerHeight, 620) * 0.78 : y.get() + 88;
    animate(x, targetX, { type: 'spring', stiffness: 230, damping: 25, velocity: velocityX });
    animate(y, targetY, { type: 'spring', stiffness: 230, damping: 25, velocity: velocityY });
    window.setTimeout(() => onDecisionComplete(status), 225);
  }, [isTop, onDecisionComplete, x, y]);

  useEffect(() => {
    if (command) performExit(command.status);
  }, [command, performExit]);

  return (
    <motion.article
      className={cx('provider-card', isTop && 'top-card')}
      layout
      style={isTop ? { x, y, rotate, zIndex: 30 - index } : { zIndex: 30 - index }}
      initial={{ opacity: 0, y: 42, scale: 0.92 }}
      animate={{ opacity: 1, y: depth * 15, scale: 1 - depth * 0.055, filter: depth ? `brightness(${1 - depth * 0.16})` : 'brightness(1)' }}
      transition={reduceMotion ? { duration: 0.12 } : { type: 'spring', stiffness: 390, damping: 34, mass: 0.82 }}
      drag={isTop && !reduceMotion ? true : false}
      dragMomentum={false}
      dragElastic={0.78}
      onDragEnd={(_, info) => {
        if (!isTop) return;
        const horizontalEnough = Math.abs(info.offset.x) > 108 || Math.abs(info.velocity.x) > 620;
        const verticalEnough = info.offset.y < -112 || info.velocity.y < -650;
        if (verticalEnough && Math.abs(info.offset.y) > Math.abs(info.offset.x) * 0.72) performExit('priority', info.velocity.x, info.velocity.y);
        else if (horizontalEnough && info.offset.x > 0) performExit('approved', info.velocity.x, info.velocity.y);
        else if (horizontalEnough && info.offset.x < 0) performExit('passed', info.velocity.x, info.velocity.y);
      }}
      onTap={() => {
        if (isTop && Math.abs(x.get()) < 9 && Math.abs(y.get()) < 9) onOpen();
      }}
      whileTap={isTop ? { scale: 0.985 } : undefined}
    >
      {isTop && (
        <>
          <motion.div className="stamp stamp-book" style={{ opacity: approveOpacity, scale: approveScale }}>BOOK</motion.div>
          <motion.div className="stamp stamp-pass" style={{ opacity: passOpacity, scale: passScale }}>PASS</motion.div>
          <motion.div className="stamp stamp-priority" style={{ opacity: priorityOpacity, scale: priorityScale }}>TOP PICK</motion.div>
        </>
      )}
      <div className="card-shine" />
      <div className="cost-hero">
        <span>{headlineCost(provider)}</span>
        <p>{provider.cost[0]?.label ?? 'estimated cost'}</p>
      </div>

      <div className="quick-grid">
        <div className="quick-chip">
          <Star size={15} fill="currentColor" />
          <b>{rating.score}</b><span>{rating.count ? `${rating.count} reviews` : 'no reviews'}</span>
        </div>
        <div className="quick-chip">
          <MapPin size={15} />
          <b>{provider.distanceMi.toFixed(1)} mi</b><span>{provider.driveMin ? `${provider.driveMin} min` : 'nearby'}</span>
        </div>
        <div className="quick-chip">
          <CalendarClock size={15} />
          <b>{openingLabel(provider)}</b><span>{provider.availability.source === 'online' ? 'online' : provider.availability.source === 'phone' ? 'by phone' : 'unconfirmed'}</span>
        </div>
        <div className={cx('quick-chip network-chip', verification)}>
          {verification === 'phone' ? <ShieldCheck size={15} /> : verification === 'directory' ? <ShieldQuestion size={15} /> : <ShieldAlert size={15} />}
          <b>{provider.network.inNetwork ? 'In-network' : 'Out-of-network'}</b><span>{verification === 'phone' ? 'phone verified' : verification}</span>
        </div>
      </div>

      <div className="identity-row">
        <div className="avatar" data-category={provider.category}>
          {provider.photoUrl ? <img src={provider.photoUrl} alt="" /> : <span>{initials(provider.name)}</span>}
        </div>
        <div>
          <h2>{provider.name}</h2>
          <p>{provider.practice}</p>
          <small>{provider.specialty}</small>
        </div>
      </div>

      <div className="highlights">
        {provider.reviewHighlights.pros.slice(0, 2).map((pro) => (
          <p key={pro}><Sparkles size={14} />{pro}</p>
        ))}
        {provider.reviewHighlights.cons[0] && <p className="con"><AlertTriangle size={14} />{provider.reviewHighlights.cons[0]}</p>}
      </div>

      {provider.acceptingNew === false && <div className="accepting-warning"><X size={15} />Not accepting new patients</div>}
      {provider.flags?.length ? <div className="flag-row"><AlertTriangle size={14} />{provider.flags[0]}</div> : null}
    </motion.article>
  );
}

function DetailSheet({ provider, onClose, onSaveNotes, onSelectSlot }: { provider: Provider; onClose: () => void; onSaveNotes: (id: string, notes: string) => void; onSelectSlot: (provider: Provider, slot: string) => void }) {
  const controls = useDragControls();
  const reduceMotion = useReducedMotion();
  const [draft, setDraft] = useState(provider.notes ?? '');
  const rating = ratingSummary(provider);
  const mapsUrl = `https://maps.apple.com/?q=${encodeURIComponent(provider.address)}`;
  const call = latestCall(provider);

  useEffect(() => { setDraft(provider.notes ?? ''); }, [provider.id, provider.notes]);
  useEffect(() => {
    if (draft === (provider.notes ?? '')) return;
    const timer = window.setTimeout(() => void onSaveNotes(provider.id, draft), 650);
    return () => window.clearTimeout(timer);
  }, [draft, onSaveNotes, provider.id, provider.notes]);

  return (
    <motion.div className="sheet-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
      <motion.section
        className="detail-sheet"
        style={{ '--accent': categoryMeta[provider.category].accent } as React.CSSProperties}
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '105%' }}
        transition={reduceMotion ? { duration: 0.12 } : { type: 'spring', stiffness: 360, damping: 38 }}
        drag={reduceMotion ? false : 'y'}
        dragListener={false}
        dragControls={controls}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.68 }}
        onDragEnd={(_, info) => { if (info.offset.y > 115 || info.velocity.y > 700) onClose(); }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="sheet-handle-area" onPointerDown={(event) => controls.start(event)}>
          <div className="sheet-handle" />
        </div>
        <button className="sheet-close" onClick={onClose} aria-label="Close details"><X size={19} /></button>
        <div className="sheet-scroll">
          <div className="sheet-heading">
            <div className="avatar large" data-category={provider.category}>{provider.photoUrl ? <img src={provider.photoUrl} alt="" /> : <span>{initials(provider.name)}</span>}</div>
            <div>
              <p className="eyebrow">{categoryMeta[provider.category].label} · {provider.specialty}</p>
              <h2>{provider.name}</h2>
              <p>{provider.practice}</p>
            </div>
          </div>

          <section className="detail-section openings-first">
            <h3>Known openings</h3>
            <TimeChips provider={provider} onSelect={(slot) => onSelectSlot(provider, slot)} title="" />
          </section>

          {call && (
            <section className="detail-section office-said detail-office-said">
              <h3>Office said</h3>
              <div><span>{call.source}</span><time>{fullDateTime(call.at)}</time></div>
              <p>{call.text}</p>
            </section>
          )}

          <WatchOuts provider={provider} />

          <section className="detail-section">
            <div className="cost-section-head"><h3>Cost picture</h3><b>{headlineCost(provider)}</b></div>
            {provider.cost.map((cost) => (
              <div className="detail-line" key={cost.label}>
                <span>{cost.label}{cost.note && <small>{cost.note}</small>}</span>
                <b>{money(cost.estimateUsd)}</b>
              </div>
            ))}
          </section>

          <section className="detail-section two-col">
            <div>
              <h3>Ratings</h3>
              <div className="rating-total"><Star size={17} fill="currentColor" /><b>{rating.score}</b><span>{rating.count} total reviews</span></div>
              {provider.ratings.map((item) => <div className="mini-line" key={item.source}><span>{item.source}</span><b>{item.score.toFixed(1)} · {item.count}</b></div>)}
            </div>
            <div>
              <h3>Visit facts</h3>
              <div className="mini-line"><span>Network</span><b>{provider.network.inNetwork ? 'In-network' : 'Out-of-network'}</b></div>
              <div className="mini-line"><span>Verification</span><b>{provider.network.verified}</b></div>
              <div className="mini-line"><span>Next opening</span><b>{openingLabel(provider)}</b></div>
              <div className="mini-line"><span>Accepting new</span><b>{provider.acceptingNew === null ? 'Unknown' : provider.acceptingNew ? 'Yes' : 'No'}</b></div>
            </div>
          </section>

          <section className="detail-section">
            <h3>What reviews say</h3>
            <div className="pros-cons">
              <div><h4>Pros</h4>{provider.reviewHighlights.pros.map((item) => <p key={item}><Check size={14} />{item}</p>)}</div>
              <div><h4>Cons</h4>{provider.reviewHighlights.cons.map((item) => <p key={item}><AlertTriangle size={14} />{item}</p>)}</div>
            </div>
          </section>

          <section className="detail-section contact-grid">
            {provider.hours && <div className="contact-tile"><Clock3 size={17} /><span>Hours</span><b>{provider.hours}</b></div>}
            {provider.languages?.length ? <div className="contact-tile"><Languages size={17} /><span>Languages</span><b>{provider.languages.join(', ')}</b></div> : null}
            <a className="contact-tile" href={mapsUrl} target="_blank" rel="noreferrer"><MapPin size={17} /><span>Address</span><b>{provider.address}</b><em>Open in Maps <ExternalLink size={12} /></em></a>
            <a className="contact-tile" href={`tel:${provider.phone.replace(/[^\d+]/g, '')}`}><Phone size={17} /><span>Phone</span><b>{provider.phone}</b><em>Call now</em></a>
            {provider.website && <a className="contact-tile" href={provider.website} target="_blank" rel="noreferrer"><Globe size={17} /><span>Website</span><b>{new URL(provider.website).hostname}</b><em>Visit site <ExternalLink size={12} /></em></a>}
          </section>

          {provider.callLog?.length ? (
            <section className="detail-section">
              <h3>Full call log</h3>
              {provider.callLog.map((entry) => <div className="call-entry" key={entry.at}><time>{fullDateTime(entry.at)}</time><p>{entry.summary}</p></div>)}
            </section>
          ) : null}

          <section className="detail-section notes-section">
            <h3>Notes</h3>
            <textarea value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Add booking preferences, insurance details, or call outcomes…" rows={5} />
            <p>Notes save automatically.</p>
          </section>
        </div>
      </motion.section>
    </motion.div>
  );
}

export default App;
