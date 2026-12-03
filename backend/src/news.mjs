// Daily headlines for the banner at the top of the site, rebuilt from each newly published day. Public, so they say only
// WHICH input or measure moved notably, never by how much or in which direction: the figures stay in Pro. The index score
// itself is public already and is the one number a headline may carry.
export const NEWS_RULES=Object.freeze({
 inputChange:0.2,       // a scored input whose 7-day value differs by 20% or more from 7 days earlier
 signalChange:0.2,      // new or regular accounts 20% or more away from the week before...
 signalMinPrevious:10,  // ...when the week before had at least 10, so tiny counts do not make news
 concentration:0.5,     // half or more of the day's accounts dealt with one single account
 maxItems:3,
});

const weekChange=(value,previous)=>Number.isFinite(value)&&Number.isFinite(previous)&&previous>0?value/previous-1:null;

/**
 * At most three items, most important first: the day's reading, then the scored input with the largest week-over-week
 * move (if notable), then one notable adoption measure (or, failing that, a day the activity filter removed accounts).
 * `latest` and `prior` are published snapshot payloads (prior = 7 days earlier); `signals` from adoptionSignals or null.
 */
export function dailyNews({latest,prior=null,signals=null}){
 const items=[{kind:'index',score:Math.round(latest.score)}];
 const movers=Object.entries(latest.components??{})
  .map(([metric,c])=>({metric,change:weekChange(c.rawValue,prior?.components?.[metric]?.rawValue)}))
  .filter(m=>m.change!==null&&Math.abs(m.change)>=NEWS_RULES.inputChange)
  .sort((a,b)=>Math.abs(b.change)-Math.abs(a.change)||a.metric.localeCompare(b.metric));
 if(movers.length)items.push({kind:'input',metric:movers[0].metric});
 const notable=[];
 if(signals){
  for(const metric of ['newAccounts','regularAccounts']){
   const {value,previous}=signals[metric];
   const change=previous>=NEWS_RULES.signalMinPrevious?weekChange(value,previous):null;
   if(change!==null&&Math.abs(change)>=NEWS_RULES.signalChange)notable.push({metric,size:Math.abs(change)});
  }
  if((signals.concentration.top?.share??0)>=NEWS_RULES.concentration)notable.push({metric:'concentration',size:signals.concentration.top.share});
 }
 notable.sort((a,b)=>b.size-a.size||a.metric.localeCompare(b.metric));
 if(notable.length)items.push({kind:'signal',metric:notable[0].metric});
 else if(latest.filter?.excludedAccounts>0)items.push({kind:'filter'});
 return items.slice(0,NEWS_RULES.maxItems);
}
