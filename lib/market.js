// Shared helpers for the daily refresh: fetching prices, technicals and storage.
const S = require('../scoring.js');
const BASE = require('../data.json');

const STATE = 'state/state.json';
const key = t => t.replace(/[^A-Za-z0-9_-]/g, '_');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Symbols each service uses for our tickers.
function tdSymbol(s) { return s.ticker; } // Twelve Data, US listings (BRK.B works as is)
function eodSymbol(s) { return s.ticker + '.TO'; } // EODHD stopped carrying Indian (NSE) stocks

// Technicals from daily closes, oldest first.
function technicals(rows) {
  const c = rows.map(r => r.close).filter(v => typeof v === 'number' && isFinite(v) && v > 0);
  if (c.length < 15) return null; // RSI needs 15 closes; averages stay empty until there is enough history
  const last = c[c.length - 1];
  const avg = n => c.length >= n ? c.slice(-n).reduce((a, b) => a + b, 0) / n : null;
  let g = 0, l = 0;
  const p = 14;
  for (let i = 1; i <= p; i++) { const d = c[i] - c[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= p; l /= p;
  for (let i = p + 1; i < c.length; i++) { const d = c[i] - c[i - 1]; g = (g * (p - 1) + Math.max(d, 0)) / p; l = (l * (p - 1) + Math.max(-d, 0)) / p; }
  const rsi = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  const yr = c.slice(-252);
  const r2 = v => Math.round(v * 100) / 100;
  return {
    price: r2(last), tech_price: r2(last), ma50: avg(50) && r2(avg(50)), ma200: avg(200) && r2(avg(200)),
    rsi14: Math.round(rsi * 10) / 10, chg_52w_pct: c.length >= 240 ? Math.round((last / yr[0] - 1) * 1000) / 10 : null,
    high_52w: r2(Math.max(...yr)), low_52w: r2(Math.min(...yr)), date: rows[rows.length - 1].date
  };
}

async function twelveData(symbols, apikey) {
  const out = {};
  const url = 'https://api.twelvedata.com/time_series?interval=1day&outputsize=260&order=asc&symbol=' + encodeURIComponent(symbols.join(',')) + '&apikey=' + encodeURIComponent(apikey);
  const r = await fetch(url);
  const j = await r.json();
  const one = symbols.length === 1 ? { [symbols[0]]: j } : j;
  for (const sym of symbols) {
    const v = one[sym];
    if (!v || v.status === 'error' || !Array.isArray(v.values)) { out[sym] = { error: (v && v.message) || 'no data' }; continue; }
    out[sym] = { rows: v.values.map(x => ({ date: x.datetime, close: Number(x.close) })) };
  }
  return out;
}

async function eodhd(symbol, token) {
  const from = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
  const r = await fetch('https://eodhd.com/api/eod/' + encodeURIComponent(symbol) + '?fmt=json&from=' + from + '&api_token=' + encodeURIComponent(token));
  if (!r.ok) { let t = ''; try { t = (await r.text()).slice(0, 160); } catch (e) {} return { error: ('HTTP ' + r.status + ' ' + t).split(token).join('[key]').trim() }; }
  const j = await r.json();
  if (!Array.isArray(j)) return { error: ('no data ' + JSON.stringify(j).slice(0, 160)).split(token).join('[key]') };
  return { rows: j.map(x => ({ date: x.date, close: Number(x.adjusted_close ?? x.close) })) };
}

// Turn fresh technicals into the stock's refreshed fields. Valuation ratios move with the
// price (earnings estimates held); the analyst target is held, so room to target moves too.
function fieldsFor(b, t) {
  const f = { ...t };
  delete f.date;
  const ratio = b.price > 0 ? t.price / b.price : 1;
  for (const k of ['fwd_pe', 'pe_ttm', 'ps']) if (typeof b[k] === 'number') f[k] = Math.round(b[k] * ratio * 100) / 100;
  if (typeof b.peg === 'number') f.peg = Math.round(b.peg * ratio * 100) / 100;
  if (b.analyst_target == null && typeof b.upside === 'number') f.analyst_target = Math.round(b.price * (1 + b.upside / 100) * 100) / 100;
  const [y, m, d] = String(t.date).slice(0, 10).split('-').map(Number);
  f.price_asof = y ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) + ' close' : String(t.date);
  return f;
}

function entryOf(s) {
  const E = ['price', 'tech_price', 'ma50', 'ma200', 'rsi14', 'chg_52w_pct', 'fwd_pe', 'pe_ttm', 'peg', 'ps', 'rev_growth_yoy_pct', 'eps_growth_yoy_pct', 'fwd_eps_growth_pct', 'fwd_rev_growth_pct', 'roic_pct', 'roe_pct', 'op_margin_pct', 'net_margin_pct', 'net_cash', 'debt_equity', 'analyst_target', 'event'];
  const e = {}; for (const f of E) if (s[f] != null) e[f] = s[f];
  const c = S.score(s, s.calib);
  e.sc = { V: c.V, G: c.G, Q: c.Q, M: c.M, S: c.S, T: c.total, c: c.call, u: c.upside };
  e.asof = s.price_asof || '';
  return e;
}

async function readState() {
  const { get } = await import('@vercel/blob');
  try {
    const r = await get(STATE, { access: 'private', useCache: false });
    if (!r) return { latest: {}, days: {} };
    return JSON.parse(await new Response(r.stream).text());
  } catch (e) {
    if (e && /not.?found/i.test(e.name + e.message)) return { latest: {}, days: {} };
    throw e;
  }
}
async function writeState(state) {
  const { put } = await import('@vercel/blob');
  await put(STATE, JSON.stringify(state), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json' });
}

module.exports = { BASE, S, key, sleep, tdSymbol, eodSymbol, technicals, twelveData, eodhd, fieldsFor, entryOf, readState, writeState };
