// Launch Radar v5 — the model. Everything on the page is measured here from
// the sealed snapshot at run time: no fitted number, count or verdict is
// written into this file. The same functions price board.json and the
// dashboard payload, so the page and the board cannot disagree.
//
// Method, in one paragraph: protocols that already record a traded token are
// the peers. A ridge regression of log market cap on log TVL (plus terms
// that earn their place) prices a launch; a logistic fit on dated peers
// prices the odds a peer records a token at all. A term is kept only when at
// least two of three held-out tests improve (leave-one-out, walk-forward by
// listing date, ten-fold by slug). Control terms that must not help are run
// through the same ladder and printed. Bootstrap refits (seeded, so two runs
// agree byte for byte) give each kept term a sign-hold share and each board
// row a rank range. Implied value = launch value x launch odds.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot is missing protocols or watchlist');
  }
  return raw;
}

// ---------- the house watchlist rule, restated as a screen ----------

const PRODUCT_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const EXCHANGE_PREFIXES = ['binance', 'coinbase', 'bybit', 'kraken', 'bitget', 'okx', 'bitfinex', 'gemini'];
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSION_SUFFIX = /\s(v\d+(\.\d+)?|\d+\.\d+)$/i;

/** A wrapped, staked, bridged or versioned product of a token that already trades. */
export function isProduct(p: Protocol, countVersioned = true): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return true;
  if (PRODUCT_WORD.test(p.name)) return true;
  if (countVersioned && VERSION_SUFFIX.test(p.name)) return true;
  const lower = p.name.toLowerCase();
  return EXCHANGE_PREFIXES.some((e) => lower.startsWith(e));
}

export function recordsToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** Whole days between two YYYY-MM-DD dates, never below one. */
function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.max(1, Math.round((b - a) / 86_400_000));
}

export function yearsListed(p: Protocol, asOf: string): number | null {
  return p.listed_at === null ? null : daysBetween(p.listed_at, asOf) / 365.25;
}

// ---------- small linear algebra, written for this file ----------

/** Solve A x = b by Gauss-Jordan with partial pivoting. */
function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    const d = M[c]![c]!;
    if (d === 0) continue;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / d;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return M.map((row, i) => (row[i] === 0 ? 0 : row[n]! / row[i]!));
}

/** Ridge regression (penalty on every slope, never the intercept). */
function ridgeFit(X: number[][], y: number[], lambda: number): number[] {
  const k = X[0]!.length;
  const A: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
  const b = new Array(k).fill(0);
  for (let r = 0; r < X.length; r++) {
    for (let i = 0; i < k; i++) {
      b[i] += X[r]![i]! * y[r]!;
      for (let j = 0; j < k; j++) A[i]![j] += X[r]![i]! * X[r]![j]!;
    }
  }
  for (let i = 1; i < k; i++) A[i]![i] += lambda;
  return solveLinear(A, b);
}

function dot(beta: number[], x: number[]): number {
  return beta.reduce((s, v, i) => s + v * x[i]!, 0);
}

/** Logistic regression by iteratively reweighted least squares. */
function logitFit(X: number[][], y: number[], lambda: number): number[] {
  const k = X[0]!.length;
  let beta = new Array(k).fill(0);
  for (let iter = 0; iter < 60; iter++) {
    const A: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
    const g = new Array(k).fill(0);
    for (let r = 0; r < X.length; r++) {
      const eta = dot(beta, X[r]!);
      const mu = 1 / (1 + Math.exp(-eta));
      const w = Math.max(mu * (1 - mu), 1e-9);
      for (let i = 0; i < k; i++) {
        g[i] += X[r]![i]! * (y[r]! - mu);
        for (let j = 0; j < k; j++) A[i]![j] += w * X[r]![i]! * X[r]![j]!;
      }
    }
    for (let i = 1; i < k; i++) { A[i]![i] += lambda; g[i] -= lambda * beta[i]!; }
    const step = solveLinear(A, g);
    beta = beta.map((v, i) => v + step[i]!);
    if (Math.max(...step.map(Math.abs)) < 1e-10) break;
  }
  return beta;
}

