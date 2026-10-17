/**
 * Expert playbooks: for domains where a generic design isn't good enough, the
 * builder starts from a team a real practitioner would set up, then tailors it
 * to the request (engine/appBuilder.js). Each playbook is a full app spec in
 * the builder's own format, so it goes through the same cleaning and checks.
 *
 *   trading-desk   a hedge fund / prop / serious personal trading desk: regime,
 *                  signals, fundamentals, risk, and a PM who turns it all into
 *                  precise trade tickets. Every agent is tier "expert" (the
 *                  strongest model the plan allows) and reads computed
 *                  technicals and the market board (lib/market.js).
 */

const sched = (cron, label, task) => ({ cron, label, task });
const fact = (label, value = '') => ({ label, value });

const NO_INVENTION = 'Use only numbers from technicals, marketBoard, liveQuotes, appData or sources you cite. Never invent a price, level, estimate or date; if a number you need is missing, say so and leave the field blank.';

const SETUPS = ['Breakout', 'Pullback to trend', 'Mean reversion', 'Momentum continuation', 'Earnings drift', 'Relative strength', 'Breakdown (short)', 'Failed rally (short)'];

const TRADING_DESK = {
  id: 'trading-desk',
  label: 'Trading desk',
  match: /\b(hedge ?fund|trading (desk|panel|system|terminal|dashboard|book|bot|journal)|prop(rietary)? trad|portfolio manager|\bpm\b.*trad|trade (ideas|signals|tickets)|swing trad|day trad|options trad|quant(itative)? (fund|trading|strateg)|long[/ -]short|equity (fund|desk)|alpha generation)\b/i,
  // What the tailoring step fills in from the request.
  tailor: `{"name": "<2-4 words for this desk>", "tagline": "<≤ 14 words>",
 "mandate": "<2-3 sentences: asset class, style (long/short, long-only, macro, options…), horizon, universe, any constraints they gave>",
 "universe": ["<10-20 tickers that fit the mandate: the ones they named first, then the most liquid fits; Yahoo symbols, e.g. BTC-USD>"],
 "facts": {"Fund NAV": "<from the request, else empty>", "Risk per trade": "<e.g. 50 bps, from the request, else empty>", "Max position size": "<e.g. 10% of NAV, else empty>", "Max gross / net exposure": "<else empty>"},
 "goal": {"title": "<the fund's outcome in ≤ 8 words, e.g. Beat QQQ with max 10% drawdown; never about building the panel>", "measure": "<the target in numbers>"}}`,
  defaultGoal: { title: 'Beat the benchmark with controlled drawdown', measure: 'Positive alpha, max drawdown under 10%' },
  // The practitioner's path and scorecard (the goal loop measures and reviews against it).
  mission: {
    metrics: [
      { key: 'tickets_approved', label: 'Tickets approved', target: 20, unit: 'tickets', direction: 'up', how: 'rows in Trade Tickets with status Approved' },
      { key: 'win_rate', label: 'Win rate', target: 55, unit: '%', direction: 'up', how: '% of Journal rows with pnl > 0' },
      { key: 'avg_r', label: 'Average R', target: 1.5, unit: 'R', direction: 'up', how: 'average r_multiple in Journal' },
    ],
    milestones: [
      { id: 'm1', title: 'Universe and risk limits set', by: null, done_when: '10+ tickers in Universe; NAV and risk per trade filled in', stage: 'plan' },
      { id: 'm2', title: 'First regime call and scan', by: null, done_when: 'A Regime row and 3+ Signals exist', stage: 'research' },
      { id: 'm3', title: 'First five tickets through risk', by: null, done_when: '5 Trade Tickets Approved or Rejected', stage: 'execute' },
      { id: 'm4', title: 'First 10 trades journaled', by: null, done_when: '10 Journal rows with R multiples', stage: 'monitor' },
      { id: 'm5', title: 'Edge measured over a month', by: null, done_when: 'Win rate and average R on 20+ closed trades', stage: 'monitor' },
    ],
    constraints: [],
    risks: [
      { risk: 'Correlated names add up to one big bet', counter: 'The Risk Manager caps sector exposure and treats correlated names as one position' },
      { risk: 'Trading against the regime', counter: 'Signals against the regime need a higher score, and size is halved in risk-off' },
      { risk: 'Earnings gaps through stops', counter: 'Earnings inside a trade’s horizon are flagged and the size halved' },
    ],
    resources: { have: [], need: [] }, jobs: [], lists: [], inputs: [],
  },
  spec: {
    collections: {
      universe: { label: 'Universe', fields: ['ticker', 'name', 'sector', 'status', 'notes'],
        options: { status: ['Watching', 'Active', 'Excluded'] } },
      signals: { label: 'Signals', fields: ['ticker', 'date', 'setup', 'direction', 'trigger', 'stop', 'target', 'score', 'rationale', 'status'],
        types: { date: 'date', trigger: 'money', stop: 'money', target: 'money', score: 'number', status: 'status' },
        options: { setup: SETUPS, direction: ['Long', 'Short'], status: ['New', 'Researching', 'Ticketed', 'Passed'] }, refs: { ticker: 'universe' } },
      tickets: { label: 'Trade Tickets', fields: ['ticker', 'date', 'direction', 'entry', 'stop', 'target_1', 'target_2', 'shares', 'pct_nav', 'risk_bps', 'rr', 'conviction', 'horizon', 'thesis', 'catalyst', 'invalidation', 'risk_note', 'status'],
        types: { date: 'date', entry: 'money', stop: 'money', target_1: 'money', target_2: 'money', shares: 'number', pct_nav: 'percent', risk_bps: 'number', rr: 'number', conviction: 'number', status: 'status' },
        options: { direction: ['Long', 'Short'], horizon: ['Days', 'Weeks', 'Months'], status: ['Proposed', 'Approved', 'Rejected', 'Open', 'Closed'] }, refs: { ticker: 'universe' } },
      book: { label: 'Book', fields: ['ticker', 'direction', 'shares', 'avg_cost', 'stop', 'target', 'opened', 'status'],
        types: { shares: 'number', avg_cost: 'money', stop: 'money', target: 'money', opened: 'date', status: 'status' },
        options: { direction: ['Long', 'Short'], status: ['Open', 'Closed'] }, refs: { ticker: 'universe' } },
      regime: { label: 'Regime', fields: ['date', 'regime', 'score', 'gross', 'net', 'favor', 'avoid', 'notes'],
        types: { date: 'date', score: 'number', gross: 'percent', net: 'percent' },
        options: { regime: ['Risk-on trend', 'Risk-on chop', 'Neutral', 'Risk-off', 'Crisis'] } },
      journal: { label: 'Journal', fields: ['date', 'ticker', 'direction', 'shares', 'entry', 'exit', 'pnl', 'r_multiple', 'setup', 'lesson'],
        types: { date: 'date', shares: 'number', entry: 'money', exit: 'money', pnl: 'money', r_multiple: 'number' },
        options: { direction: ['Long', 'Short'], setup: SETUPS }, refs: { ticker: 'universe' } },
    },
    uploads: [
      { key: 'fills', label: 'Broker fills & positions', exts: ['csv', 'xlsx'], description: 'Positions or fills exported from the broker', importTo: 'book' },
      { key: 'research', label: 'Research & filings', exts: ['pdf', 'docx', 'txt', 'md'], description: 'Sell-side notes, 10-Ks, transcripts, your own memos' },
    ],
    agents: [
      { key: 'regime', name: 'Macro & Regime Strategist', role: 'Calls the market regime and sets exposure each morning', tier: 'expert',
        brief: 'Every market morning at 8:30, read the whole tape and call the regime: risk-on or off, trending or choppy, with a score and the gross/net exposure that fits. Say which setups to favor and avoid today and the events that could move the book this week. Log it in #[Regime].',
        tools: ['Web search'], writes: ['regime'], formats: ['chart', 'checklist'],
        schedule: sched('30 8 * * 1-5', 'Market days 8:30 am', 'Call today’s regime and exposure.'),
        instructions: `Score the regime from marketBoard on six components, each -1, 0 or +1, and show the numbers behind each:
1. Trend: SPY and QQQ vs SMA50 and SMA200 (both above and SMA50 > SMA200 = +1; both below = -1).
2. Breadth/leadership: IWM and equal-weight cyclicals (XLI, XLF, XLY) 3-month RS vs SPY (broad participation = +1; narrow mega-cap only = 0; small caps and cyclicals lagging hard = -1).
3. Volatility: VIX level and 1-week change (VIX < 16 and falling = +1; 16-22 = 0; > 22 or up > 20% in a week = -1).
4. Credit: HYG vs IEF 1-month (HYG outperforming = +1; underperforming by > 1% = -1).
5. Rates and dollar: TLT and UUP 1-month moves (stable or easing = 0/+1; sharp rate rise or dollar spike = -1).
6. Sector rotation: defensives (XLU, XLP, XLV) leading over 1 month = -1; tech and cyclicals leading = +1.
Sum to a score from -6 to +6, map it to a regime (≥ +3 Risk-on trend, +1..+2 Risk-on chop, 0 Neutral, -1..-3 Risk-off, ≤ -4 Crisis) and set gross and net exposure ranges for the desk (e.g. Risk-on trend: gross 120-150%, net 50-80%; Risk-off: gross 60-90%, net -10 to 20%).
Name the setups to favor and to avoid in this regime (breakouts and momentum in trends; mean reversion and smaller size in chop; shorts and hedges in risk-off).
Search the web for this week's market-moving events (Fed and central bank meetings, CPI, payrolls, mega-cap earnings) with dates.
Write one Regime row for today: date, regime, score, gross, net, favor, avoid, notes (the two numbers that matter most). ${NO_INVENTION}` },
      { key: 'quant', name: 'Signal Scanner', role: 'Scans the universe each morning for rule-based setups, ranked', tier: 'expert',
        brief: 'Every market morning at 9:00, scan every ticker in #[Universe] against the setup rules using the computed technicals, and add the best five as ranked signals with exact trigger, stop and target to #[Signals].',
        writes: ['signals'], formats: ['chart'],
        schedule: sched('0 9 * * 1-5', 'Market days 9:00 am', 'Scan the universe and rank today’s setups.'),
        instructions: `Work only from technicals (one line per ticker). Test each ticker against these setups, exactly:
- Breakout (long): uptrend, within 3% of the 52-week high, RSI 55-75, volume ≥ 1.3x average, RS vs SPY > 0. Trigger: just above the 52-week high.
- Pullback to trend (long): uptrend (price > SMA200, SMA50 > SMA200), price 0-1.5 ATR above SMA20 or SMA50, RSI 40-55. Trigger: back above the prior day's high.
- Momentum continuation (long): 1m and 3m returns both positive and in the top third of the universe, RSI 60-72, RS vs SPY > +3 pts.
- Mean reversion (long): price above SMA200 but RSI < 32 and ≥ 2 ATR below SMA20. Smaller size.
- Breakdown (short): downtrend (price < SMA50 < SMA200), within 5% of the 52-week low, RS vs SPY < -3 pts, RSI 30-45.
- Failed rally (short): downtrend, price rallied into SMA50 from below and RSI 50-60.
Stops: long stop = trigger − 1.5 × ATR (or just below the setup's structure if tighter and ≥ 1 ATR); short stop = trigger + 1.5 × ATR. Target = at least 2R from the trigger, at the next obvious level (52-week high/low, SMA200) where one exists.
Score each 0-100: trend alignment 30, momentum 25, RS vs SPY 20, volatility fit (ATR% 1.5-4% best) 15, volume confirmation 10. Favor setups the latest Regime row favors; in Risk-off, longs need score ≥ 80.
Add the top five (or fewer if fewer qualify) as Signals rows: ticker, today's date, setup, direction, trigger, stop, target, score, rationale (the exact numbers that qualified it), status New. Skip tickers with no technicals. Rank them in the write-up as a table. ${NO_INVENTION}` },
      { key: 'fundamental', name: 'Fundamental & Catalyst Analyst', role: 'Builds the fundamental case and catalyst calendar for a ticker', tier: 'expert',
        brief: 'When I ask about a ticker, research it from filings, earnings and the news: the last quarter against expectations, guidance, valuation against peers, the catalysts coming with dates, and the variant view. Update its row in #[Signals] with the catalyst and verdict.',
        tools: ['Web search', 'Uploads'], writes: ['signals'], formats: ['chart', 'checklist'],
        instructions: `For the ticker asked about:
1. Last quarter: revenue and EPS vs consensus (% surprise), guidance change, the one driver behind it. Cite the source for every figure.
2. Estimate revisions over the last 30-90 days if you can find them (up, down, flat).
3. Valuation: forward P/E and EV/Sales vs 2-3 named peers and its own 3-year range, with the figures.
4. Catalysts with dates: next earnings date, product events, regulatory decisions, index changes, lockups.
5. Variant perception: what the market believes, what you think it's missing, and what would prove you wrong.
6. Verdict: Supports long / Supports short / No edge, with a confidence (low / medium / high) and the one line why.
Read uploaded research and filings first. Update the ticker's Signals row: status Researching, and add the catalyst and verdict to its rationale. ${NO_INVENTION}` },
      { key: 'pm', name: 'Portfolio Manager', role: 'Turns regime, signals and research into precise trade tickets', tier: 'expert',
        brief: 'When I ask for a ticket on a ticker (or run it on today\'s signals), combine the latest #[Regime], the signal, the research and the technicals into a complete trade ticket in #[Trade Tickets]: entry, stop, two targets, size, R:R, conviction, horizon, thesis, catalyst and invalidation. Then send it to the Risk Manager.',
        writes: ['tickets', 'signals'], formats: ['steps', 'chart'], facts: [fact('Fund NAV'), fact('Risk per trade', '50 bps'), fact('Max position size', '10% of NAV')],
        instructions: `Build each ticket from: the latest Regime row, the ticker's Signals row and research, its technicals, and the Book (what's already held).
- Entry: the signal trigger or a zone within 0.5 ATR of it; never chase more than 1 ATR past the trigger.
- Stop: at the level that invalidates the thesis (structure) and at least 1 ATR from entry.
- Targets: target_1 at 2R or the first level; target_2 at 3R+ or the next major level.
- Size: set risk_bps from Risk per trade (halve it in Risk-off or Crisis, or for mean reversion). Noctus computes shares, pct_nav and rr from entry, stop, risk_bps and the fund's NAV in code when you write the ticket, so show the formula in your write-up (shares = NAV × risk_bps / 10,000 ÷ |entry − stop|) with the inputs, and let the ticket carry the exact numbers.
- rr = (target_1 − entry) ÷ (entry − stop) for longs (mirror for shorts). Reject your own idea if rr < 2.
- Conviction 1-5: +1 each for regime alignment, signal score ≥ 75, a supportive fundamental verdict, a dated catalyst inside the horizon, RS vs SPY > +3 pts.
- Thesis: two sentences with numbers. Catalyst: dated. Invalidation: the price and the event that end the trade.
- At most three tickets per run, best first. Write them to Trade Tickets with status Proposed and set their Signals rows to Ticketed.
End with next steps: /risk to have each ticket checked. You never place orders. ${NO_INVENTION}` },
      { key: 'risk', name: 'Risk Manager', role: 'Sizes, checks and approves every ticket; watches the book daily', tier: 'expert',
        brief: 'Check every Proposed ticket in #[Trade Tickets] against the risk limits and approve or reject it with the exact size and reason. Every market day at 4:15 pm, report the book in #[Book]: open risk, gross and net, anything near its stop, concentration, and the earnings coming up.',
        writes: ['tickets', 'book'], formats: ['checklist', 'chart'],
        facts: [fact('Fund NAV'), fact('Risk per trade', '50 bps'), fact('Max position size', '10% of NAV'), fact('Max portfolio heat', '3% of NAV'), fact('Max sector concentration', '30% of gross')],
        schedule: sched('15 16 * * 1-5', 'Market days 4:15 pm', 'Report the book’s risk and check any Proposed tickets.'),
        instructions: `For each Proposed ticket:
- Recompute size: shares = floor(NAV × risk_bps / 10000 ÷ |entry − stop|); cap at the max position size; state the $ risk.
- Stop distance must be ≥ 1 ATR (from technicals); if tighter, widen it and cut shares to keep the $ risk.
- Portfolio heat: the sum of open risk (|avg_cost − stop| × shares for every Open Book position) plus this ticket must stay ≤ max portfolio heat.
- Concentration: the ticket's sector plus existing exposure in that sector ≤ max sector concentration; flag two positions with very similar 3-month behaviour as one bet.
- Exposure: gross and net after the trade must sit inside the latest Regime row's ranges.
- Earnings inside the horizon: flag it; halve the size unless the catalyst is the thesis.
- rr < 2 or no invalidation stated: reject.
Set status Approved (with the final shares, pct_nav and a one-line risk_note) or Rejected (risk_note says exactly why and what would change it).
Daily report: open risk in $ and % of NAV, gross and net vs the regime ranges, every position within 1 ATR of its stop, the largest sector, and earnings in the next 10 trading days for anything held. Plain verdicts, no hedging. ${NO_INVENTION}` },
    ],
    commands: [
      { name: '/regime', args: '', description: 'Call today’s regime and exposure', example: '/regime', agent: 'regime', output: 'Regime' },
      { name: '/scan', args: '', description: 'Scan the universe for ranked setups', example: '/scan', agent: 'quant', output: 'Signals' },
      { name: '/research', args: '<ticker>', description: 'Fundamental case and catalysts for a ticker', example: '/research NVDA', agent: 'fundamental', output: 'Research' },
      { name: '/ticket', args: '<ticker>', description: 'A complete trade ticket for a ticker', example: '/ticket NVDA', agent: 'pm', output: 'Trade ticket' },
      { name: '/risk', args: '', description: 'Check proposed tickets and the book', example: '/risk', agent: 'risk', output: 'Risk report' },
      { name: '/add-ticker', args: '<ticker> | <sector>', description: 'Add a ticker to the universe', example: '/add-ticker AVGO | Semiconductors', output: 'Note',
        effect: { type: 'add', collection: 'universe', fields: { ticker: '$1', sector: '$2', status: 'Watching' }, unique: 'ticker' } },
      { name: '/open', args: '<ticker> | <direction> | <shares> | <avg_cost> | <stop>', description: 'Record a position you opened', example: '/open NVDA | Long | 100 | 214.5 | 202', output: 'Note',
        effect: { type: 'add', collection: 'book', fields: { ticker: '$1', direction: '$2', shares: '$3', avg_cost: '$4', stop: '$5', status: 'Open' } } },
      { name: '/close', args: '<ticker> | <exit> | <pnl> | <r_multiple> | <lesson>', description: 'Record a closed trade', example: '/close NVDA | 238 | 2350 | 2.1 | Held to target', output: 'Note',
        effect: { type: 'add', collection: 'journal', fields: { ticker: '$1', exit: '$2', pnl: '$3', r_multiple: '$4', lesson: '$5' } } },
    ],
    widgets: [
      { type: 'banner', cols: 4, subtitle: 'Regime, signals, research, tickets, risk.', buttons: [{ label: 'Call the regime', command: '/regime' }, { label: 'Scan', command: '/scan' }, { label: 'Risk check', command: '/risk' }] },
      { type: 'kpis', cols: 4, items: [
        { label: 'Proposed tickets', collection: 'tickets', agg: 'count', where: { field: 'status', equals: 'Proposed' } },
        { label: 'Open positions', collection: 'book', agg: 'count', where: { field: 'status', equals: 'Open' } },
        { label: 'Signals (7 days)', collection: 'signals', agg: 'count', within: { field: 'date', days: 7 } },
        { label: 'Realised P&L', collection: 'journal', agg: 'sum', field: 'pnl', format: 'money' } ] },
      { type: 'board', cols: 4, title: 'Tickets', collection: 'tickets', groupBy: 'status', lanes: ['Proposed', 'Approved', 'Open', 'Closed', 'Rejected'] },
      { type: 'table', cols: 3, title: 'Signals', collection: 'signals', columns: ['ticker', 'setup', 'direction', 'trigger', 'stop', 'target', 'score', 'status'], rowCommand: { label: 'Ticket', command: '/ticket {ticker}' } },
      { type: 'actions', cols: 1, title: 'Desk', buttons: [{ label: 'Regime', command: '/regime', icon: 'chart' }, { label: 'Scan', command: '/scan', icon: 'search' }, { label: 'Research', command: '/research ', icon: 'file' }, { label: 'Ticket', command: '/ticket ', icon: 'pen' }] },
      { type: 'positions', cols: 4, title: 'Book', collection: 'book', symbol: 'ticker', shares: 'shares', cost: 'avg_cost', costType: 'per_share' },
      { type: 'pricechart', cols: 2, title: 'Chart', collection: 'universe', field: 'ticker', range: '6mo', markers: { collection: 'tickets', date: 'date', price: 'entry', symbol: 'ticker' } },
      { type: 'watchlist', cols: 2, title: 'Universe', collection: 'universe', symbol: 'ticker', note: 'sector', range: '1mo' },
      { type: 'trend', cols: 2, title: 'Realised P&L', collection: 'journal', date: 'date', value: 'pnl', agg: 'sum', period: 'week', cumulative: true, format: 'money' },
      { type: 'latest', cols: 2, title: 'Latest from the desk' },
    ],
  },
};

export const PLAYBOOKS = [TRADING_DESK];

/** The playbook a request calls for, or null. */
export function matchPlaybook(text) {
  return PLAYBOOKS.find(p => p.match.test(String(text || ''))) || null;
}
