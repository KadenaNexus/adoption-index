import {addDays,completedDay,COLLECTION_START,INITIAL_HISTORY_DAYS,NORMALIZATION,BASELINE_DAYS,BASELINE_LEVEL,BASELINE_THROUGH,MINIMUM_DAILY_BASELINE,validateDay} from './window.mjs';
export {addDays,completedDay,COLLECTION_START,INITIAL_HISTORY_DAYS,NORMALIZATION,BASELINE_DAYS,BASELINE_LEVEL,BASELINE_THROUGH} from './window.mjs';
// The current method (v2 of the index, kce-v5) and the one before it. Published history is switched from the previous
// to the current method by an explicit, recorded migration (method-v5-migration.mjs); until then the previous one is used.
export const PREVIOUS_METHOD_VERSION='kce-v4-fixed-baseline-2026-09-28';
export const METHOD_VERSION='kce-v5-accounts-returning-2026-12-01';
// Historical network identifiers are metadata only, never a collection start.
export const FORK_HEIGHT=6335858;
export const FORK_DAY='2025-11-08';
// Returning accounts compare two consecutive, non-overlapping 7-day windows, so they exist from the 14th collected day.
export const RETURNING_OFFSET=13;
export const RETURNING_FROM=addDays(COLLECTION_START,RETURNING_OFFSET);
/**
 * kind 'average': trailing 7-day mean of daily values. 'count': trailing 7-day total. 'window': the value is already a
 * 7-day window measure for that day (returning accounts), compared as it is. Display metrics are reported, not weighted.
 */
export const METHODS=Object.freeze({
 [PREVIOUS_METHOD_VERSION]:Object.freeze({version:PREVIOUS_METHOD_VERSION,
  weights:{addresses:.30,contracts:.25,tvl:.20,hashrate:.15,commits:.10},
  metrics:{addresses:{source:'addresses',kind:'average'},contracts:{source:'contracts',kind:'count'},tvl:{source:'tvlKda',kind:'average'},hashrate:{source:'hashratePh',kind:'average'},commits:{source:'commits',kind:'count'}},
  display:{},scoreFromOffset:0}),
 [METHOD_VERSION]:Object.freeze({version:METHOD_VERSION,
  weights:{accounts:.42,returning:.28,tvl:.15,contracts:.10,hashrate:.05},
  metrics:{accounts:{source:'activeAccounts',kind:'average'},returning:{source:'returningAccounts',kind:'window'},tvl:{source:'tvlKda',kind:'average'},contracts:{source:'contracts',kind:'count'},hashrate:{source:'hashratePh',kind:'average'}},
  // Developer activity is shown, not weighted. Addresses (the v1 input) stay recorded for comparison.
  display:{commits:{source:'commits',kind:'count'}},scoreFromOffset:RETURNING_OFFSET}),
});
export const methodSpec=(version=METHOD_VERSION)=>{const spec=METHODS[version];if(!spec)throw new Error(`Unknown scoring method ${version}`);return spec};
export const WEIGHTS=METHODS[METHOD_VERSION].weights;
export const METRICS=METHODS[METHOD_VERSION].metrics;
const finite=(value,name)=>{if(typeof value!=='number'||!Number.isFinite(value)||value<0)throw new Error(`Invalid ${name}`);return value};
const allMetrics=method=>({...method.metrics,...method.display});
function validateRows(input,{firstDay,throughDay,method}){
 validateDay(firstDay);validateDay(throughDay);
 if(firstDay>throughDay)throw new Error('Collection start must not follow the final day');
 if(!input.length)throw new Error('A complete collection history is required');
 const rows=input.toSorted((a,b)=>a.day.localeCompare(b.day));
 if(rows[0].day!==firstDay||rows.at(-1).day!==throughDay)throw new Error('History must include the fixed collection start through the declared final day');
 const v5=method.version===METHOD_VERSION;
 rows.forEach((row,i)=>{
  if(row.day!==addDays(firstDay,i))throw new Error('Missing or duplicate date');
  if(row.day>completedDay())throw new Error('An incomplete UTC day cannot be published');
  for(const k of ['addresses','contracts','tvlKda','tvlUsd','hashratePh','commits'])finite(row[k],k);
  for(const k of ['addresses','contracts','commits'])if(!Number.isSafeInteger(row[k]))throw new Error(`Invalid integer ${k}`);
  if(v5){
   for(const k of ['activeAccounts','excludedAccounts'])if(!Number.isSafeInteger(row[k])||row[k]<0)throw new Error(`Invalid integer ${k}`);
   const returning=row.returningAccounts;
   if(row.day<addDays(firstDay,RETURNING_OFFSET)?returning!==null:!(Number.isSafeInteger(returning)&&returning>=0))throw new Error('Invalid returningAccounts');
  }
  if(!(row.kdaUsd>0&&Number.isFinite(row.kdaUsd)))throw new Error('Invalid KDA price');
  if(!row.coverage||Object.keys(method.weights).some(k=>row.coverage[k]!==true))throw new Error('Incomplete source coverage');
 });
 return rows;
}
/**
 * The permanent baseline: each metric's mean daily value over the first 30 collected days.
 * Count metrics below the documented minimum daily rate use that minimum (flagged, never silent).
 * A window metric uses the mean of its values on the baseline days where its windows are complete.
 * A zero average-based baseline cannot be divided by and stops publication.
 */
