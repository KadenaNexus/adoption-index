import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';
import type { PublicIndex } from '../db/store';
import { proScore, publicScore } from '../lib/score-display';
import { billingTerms } from '../lib/billing-terms';
import { areaPath, linePath } from '../lib/chart-geometry';
import { BASELINE_LEVEL, METRICS, baselineComparison, formatAmount, formatChange, formatCount, formatDay, formatHashrate, formatKda, formatRatio, formatUsd, ratioTone, type Change } from '../lib/metrics';
import { HISTORY_RANGES, breakdownCards, type AvailableRanges, type HistoryRangeId, type ProBreakdown, type ProData, type ProMetric } from '../lib/pro-data';
import { getSessionToken } from '../lib/session';
import ChartGrid from './chart-grid';
import HistoryChart from './history-chart';
import LockIcon from './lock-icon';
import PlanPicker from './plan-picker';
import ReportLink from './report-link';
import NewsBanner from './news-banner';
import type { Headline } from '../lib/news';

// Decided by the cookie alone (no backend call); pages that need the account itself ask the backend.
export async function SiteHeader() {
  const signedIn = !!await getSessionToken();
  return <header className="site-header">
    <div className="brand-wrap">
      <Link className="brand" href="/"><img src="/nexus-mark.png" width={32} alt=""/>Kadena Adoption Index</Link>
      <a className="nx-part" href="https://kadena.ws/">Part of Kadena Nexus</a>
    </div>
    {signedIn ? <Link className="signin-button" href="/account">Account</Link> : <Link className="signin-button" href="/signin">Sign in</Link>}
  </header>;
}

export function Footer({ day = null }: { day?: string | null }) {
  return <footer className="site-footer">
    <Link href="/methodology">How is the index calculated?</Link>
    <p>Updated daily at 00:00 UTC · Not financial advice</p>
    <p className="footnote"><a href="https://kadena.ws/">Part of Kadena Nexus</a> · <a href="https://github.com/KadenaNexus/adoption-index">GitHub</a></p>
    <p className="footnote"><a href="https://nodes.kadena.ws/">Network Monitor</a> · <a href="https://marketplace.kadena.ws/">P2P Marketplace</a> · <a href="https://buy.kadena.ws/">Kadeway</a> · <a href="https://earn.kadena.ws/">Kadena Earn</a> · <a href="https://quantum.kadena.ws/">Quantum-Safe Kadena</a> · <a href="https://quantumvault.kadena.ws/">Quantum Vault</a> · <a href="https://kadena.ws/whales/">Whale Watch</a> · <a href="https://kadenadevs.kadena.ws/">Kadena Devs</a> · <a href="https://kadena.ws/community-edition/">Kadena Community Edition</a></p>
    <p className="footnote">{day ? `Latest reading: ${formatDay(day)} (UTC) · ` : ''}Collection began 29 June 2026; earlier history not yet included.</p>
  </footer>;
}

// Header and footer sit outside <main> so the skip link and landmarks work.
export function PageShell({ children, day = null, banner }: { children: ReactNode; day?: string | null; banner?: ReactNode }) {
  return <div className="page">
    {banner}
    <SiteHeader/>
    <main id="main-content" tabIndex={-1}>{children}</main>
    <Footer day={day}/>
  </div>;
}

function ChangeText({ change, suffix }: { change: Change; suffix: string }) {
  return <span className="change"><b className={`change-${change.direction}`}>{change.arrow && <><span aria-hidden="true">{change.arrow} </span><span className="sr-only">{change.direction === 'up' ? 'up ' : 'down '}</span></>}{change.magnitude}</b> {suffix}</span>;
}

// Card captions tint the whole change, as in the mockup ("▲ 12% WoW").
function WeekChange({ change, suffix }: { change: Change; suffix: string }) {
  return <span className={`week-change change-${change.direction}`}>{change.arrow && <><span aria-hidden="true">{change.arrow} </span><span className="sr-only">{change.direction === 'up' ? 'up ' : 'down '}</span></>}{change.magnitude}% {suffix}</span>;
}

