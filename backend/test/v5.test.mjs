import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {evidenceDigest} from '../src/acceptance.mjs';
import {database} from '../src/db.mjs';
import {migrate} from '../src/migrate.mjs';
import {publishIndex} from '../src/pipeline.mjs';
import {createServer} from '../src/server.mjs';
import {exportCsv} from '../src/export.mjs';
import {calculateSeries,computeBaseline,METHOD_VERSION,PREVIOUS_METHOD_VERSION,RETURNING_FROM,WEIGHTS} from '../src/scoring.mjs';
import {stagedReport} from '../src/staging.mjs';
import {migrateToV5} from '../src/method-v5-migration.mjs';
import {windowFor,addDays,COLLECTION_START} from '../src/window.mjs';
const connection=process.env.TEST_DATABASE_URL;
const coverage={addresses:true,contracts:true,tvl:true,hashrate:true,commits:true};
const v4Row=(i,f=()=>1)=>({day:addDays(COLLECTION_START,i),addresses:200,contracts:1,tvlKda:1000*f(i),tvlUsd:10,kdaUsd:.01,hashratePh:10,commits:2,registryVersion:'fixture',coverage});
const v5Fields=(i,f=()=>1)=>({activeAccounts:Math.round(100*f(i)),excludedAccounts:i===40?3000:0,returningAccounts:i<13?null:Math.round(80*f(i)),hubs:i===40?[{account:'k:sweep',accounts:3270}]:[]});
const v5Row=(i,f)=>({...v4Row(i,f),...v5Fields(i,f),coverage:{...coverage,accounts:true,returning:true}});

test('v2 weights: accounts 42, returning 28, TVL 15, contracts 10, hashrate 5; developer activity shown, not weighted',()=>{
 assert.deepEqual(WEIGHTS,{accounts:.42,returning:.28,tvl:.15,contracts:.10,hashrate:.05});
 assert.equal(Object.values(WEIGHTS).reduce((a,b)=>a+b,0).toFixed(12),'1.000000000000');
 assert.equal(RETURNING_FROM,addDays(COLLECTION_START,13));
});

test('v2 scores start on the first day with returning accounts, steady activity scores 50, and each input moves it by its weight',()=>{
 const rows=Array.from({length:60},(_,i)=>v5Row(i));
 const series=calculateSeries(rows,{throughDay:rows.at(-1).day});
 assert.equal(series[0].day,RETURNING_FROM,'no score before two full weeks exist');
 assert.equal(series.length,60-13);
 assert.ok(series.every(s=>s.score===50&&s.methodVersion===METHOD_VERSION));
 assert.deepEqual(Object.keys(series[0].components),['accounts','returning','tvl','contracts','hashrate']);
 assert.equal(series[0].display.commits.weight,0,'developer activity is displayed only');
 const base=computeBaseline(rows);
 assert.equal(base.metrics.returning.kind,'window');assert.equal(base.metrics.returning.observedDays,17,'12 to 28 July');
 // Doubling only the returning accounts on the last day moves the index by 50 × 0.28 = 14.
 const doubled=rows.map((r,i)=>i===59?{...r,returningAccounts:160}:r);
 assert.equal(calculateSeries(doubled,{throughDay:rows.at(-1).day}).at(-1).score,64);
 // The day's filter details travel with the score.
 assert.deepEqual(series.find(s=>s.day===rows[40].day).filter,{excludedAccounts:3000,hubs:[{account:'k:sweep',accounts:3270}]});
 // The independent worksheet agrees.
 assert.equal(stagedReport(doubled,{day:rows[59].day,baselineRows:doubled}).composite,64);
 // Missing v2 inputs stop the calculation; weights are never redistributed.
 assert.throws(()=>calculateSeries(rows.map((r,i)=>i===30?{...r,returningAccounts:null}:r),{throughDay:rows.at(-1).day}),/returningAccounts/);
 assert.throws(()=>calculateSeries(rows.map(({activeAccounts,...r})=>r),{throughDay:rows.at(-1).day}),/activeAccounts/);
});

async function isolated(t){
 const url=new URL(connection);if(!url.pathname.endsWith('_test'))throw new Error('Integration tests require a dedicated *_test database');
 const schema='v5_'+randomBytes(8).toString('hex'),admin=database(connection);
 await admin.query(`CREATE SCHEMA ${schema}`);url.searchParams.set('options',`-c search_path=${schema}`);const db=database(url.href);
 t.after(async()=>{await db.end();try{await admin.query(`DROP SCHEMA ${schema} CASCADE`)}finally{await admin.end()}});
 await migrate(db);return db;
}

