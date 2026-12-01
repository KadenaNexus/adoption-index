import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {evidenceDigest} from '../src/acceptance.mjs';
import {database} from '../src/db.mjs';
import {migrate} from '../src/migrate.mjs';
import {publishIndex} from '../src/pipeline.mjs';
import {calculateSeries as calculateSeriesForMethod,PREVIOUS_METHOD_VERSION as V1_METHOD} from '../src/scoring.mjs';
import {newContractsByDay,countedDeploymentKeys} from '../src/contracts.mjs';
import {migrateContractRule,CONTRACT_LABEL,PREVIOUS_CONTRACT_LABEL} from '../src/contracts-migration.mjs';
import {windowFor,addDays,COLLECTION_START} from '../src/window.mjs';
const calculateSeries=(rows,options={})=>calculateSeriesForMethod(rows,{method:V1_METHOD,...options});
const connection=process.env.TEST_DATABASE_URL;
async function isolated(t){
 const url=new URL(connection);if(!url.pathname.endsWith('_test'))throw new Error('Integration tests require a dedicated *_test database');
 const schema='contracts_'+randomBytes(8).toString('hex'),admin=database(connection);
 await admin.query(`CREATE SCHEMA ${schema}`);url.searchParams.set('options',`-c search_path=${schema}`);const db=database(url.href);
 t.after(async()=>{await db.end();try{await admin.query(`DROP SCHEMA ${schema} CASCADE`)}finally{await admin.end()}});
 await migrate(db);await db.query('UPDATE collection_state SET method_version=$1',[V1_METHOD]);return db;
}
const deploy=(db,{chain,name,time,kind='new',status='included',key=`rk-${chain}-${name}`})=>db.query(
 `INSERT INTO module_deployments(chain,height,block_hash,block_time,request_key,name,kind,artifact_status,policy_version,evidence) VALUES($1,1,'h',$2,$3,$4,$5,$6,'test','{}')`,
 [chain,time,key,name,kind,status]);

test('a module deployed to several chains is one new contract, on the day of its first deployment',{skip:!connection},async t=>{
 const db=await isolated(t),day=COLLECTION_START,next=addDays(day,1);
 // free.legacy existed on chain 0 before collection began.
 await db.query("INSERT INTO modules(chain,name,existed_before_window) VALUES(0,'free.legacy',true)");
 // One library on all 20 chains, first on chain 3 just before midnight, the rest the next day.
 await deploy(db,{chain:3,name:'n_x.ledger',time:day+'T23:59:00Z'});
 for(let chain=0;chain<20;chain++)if(chain!==3)await deploy(db,{chain,name:'n_x.ledger',time:next+'T00:10:00Z'});
 // Same name already on another chain before collection: never new.
 await deploy(db,{chain:5,name:'free.legacy',time:day+'T10:00:00Z'});
 // A plain single-chain contract, an upgrade and an excluded test artifact.
 await deploy(db,{chain:2,name:'n_y.app',time:next+'T08:00:00Z'});
 await deploy(db,{chain:2,name:'n_y.app',time:next+'T09:00:00Z',kind:'upgrade',key:'upgrade'});
 await deploy(db,{chain:2,name:'n_y.test-token',time:next+'T09:30:00Z',status:'excluded'});
 // Excluded on its first chain but included later elsewhere: the first included deployment counts.
 await deploy(db,{chain:1,name:'n_z.tool',time:day+'T01:00:00Z',status:'excluded'});
 await deploy(db,{chain:4,name:'n_z.tool',time:next+'T12:00:00Z'});
 const counts=Object.fromEntries((await newContractsByDay(db,day+'T00:00:00Z',addDays(day,2)+'T00:00:00Z')).map(row=>[row.day,row.n]));
 assert.deepEqual(counts,{[day]:1,[next]:2});
 const keys=await countedDeploymentKeys(db,day+'T00:00:00Z',addDays(day,2)+'T00:00:00Z');
 assert.deepEqual([...keys].sort(),['2:rk-2-n_y.app:n_y.app','3:rk-3-n_x.ledger:n_x.ledger','4:rk-4-n_z.tool:n_z.tool']);
 // A window that starts after the first deployment does not count the later copies.
 assert.deepEqual(await newContractsByDay(db,next+'T00:00:00Z',next+'T00:30:00Z'),[]);
});

