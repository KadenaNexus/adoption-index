// Private v1/v2 backtest of the Adoption Index. Reads the CSV from `npm run backtest-export` and writes a JSON
// result. Nothing here is published. Usage: node tools/backtest-v2.mjs <backtest-v2.csv> [out.json]
//
// Series
//  v1        the published score, recomputed from the stored raw inputs with the production scoring (must match)
//  v1-clean  the same formula and weights, with active addresses counted once across chains (day_accounts)
//  v2        phase 1 weights: active accounts 42, returning-account rate 28, TVL 15, new contracts 10, hashrate 5
//
// v2 inputs
//  active accounts   distinct accounts across all 20 chains and the 7 days ending each date (week_accounts)
//  returning rate    accounts present in both of two consecutive, non-overlapping 7-day windows, divided by the
//                    earlier window's accounts; first eligible on the 14th collected day (12 July 2026). Historical
//                    data holds senders and receivers, so it is "returning active accounts".
//  TVL, contracts, hashrate: exactly as v1 (7-day average or 7-day count against the fixed baseline).
// Baselines use the fixed baseline period (29 June to 28 July 2026). The two weekly account measures can only be
// observed on the days of that period where their windows are complete: active accounts from 5 July, the rate from
// 12 July. Score = 50 × Σ weight × (current ÷ baseline), the production transformation. v2 starts on 12 July.
import {readFile,writeFile} from 'node:fs/promises';
import {calculateSeries,COLLECTION_START,BASELINE_THROUGH,PREVIOUS_METHOD_VERSION} from '../src/scoring.mjs';

export const V2_WEIGHTS=Object.freeze({active:.42,returning:.28,tvl:.15,contracts:.10,hashrate:.05});
const round1=value=>value==null?null:Math.round((value+Number.EPSILON)*10)/10;
const num=value=>value===''||value==null?null:Number(value);

export function parseCsv(text){
 const [head,...lines]=text.trim().split('\n'),columns=head.split(',');
 return lines.map(line=>{const cells=line.split(',');return Object.fromEntries(columns.map((c,i)=>[c,c==='day'?cells[i]:num(cells[i])]))});
}

const rawRow=(row,addresses)=>({day:row.day,addresses,contracts:row.contracts,tvlKda:row.tvl_kda,tvlUsd:row.tvl_usd,kdaUsd:row.kda_usd,
 hashratePh:row.hashrate_ph,commits:row.commits,registryVersion:'backtest',coverage:{addresses:true,contracts:true,tvl:true,hashrate:true,commits:true}});

