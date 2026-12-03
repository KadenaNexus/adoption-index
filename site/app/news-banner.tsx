'use client';
import { Fragment } from 'react';
import Link from 'next/link';
import type { Headline } from '../lib/news';

// "Latest" ticker under the header: every headline in one line that scrolls continuously from left to right. The line is
// rendered twice so the loop is seamless; the copy is hidden from screen readers. It stops on hover or keyboard focus, and
// visitors who prefer reduced motion get the headlines as a still list instead (see globals.css).
function Line({ items, unique, copy }: { items: Headline[]; unique: number; copy?: boolean }) {
  return <span className="ticker-line" aria-hidden={copy || undefined}>
    {items.map((item, i) => { const repeat = !copy && i >= unique, hide = copy || repeat; return <Fragment key={i}>
      <span className="ticker-item" aria-hidden={repeat || undefined}>{item.text}{item.href && item.cta && <> {item.href.startsWith('#')
        ? <a className="news-cta" href={item.href} tabIndex={hide ? -1 : undefined}>{item.cta}</a>
        : <Link className="news-cta" href={item.href} tabIndex={hide ? -1 : undefined}>{item.cta}</Link>}</>}</span>
      <span className="ticker-sep" aria-hidden="true">•</span>
    </Fragment>; })}
  </span>;
}

export default function NewsBanner({ items }: { items: Headline[] }) {
  if (!items.length) return null;
  // Each line must be wider than the banner or the loop shows a gap, so a short list is repeated to at least four entries.
  const line = Array.from({ length: Math.ceil(4 / items.length) }, () => items).flat();
  // About 9 seconds per headline keeps the speed readable whatever the count.
  return <section className="news-banner" aria-label="Latest updates">
    <span className="news-label">Latest</span>
    <div className="ticker"><div className="ticker-track" style={{ animationDuration: `${line.length * 9}s` }}>
      <Line items={line} unique={items.length}/><Line items={line} unique={items.length} copy/>
    </div></div>
  </section>;
}
