// Read-only data export for the private v1/v2 backtest (tools/backtest-v2.mjs). It reads stored history only:
// published v1 scores, the daily raw inputs, and account counts derived from daily_accounts. No identities leave
// the database; every account figure is a count. Nothing is written to the database.

import {accountRolesReady,accountActivity,HUB_THRESHOLD} from './account-roles.mjs';

export const BACKTEST_COLUMNS=Object.freeze([
 'day','published_score','addresses','contracts','tvl_kda','tvl_usd','kda_usd','hashrate_ph','commits',
 'day_accounts','week_accounts','previous_week_accounts','returning_accounts','new_week_accounts',
 'kept_accounts','excluded_accounts','kept_week_accounts','kept_previous_week_accounts','kept_returning_accounts','hubs',
]);

/**
 * One row per published day:
 * - addresses: v1 input, distinct accounts per chain summed across chains (an account on two chains counts twice)
 * - day_accounts: distinct accounts that day, each counted once across all 20 chains
 * - week_accounts: distinct accounts across all chains in the 7 days ending that day
 * - previous_week_accounts: the same for the 7 days before that (days -13 to -7), null before two full weeks exist
 * - returning_accounts: accounts present in both of those weeks, null before two full weeks exist
 * - new_week_accounts: accounts in the week that appear on no earlier collected day
 */
export async function backtestRows(db){
 const metrics=(await db.query(`SELECT d.day::text AS day,d.raw,s.score::float AS published_score FROM daily_metrics d
  LEFT JOIN index_snapshots s ON s.day=d.day ORDER BY d.day`)).rows;
 if(!metrics.length)return [];
 const first=metrics[0].day,last=metrics.at(-1).day;
 const accounts=(await db.query(`
  WITH days AS (SELECT generate_series($1::date,$2::date,'1 day')::date AS day),
  firsts AS (SELECT account,min(day) AS first_day FROM daily_accounts GROUP BY account)
  SELECT d.day::text AS day,
   (SELECT count(DISTINCT a.account) FROM daily_accounts a WHERE a.day=d.day)::int AS day_accounts,
   CASE WHEN d.day-6>=$1::date THEN (SELECT count(DISTINCT a.account) FROM daily_accounts a WHERE a.day BETWEEN d.day-6 AND d.day)::int END AS week_accounts,
   CASE WHEN d.day-13>=$1::date THEN (SELECT count(DISTINCT a.account) FROM daily_accounts a WHERE a.day BETWEEN d.day-13 AND d.day-7)::int END AS previous_week_accounts,
   CASE WHEN d.day-13>=$1::date THEN (SELECT count(*) FROM (
     SELECT a.account FROM daily_accounts a WHERE a.day BETWEEN d.day-6 AND d.day
     INTERSECT SELECT a.account FROM daily_accounts a WHERE a.day BETWEEN d.day-13 AND d.day-7) r)::int END AS returning_accounts,
   CASE WHEN d.day-6>=$1::date THEN (SELECT count(*) FROM firsts f WHERE f.first_day BETWEEN d.day-6 AND d.day)::int END AS new_week_accounts
  FROM days d ORDER BY d.day`,[first,last])).rows;
 const byDay=new Map(accounts.map(row=>[row.day,row]));
 // Filtered figures (v2) only once account roles are rebuilt for every chain.
 const roles=await accountRolesReady(db)?new Map((await accountActivity(db,{fromDay:first,throughDay:last,collectionStart:first,threshold:HUB_THRESHOLD})).map(r=>[r.day,r])):new Map();
 return metrics.map(({day,raw,published_score})=>{
  const a=byDay.get(day)??{};
  return {day,published_score,addresses:raw.addresses,contracts:raw.contracts,tvl_kda:raw.tvlKda,tvl_usd:raw.tvlUsd,kda_usd:raw.kdaUsd,
   hashrate_ph:raw.hashratePh,commits:raw.commits,day_accounts:a.day_accounts??0,week_accounts:a.week_accounts??null,
   previous_week_accounts:a.previous_week_accounts??null,returning_accounts:a.returning_accounts??null,new_week_accounts:a.new_week_accounts??null,
   ...(()=>{const r=roles.get(day);return {kept_accounts:r?.kept??null,excluded_accounts:r?.excluded??null,kept_week_accounts:r?.week??null,
    kept_previous_week_accounts:r?.previous_week??null,kept_returning_accounts:r?.returning??null,hubs:r?r.hubs.map(h=>`${h.account.slice(0,12)}:${h.accounts}`).join(' '):null}})()};
 });
}

export function backtestCsv(rows){
 const cell=value=>value===null||value===undefined?'':String(value);
 return [BACKTEST_COLUMNS.join(','),...rows.map(row=>BACKTEST_COLUMNS.map(column=>cell(row[column])).join(','))].join('\n')+'\n';
}
