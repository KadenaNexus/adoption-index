import { METRICS, formatDay } from './metrics.ts';
import { record } from './payload.ts';

// Daily headlines from the backend's public /news: which inputs moved notably, never the Pro figures. The text is
// written here so the API carries only kinds and metric names.
export type NewsItem = { kind: 'index'; score: number } | { kind: 'input'; metric: string } | { kind: 'signal'; metric: 'newAccounts' | 'regularAccounts' | 'concentration' } | { kind: 'filter' };
export type News = { date: string; items: NewsItem[] };
export type Headline = { text: string; href: string | null; cta: string | null };

const SIGNALS = ['newAccounts', 'regularAccounts', 'concentration'] as const;
export function parseNews(payload: unknown): News | null {
  const p = record(payload);
  if (!p || typeof p.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.date) || !Array.isArray(p.items)) return null;
  const items: NewsItem[] = [];
  for (const raw of p.items.slice(0, 3)) {
    const i = record(raw);
    if (i?.kind === 'index' && Number.isInteger(i.score) && Number(i.score) >= 0) items.push({ kind: 'index', score: Number(i.score) });
    else if (i?.kind === 'input' && METRICS.some(m => m.id === i.metric)) items.push({ kind: 'input', metric: String(i.metric) });
    else if (i?.kind === 'signal' && SIGNALS.includes(i.metric as typeof SIGNALS[number])) items.push({ kind: 'signal', metric: i.metric as typeof SIGNALS[number] });
    else if (i?.kind === 'filter') items.push({ kind: 'filter' });
  }
  return items.length ? { date: p.date, items } : null;
}

/** One line per item. Subscribers are sent to the matching section; everyone else to the Pro page. */
export function headlines(news: News, subscriber: boolean): Headline[] {
  const pro = (anchor: string) => subscriber ? { href: anchor, cta: 'See details' } : { href: '/access', cta: 'Unlock with Pro' };
  const label = (id: string) => METRICS.find(m => m.id === id)?.label ?? id;
  return news.items.map(item => {
    switch (item.kind) {
      case 'index': return { text: `Index updated for ${formatDay(news.date, false)}: today's reading is ${item.score}.`, href: subscriber ? '#trend-title' : null, cta: subscriber ? 'See the trend' : null };
      case 'input': return { text: `${label(item.metric)} moved significantly this week.`, ...pro('#inside-title') };
      case 'signal': return { text: item.metric === 'concentration' ? 'Today’s activity was unusually concentrated around one account.'
        : `Notable change in ${item.metric === 'newAccounts' ? 'new accounts' : 'regular accounts'} this week.`, ...pro('#advanced-title') };
      case 'filter': return { text: 'The activity filter left out hub-driven accounts today.', ...pro('#inside-title') };
    }
  });
}

// Changes once a day; a short cache keeps page views from repeating the request, and an outage just hides the banner.
const FRESH_MS = 60_000;
let cached: { news: News | null; until: number } | null = null;
export function resetNewsCache() { cached = null; }
export async function getNews(): Promise<News | null> {
  if (cached && Date.now() < cached.until) return cached.news;
  const origin = process.env.KCE_API_ORIGIN;
  let news: News | null = null;
  if (origin) try {
    const response = await fetch(new URL('/news', origin), { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    news = response.ok ? parseNews(await response.json()) : null;
  } catch { news = null; }
  cached = { news, until: Date.now() + FRESH_MS };
  return news;
}
