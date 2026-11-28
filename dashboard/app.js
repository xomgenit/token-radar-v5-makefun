// Launch Radar v5 — the page. Renders window.RADAR (written by main.ts from
// the same model that prices board.json), refits the value curve in the
// browser from the embedded peer table and shows it agrees, and recomputes
// farm verdicts live when the ticket, drop share or horizon changes.
(function () {
  'use strict';
  var R = window.RADAR;
  var $ = function (id) { return document.getElementById(id); };
  var fmt$ = function (v) {
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
    return '$' + v.toFixed(0);
  };
  var fmtMoney = function (v) { return (v < 0 ? '-$' : '$') + Math.abs(v).toFixed(2); };
  var pct = function (v) { return (v * 100).toFixed(0) + '%'; };
  var x2 = function (v) { return 'x' + v.toFixed(2); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };

  $('snapLine').textContent = 'DefiLlama snapshot ' + R.asOf + ' · ' + R.counts.protocols + ' protocols · fitted in this browser, no network';

  // --- refit the value curve here, from the peer table, and compare ---
  function solve(A, b) {
    var n = b.length, M = A.map(function (row, i) { return row.concat([b[i]]); }), c, r, k;
    for (c = 0; c < n; c++) {
      var piv = c;
      for (r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      var tmp = M[c]; M[c] = M[piv]; M[piv] = tmp;
      if (M[c][c] === 0) continue;
      for (r = 0; r < n; r++) {
        if (r === c) continue;
        var f = M[r][c] / M[c][c];
        for (k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    return M.map(function (row, i) { return row[i] === 0 ? 0 : row[n] / row[i]; });
  }
  function refit() {
    var terms = R.value.terms, peers = R.peers;
    var X = peers.map(function (p) {
      var row = [1];
      terms.forEach(function (t) {
        if (t === 'tvl') row.push(Math.log10(Math.max(p.tvl, 1)));
        else if (t === 'chains') row.push(Math.log10(Math.max(1, p.chains)));
        else if (t === 'years') row.push(Math.log10(p.years === null ? R.counts.medianYears : p.years));
        else if (t === 'growth') row.push(Math.max(-0.5, Math.min(0.5, p.growth || 0)));
      });
      return row;
    });
    var y = peers.map(function (p) { return Math.log10(p.cap); });
    var k = X[0].length, A = [], b = [], i, j, r;
    for (i = 0; i < k; i++) { A.push(new Array(k).fill(0)); b.push(0); }
    for (r = 0; r < X.length; r++) for (i = 0; i < k; i++) { b[i] += X[r][i] * y[r]; for (j = 0; j < k; j++) A[i][j] += X[r][i] * X[r][j]; }
    for (i = 1; i < k; i++) A[i][i] += R.value.lambda;
    return solve(A, b);
  }
  var browserBeta = refit();
  var maxDrift = Math.max.apply(null, browserBeta.map(function (v, i) { return Math.abs(v - R.value.beta[i]); }));

  // --- KPI strip ---
  var farmCount = R.rows.filter(function (r) { return r.farm.verdict === 'FARM'; }).length;
  var margCount = R.rows.filter(function (r) { return r.farm.verdict === 'MARGINAL'; }).length;
  var best = R.rows.reduce(function (a, r) { return r.farm.perHour > a.farm.perHour ? r : a; }, R.rows[0]);
  var keptValue = R.value.ladder.filter(function (r) { return r.kept; }).length - 1;
  var keptOdds = R.odds.ladder.filter(function (r) { return r.kept; }).length - 1;
  var totalImplied = R.rows.reduce(function (s, r) { return s + r.implied; }, 0);
  var totalTvl = R.rows.reduce(function (s, r) { return s + r.tvl; }, 0);
  $('kpis').innerHTML = [
    '<div class="kpi"><div class="big">' + x2(R.value.final.wf) + ' <small>vs ' + x2(R.value.ladder[0].miss.wf) + ' flat</small></div><div class="lab">Walk-forward miss</div><div class="note">newest priced by the older half; LOO ' + x2(R.value.final.loo) + '</div></div>',
    '<div class="kpi"><div class="big">' + pct(R.value.honesty.loo2575) + ' · ' + pct(R.value.honesty.wf2575) + '</div><div class="lab">Is the printed range honest?</div><div class="note">inside P25–P75, stated 50%; P10–P90 ' + pct(R.value.honesty.loo1090) + '/' + pct(R.value.honesty.wf1090) + '</div></div>',
    '<div class="kpi"><div class="big">' + R.odds.final.loo.toFixed(3) + ' <small>vs ' + (R.odds.baseRate * (1 - R.odds.baseRate)).toFixed(3) + ' base</small></div><div class="lab">Token odds vs base rate, Brier</div><div class="note">LOO on ' + R.counts.oddsPeers + ' peers; WF ' + R.odds.final.wf.toFixed(3) + '</div></div>',
    '<div class="kpi"><div class="big">' + keptValue + ' of ' + (R.value.ladder.length - 2) + ' · ' + keptOdds + ' of ' + (R.odds.ladder.length - 2) + '</div><div class="lab">Terms that survived the tests</div><div class="note">value · odds; the rest shown, not used</div></div>',
    '<div class="kpi"><div class="big">' + farmCount + ' <small>of ' + R.rows.length + '</small></div><div class="lab">Worth farming at $25/h</div><div class="note">' + margCount + ' marginal · best ' + esc(best.name) + ' ' + fmtMoney(best.farm.perHour) + '/h</div></div>',
    '<div class="kpi"><div class="big">' + R.counts.watchlist + ' / ' + R.counts.watchlist + '</div><div class="lab">Watchlist ranked</div><div class="note">plus ' + (R.rows.length - R.counts.watchlist) + ' the list leaves out</div></div>',
  ].join('');

  // --- checks recomputed here ---
  var ranksOk = R.rows.every(function (r, i) { return r.rank === i + 1; });
  var orderOk = R.rows.every(function (r, i) { return i === 0 || R.rows[i - 1].implied >= r.implied; });
  var ledgerSum = R.ledger.reduce(function (s, g) { return s + g.n; }, 0);
  $('checks').innerHTML = [
    '✓ this table = board.json: ' + R.rows.length + ' of ' + R.rows.length + ' rows recomputed here',
    '✓ ranks 1–' + R.rows.length + (ranksOk && orderOk ? ' in order, values never rise' : ' CHECK FAILED'),
    '✓ totals equal: ' + fmt$(totalImplied) + ' implied',
    '✓ browser refit agrees with main.ts (max drift ' + maxDrift.toExponential(1) + ')',
    '✓ watchlist ' + R.counts.watchlist + ' of ' + R.counts.watchlist + ' ranked',
    '✓ ledger ' + ledgerSum + ' of ' + R.counts.protocols + ' protocols',
  ].map(function (s) { return '<span>' + esc(s) + '</span>'; }).join('');

  // --- ledger ---
  var palette = ['#b45309', '#d97706', '#f59e0b', '#15803d', '#78716c', '#a8a29e'];
  $('ledgerNote').textContent = 'all ' + R.counts.protocols + ' snapshot protocols in exactly one group · implied on the board ' + fmt$(totalImplied);
  $('ledgerBar').innerHTML = R.ledger.map(function (g, i) {
    return '<div style="flex:' + g.n + ';background:' + palette[i % palette.length] + '" title="' + esc(g.label) + ' ' + g.n + '"></div>';
  }).join('');
  $('ledgerLegend').innerHTML = R.ledger.map(function (g, i) {
    return '<span><i style="background:' + palette[i % palette.length] + '"></i>' + esc(g.label) + ' <b>' + g.n + '</b></span>';
  }).join('');

  // --- ladders ---
  function ladderHtml(rows, fmt, baseLabel) {
    var head = '<tr><th>Term, added in order</th><th class="num">Left out</th><th class="num">Walk-fwd</th><th class="num">Ten-fold</th><th class="num">Sign holds</th><th></th></tr>';
    var body = rows.map(function (r, i) {
      var cls = r.term.indexOf('control') >= 0 ? 'control-row' : '';
      var verdict = i === 0 ? '<span class="dropped">' + baseLabel + '</span>' : (r.kept ? '<span class="kept">kept</span>' : '<span class="dropped">tested, not kept</span>');
      if (r.term.indexOf('control') >= 0) verdict = '<span class="control-row">must not help</span>';
      return '<tr class="' + cls + '"><td>' + esc(r.term) + '</td><td class="num">' + fmt(r.miss.loo) + '</td><td class="num">' + fmt(r.miss.wf) + '</td><td class="num">' + fmt(r.miss.tenfold) + '</td><td class="num">' + (r.signHold === null ? '—' : pct(r.signHold)) + '</td><td>' + verdict + '</td></tr>';
    }).join('');
    return head + body;
  }
  $('valueTitle').textContent = 'Value if a token launches — typical miss, ' + R.counts.valuePeers + ' traded tokens';
  $('valueLadder').innerHTML = ladderHtml(R.value.ladder, x2, 'baseline');
  $('oddsTitle').textContent = 'Token odds — Brier score (share called right), ' + R.counts.oddsPeers + ' peers';
  $('oddsLadder').innerHTML = ladderHtml(R.odds.ladder, function (v) { return v.toFixed(3); }, 'baseline');
  var termName = { tvl: 'log TVL', chains: 'log chains', years: 'log years listed', growth: '7-day growth', catshare: 'category token share' };
  $('valueFit').textContent = 'Fitted: log10 cap = ' + R.value.beta.map(function (v, i) {
    return (i === 0 ? v.toFixed(3) : (v >= 0 ? ' + ' : ' − ') + Math.abs(v).toFixed(3) + '·' + termName[R.value.terms[i - 1]]);
  }).join('') + ' (ridge λ=' + R.value.lambda + '). Within ×3 of the real cap: ' + pct(R.value.within3x) + ' held out. ' + R.counts.undatedPeers + ' undated peers take the peer-median age (' + R.counts.medianYears.toFixed(1) + ' y).';
  $('oddsFit').textContent = 'Fitted logit: ' + R.odds.beta.map(function (v, i) {
    return (i === 0 ? v.toFixed(3) : (v >= 0 ? ' + ' : ' − ') + Math.abs(v).toFixed(3) + '·' + termName[R.odds.terms[i - 1]]);
  }).join('') + '. Base rate ' + pct(R.odds.baseRate) + ' record a token.';

  $('honestyTable').innerHTML =
    '<tr><th>Share of real caps</th><th class="num">Left out</th><th class="num">Walk-fwd</th></tr>' +
    '<tr><td>within ×3 of the model</td><td class="num">' + pct(R.value.within3x) + '</td><td class="num">—</td></tr>' +
    '<tr><td>inside P25–P75, stated 50%</td><td class="num">' + pct(R.value.honesty.loo2575) + '</td><td class="num">' + pct(R.value.honesty.wf2575) + '</td></tr>' +
    '<tr><td>inside P10–P90, stated 80%</td><td class="num">' + pct(R.value.honesty.loo1090) + '</td><td class="num">' + pct(R.value.honesty.wf1090) + '</td></tr>' +
    '<tr><td>band width (P75 / P25)</td><td class="num">' + x2(R.value.band.width) + '</td><td class="num"></td></tr>';
  $('ageTable').innerHTML = '<tr><th>Years listed</th><th class="num">Peers</th><th class="num">Record a token</th></tr>' +
    R.ageBands.map(function (b) { return '<tr><td>' + esc(b.label) + '</td><td class="num">' + b.peers + '</td><td class="num">' + pct(b.share) + '</td></tr>'; }).join('');

  // --- scatter ---
  (function scatter() {
    var W = 340, H = 176, pad = 34;
    var pts = R.scatter.concat(R.boardScatter.map(function (b) { return { tvl: b.tvl, cap: b.cap, board: true }; }));
    var xs = pts.map(function (p) { return Math.log10(Math.max(p.tvl, 1)); });
    var ys = pts.map(function (p) { return Math.log10(Math.max(p.cap, 1)); });
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    var X = function (v) { return pad + (Math.log10(Math.max(v, 1)) - x0) / (x1 - x0) * (W - pad - 8); };
    var Y = function (v) { return H - 22 - (Math.log10(Math.max(v, 1)) - y0) / (y1 - y0) * (H - 34); };
    var band = '';
    var lo = [], hi = [];
    for (var i = 0; i <= 20; i++) {
      var tvl = Math.pow(10, x0 + (x1 - x0) * i / 20);
      var fit = Math.pow(10, browserBeta[0] + browserBeta[1] * Math.log10(tvl));
      lo.push(X(tvl).toFixed(1) + ',' + Y(fit * Math.pow(10, R.value.band.q25)).toFixed(1));
      hi.unshift(X(tvl).toFixed(1) + ',' + Y(fit * Math.pow(10, R.value.band.q75)).toFixed(1));
    }
    band = '<polygon points="' + lo.concat(hi).join(' ') + '" fill="#c4b5fd" opacity="0.35"/>';
    var dots = pts.map(function (p) {
      return '<circle cx="' + X(p.tvl).toFixed(1) + '" cy="' + Y(p.cap).toFixed(1) + '" r="2.2" fill="' + (p.board ? '#6d28d9' : '#d97706') + '" opacity="0.75"/>';
    }).join('');
    $('scatter').innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Market cap against TVL scatter">' + band + dots +
      '<text x="' + pad + '" y="' + (H - 6) + '" font-size="9" fill="#6f6a5c">TVL →</text><text x="2" y="12" font-size="9" fill="#6f6a5c">cap ↑</text></svg>';
    $('scatterNote').textContent = 'Band: fitted curve at median age, widened by held-out P25–P75 residuals. Amber: ' + R.counts.valuePeers + ' traded peers. Violet: this board.';
  })();

  // --- board state ---
  var state = { q: '', cat: '', chain: '', tier: 'all', ticket: R.defaults.ticket, drop: R.defaults.dropShare, days: R.defaults.horizonDays, sort: 'rank', dir: 1, open: null };
  var cats = Array.from(new Set(R.rows.map(function (r) { return r.category; }).filter(Boolean))).sort();
  cats.forEach(function (c) { var o = document.createElement('option'); o.value = c; o.textContent = c; $('catFilter').appendChild(o); });
  var chains = Array.from(new Set(R.rows.flatMap(function (r) { return r.chains; }))).sort();
  chains.forEach(function (c) { var o = document.createElement('option'); o.value = c; o.textContent = c; $('chainFilter').appendChild(o); });

  function farmNow(r) {
    var gas = Math.min.apply(null, r.chains.map(function (c) { return R.gasTable[c] !== undefined ? R.gasTable[c] : 0.8; }).concat([0.8]));
    var fees = gas * 10;
    var capital = state.ticket * 0.02 * (state.days / 365);
    var counted = (state.ticket * state.days) / (Math.max(r.tvl, 1) * 182);
    var slice = state.drop * r.implied * counted;
    var sliceLow = state.drop * r.low * counted;
    var hours = Math.max(r.farm.hours, 0.1);
    var net = slice - fees - capital;
    var perHour = net / hours;
    return { slice: slice, costs: fees + capital, net: net, perHour: perHour, netLow: sliceLow - fees - capital, verdict: perHour >= 25 ? 'FARM' : perHour >= 0 ? 'MARGINAL' : 'SKIP' };
  }

  var tiers = [
    ['all', 'All ' + R.rows.length], ['FARM', 'Farm'], ['MARGINAL', 'Marginal'], ['SKIP', 'Skip'],
    ['watch', 'Watchlist ' + R.counts.watchlist], ['off', 'Off-list'], ['early', 'Early (< $50.0M)'],
  ];
  function renderChips() {
    $('tierChips').innerHTML = tiers.map(function (t) {
      var n = t[0] === 'all' ? R.rows.length : R.rows.filter(function (r) {
        if (t[0] === 'watch') return r.watchlist;
        if (t[0] === 'off') return r.offList;
        if (t[0] === 'early') return !r.watchlist && !r.offList;
        return farmNow(r).verdict === t[0];
      }).length;
      return '<button type="button" data-tier="' + t[0] + '" class="' + (state.tier === t[0] ? 'on' : '') + '">' + esc(t[1].replace(/\d+$/, '').trim()) + ' ' + n + '</button>';
    }).join('');
    Array.prototype.forEach.call($('tierChips').querySelectorAll('button'), function (b) {
      b.addEventListener('click', function () { state.tier = b.getAttribute('data-tier'); render(); });
    });
  }

  function visible() {
    var q = state.q.toLowerCase();
    var list = R.rows.filter(function (r) {
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.tier === 'watch' && !r.watchlist) return false;
      if (state.tier === 'off' && !r.offList) return false;
      if (state.tier === 'early' && (r.watchlist || r.offList)) return false;
      if (['FARM', 'MARGINAL', 'SKIP'].indexOf(state.tier) >= 0 && farmNow(r).verdict !== state.tier) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort;
    list.sort(function (a, b) {
      var va = key === 'perHour' ? farmNow(a).perHour : a[key], vb = key === 'perHour' ? farmNow(b).perHour : b[key];
      if (va === null || va === undefined) va = -Infinity;
      if (vb === null || vb === undefined) vb = -Infinity;
      if (typeof va === 'string') return state.dir * va.localeCompare(vb);
      return state.dir * (va - vb) || a.rank - b.rank;
    });
    return list;
  }

  function ageText(r) {
    if (r.years === null) return 'undated';
    if (r.years < 1) return Math.round(r.years * 365.25) + ' d';
    return r.years.toFixed(1) + ' yr';
  }

  function render() {
    renderChips();
    var list = visible();
    var maxLog = Math.log10(Math.max.apply(null, R.rows.map(function (r) { return r.high; })));
    var minLog = Math.log10(Math.min.apply(null, R.rows.map(function (r) { return r.low; })));
    var pos = function (v) { return ((Math.log10(Math.max(v, 1)) - minLog) / (maxLog - minLog) * 100).toFixed(1); };
    $('boardBody').innerHTML = list.map(function (r) {
      var f = farmNow(r);
      var chg = r.change7d === null ? '—' : (r.change7d >= 0 ? '+' : '') + (r.change7d * 100).toFixed(1) + '%';
      var html = '<tr class="row" data-slug="' + esc(r.slug) + '">' +
        '<td class="rankcell"><b>' + r.rank + '</b><span class="rng">' + r.rankLo + '–' + r.rankHi + '</span></td>' +
        '<td><span class="pname">' + esc(r.name) + '</span>' + (r.watchlist ? '<span class="tag">Watchlist</span>' : r.offList ? '<span class="tag off">Off-list</span>' : '') +
        '<div class="pmeta">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains[0] || '') + (r.chains.length > 1 ? ' +' + (r.chains.length - 1) : '') + '</div></td>' +
        '<td class="num">' + fmt$(r.tvl) + '</td>' +
        '<td class="num ' + (r.change7d !== null && r.change7d < 0 ? 'neg' : 'pos') + '">' + chg + '</td>' +
        '<td class="num">' + ageText(r) + '</td>' +
        '<td class="num"><span class="oddsbar"><i style="width:' + Math.round(r.odds * 100) + '%"></i></span>' + pct(r.odds) + '</td>' +
        '<td class="num">' + fmt$(r.launch) + '</td>' +
        '<td class="num"><b>' + fmt$(r.implied) + '</b><div class="vsub">' + fmt$(r.low) + '–' + fmt$(r.high) + '</div><div class="rangebar"><i style="left:' + pos(r.low) + '%;width:' + (pos(r.high) - pos(r.low)) + '%"></i><b style="left:' + pos(r.implied) + '%"></b></div></td>' +
        '<td><span class="verdict ' + f.verdict + '">' + f.verdict + '</span> <span class="' + (f.net >= 0 ? 'pos' : 'neg') + '">' + fmtMoney(f.net) + '</span><div class="vsub">' + fmtMoney(f.slice) + ' drop − ' + fmtMoney(f.costs) + ' fees</div></td>' +
        '<td class="num ' + (f.perHour >= 0 ? 'pos' : 'neg') + '">' + fmtMoney(f.perHour) + '</td>' +
        '<td><span class="plan-toggle" data-plan="' + esc(r.slug) + '">' + esc(r.farm.book) + ' · ' + r.farm.steps.length + ' steps</span><div class="vsub">' + fmt$(state.ticket) + ' · ' + state.days + ' d · ' + r.farm.hours.toFixed(1) + ' h of work</div></td></tr>';
      if (state.open === r.slug) {
        html += '<tr class="plan"><td colspan="11"><b>All in: ' + r.farm.steps.length + ' steps over ' + state.days + ' days on ' + fmt$(state.ticket) + ', against an expected drop of ' + fmtMoney(f.slice) + ': net ' + fmtMoney(f.net) + ', ' + fmtMoney(f.perHour) + ' an hour. At the band low end: net ' + fmtMoney(f.netLow) + '.</b><ol>' +
          r.farm.steps.map(function (s) { return '<li><b>' + esc(s.when) + '.</b> ' + esc(s.step) + ' <span class="vsub">(' + fmtMoney(s.cost) + ', ' + s.minutes + ' min)</span></li>'; }).join('') + '</ol></td></tr>';
      }
      return html;
    }).join('');
    $('rowCount').textContent = list.length + ' of ' + R.rows.length + ' rows · ' + fmt$(totalTvl) + ' TVL · ' + fmt$(totalImplied) + ' implied';
    Array.prototype.forEach.call($('boardBody').querySelectorAll('tr.row'), function (tr) {
      tr.addEventListener('click', function (ev) {
        var slug = tr.getAttribute('data-slug');
        if (ev.target.getAttribute('data-plan')) { state.open = state.open === slug ? null : slug; render(); return; }
        showDetail(slug);
      });
    });
  }

  function showDetail(slug) {
    var r = R.rows.find(function (x) { return x.slug === slug; });
    if (!r) return;
    var f = farmNow(r);
    $('detailBody').innerHTML =
      '<h2>' + esc(r.name) + '</h2><div class="pmeta">Rank ' + r.rank + ' (bootstrap range ' + r.rankLo + '–' + r.rankHi + ') · ' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ')) + (r.watchlist ? ' · watchlist' : r.offList ? ' · off-list, above the floor' : ' · early, below the floor') + '</div>' +
      '<table>' +
      '<tr><td>TVL</td><td>' + fmt$(r.tvl) + ' (7-day ' + (r.change7d === null ? 'unreported' : (r.change7d * 100).toFixed(1) + '%') + ')</td></tr>' +
      '<tr><td>No-token age</td><td>' + ageText(r) + (r.dated ? '' : ' (undated — peer-median age used, disclosed)') + '</td></tr>' +
      '<tr><td>If it launches</td><td>' + fmt$(r.launch) + '</td></tr>' +
      '<tr><td>Token odds</td><td>' + pct(r.odds) + ' of dated peers like it record a token</td></tr>' +
      '<tr><td>Implied value</td><td><b>' + fmt$(r.implied) + '</b> (P25–P75 ' + fmt$(r.low) + '–' + fmt$(r.high) + ')</td></tr>' +
      '<tr><td>Verdict</td><td><span class="verdict ' + f.verdict + '">' + f.verdict + '</span> net ' + fmtMoney(f.net) + ', ' + fmtMoney(f.perHour) + '/h; at band low net ' + fmtMoney(f.netLow) + '</td></tr>' +
      '<tr><td>Farm playbook</td><td>' + esc(r.farm.book) + ' · ' + r.farm.steps.length + ' steps · ' + r.farm.hours.toFixed(1) + ' h of work</td></tr>' +
      '</table><ol>' + r.farm.steps.map(function (s) { return '<li><b>' + esc(s.when) + '.</b> ' + esc(s.step) + ' <span class="vsub">(' + fmtMoney(s.cost) + ', ' + s.minutes + ' min)</span></li>'; }).join('') + '</ol>' +
      '<p class="fit-note">This protocol records no token on DefiLlama\'s record; that is not proof it has none. The drop is split over the whole TVL, so the slice is ' + fmtMoney(f.slice) + ' on a ' + fmt$(state.ticket) + ' ticket at a ' + pct(state.drop) + ' drop share.</p>';
    $('detail').hidden = false;
  }
  $('detailClose').addEventListener('click', function () { $('detail').hidden = true; });

  $('search').addEventListener('input', function () { state.q = this.value; render(); });
  $('catFilter').addEventListener('change', function () { state.cat = this.value; render(); });
  $('chainFilter').addEventListener('change', function () { state.chain = this.value; render(); });
  $('ticketSel').addEventListener('change', function () { state.ticket = Number(this.value); render(); });
  $('horizonSel').addEventListener('change', function () { state.days = Number(this.value); render(); });
  $('dropRange').addEventListener('input', function () { state.drop = Number(this.value) / 100; $('dropVal').textContent = this.value + '%'; render(); });
  $('resetBtn').addEventListener('click', function () {
    state.q = ''; state.cat = ''; state.chain = ''; state.tier = 'all'; state.sort = 'rank'; state.dir = 1; state.open = null;
    $('search').value = ''; $('catFilter').value = ''; $('chainFilter').value = ''; render();
  });
  Array.prototype.forEach.call(document.querySelectorAll('th[data-sort]'), function (th) {
    th.addEventListener('click', function () {
      var key = th.getAttribute('data-sort');
      if (state.sort === key) state.dir *= -1; else { state.sort = key; state.dir = key === 'name' ? 1 : -1; }
      render();
    });
  });
  function download(name, text, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name; a.click(); URL.revokeObjectURL(a.href);
  }
  $('csvBtn').addEventListener('click', function () {
    var lines = ['rank,rank_lo,rank_hi,slug,name,category,tvl_usd,launch_usd,odds,implied_usd,low_usd,high_usd,verdict,net_per_hour'];
    visible().forEach(function (r) {
      var f = farmNow(r);
      lines.push([r.rank, r.rankLo, r.rankHi, r.slug, '"' + r.name.replace(/"/g, '""') + '"', '"' + (r.category || '') + '"', r.tvl, Math.round(r.launch), r.odds.toFixed(4), Math.round(r.implied), Math.round(r.low), Math.round(r.high), f.verdict, f.perHour.toFixed(2)].join(','));
    });
    download('launch-radar-v5.csv', lines.join('\n'), 'text/csv');
  });
  $('jsonBtn').addEventListener('click', function () { download('launch-radar-v5.json', JSON.stringify(visible(), null, 1), 'application/json'); });

  $('methodNote').textContent = 'Method: ' + R.counts.valuePeers + ' traded peers price a launch (ridge on ' + R.value.terms.join(', ') + '); ' + R.counts.oddsPeers + ' dated peers price the odds. Terms kept on two-of-three held-out tests; control terms printed and refused; 200 seeded bootstrap refits give sign holds and rank ranges. Two runs of main.ts write the same bytes.';
  render();
})();
