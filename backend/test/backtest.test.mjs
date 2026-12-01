import {PREVIOUS_METHOD_VERSION as V1_METHOD} from '../src/scoring.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {database} from '../src/db.mjs';
import {migrate} from '../src/migrate.mjs';
import {publishIndex} from '../src/pipeline.mjs';
import {backtestRows,backtestCsv,BACKTEST_COLUMNS} from '../src/backtest.mjs';
import {windowFor,addDays,COLLECTION_START} from '../src/window.mjs';
const connection=process.env.TEST_DATABASE_URL;
async function isolated(t){
 const url=new URL(connection);if(!url.pathname.endsWith('_test'))throw new Error('Integration tests require a dedicated *_test database');
 const schema='backtest_'+randomBytes(8).toString('hex'),admin=database(connection);
 await admin.query(`CREATE SCHEMA ${schema}`);url.searchParams.set('options',`-c search_path=${schema}`);const db=database(url.href);
 t.after(async()=>{await db.end();try{await admin.query(`DROP SCHEMA ${schema} CASCADE`)}finally{await admin.end()}});
 await migrate(db);await db.query('UPDATE collection_state SET method_version=$1',[V1_METHOD]);return db;
}

test('the backtest export counts accounts once across chains and measures returning accounts week over week',{skip:!connection},async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse(addDays(COLLECTION_START,95)+'T12:00:00Z')});
 const db=await isolated(t),window=windowFor();
 for(let chain=0;chain<20;chain++)await db.query("INSERT INTO chain_checkpoints(chain,height,hash,block_time,anchor_hash,baseline_inventory,baseline_header,coverage_start) VALUES($1,1,'h','"+addDays(window.throughDay,30)+"T00:00:00Z','a','{}','{}',$2)",[chain,COLLECTION_START]);
 const rows=Array.from({length:window.days},(_,i)=>({day:addDays(COLLECTION_START,i),addresses:3,contracts:0,tvlKda:1000,tvlUsd:10,kdaUsd:.01,hashratePh:10,commits:2,registryVersion:'fixture',coverage:{addresses:true,contracts:true,tvl:true,hashrate:true,commits:true}}));
 await publishIndex(db,rows,{throughDay:window.throughDay});
 const active=(day,chain,account)=>db.query('INSERT INTO daily_accounts(day,chain,account) VALUES($1,$2,$3)',[day,chain,account]);
 const d=i=>addDays(COLLECTION_START,i);
 // Day 0: alice on chains 0 and 1 (one account), bob on chain 0.
 await active(d(0),0,'alice');await active(d(0),1,'alice');await active(d(0),0,'bob');
 // Week 1 (days 7-13): alice again, carol new.
 await active(d(8),2,'alice');await active(d(10),0,'carol');
 const out=await backtestRows(db);
 assert.equal(out.length,window.days);
 assert.deepEqual(Object.keys(out[0]),BACKTEST_COLUMNS);
 assert.equal(out[0].day_accounts,2,'alice counts once across chains');
 assert.equal(out[0].addresses,3,'the v1 input is unchanged');
 assert.equal(out[0].week_accounts,null,'no full week before day 6');
 assert.equal(out[6].week_accounts,2);assert.equal(out[6].previous_week_accounts,null);
 assert.equal(out[13].week_accounts,2);assert.equal(out[13].previous_week_accounts,2);assert.equal(out[13].returning_accounts,1);
 assert.equal(out[13].new_week_accounts,1,'carol is new in the second week');
 assert.equal(out[20].previous_week_accounts,2);assert.equal(out[20].returning_accounts,0);
 assert.equal(typeof out[0].published_score,'number');
 const csv=backtestCsv(out).split('\n');
 assert.equal(csv[0],BACKTEST_COLUMNS.join(','));assert.equal(csv.length,window.days+2);
 assert.match(csv[1],/^[0-9-]+,[0-9.]+,3,0,1000,10,0.01,10,2,2,,,,,,,,,,$/);
});
