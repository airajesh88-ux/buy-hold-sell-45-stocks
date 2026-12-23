// Serves the saved refresh data to the page. Cached at Vercel's edge for an hour.
const M = require('../lib/market.js');
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  if (!process.env.BLOB_READ_WRITE_TOKEN) { res.status(200).json({ latest: {}, days: {}, configured: false }); return; }
  try { const s = await M.readState(); res.status(200).json({ latest: s.latest || {}, days: s.days || {}, updated: s.updated || null, report: s.last_report || null, configured: true }); }
  catch (e) { res.status(200).json({ latest: {}, days: {}, configured: true, error: 'Saved data could not be read' }); }
};