// Subscribers see the composite to one decimal (from their history) when it is the same day as the public reading.
function ScoreCard({ index, subscriber, precise = null }: { index: PublicIndex; subscriber: boolean; precise?: number | null }) {
  const available = index.score !== null;
  // No peak-based bands: the pill states the position against the fixed baseline (50).
  const comparison = available ? baselineComparison(Math.round(index.score!)) : null;
  const tone = comparison?.tone ?? 'pending';
  const status = comparison?.text ?? (index.state === 'unavailable' ? 'Temporarily unavailable' : 'Awaiting verified data');
  const note = index.state === 'stale' && index.day ? `Reading for ${formatDay(index.day)} (UTC). The next update is awaiting validation.` : available ? null : index.message;
  return <section className="score-card" aria-labelledby="score-label">
    <p className="score-label" id="score-label">{index.state === 'stale' ? 'Last verified index' : "Today's index"}</p>
    <p className="score"><span className={`score-value ${available ? '' : 'pending'}`}>{available ? precise !== null ? proScore(precise) : publicScore(index.score!) : '—'}</span></p>
    <p className={`baseline-pill tone-${tone}`}>{status}</p>
    <p className="baseline-note">Baseline = {BASELINE_LEVEL}: average activity from 29 Jun to 28 Jul 2026. No upper limit.</p>
    {subscriber
      ? <p className="delta-row"><ChangeText change={formatChange(index.sevenDay, 1)} suffix="vs 7 days ago"/><span className="delta-sep" aria-hidden="true">·</span><ChangeText change={formatChange(index.thirtyDay, 1)} suffix="vs 30 days ago"/></p>
      : <Link className="delta-locked" href="/access">
        <span className="delta-ghost" aria-hidden="true"><i className="ghost-up"/><i/><i className="ghost-down"/><i/></span>
        <span className="delta-lock-label"><LockIcon size={14}/> 7-day and 30-day change: Pro</span>
      </Link>}
    {note && <p className="score-note">{note}</p>}
    <ReportLink indicator="index"/>
  </section>;
}

function LockOverlay({ title, text }: { title: string; text: string }) {
  return <div className="lock-overlay">
    <span className="lock-icon"><LockIcon size={34}/></span>
    <h3>{title}</h3>
    <p>{text}</p>
    <Link className="button" href="/access">Unlock Pro</Link>
  </div>;
}

// Decorative shape behind the blur. It is not index data; Pro data is never sent to free visitors.
const TEASER = [24, 19, 22, 31, 27, 35, 39, 43, 38, 45, 43, 50, 47].map((score, i, all) => ({ date: '', score, x: i / (all.length - 1) * 100, y: 100 - score }));

// 1Y becomes a link only when the backend reports a full year of verified history.
function RangeToggle({ active, basePath, available }: { active?: HistoryRangeId; basePath?: string; available?: AvailableRanges }) {
  return <nav className="range-toggle" aria-label="History range">
    {HISTORY_RANGES.map(r => !basePath || available?.[r.id] !== true
      ? <span key={r.id} className={`range-btn ${!basePath && r.id === '30d' ? 'active' : ''}`} {...(basePath ? { 'aria-disabled': true, title: 'Available once a full year of verified history exists' } : {})}>{r.label}</span>
      : <Link key={r.id} href={`${basePath}?range=${r.id}`} scroll={false} className={`range-btn ${active === r.id ? 'active' : ''}`} aria-current={active === r.id ? 'true' : undefined}>{r.label}</Link>)}
  </nav>;
}

