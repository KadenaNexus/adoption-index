import {KEPT_ACCOUNTS_SQL,HUB_THRESHOLD,accountRolesReady} from './account-roles.mjs';
import {addDays} from './window.mjs';

// Adoption signals: shown next to the index, never part of the score. Each is computed from the stored daily account
// tables (the same accounts the index counts, after the hub filter), so no past block has to be read again.
//
//  newAccounts      accounts active in the 7 days ending `day` that never appeared on chain before that week
//                   (since collection began on 29 June 2026), and the same count for the week before
//  regularAccounts  accounts active on at least 3 of the 7 days ending `day`, and the same for the week before
//  concentration    on `day` itself: the single account that the most active accounts dealt with, and their share
//                   of all active accounts that day (lower means activity is spread more widely)
export const REGULAR_MIN_DAYS=3;

const weekCounts=async(db,day,threshold)=>(await db.query(`WITH ${KEPT_ACCOUNTS_SQL},
  week AS (SELECT DISTINCT account FROM kept WHERE day BETWEEN $4::date-6 AND $4::date)
  SELECT
   (SELECT count(*) FROM week w WHERE NOT EXISTS (SELECT 1 FROM daily_accounts a WHERE a.account=w.account AND a.day<$4::date-6))::int AS new_accounts,
   (SELECT count(*) FROM (SELECT account FROM kept WHERE day BETWEEN $4::date-6 AND $4::date GROUP BY account HAVING count(DISTINCT day)>=$5) r)::int AS regular_accounts`,
  [addDays(day,-6),day,threshold,day,REGULAR_MIN_DAYS])).rows[0];

export async function adoptionSignals(db,{day,collectionStart,threshold=HUB_THRESHOLD}){
 // Two full weeks are needed for the comparison, and the account roles behind the filter must be complete.
 if(addDays(day,-13)<collectionStart||!await accountRolesReady(db))return null;
 const [current,previous]=await Promise.all([weekCounts(db,day,threshold),weekCounts(db,addDays(day,-7),threshold)]);
 const top=(await db.query(`WITH ${KEPT_ACCOUNTS_SQL},
   today AS (SELECT account FROM kept WHERE day=$2::date)
   SELECT (SELECT count(*) FROM today)::int AS active,
    l.counterparty AS account,count(DISTINCT l.account)::int AS accounts
   FROM daily_account_links l JOIN today t ON t.account=l.account
   WHERE l.day=$2::date AND l.counterparty<>l.account
   GROUP BY l.counterparty ORDER BY accounts DESC,l.counterparty LIMIT 1`,[day,day,threshold])).rows[0];
 const active=top?.active??(await db.query(`WITH ${KEPT_ACCOUNTS_SQL} SELECT count(*)::int AS n FROM kept WHERE day=$2::date`,[day,day,threshold])).rows[0].n;
 return {day,
  newAccounts:{value:current.new_accounts,previous:previous.new_accounts},
  regularAccounts:{value:current.regular_accounts,previous:previous.regular_accounts,minDays:REGULAR_MIN_DAYS},
  concentration:{active,top:top?{account:top.account,accounts:top.accounts,share:active?top.accounts/active:0}:null}};
}
