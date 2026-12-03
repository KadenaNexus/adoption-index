import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dailyNews} from '../src/news.mjs';
const snap=(values,extra={})=>({score:73.2,components:Object.fromEntries(Object.entries(values).map(([id,rawValue])=>[id,{rawValue}])),...extra});
const base={accounts:280,returning:230,tvl:8.6e6,contracts:7,hashrate:17.5};
const signals=(o={})=>({newAccounts:{value:40,previous:38},regularAccounts:{value:120,previous:118,minDays:3},concentration:{active:300,top:{account:'c:dex',accounts:60,share:0.2}},...o});

test('a quiet day: only the reading itself',()=>{
 assert.deepEqual(dailyNews({latest:snap(base),prior:snap(base),signals:signals()}),[{kind:'index',score:73}]);
 assert.deepEqual(dailyNews({latest:snap(base)}),[{kind:'index',score:73}],'no prior week and no signals');
});

test('the largest notable input move and one notable adoption measure, never figures or direction',()=>{
 const items=dailyNews({latest:snap({...base,contracts:32,tvl:6e6}),prior:snap(base),signals:signals({newAccounts:{value:80,previous:40}})});
 assert.deepEqual(items,[{kind:'index',score:73},{kind:'input',metric:'contracts'},{kind:'signal',metric:'newAccounts'}]);
 // A 19% move is not news; a fall counts like a rise.
 assert.deepEqual(dailyNews({latest:snap({...base,tvl:base.tvl*1.19}),prior:snap(base)}).length,1);
 assert.deepEqual(dailyNews({latest:snap({...base,hashrate:10}),prior:snap(base)})[1],{kind:'input',metric:'hashrate'});
 for(const item of items)assert.deepEqual(Object.keys(item).filter(k=>!['kind','metric','score'].includes(k)),[],'no values travel');
});

test('tiny weeks are not news; concentration and the filter can be',()=>{
 assert.equal(dailyNews({latest:snap(base),signals:signals({newAccounts:{value:9,previous:3}})}).length,1,'3 → 9 is under the 10-account floor');
 assert.deepEqual(dailyNews({latest:snap(base),signals:signals({concentration:{active:300,top:{account:'k:bot',accounts:200,share:0.67}}})})[1],{kind:'signal',metric:'concentration'});
 assert.deepEqual(dailyNews({latest:snap(base,{filter:{excludedAccounts:885,hubs:[]}}),signals:signals()})[1],{kind:'filter'});
});
