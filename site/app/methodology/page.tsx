import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { PageShell } from '../index-view';
import ReportLink from '../report-link';
import { getPublicIndex } from '../../lib/public-index';
import { formatAmount } from '../../lib/metrics';
export const metadata: Metadata = { title: 'Methodology | Kadena Community Edition Adoption Index', alternates: { canonical: '/methodology' } };
export const dynamic = 'force-dynamic';

const BASELINE_ROWS = [
  { id: 'accounts', label: 'Active accounts', unit: 'accounts, daily average', short: 'accounts' },
  { id: 'returning', label: 'Returning accounts', unit: 'accounts in both weeks', short: 'accounts' },
  { id: 'tvl', label: 'TVL', unit: 'KDA, daily average', short: 'KDA' },
  { id: 'contracts', label: 'New contracts', unit: 'new modules per 7 days', short: '' },
  { id: 'hashrate', label: 'Network hashrate', unit: 'PH/s, daily average', short: 'PH/s' },
] as const;

export default async function Methodology() {
  const baseline = (await getPublicIndex()).baseline;
  const rows = BASELINE_ROWS.filter(row => baseline?.metrics[row.id]);
  return <PageShell><article className="methodology">
    <p className="eyebrow">TRANSPARENT BY DESIGN</p>
    <h1>What goes into the index.</h1>
    <p className="lead">Five measures of Kadena Community Edition activity, each compared with one fixed baseline. This is version 2 of the index, published since 1 December 2026.</p>
    <section><h2>Five signals, one daily reading.</h2>
      <div className="formula">Index = 50 × (0.42 × Active accounts + 0.28 × Returning accounts + 0.15 × TVL + 0.10 × Contracts + 0.05 × Hashrate), each as current ÷ baseline</div>
      <p>Each input is divided by its own fixed baseline, weighted, summed and multiplied by 50. Baseline activity therefore scores 50. The index has no upper limit: if all five inputs match their baselines it scores 50, if all double it scores 100, if all triple it scores 150, and if all fall 20% below baseline it scores 40.</p>
      <p>Current values are trailing 7-day averages for active accounts, TVL in KDA and hashrate, and a trailing 7-day count for new contracts. Returning accounts are already a two-week measure: the accounts active in the last 7 days that were also active in the 7 days before. The composite is rounded once to one decimal. The public score card shows a whole number; Pro shows one decimal.</p>
      <p>Returning accounts need two complete weeks, so version 2 scores start on 12 July 2026, the 14th collected day. Missing observations prevent publication; weights are never redistributed. Developer activity on GitHub is shown beside the index but carries no weight.</p>
    </section>
    <section id="baseline"><h2>The fixed baseline</h2>
      <p>The first 30 verified days, 29 June to 28 July 2026, set one permanent baseline for each input: the 30-day mean of daily observations for average-based inputs, and 7 × the 30-day mean daily count for new contracts. Returning accounts use the mean of the baseline days on which two complete weeks exist, 12 to 28 July. New highs never change a baseline or restate an earlier score. Daily summaries are kept permanently and the history grows as each completed day is added.</p>
      {baseline && rows.length ? <div className="baseline-table" role="region" aria-label="Fixed baseline values" tabIndex={0}><table>
        <thead><tr><th scope="col">Input</th><th scope="col">Baseline (index level 50)</th><th scope="col">Observed, 29 Jun to 28 Jul</th><th scope="col">Rule</th></tr></thead>
        <tbody>{rows.map(row => {
          const m = baseline.metrics[row.id]!, weekly = m.kind === 'count';
          return <tr key={row.id}><th scope="row">{row.label}</th><td>{formatAmount(m.perWindow)} <small>{row.unit}</small></td>
            <td>{weekly ? `${formatAmount(m.observedDailyMean * 30)} in 30 days (${formatAmount(m.observedDailyMean)} per day)` : m.kind === 'window' ? `${formatAmount(m.observedDailyMean)} ${row.short}, mean of 12 to 28 Jul` : `${formatAmount(m.observedDailyMean)} ${row.short}, daily average`}</td>
            <td>{m.rule === 'minimum' ? 'Minimum of 1 per day applied' : 'Observed'}</td></tr>;
        })}</tbody></table></div> : <p className="caveat">Baseline values appear here once the verified history is loaded.</p>}
      <p className="caveat">Small and zero baselines: a count below one event per day is too sparse for a stable 7-day ratio. Such a count baseline uses the documented minimum of one per day (7 per 7-day window), and the observed value stays visible above. An average-based baseline of zero cannot be divided by and stops publication. No arbitrary divisor is used and no weight is changed.</p>
    </section>
    <section id="sources"><h2>The inputs</h2><div className="method-metrics">
      <div><h3><span>01</span> Active accounts <b>42%</b></h3>
        <p>Accounts active within each UTC day across all 20 Pact mainnet chains, each counted once however many chains it used, averaged over seven days. An account is active when it sends a transaction (a gas-paying sender counts even when its transaction fails) or sends or receives a token transfer. Mining rewards are excluded, and so are accounts whose only activity was transfers with a hub (see the activity filter below).</p>
        <a href="https://api.chainweb-community.org/info">Community Edition Chainweb <ArrowUpRight size={13}/></a>
        <p className="caveat">Accounts are not people: one person may use several accounts, and several people may share one.</p>
        <ReportLink indicator="accounts"/>
      </div>
      <div><h3><span>02</span> Returning accounts <b>28%</b></h3>
        <p>The number of accounts active in the last 7 days that were also active in the 7 days before, counted once across all chains and after the activity filter. It answers whether people come back, not only whether they arrive. The count is used rather than a percentage, because a percentage falls whenever a wave of one-time accounts inflates the earlier week.</p>
        <ReportLink indicator="returning"/>
      </div>
      <div><h3><span>03</span> Total value locked <b>15%</b></h3>
        <p>Balances read directly from historical Pact state for a versioned registry of the active protocols: Mercatus, BroDEX and KoberluSW. Pool assets, staked principal, funded order escrow and unspent DCA deposits are valued in KDA. Receipt tokens are not counted again.</p>
        <p>The index uses the seven-day mean in KDA. The USD display uses Mercatus’s KDA/USDT price, treating USDT as one USD; this is an approximation and does not affect the index.</p>
        <p className="caveat">The registry defines coverage. KDSwap, KDLaunch, Chips and Kadena Cabinet are left out as inactive, across the whole history. Pool-implied prices, particularly for illiquid tokens, are valuations rather than guaranteed sale proceeds. DefiLlama is a cross-check only. On 22 Nov 2026 our Mercatus value was within 3% of DefiLlama’s Mercatus figure; the difference is mostly the KDA/USD price source. DefiLlama does not yet track BroDEX or KoberluSW.</p>
        <a href="https://defillama.com/chain/kadena">Kadena on DefiLlama <ArrowUpRight size={13}/></a>
        <ReportLink indicator="tvl"/>
      </div>
      <div><h3><span>04</span> New contracts <b>10%</b></h3>
        <p>Unique new Pact modules over seven days. A contract is one namespace and module name: deploying the same module to several chains counts once, on the day of its first deployment. Upgrades and redeployments are stored separately; failed transactions and identified test artifacts are excluded.</p>
        <p className="caveat">A module inventory immediately before collection began distinguishes existing modules from new ones; older transaction history is not collected. Every new module counts, whatever its name; a few earlier test modules that were reviewed and excluded stay excluded. Unresolved identities prevent the affected data from being published.</p>
        <ReportLink indicator="contracts"/>
      </div>
      <div><h3><span>05</span> Network hashrate <b>5%</b></h3>
        <p>The sum of proof of work from canonical block targets across all 20 chains, divided by the observed time and expressed in PH/s. The index uses its seven-day average.</p>
        <a href="https://github.com/kda-community/chainweb-node">Community node source <ArrowUpRight size={13}/></a>
        <ReportLink indicator="hashrate"/>
      </div>
      <div><h3>Developer activity <b>not scored</b></h3>
        <p>Seven-day human commit totals across public kda-community repositories, including forks, shown beside the index for reference. GitHub API records are collected at captured default-branch heads. Merge commits, identified bots and duplicate commit hashes are excluded. Dates use the UTC committer timestamp.</p>
        <a href="https://github.com/kda-community">kda-community on GitHub <ArrowUpRight size={13}/></a>
        <ReportLink indicator="commits"/>
      </div>
    </div></section>
    <section id="filter"><h2>The activity filter</h2>
      <p>A hub is an account that transferred with 300 or more different accounts on one UTC day, all chains together. Gas payments to the block’s miner are not counted as transfers. On that day, an account is left out of both account measures only when everything it did was transfers with hubs: it sent no transaction of its own and every counterparty was a hub. Anything else it did keeps it in.</p>
      <p>From 29 June to 30 November 2026 only three accounts ever reached 300: two that swept KDA from many deposit-style accounts in single days (up to 3,270 accounts on 6 to 10 September, and 885 on 20 November) and a trading bot that placed and withdrew orders for up to 1,454 accounts a day between 8 and 29 November. No exchange, DEX or other protocol came close. The Pro breakdown names each day’s hubs and how many accounts were left out.</p>
    </section>
    <section id="advanced"><h2>Advanced metrics, not scored</h2>
      <p>The index measures how much the network is used. Pro also shows measures that say more about adoption: who is new, who keeps coming back and how widely activity is spread. They are shown under “Advanced: In-Depth Adoption and Activity Metrics” and carry no weight in the score. Each uses the same accounts as the index, after the activity filter, and is computed from stored daily data for the latest published day.</p>
      <ul>
        <li><b>New accounts:</b> accounts active in the last 7 days that had never appeared on chain before, counting from 29 June 2026, with the same count for the week before.</li>
        <li><b>Regular accounts:</b> accounts active on at least 3 of the last 7 days, with the same count for the week before.</li>
        <li><b>Activity concentration:</b> on the latest day, the share of active accounts that dealt with one single account, and which account that was. A high share means one protocol or actor drove most of the day’s activity; a low share means activity is spread widely.</li>
        <li><b>Developer activity:</b> human commits across kda-community repositories, described above.</li>
      </ul>
    </section>
    <section><h2>Reading the index</h2><div className="levels"><div><b>40</b><span>20% below baseline</span></div><div><b>50</b><span>Baseline activity</span></div><div><b>100</b><span>Double the baseline</span></div><div><b>150</b><span>Triple the baseline</span></div></div>
      <p>The score card states the position against the baseline, for example “12% above baseline”. There are no fixed bands and no ceiling. Changes are index points against exactly seven and thirty days earlier; unavailable comparisons show a dash. The contracts card shows a 7-day total against a 7-day baseline.</p>
    </section>
    <section id="publication"><h2>When a score is published</h2><ol>
      <li>Collection begins with 90 completed UTC days, starting 29 June 2026. The current partial day is excluded.</li>
      <li>Daily summaries are retained permanently. Raw block payloads may be discarded after validated summaries and supporting evidence have been stored.</li>
      <li>The daily job starts at 00:00 UTC, waits for finality and publishes the previous completed day after all inputs pass coverage checks. Earlier days are recalculated only by a recorded correction, listed below, and the replaced scores are archived.</li>
      <li>Canonical records since collection began, precise TVL state boundaries and bounded source pagination are checked before computing the index.</li>
      <li>If an update fails, the last verified score retains its date and is marked stale.</li>
    </ol>
      <h3 id="corrections">Corrections and versions</h3>
      <p><b>1 December 2026: version 2.</b> Version 1 weighted active addresses 30%, new contracts 25%, TVL 20%, hashrate 15% and GitHub commits 10%, and counted an account once on every chain it used. It let one-off events move the whole index: two deposit sweeps and a trading bot added hundreds to thousands of accounts on single days, and a new-contract count with a baseline of seven per week reacted strongly to a single deployment. Version 2 counts each account once across chains, leaves out accounts whose only activity was with a hub, adds returning accounts and reduces the weight of contracts and hashrate. Every published day was recalculated under version 2 from stored data; the account history was rebuilt from the chain and checked to match the accounts originally recorded for every day and chain. Version 1 scores are kept in the archive.</p>
      <p><b>1 December 2026: new contracts counted once across chains.</b> On 30 November one project deployed the same library of contracts to all 20 chains. Counting each chain separately turned one deployment into 443 new contracts and moved the 30 November reading from about 66 to 836. A module deployed to several chains is now one contract, and every published day was recounted under this rule. The replaced scores are kept in the archive.</p>
    <p className="callout">Collection began 29 June 2026; earlier history not yet included. This is the configured first observation date. No score is published until initial collection is verified and the required checks pass.</p></section>
    <Link className="text-link" href="/"><ArrowLeft size={14}/> Back to today’s index</Link>
  </article></PageShell>;
}