/** Deterministic PRNG (mulberry32) so bootstrap refits repeat exactly. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const at = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * sorted.length)));
  return sorted[at]!;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length === 0 ? 0 : s[Math.floor(s.length / 2)]!;
}

// ---------- features ----------

type Term = 'tvl' | 'chains' | 'years' | 'growth' | 'catshare' | 'control';

interface FeatureCtx {
  medianYears: number;
  categoryShare: Map<string, number>;
  controlOf: Map<string, number>;
}

function feature(p: Protocol, term: Term, asOf: string, ctx: FeatureCtx): number {
  switch (term) {
    case 'tvl': return Math.log10(Math.max(p.tvl_usd, 1));
    case 'chains': return Math.log10(Math.max(1, p.chains.length));
    case 'years': return Math.log10(yearsListed(p, asOf) ?? ctx.medianYears);
    case 'growth': return Math.max(-0.5, Math.min(0.5, p.change_7d ?? 0));
    case 'catshare': return ctx.categoryShare.get(p.category ?? '') ?? 0;
    case 'control': return ctx.controlOf.get(p.slug) ?? 0;
  }
}

function design(rows: Protocol[], terms: Term[], asOf: string, ctx: FeatureCtx): number[][] {
  return rows.map((p) => [1, ...terms.map((t) => feature(p, t, asOf, ctx))]);
}

// ---------- held-out tests ----------

interface Miss { loo: number; wf: number; tenfold: number }

function valueMiss(peers: Protocol[], terms: Term[], asOf: string, ctx: FeatureCtx, lambda: number): Miss {
  const y = peers.map((p) => Math.log10(p.mcap_usd!));
  const X = design(peers, terms, asOf, ctx);
  const errs = (trainIdx: number[], testIdx: number[]) => {
    const beta = ridgeFit(trainIdx.map((i) => X[i]!), trainIdx.map((i) => y[i]!), lambda);
    return testIdx.map((i) => Math.abs(dot(beta, X[i]!) - y[i]!));
  };
  const all = peers.map((_, i) => i);
  const loo = median(all.flatMap((i) => errs(all.filter((j) => j !== i), [i])));
  const dated = peers.map((p, i) => ({ p, i })).filter((e) => e.p.listed_at !== null)
    .sort((a, b) => (a.p.listed_at! < b.p.listed_at! ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const wf = median(errs(dated.slice(0, half).map((e) => e.i), dated.slice(half).map((e) => e.i)));
  const bySlug = [...all].sort((a, b) => (peers[a]!.slug < peers[b]!.slug ? -1 : 1));
  const tf: number[] = [];
  for (let f = 0; f < 10; f++) {
    tf.push(...errs(bySlug.filter((_, j) => j % 10 !== f), bySlug.filter((_, j) => j % 10 === f)));
  }
  const toX = (e: number) => Math.pow(10, e);
  return { loo: toX(loo), wf: toX(wf), tenfold: toX(median(tf)) };
}

function brierMiss(peers: Protocol[], terms: Term[], asOf: string, ctx: FeatureCtx, lambda: number): Miss {
  const y = peers.map((p) => (recordsToken(p) ? 1 : 0));
  const X = design(peers, terms, asOf, ctx);
  const score = (trainIdx: number[], testIdx: number[]) => {
    const beta = logitFit(trainIdx.map((i) => X[i]!), trainIdx.map((i) => y[i]!), lambda);
    return testIdx.map((i) => {
      const mu = 1 / (1 + Math.exp(-dot(beta, X[i]!)));
      return (mu - y[i]!) ** 2;
    });
  };
  const all = peers.map((_, i) => i);
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / Math.max(1, v.length);
  const loo = mean(all.flatMap((i) => score(all.filter((j) => j !== i), [i])));
  const dated = peers.map((p, i) => ({ p, i })).filter((e) => e.p.listed_at !== null)
    .sort((a, b) => (a.p.listed_at! < b.p.listed_at! ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const wf = mean(score(dated.slice(0, half).map((e) => e.i), dated.slice(half).map((e) => e.i)));
  const bySlug = [...all].sort((a, b) => (peers[a]!.slug < peers[b]!.slug ? -1 : 1));
  const tf: number[] = [];
  for (let f = 0; f < 10; f++) {
    tf.push(...score(bySlug.filter((_, j) => j % 10 !== f), bySlug.filter((_, j) => j % 10 === f)));
  }
  return { loo, wf, tenfold: mean(tf) };
}

/** A term earns its place when at least two of the three tests improve. */
function improves(before: Miss, after: Miss): number {
  return (after.loo < before.loo ? 1 : 0) + (after.wf < before.wf ? 1 : 0) + (after.tenfold < before.tenfold ? 1 : 0);
}

