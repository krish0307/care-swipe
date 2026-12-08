import type { Category, Provider } from './types';

export const categoryMeta: Record<Category, { label: string; plural: string; accent: string; soft: string }> = {
  dental: { label: 'Dental', plural: 'dentists', accent: '#63e6ff', soft: 'rgba(99,230,255,.14)' },
  health: { label: 'Health', plural: 'doctors', accent: '#9d8cff', soft: 'rgba(157,140,255,.14)' },
  vision: { label: 'Vision', plural: 'eye doctors', accent: '#ffb86b', soft: 'rgba(255,184,107,.15)' },
};

export const categories: Category[] = ['dental', 'health', 'vision'];

export function money(value: number | [number, number]): string {
  if (Array.isArray(value)) {
    return value[0] === value[1] ? `$${value[0]}` : `$${value[0]}–${value[1]}`;
  }
  return `$${value}`;
}

export function headlineCost(provider: Provider): string {
  return money(provider.cost[0]?.estimateUsd ?? 0);
}

export function ratingSummary(provider: Provider): { score: string; count: number } {
  if (!provider.ratings.length) return { score: 'New', count: 0 };
  let weighted = 0;
  let count = 0;
  for (const rating of provider.ratings) {
    weighted += rating.score * rating.count;
    count += rating.count;
  }
  return { score: (weighted / Math.max(count, 1)).toFixed(1), count };
}

export function openingLabel(provider: Provider): string {
  if (!provider.availability.nextOpen) {
    return provider.availability.source === 'unknown' ? 'Availability unknown' : 'Call for availability';
  }
  const date = new Date(provider.availability.nextOpen);
  const day = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'America/Chicago' }).format(date);
  const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' }).format(date)
    .replace(' AM', 'a').replace(' PM', 'p').replace(':00', '');
  return `${day} ${time}`;
}

export function fullDateTime(iso?: string): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' }).format(new Date(iso));
}

export function initials(name: string): string {
  return name.replace(/^Dr\.\s*/, '').split(/\s+/).map((part) => part[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
}

export function cx(...parts: Array<string | false | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function bookedTime(provider: Provider): string | null {
  const isoInNotes = provider.notes?.match(/\d{4}-\d{2}-\d{2}T[^\s,;]+/)?.[0];
  const iso = isoInNotes ?? provider.availability.slots?.[0] ?? provider.availability.nextOpen;
  if (!iso) return null;
  const date = new Date(iso);
  const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Chicago' }).format(date);
  const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' }).format(date)
    .replace(' AM', 'a').replace(' PM', 'p').replace(':00', '');
  return `${day} · ${time}`;
}

export const selectionCutoff = '2027-01-01T00:00:00-06:00';

export function slotLabel(iso: string): string {
  const date = new Date(iso);
  const day = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/Chicago' }).format(date);
  const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' }).format(date);
  return `${day} · ${time}`;
}

export function slotDayLabel(iso: string): string {
  const formatter = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'America/Chicago' });
  const day = formatter.format(new Date(iso));
  const today = formatter.format(new Date());
  const tomorrow = formatter.format(new Date(Date.now() + 86400000));
  if (day === today) return 'Today';
  if (day === tomorrow) return 'Tomorrow';
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/Chicago' }).format(new Date(iso));
}

export function selectableSlots(provider: Provider): string[] {
  const now = Date.now();
  const cutoff = Date.parse(selectionCutoff);
  return (provider.availability.slots ?? []).filter((slot) => {
    const time = Date.parse(slot);
    return time > now && time < cutoff;
  }).sort((a, b) => Date.parse(a) - Date.parse(b));
}

export function afterLeaveSlots(provider: Provider): string[] {
  const now = Date.now();
  const cutoff = Date.parse(selectionCutoff);
  return (provider.availability.slots ?? []).filter((slot) => {
    const time = Date.parse(slot);
    return time > now && time >= cutoff;
  }).sort((a, b) => Date.parse(a) - Date.parse(b)).slice(0, 3);
}

export function cleanCallSummary(summary: string): { text: string; source: string } {
  if (summary.startsWith('Transcript (retry): ')) return { text: summary.slice('Transcript (retry): '.length), source: 'Call transcript' };
  if (summary.startsWith('Transcript: ')) return { text: summary.slice('Transcript: '.length), source: 'Call transcript' };
  if (summary.startsWith('Human caller via Fo: ')) return { text: summary.slice('Human caller via Fo: '.length), source: 'Wajo caller' };
  return { text: summary, source: 'Office update' };
}
