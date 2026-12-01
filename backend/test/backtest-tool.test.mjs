import {test} from 'node:test';
import assert from 'node:assert/strict';
import {calculateSeries as calculateSeriesForMethod,addDays,COLLECTION_START,PREVIOUS_METHOD_VERSION as V1_METHOD} from '../src/scoring.mjs';
import {runBacktest,V2_WEIGHTS} from '../tools/backtest-v2.mjs';
const calculateSeries=(rows,options={})=>calculateSeriesForMethod(rows,{method:V1_METHOD,...options});

const coverage={addresses:true,contracts:true,tvl:true,hashrate:true,commits:true};
function fixture(days=60){
 const rows=Array.from({length:days},(_,i)=>({day:addDays(COLLECTION_START,i),addresses:200,contracts:1,tvl_kda:1000,tvl_usd:10,kda_usd:.01,hashrate_ph:10,commits:1,
  day_accounts:100,week_accounts:i>=6?400:null,previous_week_accounts:i>=13?400:null,returning_accounts:i>=13?100:null,new_week_accounts:i>=6?50:null}));
 const published=calculateSeries(rows.map(r=>({day:r.day,addresses:r.addresses,contracts:r.contracts,tvlKda:r.tvl_kda,tvlUsd:r.tvl_usd,kdaUsd:r.kda_usd,hashratePh:r.hashrate_ph,commits:r.commits,registryVersion:'x',coverage})),{throughDay:rows.at(-1).day});
 rows.forEach((r,i)=>{r.published_score=published[i].score});
 return rows;
}

test('steady activity scores the baseline level in every series, and v2 starts on the first eligible returning date',()=>{
 const result=runBacktest(fixture());
 assert.equal(result.v1Matches,true);
 assert.equal(result.baselines.activeFrom,addDays(COLLECTION_START,6));assert.equal(result.baselines.returningFrom,addDays(COLLECTION_START,13));
 assert.equal(result.series[12].v2,null);assert.equal(result.series[13].v2,50);
 assert.equal(result.series.at(-1).v1Clean,50);
 assert.equal(Object.values(V2_WEIGHTS).reduce((a,b)=>a+b,0).toFixed(10),'1.0000000000');
});

test('a week of doubled returning accounts moves v2 by 28% of the baseline level and names accounts as the driver',()=>{
 const rows=fixture();rows.at(-1).returning_accounts=200;
 const result=runBacktest(rows),last=result.series.at(-1);
 assert.equal(last.v2,64);assert.equal(last.v1,last.published);
 assert.equal(result.divergences[0].day,rows.at(-1).day);assert.equal(result.divergences[0].mainDriver,'accounts');
});

test('a recomputed v1 that differs from the published score is reported, not hidden',()=>{
 const rows=fixture();rows[30].published_score+=5;
 const result=runBacktest(rows);
 assert.equal(result.v1Matches,false);assert.equal(result.mismatches[0].day,rows[30].day);
});
