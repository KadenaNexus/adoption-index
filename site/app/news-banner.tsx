'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { Headline } from '../lib/news';

// "Latest" strip under the header: one headline at a time, moving on every 6 seconds unless the visitor prefers reduced
// motion, hovers or focuses it. A button steps through by hand.
export default function NewsBanner({ items }: { items: Headline[] }) {
  const [at, setAt] = useState(0), [paused, setPaused] = useState(false);
  useEffect(() => {
    if (items.length < 2 || paused || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setAt(i => (i + 1) % items.length), 6000);
    return () => window.clearInterval(timer);
  }, [items.length, paused]);
  if (!items.length) return null;
  const item = items[at % items.length];
  return <section className="news-banner" aria-label="Latest updates" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
    <span className="news-label">Latest</span>
    <p className="news-text" aria-live="off">{item.text}</p>
    {item.href && item.cta && (item.href.startsWith('#') ? <a className="news-cta" href={item.href}>{item.cta}</a> : <Link className="news-cta" href={item.href}>{item.cta}</Link>)}
    {items.length > 1 && <button type="button" className="news-next" onClick={() => setAt(i => (i + 1) % items.length)} aria-label={`Next update (${at % items.length + 1} of ${items.length})`}>{at % items.length + 1}/{items.length} ›</button>}
  </section>;
}
