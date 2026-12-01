import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {database} from '../src/db.mjs';
import {migrate} from '../src/migrate.mjs';
import {transactionRoles} from '../src/pact.mjs';
import {accountActivity,rebuildAccountRoles,accountRolesReady,assertAccountRolesReady,ACCOUNT_ROLES_VERSION} from '../src/account-roles.mjs';
const connection=process.env.TEST_DATABASE_URL;
async function isolated(t){
 const url=new URL(connection);if(!url.pathname.endsWith('_test'))throw new Error('Integration tests require a dedicated *_test database');
 const schema='roles_'+randomBytes(8).toString('hex'),admin=database(connection);
 await admin.query(`CREATE SCHEMA ${schema}`);url.searchParams.set('options',`-c search_path=${schema}`);const db=database(url.href);
 t.after(async()=>{await db.end();try{await admin.query(`DROP SCHEMA ${schema} CASCADE`)}finally{await admin.end()}});
 await migrate(db);return db;
}
const ev=params=>({name:'TRANSFER',params});

test('transaction roles: transfers link both sides, the miner gas payment is ignored, a sender with no transfer acted on its own',()=>{
 assert.deepEqual(transactionRoles({sender:'alice',events:[ev(['alice','hub',{decimal:'1.5'}]),ev(['alice','miner',0.0001])]},'miner'),{own:[],links:[['alice','hub'],['hub','alice']]});
 assert.deepEqual(transactionRoles({sender:'alice',events:[ev(['alice','miner',0.0001])]},'miner'),{own:['alice'],links:[]});
 // A gas station pays; the token moves between two other accounts (poly-fungible layout, token id first).
 assert.deepEqual(transactionRoles({sender:'station',events:[ev(['token-1','bob','carol',1]),ev(['station','miner',0.1])]},'miner'),{own:['station'],links:[['bob','carol'],['carol','bob']]});
 // Mints and burns (empty endpoints) and self-transfers are not links.
 assert.deepEqual(transactionRoles({sender:'dave',events:[ev(['','dave',5]),ev(['dave','dave',1])]},'miner'),{own:['dave'],links:[]});
});

test('the filter leaves out accounts whose only activity was transfers with a hub, and nothing else',{skip:!connection},async t=>{
 const db=await isolated(t),day='2026-09-07',next='2026-09-08';
 const q=(sql,p)=>db.query(sql,p);
 // Hub H receives from s1..s5 (threshold 3 in this test). s1 also transferred with a non-hub; s2 acted on its own on another chain.
 for(const s of ['s1','s2','s3','s4','s5']){
  await q('INSERT INTO daily_accounts(day,chain,account) VALUES($1,0,$2)',[day,s]);
  await q('INSERT INTO daily_account_links(day,chain,account,counterparty) VALUES($1,0,$2,$3),($1,0,$3,$2)',[day,s,'H']);
 }
 await q("INSERT INTO daily_accounts(day,chain,account) VALUES($1,0,'H'),($1,1,'s1'),($1,1,'friend'),($1,3,'s2'),($1,0,'loner')",[day]);
 await q("INSERT INTO daily_account_links(day,chain,account,counterparty) VALUES($1,1,'s1','friend'),($1,1,'friend','s1')",[day]);
 await q("INSERT INTO daily_account_own(day,chain,account) VALUES($1,3,'s2'),($1,0,'loner')",[day]);
 // Next day: s3 returns and transfers with friend; H touches only one account, so it is no hub that day.
 await q("INSERT INTO daily_accounts(day,chain,account) VALUES($1,0,'s3'),($1,0,'friend')",[next]);
 await q("INSERT INTO daily_account_links(day,chain,account,counterparty) VALUES($1,0,'s3','friend'),($1,0,'friend','s3')",[next]);
 const [a,b]=await accountActivity(db,{fromDay:day,throughDay:next,collectionStart:day,threshold:3});
 assert.deepEqual({day:a.day,kept:a.kept,excluded:a.excluded},{day,kept:5,excluded:3},'s3, s4, s5 left out; H, s1, s2, friend, loner kept');
 assert.deepEqual(a.hubs,[{account:'H',accounts:5}]);
 assert.deepEqual({kept:b.kept,excluded:b.excluded,hubs:b.hubs},{kept:2,excluded:0,hubs:[]});
 assert.equal(a.week,null,'no full week yet');
});