test('the contract-rule correction recounts contracts only, archives the scores it replaces and runs once',{skip:!connection},async t=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse(addDays(COLLECTION_START,95)+'T12:00:00Z')});
 const db=await isolated(t),window=windowFor();
 const farFuture=addDays(window.throughDay,30)+'T00:00:00Z';
 for(let chain=0;chain<20;chain++)await db.query("INSERT INTO chain_checkpoints(chain,height,hash,block_time,anchor_hash,baseline_inventory,baseline_header,coverage_start) VALUES($1,1,'h','"+farFuture+"','a','{}','{}',$2)",[chain,COLLECTION_START]);
 const rows=Array.from({length:window.days},(_,i)=>({day:addDays(COLLECTION_START,i),addresses:100,contracts:0,tvlKda:1000,tvlUsd:10,kdaUsd:.01,hashratePh:10,commits:2,registryVersion:'fixture',coverage:{addresses:true,contracts:true,tvl:true,hashrate:true,commits:true}}));
 await publishIndex(db,rows,{throughDay:window.throughDay});
 const payloads=async()=>(await db.query('SELECT payload FROM index_snapshots ORDER BY day')).rows.map(row=>row.payload),before=await payloads();
 // Published history as the old per-chain rule counted it: 620 on the last day, 60 the day before.
 const perChain=rows.map((row,i)=>i===rows.length-1?{...row,contracts:620}:i===rows.length-2?{...row,contracts:60}:row);
 // publishIndex checks contract counts against stored deployments, so write the per-chain history directly.
 for(const row of perChain)await db.query('UPDATE daily_metrics SET raw=$2 WHERE day=$1',[row.day,row]);
 const perChainSnapshots=calculateSeries(perChain,{throughDay:window.throughDay});
 await db.query('DELETE FROM index_snapshots');
 for(const s of perChainSnapshots)await db.query('INSERT INTO index_snapshots(day,score,payload) VALUES($1,$2,$3)',[s.day,s.score,s]);
 assert.ok(perChainSnapshots.at(-1).score>before.at(-1).score*10,'the per-chain count inflates the latest score');
 // Recounted: the same library is 31 contracts, on the last day; the day before had 3.
 const recounted=perChain.map((row,i)=>i===rows.length-1?{...row,contracts:31}:i===rows.length-2?{...row,contracts:3}:row);
 let collections=0;const collect=async(_db,{throughDay})=>{collections++;assert.equal(throughDay,window.throughDay);return recounted};
 // Any other input that differs stops the correction and leaves history as published.
 await assert.rejects(migrateContractRule(db,{collect:async()=>recounted.map((row,i)=>i===40?{...row,addresses:101}:row)}),
  error=>error.code==='NON_CONTRACT_HISTORY_CHANGED'&&error.details.day===rows[40].day);
 assert.equal(evidenceDigest(await payloads()),evidenceDigest(perChainSnapshots));
 // A daily job holding the publication lock blocks the stand-alone run.
 const job=await db.connect();
 try{
  await job.query("SELECT pg_advisory_lock(hashtext('kce-publication-job'))");
  await assert.rejects(migrateContractRule(db,{collect}),/next daily job/);
  await job.query("SELECT pg_advisory_unlock(hashtext('kce-publication-job'))");
 }finally{job.release()}
 assert.equal(collections,0);
 const result=await migrateContractRule(db,{collect});
 assert.equal(collections,1);assert.equal(result.days,window.days);assert.equal(result.archivedScores,window.days);
 assert.deepEqual(result.changedDays.map(({day,previous,current})=>({day,previous,current})),[{day:rows.at(-2).day,previous:60,current:3},{day:rows.at(-1).day,previous:620,current:31}]);
 assert.equal(result.latestScore.previous,perChainSnapshots.at(-1).score);
 assert.equal(evidenceDigest((await db.query('SELECT raw FROM daily_metrics ORDER BY day')).rows.map(row=>row.raw)),evidenceDigest(recounted));
 assert.equal(evidenceDigest(await payloads()),evidenceDigest(calculateSeries(recounted,{throughDay:window.throughDay})));
 const archived=(await db.query('SELECT payload FROM index_snapshot_archive WHERE method_version=$1 ORDER BY day',[PREVIOUS_CONTRACT_LABEL])).rows.map(row=>row.payload);
 assert.equal(evidenceDigest(archived),evidenceDigest(perChainSnapshots),'replaced scores are archived, not discarded');
 assert.deepEqual((await db.query('SELECT from_version,to_version,days FROM method_migrations')).rows,[{from_version:PREVIOUS_CONTRACT_LABEL,to_version:CONTRACT_LABEL,days:window.days}]);
 // Running again changes nothing and collects nothing.
 assert.equal((await migrateContractRule(db,{collect})).alreadyCurrent,true);assert.equal(collections,1);
});

test('a database with no published history records the rule without recounting',{skip:!connection},async t=>{
 const db=await isolated(t);
 let collections=0;
 assert.deepEqual(await migrateContractRule(db,{collect:async()=>{collections++;return []}}),{rule:'contracts-once-across-chains-2026-12-01',days:0,changedDays:[]});
 assert.equal(collections,0);
 assert.equal((await migrateContractRule(db)).alreadyCurrent,true);
});
