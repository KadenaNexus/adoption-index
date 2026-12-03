import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headlines, parseNews } from '../lib/news.ts';

const payload = { date: '2026-12-02', items: [{ kind: 'index', score: 73 }, { kind: 'input', metric: 'contracts' }, { kind: 'signal', metric: 'newAccounts' }] };

test('headlines name what moved and send free visitors to Pro, subscribers to the section', () => {
  const news = parseNews(payload);
  assert.deepEqual(headlines(news, false), [
    { text: 'Index updated for 2 Dec: today\'s reading is 73.', href: null, cta: null },
    { text: 'New contracts deployed moved significantly this week.', href: '/access', cta: 'Unlock with Pro' },
    { text: 'Notable change in new accounts this week.', href: '/access', cta: 'Unlock with Pro' }]);
  assert.deepEqual(headlines(news, true).map(h => h.href), ['#trend-title', '#inside-title', '#advanced-title']);
  // Only the public score is a number in any headline.
  for (const h of headlines(news, false).slice(1)) assert.doesNotMatch(h.text, /\d/);
});

test('unknown kinds or metrics are dropped; nothing usable means no banner', () => {
  assert.deepEqual(parseNews({ date: '2026-12-02', items: [{ kind: 'input', metric: 'addresses' }, { kind: 'signal', metric: 'whales' }, { kind: 'filter' }] }).items, [{ kind: 'filter' }]);
  assert.equal(parseNews({ date: '2026-12-02', items: [{ kind: 'input', metric: 'secret' }] }), null);
  assert.equal(parseNews({ date: 'today', items: payload.items }), null);
  assert.equal(parseNews({ ...payload, items: [...payload.items, { kind: 'filter' }] }).items.length, 3, 'at most three');
});