function fakeChain({days,accountsFor,rolesFor,brokenDay}){
 // One block per height; heights 100.. on each chain; each day gets 3 blocks.
 const hash=(c,h)=>`h-${c}-${h}`;
 const blocks=new Map();
 days.forEach((day,d)=>{for(let c=0;c<20;c++)for(let i=0;i<3;i++){const h=100+d*3+i;
  blocks.set(`${c}:${h}`,{header:{chainId:c,height:h,hash:hash(c,h),parent:hash(c,h-1)},blockTime:`${day}T0${i}:00:00.000Z`,
   transactions:i===0?[{participants:accountsFor(c,day),roles:rolesFor(c,day)}]:[]});}});
 return {hash,api:{blocksRange:async({chain,fromHeight,toHeight})=>{
  const out=[];for(let h=fromHeight;h<=toHeight;h++){const b=blocks.get(`${chain}:${h}`);if(chain===0&&brokenDay&&b.blockTime.startsWith(brokenDay))out.push({...b,transactions:[{participants:['intruder'],roles:{own:[],links:[]}}]});else out.push(b)}return out}}};
}

test('the rebuild re-reads every indexed day, must reproduce the stored accounts exactly, and marks all chains ready',{skip:!connection},async t=>{
 const db=await isolated(t),days=['2026-09-07','2026-09-08'];
 const accountsFor=(c,day)=>[`sender-${c}`,`receiver-${c}-${day}`],rolesFor=(c,day)=>({own:[],links:[[`sender-${c}`,`receiver-${c}-${day}`],[`receiver-${c}-${day}`,`sender-${c}`]]});
 let chain=fakeChain({days,accountsFor,rolesFor,brokenDay:'2026-09-08'});
 for(let c=0;c<20;c++){
  await db.query("INSERT INTO chain_checkpoints(chain,height,hash,block_time,anchor_hash,baseline_inventory,baseline_header,coverage_start) VALUES($1,105,$2,'2026-09-08T02:00:00Z','a','{}','{}','2026-06-29')",[c,chain.hash(c,105)]);
  for(const [d,day] of days.entries()){
   await db.query(`INSERT INTO daily_chain_stats(day,chain,work,block_count,transaction_count,first_height,last_height,first_parent,first_creation_time,last_header) VALUES($1,$2,1,3,1,$3,$4,$5,1,$6)`,
    [day,c,100+d*3,102+d*3,chain.hash(c,99+d*3),JSON.stringify({hash:chain.hash(c,102+d*3)})]);
   for(const a of accountsFor(c,day))await db.query('INSERT INTO daily_accounts(day,chain,account) VALUES($1,$2,$3)',[day,c,a]);
  }
 }
 assert.equal(await accountRolesReady(db),false);
 await assert.rejects(assertAccountRolesReady(db),error=>error.code==='ACCOUNT_ROLES_REBUILD_REQUIRED');
 // A day whose re-read accounts differ from what was indexed stops the rebuild; the other days are kept.
 await assert.rejects(rebuildAccountRoles(db,{api:chain.api,concurrency:3}),error=>error.code==='ACCOUNT_ROLES_ACCOUNTS_MISMATCH'&&error.details.day==='2026-09-08'&&error.details.chain===0);
 assert.equal(await accountRolesReady(db),false);
 const partial=(await db.query('SELECT count(*)::int AS n FROM account_roles_progress')).rows[0].n;
 assert.ok(partial>=1&&partial<40);
 // A source that no longer matches the indexed hashes is refused too.
 const moved={blocksRange:async args=>(await fakeChain({days,accountsFor,rolesFor}).api.blocksRange(args)).map(b=>({...b,header:{...b.header,hash:b.header.hash+'x'}}))};
 await assert.rejects(rebuildAccountRoles(db,{api:moved,concurrency:1}),error=>error.code==='ACCOUNT_ROLES_SOURCE_MISMATCH');
 // With a matching source it resumes, finishes and marks every chain ready.
 chain=fakeChain({days,accountsFor,rolesFor});
 const result=await rebuildAccountRoles(db,{api:chain.api,concurrency:4});
 assert.equal(result.ready,true);assert.equal(result.rebuilt,40-partial);
 assert.equal(await accountRolesReady(db),true);
 assert.deepEqual((await db.query('SELECT DISTINCT version FROM account_roles_state')).rows,[{version:ACCOUNT_ROLES_VERSION}]);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM daily_account_links')).rows[0].n,80);
 // Running it again has nothing left to do.
 assert.equal((await rebuildAccountRoles(db,{api:chain.api})).rebuilt,0);
});
