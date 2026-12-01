import {HttpError} from './http.mjs';
import {METHODS,METHOD_VERSION} from './scoring.mjs';
import {SERVED_METHODS} from './active-method.mjs';
import {windowFor,completedDay} from './window.mjs';
const FIELDS=[['value','rawValue'],['baseline','baselineValue'],['ratio','ratio'],['index','index'],['contribution','contribution']];
/** Columns of the weighted inputs of a method, in weight order. */
export const csvMetrics=(method=METHOD_VERSION)=>Object.freeze(Object.keys(METHODS[method].weights));
export const csvHeader=(method=METHOD_VERSION)=>Object.freeze(['date','score','window_days',...csvMetrics(method).flatMap(id=>FIELDS.map(([name])=>`${id}_${name}`)),'method_version']);
export const CSV_METRICS=csvMetrics(),CSV_HEADER=csvHeader();
/** RFC 4180 quoting; a text cell never starts with a spreadsheet formula character. Numbers keep full precision. */
export function csvCell(value){
 if(value===null||value===undefined)return '';
 if(typeof value==='number')return Number.isFinite(value)?String(value):'';
 const text=/^[=+\-@\t\r]/.test(String(value))?`'${value}`:String(value);
 return /[",\r\n]/.test(text)?`"${text.replaceAll('"','""')}"`:text;
}
/** The subscriber CSV: every published day of the current method and fixed baseline, oldest first. */
export async function exportCsv(db,{now=new Date()}={}){
 const window=windowFor(completedDay(now),{now});
 const payloads=(await db.query(`SELECT payload FROM index_snapshots WHERE day>=$1::date AND day<=$2::date AND payload->>'methodVersion'=ANY($3::text[]) AND payload->>'baselineDay'=$1::text ORDER BY day`,
  [window.fromDay,window.throughDay,SERVED_METHODS])).rows.map(row=>row.payload);
 if(!payloads.length)throw new HttpError(503,'index_not_ready');
 // Published history uses one method at a time (a switch replaces every snapshot).
 const method=payloads.at(-1).methodVersion,metrics=csvMetrics(method);
 const lines=payloads.map(p=>[p.day,p.score,p.windowDays,...metrics.flatMap(id=>FIELDS.map(([,key])=>p.components?.[id]?.[key])),p.methodVersion].map(csvCell).join(','));
 const throughDay=payloads.at(-1).day;
 return {filename:`kce-adoption-index-${throughDay}.csv`,csv:[csvHeader(method).join(','),...lines].join('\r\n')+'\r\n',rows:payloads.length,throughDay};
}