function LockedHistory() {
  return <div className="chart-card locked">
    <div className="locked-content" aria-hidden="true">
      <RangeToggle/>
      <div className="chart"><ChartGrid baseline={BASELINE_LEVEL}/><div className="chart-plot"><svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <path d={areaPath(TEASER)} className="teaser-area"/><path d={linePath(TEASER)} className="teaser-line" vectorEffect="non-scaling-stroke"/>
      </svg></div></div>
    </div>
    <LockOverlay title="Unlock Historical Data" text="See how activity has evolved over 30 days, 90 days, and since collection began."/>
  </div>;
}

const TEASER_BARS = [40, 40, 45, 62, 55];
function LockedBreakdown() {
  return <div className="breakdown-locked">
    <div className="metric-grid locked-content" aria-hidden="true">
      {METRICS.map((m, i) => <div className="metric-card" key={m.id}>
        <div className="metric-head"><span className="metric-label">{m.label}</span><span className="weight-badge">{Math.round(m.weight * 100)}%</span></div>
        <span className="ghost-value"/>
        <div className="meter"><i className={`tone-${i > 2 ? 'growth' : 'recovery'}`} style={{ width: `${TEASER_BARS[i]}%` }}/></div>
        <span className="ghost-caption"/>
      </div>)}
    </div>
    <LockOverlay title="See the Breakdown" text="The 5 components behind today's index, updated daily."/>
  </div>;
}

const ADVANCED_TEASER = ['New accounts', 'Regular accounts', 'Activity concentration', 'Developer activity'];
function LockedAdvanced() {
  return <div className="breakdown-locked">
    <div className="metric-grid locked-content" aria-hidden="true">
      {ADVANCED_TEASER.map(label => <div className="metric-card" key={label}>
        <div className="metric-head"><span className="metric-label">{label}</span><span className="weight-badge">Not scored</span></div>
        <span className="ghost-value"/>
        <span className="ghost-caption"/>
      </div>)}
    </div>
    <LockOverlay title="Go Deeper with Pro" text="New accounts, regular accounts and how widely activity is spread, beside the index and not scored."/>
  </div>;
}

// Each card shows the current value against its fixed baseline (matching unit) and the ratio.
function describe(metric: ProMetric, breakdown: ProBreakdown): { value: string; title?: string; approx?: { text: string; title: string }; parts: string[]; wow?: string } {
  const window = metric.windowDays < 7 ? `${metric.windowDays}-day` : '7-day';
  const minimum = metric.baselineRule === 'minimum' ? ' (minimum)' : '';
  const ratio = `${formatRatio(metric.ratio)} baseline`;
  switch (metric.id) {
    case 'accounts': return { value: formatCount(metric.value), title: 'Accounts active each day, each counted once across all 20 chains, after the activity filter', parts: [`${window} avg`, `baseline ${formatAmount(metric.baselineValue)}`, ratio], wow: 'WoW' };
    case 'returning': return { value: formatCount(metric.value), title: 'Accounts active both in the last 7 days and in the 7 days before', parts: ['this week and last', `baseline ${formatAmount(metric.baselineValue)}`, ratio], wow: 'WoW' };
    case 'addresses': return { value: formatCount(metric.value), parts: [`${window} avg`, `baseline ${formatAmount(metric.baselineValue)}`, ratio], wow: 'WoW' };
    case 'contracts': return { value: formatCount(metric.value), parts: [`${window} total`, `baseline ${formatAmount(metric.baselineValue)}${minimum}`, ratio] };
    // The same 7-day mean in KDA that the index uses, like the bar and the baseline; the dollar figure under it is a guide
    // at the latest KDA/USDT price (USDT taken as one US dollar).
    case 'tvl': return { value: formatKda(metric.value), approx: { text: `≈ ${formatUsd(metric.value * breakdown.kdaUsd)} at today’s price`, title: 'At the latest KDA/USDT price on Mercatus, taking USDT as one US dollar' },
      parts: [breakdown.protocolCount ? `${breakdown.protocolCount} protocols` : 'Named registry', `${window} avg`, `baseline ${formatKda(metric.baselineValue)}`, ratio], wow: '(KDA-denom)' };
    case 'hashrate': return { value: formatHashrate(metric.value), parts: [`${window} avg`, `baseline ${formatHashrate(metric.baselineValue)}`, ratio], wow: 'WoW' };
    case 'commits': return { value: formatCount(metric.value), title: `${window} total`, parts: ['kda-community org', `baseline ${formatAmount(metric.baselineValue)}${minimum}`, ratio] };
  }
}

