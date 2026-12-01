// The contracts input counts each contract once. A contract is one namespace-qualified module name, so deploying
// the same module to several chains is one new contract, counted on the day of its first included new deployment on
// any chain. A name that already existed on any chain before collection began is never new. Upgrades never count.
export const CONTRACT_RULE='contracts-once-across-chains-2026-12-01';

const FIRST_DEPLOYMENTS=`WITH firsts AS (
  SELECT DISTINCT ON (d.name) d.chain,d.request_key,d.name,d.block_time
  FROM module_deployments d
  WHERE d.kind='new' AND d.artifact_status='included'
  ORDER BY d.name,d.block_time,d.chain,d.request_key)
 SELECT f.chain,f.request_key,f.name,f.block_time FROM firsts f
 WHERE NOT EXISTS(SELECT 1 FROM modules m WHERE m.name=f.name AND m.existed_before_window)`;

/** New contracts per UTC day in [startTime, cutoff), as {day, n} rows. */
export async function newContractsByDay(db,startTime,cutoff){
 return (await db.query(`SELECT (block_time AT TIME ZONE 'UTC')::date::text AS day,count(*)::int AS n
  FROM (${FIRST_DEPLOYMENTS}) counted WHERE block_time>=$1 AND block_time<$2 GROUP BY 1`,[startTime,cutoff])).rows;
}

/** The deployments that count as new contracts in [startTime, cutoff), keyed chain:request_key:name. */
export async function countedDeploymentKeys(db,startTime,cutoff){
 const rows=(await db.query(`SELECT chain,request_key,name FROM (${FIRST_DEPLOYMENTS}) counted WHERE block_time>=$1 AND block_time<$2`,[startTime,cutoff])).rows;
 return new Set(rows.map(row=>`${row.chain}:${row.request_key}:${row.name}`));
}
