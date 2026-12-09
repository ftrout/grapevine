// xAI bills X Search per item fetched, on top of token costs.
// Source: https://docs.grok.com/developers/tools/x-search (pricing in effect from 2026-09-21).
export const USD_PER_POST = 5 / 1000;
export const USD_PER_USER = 10 / 1000;

// Every response reports what the request was actually billed, in ticks of 1e-10 USD.
// Source: https://docs.grok.com/developers/cost-tracking
const TICKS_PER_USD = 1e10;

// The API has no "max posts" parameter, and a live run showed that `max_turns` alone does not
// hold the model to a budget (a request with max_turns 1 ran 12 searches and fetched 93 posts).
// So the budget is expressed as a number of searches of at most POSTS_PER_SEARCH posts each:
// stated in the prompt, and enforced with the `max_tool_calls` request field.
export const POSTS_PER_SEARCH = 10;
const MAX_SEARCHES = 30;

export function searchesForBudget(maxPosts) {
  const searches = Math.ceil(maxPosts / POSTS_PER_SEARCH);
  return Math.min(MAX_SEARCHES, Math.max(1, searches));
}

/** Search fees only, for when the API does not report the billed amount. */
export function estimateSearchFeeUsd({ posts = 0, users = 0 } = {}) {
  const usd = posts * USD_PER_POST + users * USD_PER_USER;
  return Math.round(usd * 10000) / 10000;
}

/** The billed cost of a request in USD, or null when the response does not carry it. */
export function billedUsd(ticks) {
  if (!Number.isFinite(ticks) || ticks < 0) return null;
  return Math.round((ticks / TICKS_PER_USD) * 10000) / 10000;
}