type Card = ReturnType<typeof breakdownCards>[number];
function MetricCard({ card: { metric, label, badge, scored }, breakdown }: { card: Card; breakdown: ProBreakdown }) {
  const d = describe(metric, breakdown);
  return <article className="metric-card">
    <div className="metric-head"><h3 className="metric-label">{label}</h3><span className="weight-badge" title={scored ? 'Weight in the index' : 'Shown for reference; not part of the score'}>{badge}</span></div>
    <p className="metric-value" title={d.title}>{d.value}</p>
    {d.approx && <p className="metric-approx" title={d.approx.title}>{d.approx.text}</p>}
    <div className="meter meter-baseline" role="img" aria-label={`${formatRatio(metric.ratio)} its baseline; the mark is the baseline`}><i className={`tone-${ratioTone(metric.ratio)}`} style={{ width: `${Math.min(100, metric.ratio * 50)}%` }}/></div>
    <p className="metric-caption">{d.parts.map((part, i) => <Fragment key={part}>{i ? ' · ' : ''}<span className="nowrap">{part}</span></Fragment>)}{d.wow && metric.weekOverWeek !== null && <> · <WeekChange change={formatChange(metric.weekOverWeek, 0)} suffix={d.wow}/></>}</p>
    <ReportLink indicator={metric.id}/>
  </article>;
}

function Breakdown({ breakdown }: { breakdown: ProBreakdown }) {
  return <><div className="metric-grid">
    {breakdownCards(breakdown).filter(c => c.scored).map(card => <MetricCard key={card.metric.id} card={card} breakdown={breakdown}/>)}
  </div>
  {breakdown.filter && <FilterNote filter={breakdown.filter}/>}</>;
}

// A count this week against the week before, as a percentage; nothing when there was nothing to compare with.
const weekPercent = (value: number, previous: number): number | null => previous > 0 ? (value / previous - 1) * 100 : null;
function SignalCard({ label, value, title, parts, change }: { label: string; value: string; title: string; parts: ReactNode[]; change?: number | null }) {
  return <article className="metric-card signal-card">
    <div className="metric-head"><h3 className="metric-label">{label}</h3><span className="weight-badge" title="Shown for reference; not part of the score">Not scored</span></div>
    <p className="metric-value" title={title}>{value}</p>
    <p className="metric-caption">{parts.map((part, i) => <Fragment key={i}>{i ? ' · ' : ''}<span className="nowrap">{part}</span></Fragment>)}{change !== undefined && change !== null && <> · <WeekChange change={formatChange(change, 0)} suffix="WoW"/></>}</p>
    <ReportLink/>
  </article>;
}