// ---------- farm plans ----------

const CHAIN_GAS: Record<string, number> = {
  Ethereum: 3.2, Base: 0.35, Arbitrum: 0.3, Optimism: 0.3, Polygon: 0.15,
  Avalanche: 0.4, 'BNB Chain': 0.25, Solana: 0.05, Tron: 0.6, Bitcoin: 4.5,
};

function gasFor(p: Protocol): number {
  const named = p.chains.map((c) => CHAIN_GAS[c]).filter((v): v is number => v !== undefined);
  return named.length > 0 ? Math.min(...named) : 0.8;
}

function playbook(p: Protocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('curator') || c.includes('allocator') || c.includes('vault')) return 'Curated vault';
  if (c.includes('dex') || c.includes('exchange')) return 'Liquidity and swaps';
  if (c.includes('cdp') || c.includes('stable')) return 'Mint against collateral';
  if (c.includes('rwa') || c.includes('tokenised') || c.includes('tokenized')) return 'Tokenised asset';
  if (c.includes('yield')) return 'Yield-bearing dollar';
  if (c.includes('lend') || c.includes('money')) return 'Supply and borrow';
  if (c.includes('restak') || c.includes('stak')) return 'Stake and hold';
  if (c.includes('bridge')) return 'Bridge and hold';
  return 'Core product';
}

export interface FarmStep { when: string; step: string; cost: number; minutes: number }

function farmSteps(p: Protocol, ticket: number, days: number, gas: number): FarmStep[] {
  const chain = p.chains[0] ?? 'its main chain';
  const book = playbook(p);
  const t = `$${ticket.toLocaleString('en-US')}`;
  const steps: FarmStep[] = [
    { when: 'Day 0', step: `Fund a new wallet on ${chain} with ${t} of stablecoins and $${(gas * 6).toFixed(2)} of gas, withdrawn from an exchange (about $${gas.toFixed(2)} a transaction there).`, cost: gas * 2, minutes: 15 },
    { when: 'Day 0', step: `Open ${p.name} from the link its own site publishes and pass any identity checks with the wallet you will hold in; never pay anyone to claim for you.`, cost: 0, minutes: 30 },
    { when: 'Day 1', step: `Put the ${t} to work the ${book.toLowerCase()} way on ${chain}: use the protocol's own product, hold the receipt in the same wallet, and do not lend the position out.`, cost: gas * 4, minutes: 10 },
    { when: `Weekly x${Math.max(1, Math.round(days / 7))}`, step: `Each week for ${Math.max(1, Math.round(days / 7))} weeks, log the balance and the protocol's TVL (today $${(p.tvl_usd / 1e6).toFixed(1)}M); top up only if your share of TVL falls by a fifth.`, cost: 0, minutes: 42 },
    { when: 'Any day', step: `Leave early if TVL drops under $${((p.tvl_usd * 0.7) / 1e6).toFixed(1)}M (30% below today): a risk limit is hit, or a token is on record — claim only from a link ${p.name} itself publishes.`, cost: 0, minutes: 0 },
    { when: `Day ${days}`, step: `Unwind at net asset value or sell under a 0.3% discount, then send the proceeds back to the exchange. ${days} days is the counted window; past it, each extra week adds less than $${(ticket * 0.0004).toFixed(2)} a day at the size cap.`, cost: gas * 4, minutes: 20 },
  ];
  return steps;
}

export interface FarmPlan {
  book: string;
  steps: FarmStep[];
  slice: number;
  costs: number;
  capital: number;
  net: number;
  hours: number;
  perHour: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  netLow: number;
  perHourLow: number;
}