test('the v4 to v5 switch waits for account roles, changes only the account inputs, archives v4 and is recorded once',{skip:!connection},async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse(addDays(COLLECTION_START,95)+'T12:00:00Z')});
 const db=await isolated(t),window=windowFor();
 assert.equal((await db.query('SELECT method_version FROM collection_state')).rows[0].method_version,METHOD_VERSION,'a new database starts on v5');
 await db.query('UPDATE collection_state SET method_version=$1',[PREVIOUS_METHOD_VERSION]);
 for(let chain=0;chain<20;chain++)await db.query("INSERT INTO chain_checkpoints(chain,height,hash,block_time,anchor_hash,baseline_inventory,baseline_header,coverage_start) VALUES($1,1,'h','"+addDays(window.throughDay,30)+"T00:00:00Z','a','{}','{}',$2)",[chain,COLLECTION_START]);
 const v4=Array.from({length:window.days},(_,i)=>({...v4Row(i),contracts:0}));
 await publishIndex(db,v4,{throughDay:window.throughDay});
 const before=(await db.query('SELECT payload FROM index_snapshots ORDER BY day')).rows.map(r=>r.payload);
 assert.equal(before.length,window.days);assert.ok(before.every(p=>p.methodVersion===PREVIOUS_METHOD_VERSION));
 const v5=v4.map((r,i)=>({...r,...v5Fields(i),coverage:{...coverage,accounts:true,returning:true}}));
 // Test files run in parallel against one database and advisory locks are database-wide, so this test
 // does not take the shared publication lock (the contracts test covers the lock itself).
 const lockHeld=true;
 let collections=0;const collect=async(_db,{throughDay})=>{collections++;assert.equal(throughDay,window.throughDay);return v5};
 // Before every chain's roles are rebuilt nothing happens and v4 keeps being published.
 assert.equal((await migrateToV5(db,{collect,lockHeld})).pending,true);assert.equal(collections,0);
 for(let chain=0;chain<20;chain++)await db.query("INSERT INTO account_roles_state(chain,version,through_height,through_hash) VALUES($1,'account-roles-v1',1,'h')",[chain]);
 // A v4 input that differs stops the switch.
 await assert.rejects(migrateToV5(db,{lockHeld,collect:async()=>v5.map((r,i)=>i===50?{...r,tvlKda:1}:r)}),error=>error.code==='V4_HISTORY_CHANGED'&&error.details.day===v5[50].day);
 assert.equal((await db.query('SELECT method_version FROM collection_state')).rows[0].method_version,PREVIOUS_METHOD_VERSION);
 const result=await migrateToV5(db,{collect,lockHeld});
 assert.equal(result.switched,true);assert.equal(result.firstScoredDay,RETURNING_FROM);assert.equal(result.days,window.days-13);assert.equal(result.archivedScores,window.days);
 assert.equal((await db.query('SELECT method_version FROM collection_state')).rows[0].method_version,METHOD_VERSION);
 const after=(await db.query('SELECT payload FROM index_snapshots ORDER BY day')).rows.map(r=>r.payload);
 assert.equal(after[0].day,RETURNING_FROM);assert.ok(after.every(p=>p.methodVersion===METHOD_VERSION));
 assert.equal(evidenceDigest(after),evidenceDigest(calculateSeries(v5,{throughDay:window.throughDay})));
 const archived=(await db.query('SELECT payload FROM index_snapshot_archive WHERE method_version=$1 ORDER BY day',[PREVIOUS_METHOD_VERSION])).rows.map(r=>r.payload);
 assert.equal(evidenceDigest(archived),evidenceDigest(before),'v4 scores are archived, not discarded');
 assert.deepEqual((await db.query('SELECT from_version,to_version FROM method_migrations')).rows,[{from_version:PREVIOUS_METHOD_VERSION,to_version:METHOD_VERSION}]);
 assert.equal((await migrateToV5(db,{collect,lockHeld})).alreadyCurrent,true);assert.equal(collections,1);
 // Publication continues on v5: the same history is accepted unchanged, the next day appends.
 await publishIndex(db,v5,{throughDay:window.throughDay});
 // The API serves v5 with the filter details and developer activity, and the CSV uses the v5 columns.
 const server=createServer(db);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const get=(path,key)=>fetch(`http://127.0.0.1:${server.address().port}${path}`,{headers:key?{'X-API-Key':key}:{}});
 const today=await(await get('/index/today')).json();
 assert.equal(today.score,45,'no new contracts: 50 × (1 − 0.10)');assert.equal(today.methodVersion,METHOD_VERSION);assert.equal(today.baseline.metrics.returning.kind,'window');
 const key=randomBytes(32).toString('base64url');await db.query('INSERT INTO api_keys(label,key_hash) VALUES($1,$2)',['test',createHash('sha256').update(key).digest('hex')]);
 const breakdown=await(await get('/metrics/breakdown',key)).json();
 assert.deepEqual(breakdown.metrics.map(m=>m.id).sort(),['accounts','contracts','hashrate','returning','tvl']);
 assert.deepEqual(breakdown.display.map(m=>m.id),['commits']);assert.equal(breakdown.filter.excludedAccounts,0);
 // Adoption signals travel with the breakdown but are not part of the score.
 assert.deepEqual(breakdown.signals,{day:breakdown.date,newAccounts:{value:0,previous:0},regularAccounts:{value:0,previous:0,minDays:3},concentration:{active:0,top:null}});
 // Public headlines: no key needed, and only kinds and metric names, never Pro figures.
 const news=await(await get('/news')).json();assert.equal(news.date,today.date);assert.deepEqual(news.items[0],{kind:'index',score:45});
 const history=await(await get('/index/history?range=all',key)).json();assert.equal(history.series[0].date,RETURNING_FROM);
 const csv=(await exportCsv(db)).csv.split('\r\n');
 assert.ok(csv[0].startsWith('date,score,window_days,accounts_value,'));assert.ok(csv[1].startsWith(RETURNING_FROM+',45,'));
});
