// Account roles for the v2 activity filter.
//
// A hub is an account that transferred with HUB_THRESHOLD or more different accounts on one UTC day (all chains
// together; miner gas payments are not transfers here). On that day an account is left out of the v2 account counts
// only when everything it did was transfers with hubs: it acted on its own nowhere and every counterparty was a hub.
// In the collected history this catches deposit sweeps and an order bot, and no exchange, DEX or user.
//
// Roles are recorded live by the indexer (persistBlocks) and, for history, by rebuildAccountRoles, which re-reads
// every indexed block from the chain and must reproduce daily_accounts exactly for every day and chain.
import { transaction } from './db.mjs';
import * as chainweb from './chainweb.mjs';

export const ACCOUNT_ROLES_VERSION = 'account-roles-v1';
export const HUB_THRESHOLD = 300;

export const newRoles = () => ({ links: new Map(), own: new Map() });
export function addRoles(roles, day, chain, txRoles) {
  if (!txRoles) return;
  for (const account of txRoles.own) roles.own.set(JSON.stringify([day, chain, account]), { day, chain, account });
  for (const [account, counterparty] of txRoles.links) roles.links.set(JSON.stringify([day, chain, account, counterparty]), { day, chain, account, counterparty });
}
export async function insertRoles(tx, roles) {
  if (roles.own.size) await tx.query(`INSERT INTO daily_account_own(day,chain,account)
    SELECT day,chain,account FROM jsonb_to_recordset($1::jsonb) AS r(day date,chain integer,account text) ON CONFLICT DO NOTHING`, [JSON.stringify([...roles.own.values()])]);
  if (roles.links.size) await tx.query(`INSERT INTO daily_account_links(day,chain,account,counterparty)
    SELECT day,chain,account,counterparty FROM jsonb_to_recordset($1::jsonb) AS r(day date,chain integer,account text,counterparty text) ON CONFLICT DO NOTHING`, [JSON.stringify([...roles.links.values()])]);
}

/** True when all 20 chains were rebuilt with the current version (later blocks are then recorded live). */
export async function accountRolesReady(db) {
  const rows = (await db.query('SELECT chain,version FROM account_roles_state')).rows;
  return rows.length === 20 && rows.every(row => row.version === ACCOUNT_ROLES_VERSION);
}
export async function assertAccountRolesReady(db) {
  if (!await accountRolesReady(db)) throw Object.assign(new Error('Account roles are not rebuilt for every chain; run npm run rebuild-account-roles'), { code: 'ACCOUNT_ROLES_REBUILD_REQUIRED' });
}

/**
 * SQL for the accounts kept on each day in [$1, $2]: daily_accounts (each account once across chains) minus the accounts
 * whose only activity was transfers with hubs. The threshold is parameter $3.
 */
export const KEPT_ACCOUNTS_SQL = `
  hubs AS (SELECT day,counterparty AS hub FROM daily_account_links WHERE day BETWEEN $1::date AND $2::date
    GROUP BY day,counterparty HAVING count(DISTINCT account)>=$3),
  active AS (SELECT DISTINCT day,account FROM daily_accounts WHERE day BETWEEN $1::date AND $2::date),
  excluded AS (SELECT a.day,a.account FROM active a
    WHERE NOT EXISTS (SELECT 1 FROM daily_account_own o WHERE o.day=a.day AND o.account=a.account)
      AND EXISTS (SELECT 1 FROM daily_account_links l WHERE l.day=a.day AND l.account=a.account)
      AND NOT EXISTS (SELECT 1 FROM daily_account_links l WHERE l.day=a.day AND l.account=a.account
        AND NOT EXISTS (SELECT 1 FROM hubs h WHERE h.day=l.day AND h.hub=l.counterparty))),
  kept AS (SELECT a.day,a.account FROM active a WHERE NOT EXISTS (SELECT 1 FROM excluded e WHERE e.day=a.day AND e.account=a.account))`;

/**
 * Per day in [fromDay, throughDay]: kept accounts, accounts left out, kept accounts in the 7 days ending that day, in
 * the 7 days before those, and in both (returning), plus the hubs and how many accounts each one touched.
 * Week figures are null until the collected history holds the full windows.
 */