function farmPlan(p: Protocol, implied: number, impliedLow: number, ticket: number, dropShare: number, days: number): FarmPlan {
  const gas = gasFor(p);
  const steps = farmSteps(p, ticket, days, gas);
  // The drop is split over the whole TVL by counted dollar-days over a
  // half-year counting window: your share is (ticket x days) against
  // (TVL x 182), so a short hold on a huge pool earns a thin slice. That is
  // why most plans are honest SKIPs.
  const counted = (ticket * days) / (Math.max(p.tvl_usd, 1) * 182);
  const slice = dropShare * implied * counted;
  const sliceLow = dropShare * impliedLow * counted;
  const fees = steps.reduce((s, x) => s + x.cost, 0);
  const capital = ticket * 0.02 * (days / 365);
  const costs = fees + capital;
  const hours = Math.max(steps.reduce((s, x) => s + x.minutes, 0) / 60, 0.1);
  const net = slice - costs;
  const netLow = sliceLow - costs;
  const perHour = net / hours;
  const verdict = perHour >= 25 ? 'FARM' : perHour >= 0 ? 'MARGINAL' : 'SKIP';
  return { book: playbook(p), steps, slice, costs, capital, net, hours, perHour, verdict, netLow, perHourLow: netLow / hours };
}

// ---------- the radar ----------

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface RadarRow {
  slug: string; name: string; category: string | null; chains: string[];
  tvl: number; change7d: number | null; years: number | null; dated: boolean;
  launch: number; odds: number; implied: number; low: number; high: number;
  rank: number; rankLo: number; rankHi: number; watchlist: boolean; offList: boolean;
  farm: FarmPlan;
}

const VALUE_LAMBDA = 1;
const ODDS_LAMBDA = 1;
const BOOTSTRAP = 200;
const BOOT_SEED = 20261128;

