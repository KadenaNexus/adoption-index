import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {database} from '../src/db.mjs';
import {migrate} from '../src/migrate.mjs';
import {adoptionSignals} from '../src/signals.mjs';
import {ACCOUNT_ROLES_VERSION} from '../src/account-roles.mjs';
import {addDays,COLLECTION_START} from '../src/window.mjs';
const connection=process.env.TEST_DATABASE_URL;
async function isolated(t){
 const url=new URL(connection);if(!url.pathname.endsWith('_test'))throw new Error('Integration tests require a dedicated *_test database');
 const schema='signals_'+randomBytes(8).toString('hex'),admin=database(connection);
 await admin.query(`CREATE SCHEMA ${schema}`);url.searchParams.set('options',`-c search_path=${schema}`);const db=database(url.href);
 t.after(async()=>{await db.end();try{await admin.query(`DROP SCHEMA ${schema} CASCADE`)}finally{await admin.end()}});
 await migrate(db);return db;
}

test('adoption signals: new and regular accounts per week, and the busiest counterparty, after the hub filter',{skip:!connection},async t=>{
 const db=await isolated(t),day=addDays(COLLECTION_START,40),d=n=>addDays(day,n);
 const active=(when,account,chain=0)=>db.query('INSERT INTO daily_accounts(day,chain,account) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[when,chain,account]);
 const link=(when,a,b)=>db.query('INSERT INTO daily_account_links(day,chain,account,counterparty) VALUES($1,0,$2,$3),($1,0,$3,$2) ON CONFLICT DO NOTHING',[when,a,b]);
 const own=(when,a)=>db.query('INSERT INTO daily_account_own(day,chain,account) VALUES($1,0,$2) ON CONFLICT DO NOTHING',[when,a]);
 // Not ready until account roles exist for every chain.
 assert.equal(await adoptionSignals(db,{day,collectionStart:COLLECTION_START}),null);
 for(let chain=0;chain<20;chain++)await db.query("INSERT INTO account_roles_state(chain,version,through_height,through_hash) VALUES($1,$2,1,'h')",[chain,ACCOUNT_ROLES_VERSION]);
 // old: seen long before, active this week on 4 days (regular, not new). fresh: first seen this week, on 3 days (new and regular).
 await active(d(-30),'old');for(const n of [0,-1,-2,-3]){await active(d(n),'old');await own(d(n),'old')}
 for(const n of [0,-2,-4]){await active(d(n),'fresh',n===-2?5:0);await own(d(n),'fresh')}
 // once: new, one day only. last-week: regular in the week before, gone now.
 await active(d(-5),'once');await own(d(-5),'once');
 for(const n of [-7,-8,-9]){await active(d(n),'last-week');await own(d(n),'last-week')}
 // Today 3 accounts deal with the DEX; 'old' and 'fresh' also act on their own.
 await active(day,'dex');await active(day,'trader');await own(day,'trader');
 for(const a of ['old','fresh','trader'])await link(day,a,'dex');
 // A sweep: 5 accounts that only sent to a hub (threshold 3 here) are left out of everything, including first-time counts.
 for(let i=0;i<5;i++){await active(day,'s'+i);await link(day,'s'+i,'sweep')}
 await active(day,'sweep');
 const s=await adoptionSignals(db,{day,collectionStart:COLLECTION_START,threshold:3});
 assert.deepEqual(s.newAccounts,{value:5,previous:1},'fresh, once, dex, trader, sweep this week; only last-week was new the week before (old was seen a month earlier)');
 assert.deepEqual(s.regularAccounts,{value:2,previous:1,minDays:3});
 assert.equal(s.concentration.active,5,'old, fresh, dex, trader, sweep: the 5 swept accounts are left out');
 assert.deepEqual(s.concentration.top,{account:'dex',accounts:3,share:0.6});
 // Too early in the collection for two full weeks: nothing.
 assert.equal(await adoptionSignals(db,{day:addDays(COLLECTION_START,12),collectionStart:COLLECTION_START}),null);
});