export function computeBaseline(input,{firstDay=COLLECTION_START,minimums=MINIMUM_DAILY_BASELINE,method:methodOrVersion=METHOD_VERSION}={}){
 const method=typeof methodOrVersion==='string'?methodSpec(methodOrVersion):methodOrVersion;
 const period=input.toSorted((a,b)=>a.day.localeCompare(b.day)).slice(0,BASELINE_DAYS);
 if(period.length!==BASELINE_DAYS)throw Object.assign(new Error(`The fixed baseline needs the first ${BASELINE_DAYS} collected days`),{code:'BASELINE_INCOMPLETE'});
 const rows=validateRows(period,{firstDay,throughDay:addDays(firstDay,BASELINE_DAYS-1),method});
 const metrics={};
 for(const [id,{source,kind}] of Object.entries(allMetrics(method))){
  const values=kind==='window'?rows.map(row=>row[source]).filter(value=>value!==null):rows.map(row=>row[source]);
  if(kind==='window'&&values.length<7)throw Object.assign(new Error(`The ${id} baseline needs at least 7 complete windows`),{code:'BASELINE_INCOMPLETE'});
  const observedDailyMean=values.reduce((sum,value)=>sum+value,0)/values.length,minimum=kind==='count'?minimums[id]??0:0;
  const dailyMean=Math.max(observedDailyMean,minimum),rule=observedDailyMean<minimum?'minimum':'observed';
  if(!(dailyMean>0))throw Object.assign(new Error(`The ${id} baseline is zero; publication needs a documented non-zero baseline`),{code:'BASELINE_ZERO',details:{metric:id}});
  metrics[id]={kind,observedDailyMean,minimumDailyMean:minimum,dailyMean,rule,...(kind==='window'?{observedDays:values.length}:{})};
 }
 return {fromDay:firstDay,throughDay:addDays(firstDay,BASELINE_DAYS-1),days:BASELINE_DAYS,level:BASELINE_LEVEL,metrics};
}
function component(rows,i,{source,kind},base){
 // The first six days disclose shorter windows; they are never presented as full weeks.
 const window=rows.slice(Math.max(0,i-6),i+1),n=window.length;
 const total=kind==='window'?rows[i][source]:window.reduce((sum,r)=>sum+r[source],0);
 const rawValue=kind==='count'||kind==='window'?total:total/n,baselineValue=kind==='count'?n*base.dailyMean:base.dailyMean;
 const ratio=rawValue/baselineValue;
 return {kind,rawValue,windowDays:kind==='window'?7:n,dailyValue:rows[i][source],baselineValue,baselineDailyMean:base.dailyMean,observedBaselineDailyMean:base.observedDailyMean,baselineRule:base.rule,ratio,index:BASELINE_LEVEL*ratio};
}
/**
 * index = 50 × Σ weight × (current value ÷ fixed baseline). No ceiling, no peak normalization:
 * later days never change the baseline or restate an earlier score. Days before the method's first scorable day
 * (for v5 the first day with returning accounts) have no score; their raw rows still count for the baseline.
 */
export function calculateSeries(input,{throughDay=completedDay(),firstDay=COLLECTION_START,baselineRows,method:version=METHOD_VERSION}={}){
 const method=methodSpec(version);
 const rows=validateRows(input,{firstDay,throughDay,method});
 const baseline=computeBaseline(baselineRows??rows,{firstDay,method});
 const out=[],scoreFrom=addDays(firstDay,method.scoreFromOffset);
 rows.forEach((row,i)=>{
  if(row.day<scoreFrom)return;
  const components={};let composite=0;
  for(const [id,weight] of Object.entries(method.weights)){
   const c=component(rows,i,method.metrics[id],baseline.metrics[id]);
   components[id]={...c,weight,contribution:c.index*weight};composite+=c.index*weight;
  }
  const display=Object.fromEntries(Object.entries(method.display).map(([id,spec])=>[id,{...component(rows,i,spec,baseline.metrics[id]),weight:0}]));
  const score=Math.round((composite+Number.EPSILON)*10)/10,n=Math.min(i+1,7);
  out.push({day:row.day,score,windowDays:n,startupWindow:n<7,partialForkDay:false,baselineDay:firstDay,collectionStart:firstDay,initialHistoryDays:INITIAL_HISTORY_DAYS,normalization:NORMALIZATION,
   baseline:{fromDay:baseline.fromDay,throughDay:baseline.throughDay,days:baseline.days,level:baseline.level},methodVersion:method.version,registryVersion:row.registryVersion,components,
   ...(Object.keys(display).length?{display}:{}),
   ...(method.version===METHOD_VERSION?{filter:{excludedAccounts:row.excludedAccounts,hubs:row.hubs??[]}}:{}),
   tvlUsd:row.tvlUsd,kdaUsd:row.kdaUsd});
 });
 return out;
}
export function changes(series,current){const lookup=new Map(series.map(s=>[s.day,s]));const delta=n=>{const prior=lookup.get(addDays(current.day,-n));return prior?Math.round((current.score-prior.score)*10)/10:null};return{sevenDay:delta(7),thirtyDay:delta(30)}}
export function weekOverWeek(current,previous){return {absolute:previous===undefined?null:current-previous,percent:previous===undefined||previous===0?null:(current-previous)/previous*100}}
