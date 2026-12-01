import {isDeepStrictEqual} from 'node:util';
import {transaction} from './db.mjs';
import {evidenceDigest} from './acceptance.mjs';
import {collectMetricRows} from './pipeline.mjs';
import {calculateSeries,PREVIOUS_METHOD_VERSION} from './scoring.mjs';
import {activeMethod} from './active-method.mjs';
import {CONTRACT_RULE} from './contracts.mjs';

// Series labels in method_migrations and index_snapshot_archive. Recorded on 1 Dec 2026 under the v4 method; fixed.
export const PREVIOUS_CONTRACT_LABEL=`${PREVIOUS_METHOD_VERSION} with contracts counted per chain`;
export const CONTRACT_LABEL=`${PREVIOUS_METHOD_VERSION} with ${CONTRACT_RULE}`;
const otherInputs=row=>Object.fromEntries(Object.entries(row).filter(([key])=>key!=='contracts'));

/**
 * Explicit, audited switch of published history to the current contract counting rule (contracts.mjs). Every
 * published day is collected again from stored chain data; only the contracts input may change. In one transaction
 * the previous scores are archived, the daily rows take the new counts, the scores are recomputed and the switch is
 * recorded with checksums and the list of changed days. Re-running it after success is a no-op.
 */
export async function migrateContractRule(db,{collect=collectMetricRows,lockHeld=false,onProgress=()=>{}}={}){
 const done=async q=>(await q.query('SELECT 1 FROM method_migrations WHERE to_version=$1 LIMIT 1',[CONTRACT_LABEL])).rowCount>0;
 if(await done(db))return {alreadyCurrent:true,rule:CONTRACT_RULE};
 const through=(await db.query('SELECT max(day)::text AS day FROM daily_metrics')).rows[0]?.day??null;
 const record=async(tx,fields)=>tx.query('INSERT INTO method_migrations(from_version,to_version,days,raw_sha256,archived_sha256,snapshots_sha256) VALUES($1,$2,$3,$4,$5,$6)',
  [PREVIOUS_CONTRACT_LABEL,CONTRACT_LABEL,fields.days,fields.rawSha256,fields.archivedSha256,fields.snapshotsSha256]);
 if(!through){
  // Nothing published yet: history will be built with the current rule from the start.
  await transaction(db,async tx=>{
   await tx.query("SELECT pg_advisory_xact_lock(hashtext('kce-snapshot-publication'))");
   if(!await done(tx)&&!(await tx.query('SELECT 1 FROM daily_metrics LIMIT 1')).rowCount)await record(tx,{days:0,rawSha256:evidenceDigest([]),archivedSha256:evidenceDigest([]),snapshotsSha256:evidenceDigest([])});
  });
  return {rule:CONTRACT_RULE,days:0,changedDays:[]};
 }
 const lock=lockHeld?null:await db.connect();
 let locked=false;
 try{
  if(lock){
   // Held for the whole run: no daily job can publish between the collection and the switch.
   locked=(await lock.query("SELECT pg_try_advisory_lock(hashtext('kce-publication-job')) AS locked")).rows[0].locked;
   if(!locked)throw new Error('Another publication job is active; the contract-rule correction runs with the next daily job');
  }
  const rows=await collect(db,{throughDay:through,onProgress});
  return await transaction(db,async tx=>{
   await tx.query("SELECT pg_advisory_xact_lock(hashtext('kce-snapshot-publication'))");
   if(await done(tx))return {alreadyCurrent:true,rule:CONTRACT_RULE};
   const stored=(await tx.query('SELECT day::text AS day,raw,method_version FROM daily_metrics ORDER BY day')).rows;
   const method=await activeMethod(tx);
   if(stored.length!==rows.length||stored.some((row,i)=>row.day!==rows[i].day||row.method_version!==method))throw new Error('Published history changed during the contract recount; run it again');
   const changedDays=[];
   for(const [i,row] of stored.entries()){
    if(!isDeepStrictEqual(otherInputs(row.raw),otherInputs(rows[i])))throw Object.assign(new Error('A contract-rule correction may change the contracts input only; another daily input differs from published history'),{code:'NON_CONTRACT_HISTORY_CHANGED',details:{day:row.day}});
    if(row.raw.contracts!==rows[i].contracts)changedDays.push({day:row.day,previous:row.raw.contracts,current:rows[i].contracts});
   }
   const previous=(await tx.query('SELECT day::text AS day,score,payload FROM index_snapshots ORDER BY day')).rows,snapshots=calculateSeries(rows,{throughDay:through,method});
   for(const row of previous)await tx.query('INSERT INTO index_snapshot_archive(method_version,day,score,payload) VALUES($1,$2,$3,$4)',[PREVIOUS_CONTRACT_LABEL,row.day,row.score,row.payload]);
   await tx.query('DELETE FROM index_snapshots');
   for(const row of rows)await tx.query('UPDATE daily_metrics SET raw=$2,updated_at=now() WHERE day=$1',[row.day,row]);
   for(const snapshot of snapshots)await tx.query('INSERT INTO index_snapshots(day,score,payload) VALUES($1,$2,$3)',[snapshot.day,snapshot.score,snapshot]);
   const after=(await tx.query('SELECT raw FROM daily_metrics ORDER BY day')).rows.map(row=>row.raw);
   if(evidenceDigest(after)!==evidenceDigest(rows))throw new Error('Stored daily rows differ from the recounted ones');
   const fields={days:snapshots.length,rawSha256:evidenceDigest(rows),archivedSha256:evidenceDigest(previous.map(row=>row.payload)),snapshotsSha256:evidenceDigest(snapshots)};
   await record(tx,fields);
   const scoreOf=day=>({previous:previous.find(row=>row.day===day)?.payload?.score??null,current:snapshots.find(row=>row.day===day)?.score??null});
   return {rule:CONTRACT_RULE,from:PREVIOUS_CONTRACT_LABEL,to:CONTRACT_LABEL,...fields,archivedScores:previous.length,throughDay:through,
    changedDays:changedDays.map(change=>({...change,score:scoreOf(change.day)})),latestScore:scoreOf(through)};
  });
 }finally{try{if(locked)await lock.query("SELECT pg_advisory_unlock(hashtext('kce-publication-job'))")}finally{lock?.release()}}
}
