/* Scoring for the buy, hold or sell site.
   Five scores 0-100, weighted 25/20/20/20/15. Buy >= 62, Sell < 45.
   Works in the browser (window.Scoring) and in Node (require). */
(function (root) {
  const BANKS = []; // bank rules (ROE, no PEG or margin) were for the Canadian banks, now removed
  const PE = [[8, 100], [12, 90], [20, 70], [35, 40], [60, 15], [100, 5]];
  const PEG = [[0.5, 100], [1, 85], [2, 55], [3, 30], [5, 10]];
  const PS = [[1, 80], [3, 60], [5, 45], [10, 30], [20, 15], [40, 8], [60, 5]];
  const GROW = [[-20, 5], [-10, 10], [0, 25], [5, 42], [10, 52], [15, 65], [20, 74], [25, 82], [30, 85], [40, 92], [60, 97], [100, 99], [150, 100]];
  const ROIC = [[0, 20], [5, 33], [10, 52], [15, 65], [20, 80], [30, 98], [50, 100]];
  const BANK_ROE = [[8, 35], [12, 50], [15, 60], [18, 68], [22, 80]];
  const OPM = [[-20, 5], [0, 15], [5, 20], [10, 30], [15, 42], [20, 51], [30, 70], [40, 80], [60, 88], [80, 92]];
  const UPS = [[-15, 10], [0, 35], [10, 55], [25, 80], [40, 95]];
  const W = { V: 0.25, G: 0.2, Q: 0.2, M: 0.2, S: 0.15 };
  // Every field a refresh may change. Anything else on a stock is kept as it was.
  const INPUTS = ['price', 'price_asof', 'fwd_pe', 'pe_ttm', 'peg', 'ps', 'rev_growth_yoy_pct', 'eps_growth_yoy_pct',
    'fwd_eps_growth_pct', 'fwd_rev_growth_pct', 'roic_pct', 'roe_pct', 'op_margin_pct', 'net_margin_pct', 'net_cash',
    'debt_equity', 'tech_price', 'ma50', 'ma200', 'rsi14', 'chg_52w_pct', 'high_52w', 'low_52w', 'analyst_target',
    'analyst_count', 'analyst_rating', 'div_yield_pct', 'event', 'event_note'];

  const ok = v => typeof v === 'number' && isFinite(v);
  const clamp = v => Math.max(0, Math.min(100, v));
  function lerp(x, K) {
    if (x <= K[0][0]) return K[0][1];
    for (let i = 1; i < K.length; i++) if (x <= K[i][0]) {
      const [a, ya] = K[i - 1], [b, yb] = K[i];
      return ya + (yb - ya) * (x - a) / (b - a);
    }
    return K[K.length - 1][1];
  }
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  // Python-style rounding (half to even), so first-day scores match the original build.
  function rnd(v) { const f = Math.floor(v), d = v - f; if (Math.abs(d - 0.5) < 1e-9) return f % 2 === 0 ? f : f + 1; return Math.round(v); }

  function upside(s) {
    if (ok(s.analyst_target) && ok(s.price) && s.price > 0 && !s.target_ccy_differs) return (s.analyst_target / s.price - 1) * 100;
    return ok(s.upside) ? s.upside : null;
  }

  // Raw pillar scores before calibration. Returns {V,G,Q,M,S,missing}.
  function raw(s) {
    const bank = BANKS.includes(s.ticker);
    let missing = 0;
    // Valuation
    let V;
    const pe = ok(s.fwd_pe) && s.fwd_pe > 0 ? s.fwd_pe : ok(s.pe_ttm) && s.pe_ttm > 0 ? s.pe_ttm : null;
    if (pe != null) {
      const parts = [lerp(pe, PE)];
      if (!bank && ok(s.peg) && s.peg > 0) parts.push(lerp(s.peg, PEG));
      V = mean(parts);
    } else {
      missing++;
      if (ok(s.ps) && s.ps > 0) { V = lerp(s.ps, PS); if (ok(s.net_margin_pct) && s.net_margin_pct < 0) V = Math.min(V, 20); }
      else V = 50;
    }
    // Growth
    const eps = ok(s.fwd_eps_growth_pct) ? s.fwd_eps_growth_pct : s.eps_growth_yoy_pct;
    const g = [s.rev_growth_yoy_pct, eps, s.fwd_rev_growth_pct].filter(ok);
    let G;
    if (g.length) G = mean(g.map(v => lerp(v, GROW))); else { G = 50; missing++; }
    // Quality
    let Q;
    const r = bank || !ok(s.roic_pct) ? s.roe_pct : s.roic_pct;
    const q = [];
    if (ok(r)) q.push(bank ? lerp(r, BANK_ROE) : lerp(r, ROIC));
    if (!bank && ok(s.op_margin_pct)) q.push(lerp(s.op_margin_pct, OPM));
    if (!ok(r)) missing++;
    Q = q.length ? mean(q) : 50;
    if (!bank) {
      if (s.net_cash === true) Q += 8;
      if (ok(s.debt_equity) && s.debt_equity > 1.5) Q -= 10;
    }
    if (ok(s.net_margin_pct) && s.net_margin_pct < 0) Q -= 20;
    // Technical trend
    let M = 50;
    const p = ok(s.tech_price) ? s.tech_price : s.price;
    if (ok(p) && ok(s.ma200)) M += p > s.ma200 ? 15 : -15; else missing++;
    if (ok(p) && ok(s.ma50)) M += p > s.ma50 ? 10 : -10;
    if (ok(s.ma50) && ok(s.ma200)) M += s.ma50 > s.ma200 ? 10 : -10;
    if (ok(s.rsi14)) { if (s.rsi14 > 70) M -= 10; else if (s.rsi14 < 30) M -= 5; }
    if (ok(s.chg_52w_pct)) { if (s.chg_52w_pct > 20) M += 5; else if (s.chg_52w_pct < -15) M -= 5; }
    // Sentiment
    const up = upside(s);
    let S;
    if (up != null) S = lerp(up, UPS); else { S = 50; missing++; }
    S += 2 * (ok(s.event) ? Math.max(-10, Math.min(10, s.event)) : 0);
    return { V: clamp(V), G: clamp(G), Q: clamp(Q), M: clamp(M), S: clamp(S), missing, upside: up };
  }

  // Final score. calib holds per-stock offsets fixed on the first day, so a stock whose
  // inputs haven't changed keeps exactly the score it had.
  function score(s, calib) {
    const r = raw(s), c = calib || {};
    const out = {};
    let total = 0;
    for (const k of Object.keys(W)) {
      const v = clamp(r[k] + (c[k] || 0));
      out[k] = rnd(v);
      total += W[k] * out[k];
    }
    total = Math.round((total + (c.T || 0)) * 10) / 10;
    out.total = total;
    out.call = total >= 62 ? 'Buy' : total < 45 ? 'Sell' : 'Hold';
    out.upside = r.upside == null ? null : Math.round(r.upside * 10) / 10;
    out.conf = Math.max(1, 3 - r.missing);
    out.event = ok(s.event) ? s.event : 0;
    return out;
  }

  // Offsets that make score(s) reproduce a stored score exactly.
  function calibrate(s, stored) {
    const r = raw(s), c = {};
    let t = 0;
    for (const k of Object.keys(W)) { c[k] = Math.round((stored[k] - r[k]) * 1000) / 1000; t += W[k] * stored[k]; }
    c.T = Math.round((stored.total - t) * 1000) / 1000;
    return c;
  }

  const api = { raw, score, calibrate, INPUTS, BANKS, W };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Scoring = api;
})(typeof window !== 'undefined' ? window : globalThis);