export async function accountActivity(db, { fromDay, throughDay, collectionStart = fromDay, threshold = HUB_THRESHOLD }) {
  const start = collectionStart < fromDay ? collectionStart : fromDay;
  const rows = (await db.query(`WITH ${KEPT_ACCOUNTS_SQL},
    days AS (SELECT generate_series($4::date,$2::date,'1 day')::date AS day)
    SELECT d.day::text AS day,
      (SELECT count(*) FROM kept k WHERE k.day=d.day)::int AS kept,
      (SELECT count(*) FROM excluded e WHERE e.day=d.day)::int AS excluded,
      CASE WHEN d.day-6>=$5::date THEN (SELECT count(DISTINCT account) FROM kept k WHERE k.day BETWEEN d.day-6 AND d.day)::int END AS week,
      CASE WHEN d.day-13>=$5::date THEN (SELECT count(DISTINCT account) FROM kept k WHERE k.day BETWEEN d.day-13 AND d.day-7)::int END AS previous_week,
      CASE WHEN d.day-13>=$5::date THEN (SELECT count(*) FROM (SELECT account FROM kept k WHERE k.day BETWEEN d.day-6 AND d.day
        INTERSECT SELECT account FROM kept k WHERE k.day BETWEEN d.day-13 AND d.day-7) r)::int END AS returning
    FROM days d ORDER BY d.day`, [start, throughDay, threshold, fromDay, collectionStart])).rows;
  const hubs = (await db.query(`SELECT day::text AS day,counterparty AS account,count(DISTINCT account)::int AS accounts FROM daily_account_links
    WHERE day BETWEEN $1::date AND $2::date GROUP BY day,counterparty HAVING count(DISTINCT account)>=$3 ORDER BY day,accounts DESC`, [fromDay, throughDay, threshold])).rows;
  const hubsByDay = new Map();
  for (const hub of hubs) { if (!hubsByDay.has(hub.day)) hubsByDay.set(hub.day, []); hubsByDay.get(hub.day).push({ account: hub.account, accounts: hub.accounts }); }
  return rows.map(row => ({ ...row, hubs: hubsByDay.get(row.day) ?? [] }));
}

/**
 * One-time rebuild of account roles for every indexed block, from the chain. Holds the publication-job lock so the
 * indexer cannot run meanwhile. For each day and chain it re-reads exactly the stored height range, checks the range's
 * first parent and last hash against daily_chain_stats, recomputes the participants and requires them to equal the stored
 * daily_accounts, then replaces that day's roles. Resumable: finished (day, chain) pairs are skipped.
 */
