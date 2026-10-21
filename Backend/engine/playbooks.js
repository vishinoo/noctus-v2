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
        // The morning pipeline: regime → scan → tickets → risk, by itself, before the open.
        then: [{ agent: 'quant', when: 'always', request: 'Scan the whole universe against today’s regime' }],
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
        brief: 'Right after the morning regime call (and whenever I ask), scan every ticker in #[Universe] against the setup rules using the computed technicals, and add the best five as ranked signals with exact trigger, stop and target to #[Signals].',
        writes: ['signals'], formats: ['chart'],
        then: [{ agent: 'pm', when: 'rows', request: 'Write complete tickets for the top three New signals' }],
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
        then: [{ agent: 'risk', when: 'rows', request: 'Check every Proposed ticket and approve or reject it' }],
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

// ═══════════════════════════════════════════════════════════ OUTREACH ENGINE

const CONTACT_STATUS = ['To contact', 'Drafted', 'Emailed', 'Followed up', 'Replied', 'Meeting booked', 'Not interested'];

const OUTREACH = {
  id: 'outreach-engine',
  label: 'Outreach engine',
  // Land a job or internship, network, find clients, investors, sponsors or partners: one engine.
  match: /\b(internship|job (hunt|search)|land (a|an|my) (job|role|internship|offer)|networking|cold (email|outreach)|outreach|prospect(ing|s)?|lead gen|find (clients|customers|investors|sponsors|partners|leads)|investor outreach|fundrais|sales pipeline|book (more )?(meetings|calls|demos))\b/i,
  tailor: `{"name": "<2-4 words>", "tagline": "<≤ 14 words>",
 "audience": "<who they're reaching, specifically: e.g. analysts and associates at Canadian investment banks; heads of growth at Series A fintechs>",
 "ask": "<what they want from them: a 15-minute coffee chat, a referral, a demo, a sponsorship>",
 "profile": "<what makes an organisation a good target: size, location, sector, signals>",
 "weekly": <how many new people to reach each week, a realistic number, default 25>,
 "goal": {"title": "<their outcome in ≤ 8 words, e.g. Land a summer 2027 IB internship>", "measure": "<the target in numbers>"}}`,
  defaultGoal: { title: 'Turn outreach into meetings', measure: '10 meetings from 100 personalised emails' },
  mission: {
    metrics: [
      { key: 'emails_sent', label: 'Emails sent', target: 100, unit: 'emails', direction: 'up', how: 'rows in Contacts whose status is Emailed, Followed up, Replied or Meeting booked' },
      { key: 'reply_rate', label: 'Reply rate', target: 20, unit: '%', direction: 'up', how: '% of contacted rows in Contacts with status Replied or Meeting booked' },
      { key: 'meetings', label: 'Meetings booked', target: 10, unit: 'meetings', direction: 'up', how: 'rows in Contacts with status Meeting booked' },
    ],
    milestones: [
      { id: 'm1', title: 'First 25 targets with contacts', by: null, done_when: '25 Targets and 25+ Contacts with a hook', stage: 'research' },
      { id: 'm2', title: 'First wave of 25 emails sent', by: null, done_when: '25 Contacts Emailed', stage: 'execute' },
      { id: 'm3', title: 'First five replies', by: null, done_when: '5 Contacts Replied or Meeting booked', stage: 'execute' },
      { id: 'm4', title: 'First three meetings', by: null, done_when: '3 Contacts Meeting booked', stage: 'execute' },
      { id: 'm5', title: 'The outcome', by: null, done_when: 'The goal is reached (an offer, a deal, a commitment) in Outcomes', stage: 'monitor' },
    ],
    constraints: [],
    risks: [
      { risk: 'Generic emails get ignored', counter: 'Every email opens with a specific, sourced hook about the person' },
      { risk: 'Guessed emails bounce', counter: 'Emails are found and cited; pattern guesses are labelled and checked' },
      { risk: 'Silence after one email', counter: 'Follow-ups go out by themselves after 4 days, adding something new' },
    ],
    resources: { have: [], need: [] }, jobs: [], lists: [], inputs: [],
  },
  spec: {
    collections: {
      targets: { label: 'Targets', fields: ['organisation', 'segment', 'why_fit', 'priority', 'source', 'status'],
        options: { priority: ['High', 'Medium', 'Low'], status: ['New', 'Contacts found', 'Done', 'Skip'] } },
      contacts: { label: 'Contacts', fields: ['name', 'organisation', 'role', 'email', 'email_source', 'linkedin', 'hook', 'status', 'last_contacted', 'wave'],
        types: { email: 'text', linkedin: 'url', last_contacted: 'date', status: 'status' },
        options: { status: CONTACT_STATUS }, refs: { organisation: 'targets' } },
      outcomes: { label: 'Outcomes', fields: ['name', 'organisation', 'date', 'type', 'notes'],
        types: { date: 'date' }, options: { type: ['Reply', 'Call', 'Meeting', 'Interview', 'Offer', 'Deal', 'Referral'] }, refs: { organisation: 'targets' } },
    },
    uploads: [
      { key: 'resume', label: 'Your resume or bio', exts: ['pdf', 'docx', 'txt', 'md'], description: 'Who you are: every email is written from it' },
      { key: 'leads', label: 'Lead lists', exts: ['csv', 'xlsx'], description: 'Contacts you already have', importTo: 'contacts' },
    ],
    agents: [
      { key: 'targets', name: 'Target Finder', role: 'Finds the organisations worth reaching this week, with reasons', tier: 'expert',
        brief: 'Every Monday at 7:00, find this week\'s new targets that fit the profile, with a source for each, and add them to #[Targets]. Then the Contact Finder takes over.',
        tools: ['Web search'], writes: ['targets'],
        schedule: sched('0 7 * * 1', 'Mondays 7:00 am', 'Find this week’s new targets.'),
        then: [{ agent: 'contacts', when: 'rows', request: 'Find the right people at every New target' }],
        instructions: `Find new organisations that fit the profile and audience, as many as the weekly volume calls for divided by 2 (each yields about two contacts). For each: why it fits right now (a hiring post, a funding round, a launch, an office opening, a fit with the user's background in aboutUser), its segment, a priority (High when the signal is fresh and specific), and the source URL. Skip anything already in Targets. Search properly: several queries per segment (recent news, careers pages, rankings, directories). Add them as Targets rows with status New. Never invent an organisation or a reason; every row has a source.` },
      { key: 'contacts', name: 'Contact Finder', role: 'Finds the right people at each target, with a sourced hook', tier: 'expert',
        brief: 'For every New target in #[Targets], find one to three people who can say yes to the ask, their public email (with where it was found), their LinkedIn and one specific hook about them, and add them to #[Contacts]. Then the Outreach Writer drafts to each.',
        tools: ['Web search'], writes: ['contacts', 'targets'],
        then: [{ agent: 'writer', when: 'rows', request: 'Write a personal email for every contact still To contact' }],
        instructions: `For each New target: find 1-3 people whose role matches the ask (the ones who can grant a coffee chat, a referral, a demo: e.g. analysts and associates for IB networking, a head of growth for a SaaS pitch), not generic inboxes unless nothing else exists. For each person: name, role, email with email_source (the page it appears on), or, if only the company's pattern is known, the address written as "likely: first.last@firm.com" with the pattern's source in email_source; LinkedIn URL; and a hook: one specific, recent, sourced thing (a deal they worked on, a post, a talk, a shared school or hometown with the user from aboutUser). Prefer people the user has something in common with (same school or hometown as in aboutUser; search site:linkedin.com/in with the school and the organisation), then the level the ask fits (for a student: analysts and associates, recent hires, campus recruiters; not division heads). Every person must appear in the web research with a URL: put that URL in email_source when no email was found, and the hook's source URL in brackets at its end. Add each as a Contacts row with status To contact and the target as organisation; set the target's status to Contacts found. If the research found nobody at the right level for a target, say so for that target and add no one. Never invent a person, an email or a hook.` },
      { key: 'writer', name: 'Outreach Writer', role: 'Writes one personal email to every contact, ready to send', tier: 'expert', formats: ['email'],
        brief: 'For every contact To contact in #[Contacts], write one personal email from me, ready to send, using their hook and my background. When I send one, mark it Emailed with today\'s date.',
        writes: ['contacts'],
        instructions: `One email per contact, from the user (aboutUser), to that contact's email. Under 120 words. Subject: plain, specific, under 7 words, no clickbait. Open with their hook in one line (specific, never flattery). One line on who the user is, from aboutUser only. One clear, small ask (the ask in the mandate, with a specific time window). Sign off with the user's name. No attachments mentioned unless asked. Write it so it could only have been sent to this person. Each email's updates set that contact's status to Emailed and last_contacted to today when it's sent. Set each drafted contact's status to Drafted in the data block so it isn't written twice. If a contact's email is a "likely:" guess, say so in one line above the email.` },
      { key: 'chaser', name: 'Follow-up Chaser', role: 'Follows up by itself on every email that went quiet', tier: 'fast', formats: ['email'],
        brief: 'Every weekday at 9:00, write a follow-up to everyone in #[Contacts] I emailed 4 or more days ago who hasn\'t replied: 2-4 lines that add something new. When sent, mark them Followed up.',
        writes: ['contacts'],
        schedule: sched('0 9 * * 1-5', 'Weekdays 9:00 am', 'Follow up on emails that went quiet.'),
        instructions: `For each contact Emailed 4+ days ago with no reply: a reply-style follow-up in the same thread, 2-4 lines, adding one new thing (a relevant news item about their firm, a short insight, a more specific ask), never "just bumping this". One follow-up per contact; after Followed up, stop. Updates set status Followed up and last_contacted to today when sent.` },
      { key: 'strategist', name: 'Pipeline Strategist', role: 'Reviews what converts each week and retunes the targeting', tier: 'expert',
        brief: 'Every Friday at 4:00, review the funnel in #[Targets], #[Contacts] and #[Outcomes]: what got replies and what didn\'t, by segment and by hook, and say exactly what to change in targeting and messaging next week.',
        schedule: sched('0 16 * * 5', 'Fridays 4:00 pm', 'Review the week’s funnel and retune.'),
        formats: ['chart', 'checklist', 'steps'],
        instructions: `Funnel: targets found → contacts found → emailed → followed up → replied → meetings → outcomes, this week and to date, with conversion rates. Reply rate by segment, by role and by hook type (what kind of opener worked). The two changes that would most raise meetings next week (a segment to double down on or drop, a hook style, the ask, the send time), and the next steps to apply them. Numbers only from the lists.` },
    ],
    commands: [
      { name: '/find-targets', args: '', description: 'Find this week’s targets, then their people', example: '/find-targets', agent: 'targets', output: 'Targets' },
      { name: '/find-contacts', args: '<organisation>', description: 'Find the right people at a target', example: '/find-contacts RBC Capital Markets', agent: 'contacts', output: 'Contacts' },
      { name: '/write', args: '<name>', description: 'Personal emails to everyone To contact (or one person)', example: '/write', agent: 'writer', output: 'Emails',
        each: { collection: 'contacts', unless: { status: ['Drafted', 'Emailed', 'Followed up', 'Replied', 'Meeting booked', 'Not interested'] } } },
      { name: '/follow-ups', args: '', description: 'Follow-ups to everyone who went quiet', example: '/follow-ups', agent: 'chaser', output: 'Follow-ups',
        each: { collection: 'contacts', match: { status: 'Emailed' }, due: { field: 'last_contacted', days: 4 } } },
      { name: '/review', args: '', description: 'What converts, and what to change', example: '/review', agent: 'strategist', output: 'Review' },
      { name: '/add-target', args: '<organisation> | <segment>', description: 'Add a target', example: '/add-target Wealthsimple | Fintech', output: 'Note',
        effect: { type: 'add', collection: 'targets', fields: { organisation: '$1', segment: '$2', status: 'New' }, unique: 'organisation' } },
      { name: '/outcome', args: '<name> | <organisation> | <type> | <notes>', description: 'Log a reply, call, meeting or offer', example: '/outcome Jane Doe | RBC | Meeting | Coffee chat booked Tue', output: 'Note',
        effect: { type: 'add', collection: 'outcomes', fields: { name: '$1', organisation: '$2', type: '$3', notes: '$4' } } },
    ],
    widgets: [
      { type: 'banner', cols: 4, subtitle: 'Targets, people, emails, follow-ups.', buttons: [{ label: 'Find targets', command: '/find-targets' }, { label: 'Write emails', command: '/write' }, { label: 'Follow-ups', command: '/follow-ups' }] },
      { type: 'kpis', cols: 4, items: [
        { label: 'Targets', collection: 'targets', agg: 'count' },
        { label: 'People found', collection: 'contacts', agg: 'count' },
        { label: 'Ready to send', collection: 'contacts', agg: 'count', where: { field: 'status', equals: 'Drafted' } },
        { label: 'Outcomes', collection: 'outcomes', agg: 'count' } ] },
      { type: 'board', cols: 4, title: 'Pipeline', collection: 'contacts', groupBy: 'status', lanes: ['To contact', 'Drafted', 'Emailed', 'Followed up', 'Replied', 'Meeting booked'] },
      { type: 'table', cols: 3, title: 'Targets', collection: 'targets', columns: ['organisation', 'segment', 'why_fit', 'priority', 'status'], rowCommand: { label: 'People', command: '/find-contacts {organisation}' } },
      { type: 'actions', cols: 1, title: 'Engine', buttons: [{ label: 'Find targets', command: '/find-targets', icon: 'search' }, { label: 'Write emails', command: '/write', icon: 'mail' }, { label: 'Follow-ups', command: '/follow-ups', icon: 'refresh' }, { label: 'Review', command: '/review', icon: 'chart' }] },
      { type: 'trend', cols: 2, title: 'Emails sent per week', collection: 'contacts', date: 'last_contacted', agg: 'count', period: 'week' },
      { type: 'latest', cols: 2, title: 'Latest from the engine' },
    ],
  },
};

export const PLAYBOOKS = [TRADING_DESK, OUTREACH];

/** The playbook a request calls for, or null. */
export function matchPlaybook(text) {
  return PLAYBOOKS.find(p => p.match.test(String(text || ''))) || null;
}
