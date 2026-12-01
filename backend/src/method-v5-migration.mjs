import {isDeepStrictEqual} from 'node:util';
import {transaction} from './db.mjs';
import {evidenceDigest} from './acceptance.mjs';
import {collectMetricRows} from './pipeline.mjs';
import {calculateSeries,METHOD_VERSION,PREVIOUS_METHOD_VERSION} from './scoring.mjs';
import {accountRolesReady} from './account-roles.mjs';

// The fields v5 adds to each daily row. Every other field must stay exactly as published under v4.
const V5_FIELDS=new Set(['activeAccounts','excludedAccounts','returningAccounts','hubs','coverage']);
const v4Inputs=row=>Object.fromEntries(Object.entries(row).filter(([key])=>!V5_FIELDS.has(key)));
const v4Coverage=coverage=>Object.fromEntries(Object.entries(coverage??{}).filter(([key])=>!['accounts','returning'].includes(key)));

/**
 * Explicit, recorded switch of published history from v4 to v5 (Adoption Index v2). Needs account roles rebuilt for
 * every chain. Every published day is collected again from stored data with the v5 account inputs; all v4 inputs must be
 * unchanged. In one transaction the v4 scores are archived, the daily rows take the v5 inputs, v5 scores are computed
 * from the first day with returning accounts, the stored method changes and the switch is recorded with checksums.
 * Before account roles are ready it does nothing and v4 keeps being published. Re-running it after success is a no-op.
 */
export async function migrateToV5(db,{collect=collectMetricRows,lockHeld=false,onProgress=()=>{}}={}){
 const method=async q=>(await q.query('SELECT method_version FROM collection_state WHERE singleton=true')).rows[0]?.method_version;
 const current=await method(db);
 if(current===METHOD_VERSION)return {alreadyCurrent:true,method:METHOD_VERSION};
 if(current!==PREVIOUS_METHOD_VERSION)throw new Error(`Stored history uses method ${current??'none'}, not ${PREVIOUS_METHOD_VERSION}`);
 if(!await accountRolesReady(db))return {pending:true,reason:'account roles are not rebuilt yet (npm run rebuild-account-roles)',method:current};
 const through=(await db.query('SELECT max(day)::text AS day FROM daily_metrics')).rows[0]?.day??null;
 const lock=lockHeld?null:await db.connect();
 let locked=false;
 try{
  if(lock){
   locked=(await lock.query("SELECT pg_try_advisory_lock(hashtext('kce-publication-job')) AS locked")).rows[0].locked;
   if(!locked)throw new Error('Another publication job is active; the switch runs with the next daily job');
  }
  const rows=through?await collect(db,{throughDay:through,onProgress}):[];
  return await transaction(db,async tx=>{
   await tx.query("SELECT pg_advisory_xact_lock(hashtext('kce-snapshot-publication'))");
   if(await method(tx)!==PREVIOUS_METHOD_VERSION)return {alreadyCurrent:true,method:await method(tx)};
   const stored=(await tx.query('SELECT day::text AS day,raw,method_version FROM daily_metrics ORDER BY day')).rows;
   if(stored.length!==rows.length||stored.some((row,i)=>row.day!==rows[i].day||row.method_version!==PREVIOUS_METHOD_VERSION))throw new Error('Published history changed during the v5 collection; run it again');
   for(const [i,row] of stored.entries()){
    const fresh=rows[i];
    if(fresh.activeAccounts===undefined)throw new Error(`The v5 account inputs are missing for ${row.day}`);
    if(!isDeepStrictEqual(v4Inputs(row.raw),v4Inputs(fresh))||!isDeepStrictEqual(v4Coverage(row.raw.coverage),v4Coverage(fresh.coverage)))
     throw Object.assign(new Error('The v5 switch may only add the account inputs; a v4 input differs from published history'),{code:'V4_HISTORY_CHANGED',details:{day:row.day}});
   }
   const previous=(await tx.query('SELECT day::text AS day,score,payload FROM index_snapshots ORDER BY day')).rows;
   const snapshots=rows.length?calculateSeries(rows,{throughDay:through,method:METHOD_VERSION}):[];
   for(const row of previous)await tx.query('INSERT INTO index_snapshot_archive(method_version,day,score,payload) VALUES($1,$2,$3,$4)',[PREVIOUS_METHOD_VERSION,row.day,row.score,row.payload]);
   await tx.query('DELETE FROM index_snapshots');
   for(const row of rows)await tx.query('UPDATE daily_metrics SET raw=$2,coverage=$3,method_version=$4,updated_at=now() WHERE day=$1',[row.day,row,row.coverage,METHOD_VERSION]);
   for(const snapshot of snapshots)await tx.query('INSERT INTO index_snapshots(day,score,payload) VALUES($1,$2,$3)',[snapshot.day,snapshot.score,snapshot]);
   await tx.query('UPDATE collection_state SET method_version=$1',[METHOD_VERSION]);
   const after=(await tx.query('SELECT raw FROM daily_metrics ORDER BY day')).rows.map(row=>row.raw);
   if(evidenceDigest(after)!==evidenceDigest(rows))throw new Error('Stored daily rows differ from the collected v5 rows');
   const record={from:PREVIOUS_METHOD_VERSION,to:METHOD_VERSION,days:snapshots.length,rawSha256:evidenceDigest(rows),archivedSha256:evidenceDigest(previous.map(row=>row.payload)),snapshotsSha256:evidenceDigest(snapshots)};
   await tx.query('INSERT INTO method_migrations(from_version,to_version,days,raw_sha256,archived_sha256,snapshots_sha256) VALUES($1,$2,$3,$4,$5,$6)',[record.from,record.to,record.days,record.rawSha256,record.archivedSha256,record.snapshotsSha256]);
   const last=day=>({v4:previous.find(row=>row.day===day)?.payload?.score??null,v5:snapshots.find(row=>row.day===day)?.score??null});
   return {switched:true,...record,archivedScores:previous.length,firstScoredDay:snapshots[0]?.day??null,throughDay:through,latest:through?last(through):null};
  });
 }finally{try{if(locked)await lock.query("SELECT pg_advisory_unlock(hashtext('kce-publication-job'))")}finally{lock?.release()}}
}