export async function rebuildAccountRoles(db, { api = chainweb, concurrency = 8, batchHeights = 500, onProgress = () => {}, signal } = {}) {
  const lock = await db.connect();
  let locked = false;
  try {
    locked = (await lock.query("SELECT pg_try_advisory_lock(hashtext('kce-publication-job')) AS locked")).rows[0].locked;
    if (!locked) throw new Error('Another publication job is active; try again when the daily job has finished');
    await api.discoverNetwork?.();
    const checkpoints = (await db.query('SELECT chain,height,hash FROM chain_checkpoints ORDER BY chain')).rows;
    if (checkpoints.length !== 20) throw new Error('All 20 chains must be indexed before rebuilding account roles');
    const pending = (await db.query(`SELECT s.day::text AS day,s.chain,s.first_height::text AS first_height,s.last_height::text AS last_height,
        s.first_parent,s.last_header->>'hash' AS last_hash
      FROM daily_chain_stats s LEFT JOIN account_roles_progress p ON p.day=s.day AND p.chain=s.chain AND p.version=$1 AND p.last_height=s.last_height
      WHERE p.day IS NULL ORDER BY s.chain,s.day`, [ACCOUNT_ROLES_VERSION])).rows;
    onProgress({ event: 'account_roles_rebuild_started', pending: pending.length });
    const tips = new Map(checkpoints.map(c => [Number(c.chain), c.hash]));
    let done = 0;
    const work = async item => {
      signal?.throwIfAborted();
      const chain = Number(item.chain), first = Number(item.first_height), last = Number(item.last_height);
      const blocks = [];
      for (let from = first; from <= last; from += batchHeights) {
        const part = await api.blocksRange({ chain, fromHeight: from, toHeight: Math.min(last, from + batchHeights - 1), tipHash: tips.get(chain) });
        blocks.push(...part);
      }
      if (blocks.length !== last - first + 1 || blocks.some((b, i) => b.header.height !== first + i)) throw new Error(`Incomplete block range for chain ${chain} on ${item.day}`);
      if (blocks[0].header.parent !== item.first_parent || blocks.at(-1).header.hash !== item.last_hash) throw Object.assign(new Error(`Chain ${chain} on ${item.day} no longer matches the indexed blocks`), { code: 'ACCOUNT_ROLES_SOURCE_MISMATCH', details: { chain, day: item.day } });
      const participants = new Set(), roles = newRoles();
      for (const block of blocks) {
        if (block.blockTime.slice(0, 10) !== item.day) throw new Error(`Block outside ${item.day} in the stored range of chain ${chain}`);
        for (const t of block.transactions) { for (const a of t.participants) participants.add(a); addRoles(roles, item.day, chain, t.roles); }
      }
      await transaction(db, async tx => {
        const stored = new Set((await tx.query('SELECT account FROM daily_accounts WHERE day=$1 AND chain=$2', [item.day, chain])).rows.map(r => r.account));
        if (stored.size !== participants.size || [...participants].some(a => !stored.has(a))) throw Object.assign(new Error(`Rebuilt accounts differ from the stored accounts for chain ${chain} on ${item.day}`), { code: 'ACCOUNT_ROLES_ACCOUNTS_MISMATCH', details: { chain, day: item.day, stored: stored.size, rebuilt: participants.size } });
        await tx.query('DELETE FROM daily_account_links WHERE day=$1 AND chain=$2', [item.day, chain]);
        await tx.query('DELETE FROM daily_account_own WHERE day=$1 AND chain=$2', [item.day, chain]);
        await insertRoles(tx, roles);
        await tx.query(`INSERT INTO account_roles_progress(day,chain,version,first_height,last_height,accounts,links,own) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
          ON CONFLICT(day,chain) DO UPDATE SET version=excluded.version,first_height=excluded.first_height,last_height=excluded.last_height,
          accounts=excluded.accounts,links=excluded.links,own=excluded.own,completed_at=now()`,
          [item.day, chain, ACCOUNT_ROLES_VERSION, first, last, participants.size, roles.links.size, roles.own.size]);
      });
      done++;
      if (done % 20 === 0 || done === pending.length) onProgress({ event: 'account_roles_progress', done, of: pending.length, chain, day: item.day });
    };
    // The first failure stops every worker before the lock is released; finished pairs stay recorded for a resume.
    const queue = [...pending];
    let failure = null;
    const settled = await Promise.allSettled(Array.from({ length: Math.max(1, Math.min(concurrency, 20)) }, async () => {
      while (queue.length && !failure) { try { await work(queue.shift()); } catch (error) { failure ??= error; throw error; } }
    }));
    if (failure || settled.some(s => s.status === 'rejected')) throw failure ?? settled.find(s => s.status === 'rejected').reason;
    // Every stored day must now be covered; then mark each chain rebuilt through its checkpoint.
    const missing = (await db.query(`SELECT count(*)::int AS n FROM daily_chain_stats s LEFT JOIN account_roles_progress p
      ON p.day=s.day AND p.chain=s.chain AND p.version=$1 AND p.last_height=s.last_height WHERE p.day IS NULL`, [ACCOUNT_ROLES_VERSION])).rows[0].n;
    if (missing) throw new Error(`${missing} day and chain pairs are not rebuilt yet; run the rebuild again`);
    await transaction(db, async tx => {
      for (const c of checkpoints) await tx.query(`INSERT INTO account_roles_state(chain,version,through_height,through_hash) VALUES($1,$2,$3,$4)
        ON CONFLICT(chain) DO UPDATE SET version=excluded.version,through_height=excluded.through_height,through_hash=excluded.through_hash,rebuilt_at=now()`,
        [c.chain, ACCOUNT_ROLES_VERSION, c.height, c.hash]);
    });
    onProgress({ event: 'account_roles_rebuild_complete', rebuilt: done });
    return { rebuilt: done, ready: true };
  } finally { try { if (locked) await lock.query("SELECT pg_advisory_unlock(hashtext('kce-publication-job'))"); } finally { lock.release(); } }
}