// Measures that describe adoption and activity in more depth than the score, from the same filtered accounts. None of
// them is part of the index.
function AdvancedMetrics({ breakdown }: { breakdown: ProBreakdown }) {
  const shown = breakdownCards(breakdown).filter(c => !c.scored), s = breakdown.signals;
  const short = (account: string) => account.length > 22 ? `${account.slice(0, 12)}…${account.slice(-6)}` : account;
  return <>
    <p className="section-note">Shown for context and never part of the score. The account measures use the same accounts as the index, after the activity filter.</p>
    <div className="metric-grid">
      {s && <SignalCard label="New accounts" value={formatCount(s.newAccounts.value)} title="Accounts active in the last 7 days that had never appeared on chain before (since 29 June 2026)"
        parts={['first seen in the last 7 days', `previous week ${formatCount(s.newAccounts.previous)}`]} change={weekPercent(s.newAccounts.value, s.newAccounts.previous)}/>}
      {s && <SignalCard label="Regular accounts" value={formatCount(s.regularAccounts.value)} title={`Accounts active on at least ${s.regularAccounts.minDays} of the last 7 days`}
        parts={[`active ${s.regularAccounts.minDays}+ of the last 7 days`, `previous week ${formatCount(s.regularAccounts.previous)}`]} change={weekPercent(s.regularAccounts.value, s.regularAccounts.previous)}/>}
      {s && <SignalCard label="Activity concentration" value={s.concentration.top ? `${Math.round(s.concentration.top.share * 100)}%` : '—'}
        title="Share of today's active accounts that dealt with one single account. Lower means activity is spread more widely."
        parts={s.concentration.top ? [`of ${formatCount(s.concentration.active)} accounts today dealt with`, <a key="top" className="account-link" href={`https://kadenascan.com/account/${encodeURIComponent(s.concentration.top.account)}`} target="_blank" rel="noopener noreferrer" title={`Open ${s.concentration.top.account} on KadenaScan`}><code>{short(s.concentration.top.account)}</code></a>] : ['no transfers between accounts today']}/>}
      {shown.map(card => <MetricCard key={card.metric.id} card={card} breakdown={breakdown}/>)}
    </div>
    {!s && <p className="section-note">New accounts, regular accounts and activity concentration are not available for this day.</p>}
  </>;
}

// What the activity filter left out on the latest day, with each hub named, so the removal can be checked on chain.
function FilterNote({ filter }: { filter: NonNullable<ProBreakdown['filter']> }) {
  const short = (account: string) => account.length > 22 ? `${account.slice(0, 12)}…${account.slice(-6)}` : account;
  return <p className="filter-note">
    {filter.excludedAccounts === 0 ? 'Left out today: none. ' : `Left out today: ${formatCount(filter.excludedAccounts)} account${filter.excludedAccounts === 1 ? '' : 's'} whose only activity was transfers with `}
    {filter.hubs.map((hub, i) => <Fragment key={hub.account}>{i ? ', ' : ''}<code title={hub.account}>{short(hub.account)}</code> ({formatCount(hub.accounts)} accounts)</Fragment>)}
    {filter.excludedAccounts > 0 ? '. ' : ''}<Link href="/methodology#filter">How the filter works</Link>
  </p>;
}

function AccessPanel() {
  return <section className="access-panel" aria-labelledby="access-title">
    <h2 id="access-title">Get Full Access</h2>
    <p className="access-lead">Historical charts, index breakdown, 7-day and 30-day change, email alerts when the index crosses your target.</p>
    <PlanPicker/>
    <p className="access-terms">One payment buys 30 or 365 days. Nothing renews automatically. {billingTerms.refund}</p>
  </section>;
}

