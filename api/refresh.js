// Daily refresh: runs from Vercel's scheduler (vercel.json) or by hand with the secret.
// US stocks from Twelve Data (free: 8 a minute, 800 a day); Canada from EODHD (free: 20 a day).
// India is not refreshed: EODHD returns 'Ticker Not Found' for NSE, and Twelve Data's NSE data is a paid plan.
const M = require('../lib/market.js');
const EOD_PER_RUN = 20;

module.exports = async (req, res) => {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.authorization || '';
  const q = new URL(req.url, 'http://x').searchParams.get('key');
  if (!secret || (auth !== 'Bearer ' + secret && q !== secret)) { res.status(401).json({ ok: false, error: 'Not allowed' }); return; }
  const td = process.env.TWELVEDATA_API_KEY, eod = process.env.EODHD_API_KEY;
  if (!process.env.BLOB_READ_WRITE_TOKEN) { res.status(500).json({ ok: false, error: 'Storage is not connected to this project yet' }); return; }
  const state = await M.readState();
  state.latest = state.latest || {}; state.days = state.days || {};
  const report = { updated: [], failed: {}, skipped: [] };
  const now = new Date().toISOString();
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const apply = (b, t) => {
    const fields = M.fieldsFor(b, t);
    const s = { ...b, ...fields };
    state.latest[b.ticker] = { ticker: b.ticker, refreshed_at: now, source: b.market === 'US' ? 'Twelve Data' : 'EODHD', fields };
    (state.days[today] = state.days[today] || {})[M.key(b.ticker)] = M.entryOf(s);
    report.updated.push(b.ticker);
  };
  const us = M.BASE.filter(s => s.market === 'US');
  if (td) {
    for (let i = 0; i < us.length; i += 8) {
      if (i) await M.sleep(61000); // free plan: 8 symbols a minute
      const chunk = us.slice(i, i + 8);
      try {
        const got = await M.twelveData(chunk.map(M.tdSymbol), td);
        for (const b of chunk) { const g = got[M.tdSymbol(b)]; const t = g && g.rows && M.technicals(g.rows); if (t) apply(b, t); else report.failed[b.ticker] = (g && g.error) || 'too little history'; }
      } catch (e) { chunk.forEach(b => report.failed[b.ticker] = String(e.message || e)); }
    }
  } else report.skipped.push('US: no Twelve Data key');
  if (eod) {
    const rest = M.BASE.filter(s => s.market === 'TSX').sort((a, b) => String(state.latest[a.ticker]?.refreshed_at || '').localeCompare(String(state.latest[b.ticker]?.refreshed_at || ''))).slice(0, EOD_PER_RUN);
    for (const b of rest) {
      try { const g = await M.eodhd(M.eodSymbol(b), eod); const t = g.rows && M.technicals(g.rows); if (t) apply(b, t); else report.failed[b.ticker] = g.error || 'too little history'; }
      catch (e) { report.failed[b.ticker] = String(e.message || e); }
    }
  } else report.skipped.push('Canada: no EODHD key');
  report.skipped.push('India: no free data source');
  state.updated = now; state.last_report = report;
  if (report.updated.length) await M.writeState(state);
  console.log('refresh report', JSON.stringify(report));
  res.status(200).json({ ok: true, date: today, ...report });
};
