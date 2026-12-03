import type { Metadata } from 'next';
import IndexView from './index-view';
import { isSubscriber } from '../lib/account-view';
import { getProData, rangeFrom } from '../lib/pro-data';
import { getPublicIndex } from '../lib/public-index';
import { getNews, headlines } from '../lib/news';
import { getAccountState, getSessionToken, requestClientIp } from '../lib/session';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { alternates: { canonical: '/' } };

// View B for active subscribers only. Everyone else gets view A: no Pro request is made and no Pro data is rendered.
export default async function Home({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const [index, state, news] = await Promise.all([getPublicIndex(), getAccountState(), getNews()]);
  // Headlines only for the day the score card shows, so the banner never talks about a different day.
  const lines = (pro: boolean) => news && news.date === index.day ? headlines(news, pro) : undefined;
  if (!isSubscriber(state)) {
    const notice = state.state === 'unavailable' ? <p className="site-notice" role="status">We couldn’t load your account just now, so this is the free view. Please reload in a minute.</p> : undefined;
    return <IndexView index={index} notice={notice} news={lines(false)}/>;
  }
  const requested = rangeFrom((await searchParams).range);
  const data = await getProData(requested, await getSessionToken(), await requestClientIp());
  return <IndexView index={index} news={lines(true)} subscriber={{ data, range: data?.history.range ?? requested, basePath: '/' }}/>;
}