// Plain-language explanation for every visitor (and search engines). Figures here are fixed facts, not live data.
function AboutIndex() {
  return <section className="section about-index" aria-labelledby="about-title">
    <h2 id="about-title">About the Adoption Index</h2>
    <p>Kadena Community Edition is the Kadena blockchain as the community has run it since Kadena LLC wound down in late 2025: the same chain, the same KDA and the same Pact contracts. The Adoption Index answers one question about it every day: is the network being used more or less than it was in its first verified month?</p>
    <p>The index combines five public signals taken straight from the chain:</p>
    <ul>
      <li><strong>Active accounts</strong> (42%): accounts active each day, each counted once across all 20 chains, as a 7-day average.</li>
      <li><strong>Returning accounts</strong> (28%): accounts active this week that were also active the week before.</li>
      <li><strong>TVL</strong> (15%): value held in Kadena protocols such as Mercatus, measured in KDA so the KDA price does not move the index.</li>
      <li><strong>New contracts deployed</strong> (10%): new Pact modules in the last 7 days, each counted once however many chains it is deployed to.</li>
      <li><strong>Network hashrate</strong> (5%): the proof-of-work security behind all 20 chains.</li>
    </ul>
    <p>Accounts whose only activity on a day was transfers with an account that dealt with 300 or more different accounts that day, such as deposit sweeps and trading bots, are left out. Developer activity on GitHub, new accounts, regular accounts and activity concentration are shown to subscribers beside the index but are not scored.</p>
    <p>Each signal is divided by its own fixed baseline from 29 June to 28 July 2026, weighted and added up. Activity equal to that baseline scores 50, double scores 100, and there is no upper limit. Baselines never move, so a reading of 60 always means about 20% more activity than the baseline month.</p>
    <p>A new reading is published every day after 00:00 UTC, once all five inputs pass coverage checks. Past days change only through a recorded correction, listed in the methodology. <Link href="/methodology">Read the full methodology</Link> for the formulas, the baseline values and how missing data is handled.</p>
    <p>The index is built by <a href="https://kadena.ws/">Kadena Nexus</a>, an independent community project. To watch the network itself, open the <a href="https://nodes.kadena.ws/">Kadena Network Monitor</a>; for background, see <a href="https://kadena.ws/community-edition/">What is Kadena Community Edition?</a></p>
  </section>;
}

export type Subscriber = { data: ProData | null; range: HistoryRangeId; basePath: string };

export default function IndexView({ index, subscriber, notice, news }: { index: PublicIndex; subscriber?: Subscriber; notice?: ReactNode; news?: Headline[] }) {
  const unavailable = <div className="pro-unavailable">Pro data could not be loaded just now. Please reload the page in a minute.</div>;
  const series = subscriber?.data?.history.series ?? [];
  const lastDay = series.length ? series[series.length - 1].date : null;
  const endLabel = index.state === 'ready' && lastDay === index.day ? 'Today' : lastDay ? formatDay(lastDay, false) : '';
  return <PageShell day={index.day} banner={notice}>
    {news && news.length > 0 && <NewsBanner items={news}/>}
    <section className="hero">
      <h1>Kadena Community Edition Adoption Index</h1>
      <p>One daily number for how actively Kadena Community Edition is used, measured against its first month, with deeper adoption measures alongside.</p>
    </section>
    <ScoreCard index={index} subscriber={!!subscriber} precise={subscriber?.data && lastDay === index.day ? series[series.length - 1].score : null}/>
    <section className="section" aria-labelledby="trend-title">
      <h2 id="trend-title">Historical Trend</h2>
      {!subscriber ? <LockedHistory/> : subscriber.data ? <div className="chart-card"><div className="chart-head"><span className="chart-legend"><i aria-hidden="true"/>Baseline ({BASELINE_LEVEL})</span><RangeToggle active={subscriber.range} basePath={subscriber.basePath} available={subscriber.data.history.availableRanges}/></div><HistoryChart series={series} endLabel={endLabel}/></div> : unavailable}
    </section>
    <section className="section" aria-labelledby="inside-title">
      <h2 id="inside-title">What&apos;s Inside the Index</h2>
      {!subscriber ? <LockedBreakdown/> : subscriber.data ? <Breakdown breakdown={subscriber.data.breakdown}/> : unavailable}
      {/* Free visitors can't use links inside the blurred cards, so theirs sits under them. */}
      {!subscriber && <ReportLink/>}
    </section>
    {(!subscriber || subscriber.data) && <section className="section" aria-labelledby="advanced-title">
      <h2 id="advanced-title">Advanced: In-Depth Adoption and Activity Metrics (Non-Scored)</h2>
      {subscriber?.data ? <AdvancedMetrics breakdown={subscriber.data.breakdown}/> : <LockedAdvanced/>}
    </section>}
    {!subscriber && <AccessPanel/>}
    <AboutIndex/>
  </PageShell>;
}
