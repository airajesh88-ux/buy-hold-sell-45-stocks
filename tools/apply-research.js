// Applies one day's research file to data.json and history.json, then rescores.
// Usage: node tools/apply-research.js research/2026-12-23.json
// Exits with code 1 (and changes nothing) if the file is unusable or most stocks fail checks.
const fs = require('fs');
const path = require('path');
const S = require('../scoring.js');

const root = path.join(__dirname, '..');
const file = process.argv[2];
if (!file) { console.error('Give the research file, e.g. research/2026-12-23.json'); process.exit(1); }
let R;
try { R = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error('Research file is not valid JSON: ' + e.message); process.exit(1); }
const date = R.date;
if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) { console.error('Research file needs "date": "YYYY-MM-DD"'); process.exit(1); }
const list = Array.isArray(R.stocks) ? R.stocks : [];

const data = JSON.parse(fs.readFileSync(path.join(root, 'data.json'), 'utf8'));
const hist = JSON.parse(fs.readFileSync(path.join(root, 'history.json'), 'utf8'));
const key = t => t.replace(/[^A-Za-z0-9_-]/g, '_');
const NUMF = S.INPUTS.filter(k => !['price_asof', 'analyst_rating', 'event_note', 'net_cash'].includes(k));
const ENTRY = ['price', 'tech_price', 'ma50', 'ma200', 'rsi14', 'chg_52w_pct', 'fwd_pe', 'pe_ttm', 'peg', 'ps', 'rev_growth_yoy_pct', 'eps_growth_yoy_pct', 'fwd_eps_growth_pct', 'fwd_rev_growth_pct', 'roic_pct', 'roe_pct', 'op_margin_pct', 'net_margin_pct', 'net_cash', 'debt_equity', 'analyst_target', 'event'];
const safeUrl = u => { try { const x = new URL(String(u)); return x.protocol === 'https:' && !/[?&](token|key|session|sig)=/i.test(x.search) ? x.href.slice(0, 400) : null; } catch (e) { return null; } };

function clean(r) {
  const o = {};
  for (const k of NUMF) { let v = r[k]; if (typeof v === 'string') v = Number(v.replace(/[,%x$₹]|C\$/g, '')); if (typeof v === 'number' && isFinite(v)) o[k] = v; }
  if (o.event != null) o.event = Math.max(-10, Math.min(10, Math.round(o.event)));
  if (typeof r.net_cash === 'boolean') o.net_cash = r.net_cash;
  for (const k of ['price_asof', 'analyst_rating', 'event_note']) if (typeof r[k] === 'string' && r[k].trim()) o[k] = r[k].trim().slice(0, 240);
  return o;
}
const links = (a, f) => (Array.isArray(a) ? a.slice(0, 6).map(f).filter(Boolean) : []);

const report = { date, updated: [], skipped: {}, missing: [] };
const seen = new Set();
for (const r of list) {
  const t = String(r && r.ticker || '');
  const s = data.find(x => x.ticker === t);
  if (!s) { report.skipped[t || '?'] = 'not one of the 45 stocks'; continue; }
  seen.add(t);
  const o = clean(r);
  // Sanity checks: a usable price, and no wild jump without a reason.
  if (!(o.price > 0)) { report.skipped[t] = 'no price'; continue; }
  const jump = s.price > 0 ? Math.abs(o.price / s.price - 1) : 0;
  if (jump > 0.4) { report.skipped[t] = `price moved ${Math.round(jump * 100)}% from ${s.price} to ${o.price}; check before trusting`; continue; }
  if (o.rsi14 != null && (o.rsi14 < 0 || o.rsi14 > 100)) delete o.rsi14;
  // Fields the research did not give keep their earlier values.
  Object.assign(s, o);
  const news = links(r.news, n => n && typeof n.title === 'string' ? { date: String(n.date || '').slice(0, 30), source: String(n.source || '').slice(0, 60), title: n.title.slice(0, 200), url: safeUrl(n.url) } : null);
  if (news.length) s.news = news;
  const src = links(r.sources, n => n && safeUrl(n.url) ? { what: String(n.what || 'source').slice(0, 60), url: safeUrl(n.url), asof: 'research ' + date } : null);
  if (src.length) s.sources = [...src, ...(s.sources || []).filter(x => !String(x.asof || '').startsWith('research '))].slice(0, 20);
  if (s.tech_price != null && o.tech_price != null) s.tech_asof = s.price_asof;
  if (o.analyst_target != null) s.upside = Math.round((o.analyst_target / o.price - 1) * 1000) / 10;
  s.research_asof = date;
  s.score = S.score(s, s.calib);
  report.updated.push(t);
}
for (const s of data) if (!seen.has(s.ticker)) report.missing.push(s.ticker);

if (report.updated.length < 23) {
  console.error('Only ' + report.updated.length + ' of 45 stocks passed checks; nothing written.');
  console.error(JSON.stringify(report, null, 1));
  process.exit(1);
}

// History: one entry per stock for this date (replaces an earlier run on the same date).
let day = hist.days.find(d => d.date === date);
if (!day) { day = { date, note: 'Daily research run', stocks: {} }; hist.days.push(day); hist.days.sort((a, b) => a.date.localeCompare(b.date)); }
for (const t of report.updated) {
  const s = data.find(x => x.ticker === t);
  const e = {}; for (const f of ENTRY) if (s[f] != null) e[f] = s[f];
  const c = s.score; e.sc = { V: c.V, G: c.G, Q: c.Q, M: c.M, S: c.S, T: c.total, c: c.call, u: c.upside };
  e.asof = s.price_asof || '';
  day.stocks[key(t)] = e;
}

fs.writeFileSync(path.join(root, 'data.json'), JSON.stringify(data));
fs.writeFileSync(path.join(root, 'history.json'), JSON.stringify(hist));
const calls = {}; data.forEach(s => { calls[s.score.call] = (calls[s.score.call] || 0) + 1; });
console.log(JSON.stringify({ ...report, calls }, null, 1));