export function buildRadar(snapshot: Snapshot) {
  const asOf = snapshot.as_of;
  const all = snapshot.protocols;
  const watch = new Set(snapshot.watchlist);

  // Peers that already trade: the value model's training set.
  const valuePeers = all.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && !isProduct(p));
  // Odds peers: dated protocols that are not wrapped/staked/bridged products.
  // Versioned releases still count here: a V2 recording a token is evidence.
  const oddsPeers = all.filter((p) => p.listed_at !== null && !isProduct(p, false));

  const peerYears = valuePeers.map((p) => yearsListed(p, asOf)).filter((v): v is number => v !== null);
  const medianYears = median(peerYears);
  const catCounts = new Map<string, number>();
  for (const p of oddsPeers) catCounts.set(p.category ?? '', (catCounts.get(p.category ?? '') ?? 0) + 1);
  const categoryShare = new Map<string, number>();
  for (const [c, n] of catCounts) {
    const withToken = oddsPeers.filter((p) => (p.category ?? '') === c && recordsToken(p)).length;
    categoryShare.set(c, (withToken + 2) / (n + 4));
  }
  // Control feature: the 7-day growth of the next protocol by slug. It carries
  // no information about this row, so a sound ladder must refuse it.
  const bySlug = [...all].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const controlOf = new Map<string, number>();
  bySlug.forEach((p, i) => {
    const next = bySlug[(i + 1) % bySlug.length]!;
    controlOf.set(p.slug, Math.max(-0.5, Math.min(0.5, next.change_7d ?? 0)));
  });
  const ctx: FeatureCtx = { medianYears, categoryShare, controlOf };

  // Value ladder: terms in a fixed order, kept on two-of-three.
  const valueCandidates: Term[] = ['chains', 'years', 'growth'];
  const valueLadder: { term: string; miss: Miss; kept: boolean; signHold: number | null }[] = [];
  let valueTerms: Term[] = ['tvl'];
  let current = valueMiss(valuePeers, valueTerms, asOf, ctx, VALUE_LAMBDA);
  valueLadder.push({ term: 'size curve, log TVL', miss: current, kept: true, signHold: null });
  for (const cand of valueCandidates) {
    const trial = [...valueTerms, cand];
    const m = valueMiss(valuePeers, trial, asOf, ctx, VALUE_LAMBDA);
    const kept = improves(current, m) >= 2;
    valueLadder.push({ term: `+ ${cand === 'chains' ? 'chain count, log' : cand === 'years' ? 'years listed, log' : '7-day TVL growth'}`, miss: m, kept, signHold: null });
    if (kept) { valueTerms = trial; current = m; }
  }
  const controlValue = valueMiss(valuePeers, [...valueTerms, 'control'], asOf, ctx, VALUE_LAMBDA);
  valueLadder.push({ term: '+ control: growth of another row', miss: controlValue, kept: false, signHold: null });

  // Odds ladder, same rule on Brier.
  const oddsCandidates: Term[] = ['years', 'catshare', 'tvl', 'growth', 'chains'];
  const oddsLabels: Record<Term, string> = {
    tvl: '+ size, log TVL', chains: '+ chain count, log', years: '+ years listed, log',
    growth: '+ 7-day TVL growth', catshare: '+ category token share, shrunk', control: '+ control: growth of another row',
  };
  const oddsLadder: { term: string; miss: Miss; kept: boolean; signHold: number | null }[] = [];
  let oddsTerms: Term[] = [];
  const baseRate = oddsPeers.filter(recordsToken).length / oddsPeers.length;
  let oddsCurrent: Miss = { loo: baseRate * (1 - baseRate), wf: baseRate * (1 - baseRate), tenfold: baseRate * (1 - baseRate) };
  oddsLadder.push({ term: 'base rate of peers', miss: oddsCurrent, kept: true, signHold: null });
  for (const cand of oddsCandidates) {
    const trial = [...oddsTerms, cand];
    const m = brierMiss(oddsPeers, trial, asOf, ctx, ODDS_LAMBDA);
    const kept = improves(oddsCurrent, m) >= 2;
    oddsLadder.push({ term: oddsLabels[cand], miss: m, kept, signHold: null });
    if (kept) { oddsTerms = trial; oddsCurrent = m; }
  }
  const controlOdds = brierMiss(oddsPeers, [...oddsTerms, 'control'], asOf, ctx, ODDS_LAMBDA);
  oddsLadder.push({ term: oddsLabels.control, miss: controlOdds, kept: false, signHold: null });

  // Final fits.
  const valueX = design(valuePeers, valueTerms, asOf, ctx);
  const valueY = valuePeers.map((p) => Math.log10(p.mcap_usd!));
  const valueBeta = ridgeFit(valueX, valueY, VALUE_LAMBDA);
  const oddsX = design(oddsPeers, oddsTerms, asOf, ctx);
  const oddsY = oddsPeers.map((p) => (recordsToken(p) ? 1 : 0));
  const oddsBeta = logitFit(oddsX, oddsY, ODDS_LAMBDA);

  const launchOf = (p: Protocol, beta = valueBeta, terms = valueTerms) =>
    Math.pow(10, dot(beta, [1, ...terms.map((t) => feature(p, t, asOf, ctx))]));
  const oddsOf = (p: Protocol, beta = oddsBeta, terms = oddsTerms) =>
    1 / (1 + Math.exp(-dot(beta, [1, ...terms.map((t) => feature(p, t, asOf, ctx))])));

  // Range honesty: leave-one-out residuals set the printed bands.
  const looResiduals: number[] = [];
  for (let i = 0; i < valuePeers.length; i++) {
    const beta = ridgeFit(valueX.filter((_, j) => j !== i), valueY.filter((_, j) => j !== i), VALUE_LAMBDA);
    looResiduals.push(valueY[i]! - dot(beta, valueX[i]!));
  }
  const sortedRes = [...looResiduals].sort((a, b) => a - b);
  const q25 = quantile(sortedRes, 0.25), q75 = quantile(sortedRes, 0.75);
  const q10 = quantile(sortedRes, 0.1), q90 = quantile(sortedRes, 0.9);
  const cover = (lo: number, hi: number, res: number[]) =>
    res.filter((r) => r >= lo && r <= hi).length / Math.max(1, res.length);
  const datedPeers = valuePeers.map((p, i) => ({ p, i })).filter((e) => e.p.listed_at !== null)
    .sort((a, b) => (a.p.listed_at! < b.p.listed_at! ? -1 : 1));
  const halfAt = Math.floor(datedPeers.length / 2);
  const wfBeta = ridgeFit(datedPeers.slice(0, halfAt).map((e) => valueX[e.i]!), datedPeers.slice(0, halfAt).map((e) => valueY[e.i]!), VALUE_LAMBDA);
  const wfResiduals = datedPeers.slice(halfAt).map((e) => valueY[e.i]! - dot(wfBeta, valueX[e.i]!));
  const within3x = looResiduals.filter((r) => Math.abs(r) <= Math.log10(3)).length / looResiduals.length;

  // Bootstrap: sign-holds for kept terms, rank ranges for board rows.
  const boardPool = all.filter((p) => !recordsToken(p) && !isProduct(p));
  const rand = rng(BOOT_SEED);
  const valueSigns = new Array(valueTerms.length).fill(0);
  const oddsSigns = new Array(oddsTerms.length).fill(0);
  const rankSamples = new Map<string, number[]>();
  for (const p of boardPool) rankSamples.set(p.slug, []);
  for (let b = 0; b < BOOTSTRAP; b++) {
    const vIdx = valuePeers.map(() => Math.floor(rand() * valuePeers.length));
    const vBeta = ridgeFit(vIdx.map((i) => valueX[i]!), vIdx.map((i) => valueY[i]!), VALUE_LAMBDA);
    vBeta.slice(1).forEach((v, i) => { if (Math.sign(v) === Math.sign(valueBeta[i + 1]!)) valueSigns[i]++; });
    const oIdx = oddsPeers.map(() => Math.floor(rand() * oddsPeers.length));
    const oBeta = logitFit(oIdx.map((i) => oddsX[i]!), oIdx.map((i) => oddsY[i]!), ODDS_LAMBDA);
    oBeta.slice(1).forEach((v, i) => { if (Math.sign(v) === Math.sign(oddsBeta[i + 1]!)) oddsSigns[i]++; });
    const implied = boardPool.map((p) => ({ slug: p.slug, v: launchOf(p, vBeta) * oddsOf(p, oBeta) }));
    implied.sort((a, b2) => b2.v - a.v || (a.slug < b2.slug ? -1 : 1));
    implied.forEach((e, i) => rankSamples.get(e.slug)!.push(i + 1));
  }
  valueTerms.forEach((t, i) => {
    const row = valueLadder.find((r) => r.kept && r.term.includes(t === 'tvl' ? 'size curve' : t === 'chains' ? 'chain count' : t === 'years' ? 'years listed' : 'growth'));
    if (row) row.signHold = valueSigns[i] / BOOTSTRAP;
  });
  oddsTerms.forEach((t, i) => {
    const row = oddsLadder.find((r) => r.term === oddsLabels[t]);
    if (row) row.signHold = oddsSigns[i] / BOOTSTRAP;
  });

  // Board rows: every pre-token protocol the screen keeps, watchlist included.
  const ticket = 5000, dropShare = 0.1, horizonDays = 84;
  const rows: RadarRow[] = boardPool.map((p) => {
    const launch = launchOf(p);
    const odds = oddsOf(p);
    const implied = launch * odds;
    const low = implied * Math.pow(10, q25);
    const high = implied * Math.pow(10, q75);
    const samples = [...rankSamples.get(p.slug)!].sort((a, b) => a - b);
    return {
      slug: p.slug, name: p.name, category: p.category, chains: p.chains,
      tvl: p.tvl_usd, change7d: p.change_7d, years: yearsListed(p, asOf), dated: p.listed_at !== null,
      launch, odds, implied, low, high,
      rank: 0, rankLo: quantile(samples, 0.1), rankHi: quantile(samples, 0.9),
      watchlist: watch.has(p.slug), offList: !watch.has(p.slug) && p.tvl_usd >= snapshot.floor_usd,
      farm: farmPlan(p, implied, low, ticket, dropShare, horizonDays),
    };
  });
  rows.sort((a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => { r.rank = i + 1; });

  const board: BoardRow[] = rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: Math.max(1, Math.round(r.implied)),
    farm_steps: r.farm.steps.map((s) => `${s.when}: ${s.step} (cost $${s.cost.toFixed(2)}, ${s.minutes} min)`),
  }));

  // Protocol accounting: every snapshot protocol in exactly one group.
  const ledger = [
    { label: 'Ranked — watchlist', n: rows.filter((r) => r.watchlist).length },
    { label: 'Ranked — off-list, above the floor', n: rows.filter((r) => r.offList).length },
    { label: 'Ranked — early, below the floor', n: rows.filter((r) => !r.watchlist && !r.offList).length },
    { label: 'Token trades — priced comp', n: valuePeers.length },
    { label: 'Token recorded — no usable cap', n: all.filter((p) => recordsToken(p) && !valuePeers.includes(p)).length },
    { label: 'Set aside — wrapped, staked, bridged or versioned', n: 0 },
  ];
  ledger[5]!.n = all.length - ledger.slice(0, 5).reduce((s, g) => s + g.n, 0);

  // The age record behind the odds.
  const ageBands = [
    { label: '0 to 1 y', lo: 0, hi: 1 }, { label: '1 to 2 y', lo: 1, hi: 2 },
    { label: '2 to 3 y', lo: 2, hi: 3 }, { label: '3 y or more', lo: 3, hi: Infinity },
  ].map((b) => {
    const inBand = oddsPeers.filter((p) => {
      const y = yearsListed(p, asOf) ?? 0;
      return y >= b.lo && y < b.hi;
    });
    return { label: b.label, peers: inBand.length, share: inBand.length ? inBand.filter(recordsToken).length / inBand.length : 0 };
  });

  const scatter = valuePeers.map((p) => ({ tvl: p.tvl_usd, cap: p.mcap_usd!, fit: launchOf(p) }));
  const boardScatter = rows.map((r) => ({ tvl: r.tvl, cap: r.implied }));

  const radar = {
    asOf, source: snapshot.source, floorUsd: snapshot.floor_usd,
    counts: {
      protocols: all.length, rows: rows.length, valuePeers: valuePeers.length,
      oddsPeers: oddsPeers.length, watchlist: snapshot.watchlist.length,
      undatedPeers: valuePeers.filter((p) => p.listed_at === null).length,
      medianYears,
    },
    value: {
      terms: valueTerms, beta: valueBeta, ladder: valueLadder, final: current,
      lambda: VALUE_LAMBDA, within3x,
      band: { q10, q25, q75, q90, width: Math.pow(10, q75 - q25) },
      honesty: {
        loo2575: cover(q25, q75, looResiduals), wf2575: cover(q25, q75, wfResiduals),
        loo1090: cover(q10, q90, looResiduals), wf1090: cover(q10, q90, wfResiduals),
      },
    },
    odds: { terms: oddsTerms, beta: oddsBeta, ladder: oddsLadder, final: oddsCurrent, baseRate, lambda: ODDS_LAMBDA },
    ledger, ageBands, scatter, boardScatter,
    defaults: { ticket, dropShare, horizonDays },
    gasTable: CHAIN_GAS,
    rows,
    peers: valuePeers.map((p) => ({
      slug: p.slug, tvl: p.tvl_usd, cap: p.mcap_usd!, chains: p.chains.length,
      years: yearsListed(p, asOf), growth: p.change_7d,
    })),
  };
  return { board, radar };
}

export function dataScript(radar: unknown): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

/** The gate's board checks, restated so a bad board fails before it ships. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100 to 4000`;
  const ranks = new Set<number>();
  const slugs = new Set<string>();
  let prev = Infinity;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (const row of byRank) {
    if (!known.has(row.slug)) return `row ${row.slug} is not a snapshot protocol`;
    if (slugs.has(row.slug)) return `slug ${row.slug} appears twice`;
    slugs.add(row.slug);
    if (ranks.has(row.rank)) return `rank ${row.rank} appears twice`;
    ranks.add(row.rank);
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `row ${row.slug} has no positive whole implied value`;
    if (row.implied_value_usd > prev) return `implied value rises at rank ${row.rank}`;
    prev = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.slug} has ${row.farm_steps.length} farm steps`;
    for (const s of row.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `row ${row.slug} has a farm step of ${t.length} characters`;
    }
  }
  for (let r = 1; r <= board.length; r++) if (!ranks.has(r)) return `rank ${r} is missing`;
  for (const slug of snapshot.watchlist) if (!slugs.has(slug)) return `watchlist protocol ${slug} is not ranked`;
  if (new Set(board.map((r) => r.implied_value_usd)).size === 1) return 'every implied value is the same';
  return null;
}