export function runBacktest(rows,{throughDay=rows.at(-1).day}={}){
 const v1=calculateSeries(rows.map(r=>rawRow(r,r.addresses)),{throughDay,method:PREVIOUS_METHOD_VERSION});
 const clean=calculateSeries(rows.map(r=>rawRow(r,r.day_accounts)),{throughDay,method:PREVIOUS_METHOD_VERSION});
 const mismatches=rows.filter((r,i)=>r.published_score!=null&&Math.abs(r.published_score-v1[i].score)>0.05).map((r,i)=>({day:r.day,published:r.published_score,recomputed:v1[rows.indexOf(r)].score}));
 const rate=r=>r.previous_week_accounts>0&&r.returning_accounts!=null?r.returning_accounts/r.previous_week_accounts:null;
 const inBaseline=r=>r.day>=COLLECTION_START&&r.day<=BASELINE_THROUGH;
 const mean=values=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
 const activeBase=mean(rows.filter(r=>inBaseline(r)&&r.week_accounts!=null).map(r=>r.week_accounts));
 const rateDays=rows.filter(r=>inBaseline(r)&&rate(r)!=null),rateBase=mean(rateDays.map(rate));
 if(!(activeBase>0)||!(rateBase>0))throw new Error('The baseline period has no complete weekly account windows');
 const series=rows.map((r,i)=>{
  const c=v1[i].components,r2=rate(r);
  const v2Ratios=r2==null||r.week_accounts==null?null:{active:r.week_accounts/activeBase,returning:r2/rateBase,tvl:c.tvl.ratio,contracts:c.contracts.ratio,hashrate:c.hashrate.ratio};
  const v2Contrib=v2Ratios&&Object.fromEntries(Object.entries(V2_WEIGHTS).map(([k,w])=>[k,50*w*v2Ratios[k]]));
  const v1Contrib=Object.fromEntries(Object.entries(c).map(([k,x])=>[k,x.contribution]));
  return {day:r.day,published:r.published_score,v1:v1[i].score,v1Clean:clean[i].score,
   v2:v2Contrib?round1(Object.values(v2Contrib).reduce((a,b)=>a+b,0)):null,v1Contrib,v2Contrib,
   counts:{addressesPerChain:r.addresses,dayAccounts:r.day_accounts,weekAccounts:r.week_accounts,previousWeekAccounts:r.previous_week_accounts,
    returningAccounts:r.returning_accounts,returningRate:r2,newWeekAccounts:r.new_week_accounts,contracts7d:c.contracts.rawValue}};
 });
 // Largest gaps between v2 and published v1, one per week (at least 7 days apart).
 const ranked=series.filter(s=>s.v2!=null).map(s=>({...s,gap:s.v2-s.v1})).sort((a,b)=>Math.abs(b.gap)-Math.abs(a.gap)),picked=[];
 for(const s of ranked){if(picked.length===5)break;if(picked.every(p=>Math.abs(Date.parse(p.day)-Date.parse(s.day))>=7*864e5))picked.push(s)}
 const divergences=picked.map(s=>{
  const drivers={accounts:s.v2Contrib.active+s.v2Contrib.returning-s.v1Contrib.addresses,contracts:s.v2Contrib.contracts-s.v1Contrib.contracts,
   tvl:s.v2Contrib.tvl-s.v1Contrib.tvl,hashrate:s.v2Contrib.hashrate-s.v1Contrib.hashrate,commits:-s.v1Contrib.commits};
  const main=Object.entries(drivers).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]))[0];
  return {day:s.day,v1:s.v1,v1Clean:s.v1Clean,v2:s.v2,gap:round1(s.gap),dedupEffect:round1(s.v1Clean-s.v1),formulaEffect:round1(s.v2-s.v1Clean),
   mainDriver:main[0],mainDriverPoints:round1(main[1]),drivers:Object.fromEntries(Object.entries(drivers).map(([k,v])=>[k,round1(v)])),counts:s.counts};
 });
 return {generatedFrom:{fromDay:rows[0].day,throughDay},weights:{v1:'addresses 30, contracts 25, TVL 20, hashrate 15, commits 10',v2:V2_WEIGHTS},
  baselines:{activeWeekAccounts:activeBase,activeFrom:rows.find(r=>r.week_accounts!=null)?.day,returningRate:rateBase,returningFrom:rateDays[0]?.day,returningDays:rateDays.length},
  v1Matches:mismatches.length===0,mismatches,series:series.map(({v1Contrib,v2Contrib,...s})=>s),divergences};
}

if(import.meta.url===`file://${process.argv[1]}`){
 const [input,output='backtest-v2-result.json']=process.argv.slice(2);
 if(!input)throw new Error('Usage: node tools/backtest-v2.mjs <backtest-v2.csv> [out.json]');
 const result=runBacktest(parseCsv(await readFile(input,'utf8')));
 await writeFile(output,JSON.stringify(result,null,2)+'\n');
 console.log(JSON.stringify({output,v1Matches:result.v1Matches,days:result.series.length,baselines:result.baselines,divergences:result.divergences.map(({day,v1,v1Clean,v2,mainDriver})=>({day,v1,v1Clean,v2,mainDriver}))},null,1));
}
