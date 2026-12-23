# Buy, hold or sell: 45 stocks

Public research site with a buy, hold or sell call for the 15 largest US companies, the 15 largest on the TSX and India's 15 largest defence stocks. Vercel deploys this repository from `main`.

- **Evening price refresh:** `api/refresh.js` runs on Vercel at 23:00 UTC and updates US and Canadian prices, averages and RSI from free data (Twelve Data, EODHD).
- **Daily research run:** a scheduled Claude task follows `RESEARCH.md` to recheck every figure for all 45 stocks, then commits `data.json`, `history.json` and a file in `research/`.
