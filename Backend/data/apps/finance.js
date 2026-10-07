/**
 * Finance templates on Explore, built on the finance widgets (positions,
 * watchlist, price chart, statement, trend: see ./dashboard.js) so the
 * numbers are live and the shape of the money is obvious at a glance.
 *
 *   portfolio   holdings valued at live prices, a trading journal, a watchlist
 *               of setups, and agents that research, size and review trades
 *   bizfin      a monthly P&L, cash and runway, spending by category, and a
 *               CFO that closes the month and forecasts
 *
 * Same rules as ./productivity.js: options on every fixed field, a brief and
 * facts per agent, schedules start off, watches on real data start on.
 * Sample rows sit around September / October 2026 and are flagged as samples.
 */

const sched = (cron, label, task) => ({ type: 'schedule', cron, label, task, on: false });
const watch = (when, task) => ({ type: 'data', when, task, on: true });
const fact = (label, value = '') => ({ label, value });

export const FINANCE_APPS = [

// ═══════════════════════════════════════════════════════════ PORTFOLIO
{
  id: 'portfolio', name: 'Portfolio & Trading Journal', by: 'noctus', builtin: true,
  icon: 'trend', tint: '#0f766e', category: 'Finance', layout: 'generic',
  tagline: 'Your holdings at live prices, every trade journaled, and agents that research, size and review them.',
  stats: { adds: 0, likes: 0, runs: 0 },
  integrations: ['web', 'edgar', 'gmail'],
  readme: `## The problem
Positions in one app, notes in another, and no honest record of which trades worked and why. Most people never find out what their edge is, because nothing measures it.

## What it does
Portfolio & Trading Journal keeps your holdings valued at live prices (P&L, today's move, allocation), journals every trade, and tracks the setups you're watching with their trigger prices. Agents research a ticker before you buy, size the position to your risk rule, warn you the moment a holding breaks its stop, and review your trades each week: win rate, average R, and the mistakes that keep costing you.

## How it works
1. **Add your holdings** (ticker, shares, average cost) or upload a brokerage export. Prices fill in live.
2. **\`/analyze <ticker>\`** researches a setup: the thesis, levels, catalysts and risks, from filings and the news.
3. **\`/size <ticker> | <entry> | <stop>\`** sizes the trade to your risk per trade.
4. **Log trades** as you make them; the price chart marks them.
5. **Every Friday** the Journal Coach reviews the week: what worked, what didn't, one rule to keep.

## Built for
Self-directed investors and swing traders who want their decisions measured, not just their balance.`,
  uploads: [
    { key: 'brokerage', label: 'Brokerage export', exts: ['csv', 'xlsx'], to: 'Holdings', importTo: 'holdings' },
    { key: 'fills', label: 'Trade confirmations', exts: ['csv', 'xlsx'], to: 'Trades', importTo: 'trades' },
    { key: 'research', label: 'Research notes & filings', exts: ['pdf', 'docx', 'txt', 'md'], to: 'Knowledge' },
  ],
  collections: {
    holdings: { label: 'Holdings', fields: ['ticker', 'name', 'shares', 'avg_cost', 'price', 'stop', 'target', 'thesis', 'status'],
      types: { shares: 'number', avg_cost: 'money', price: 'money', stop: 'money', target: 'money', status: 'status' },
      options: { status: ['Holding', 'Trimming', 'Exit planned', 'Stopped out'] } },
    trades: { label: 'Trades', fields: ['date', 'ticker', 'side', 'shares', 'price', 'pnl', 'r_multiple', 'setup', 'notes'],
      types: { date: 'date', shares: 'number', price: 'money', pnl: 'money', r_multiple: 'number' },
      options: { side: ['Buy', 'Sell'], setup: ['Breakout', 'Pullback', 'Earnings', 'Trend', 'Mean reversion', 'Other'] }, refs: { ticker: 'holdings' } },
    watchlist: { label: 'Watchlist', fields: ['ticker', 'setup', 'trigger_price', 'stop', 'catalyst', 'status'],
      types: { trigger_price: 'money', stop: 'money', status: 'status' },
      options: { setup: ['Breakout', 'Pullback', 'Earnings', 'Trend', 'Mean reversion', 'Other'], status: ['Watching', 'Triggered', 'Passed'] } },
  },
  sample: {
    holdings: [
      { ticker: 'MSFT', name: 'Microsoft', shares: 12, avg_cost: 402.5, price: '', stop: 380, target: 470, thesis: 'Azure growth reaccelerating; AI attach on Office', status: 'Holding' },
      { ticker: 'NVDA', name: 'NVIDIA', shares: 30, avg_cost: 118.2, price: '', stop: 105, target: 160, thesis: 'Data-centre demand through next year', status: 'Holding' },
      { ticker: 'COST', name: 'Costco', shares: 5, avg_cost: 865, price: '', stop: 820, target: 980, thesis: 'Membership fee raise flows through', status: 'Holding' },
    ],
    trades: [
      { date: '2026-09-08', ticker: 'NVDA', side: 'Buy', shares: 30, price: 118.2, pnl: '', r_multiple: '', setup: 'Pullback', notes: 'Bought the retest of the 50-day' },
      { date: '2026-09-15', ticker: 'AMD', side: 'Sell', shares: 20, price: 162.4, pnl: 288, r_multiple: 1.6, setup: 'Breakout', notes: 'Took profit into resistance' },
      { date: '2026-09-24', ticker: 'SHOP', side: 'Sell', shares: 15, price: 141.0, pnl: -126, r_multiple: -1, setup: 'Earnings', notes: 'Held through earnings against my rule' },
    ],
    watchlist: [
      { ticker: 'AMZN', setup: 'Breakout', trigger_price: 205, stop: 194, catalyst: 'Q3 earnings Oct 29', status: 'Watching' },
      { ticker: 'AVGO', setup: 'Pullback', trigger_price: 168, stop: 158, catalyst: 'AI networking orders', status: 'Watching' },
    ],
  },
  commands: [
    { name: '/analyze', args: '<ticker>', description: 'Research a setup: thesis, levels, catalysts and risks', example: '/analyze AMZN', agent: 'analyst', output: 'Setup analysis' },
    { name: '/size', args: '<ticker> | <entry> | <stop>', description: 'Size a trade to your risk rule', example: '/size AMZN | 205 | 194', agent: 'risk', output: 'Position size' },
    { name: '/review', args: '', description: 'Review your trades: win rate, average R, mistakes', example: '/review', agent: 'coach', output: 'Trade review' },
    { name: '/risk', args: '', description: 'Check every holding against its stop and your limits', example: '/risk', agent: 'risk', output: 'Risk check' },
    { name: '/trade', args: '<date> | <ticker> | <side> | <shares> | <price> | <setup>', description: 'Log a trade', example: '/trade 2026-10-06 | AMZN | Buy | 10 | 205.2 | Breakout', output: 'Note',
      effect: { type: 'add', collection: 'trades', fields: { date: '$1', ticker: '$2', side: '$3', shares: '$4', price: '$5', setup: '$6' } } },
    { name: '/hold', args: '<ticker> | <shares> | <avg_cost> | <stop>', description: 'Add a holding', example: '/hold AMZN | 10 | 205.2 | 194', output: 'Note',
      effect: { type: 'add', collection: 'holdings', fields: { ticker: '$1', shares: '$2', avg_cost: '$3', stop: '$4', status: 'Holding' }, unique: 'ticker' } },
    { name: '/watch', args: '<ticker> | <setup> | <trigger_price> | <stop>', description: 'Watch a setup', example: '/watch AVGO | Pullback | 168 | 158', output: 'Note',
      effect: { type: 'add', collection: 'watchlist', fields: { ticker: '$1', setup: '$2', trigger_price: '$3', stop: '$4', status: 'Watching' }, unique: 'ticker' } },
  ],
  agents: [
    { key: 'analyst', name: 'Setup Analyst', role: 'Researches a ticker before you trade it: thesis, levels, catalysts, risks', model: 'auto',
      brief: 'When I ask about a ticker, research it from filings, earnings and the news, and give me the setup: the thesis in two lines, the price levels that matter, upcoming catalysts and what would prove it wrong. Add it to #[Watchlist] with its trigger and stop.',
      tools: ['Web search'], writes: ['watchlist'], formats: ['chart', 'checklist'],
      instructions: 'Research the ticker: latest quarter (revenue and EPS against expectations, guidance), the last month of material news, upcoming catalysts with dates, and where it trades against its 50- and 200-day averages and recent highs and lows. Write: the thesis in two lines; the bull and bear case in three bullets each; the levels (entry trigger, stop below the level that invalidates the thesis, first target); the catalysts with dates; and the one thing that would prove it wrong. Cite sources for every number and never invent a figure. Add or update the ticker in the watchlist with setup, trigger_price, stop, catalyst and status Watching.' },
    { key: 'risk', name: 'Risk Manager', role: 'Sizes trades to your risk rule and warns you when a holding breaks its stop', model: 'auto',
      brief: 'Size every trade I ask about so I never lose more than @[Risk per trade] of @[Account size] if the stop hits. Each market day at 4:30 pm, and whenever a holding\'s price drops to its stop, check every holding in #[Holdings] against its stop and my limits and tell me exactly what to do.',
      automations: [sched('30 16 * * 1-5', 'Market days 4:30 pm', 'Check every holding against its stop, the position limits and today\'s moves.'),
        watch({ collection: 'holdings', field: 'price', op: '<=', otherField: 'stop' }, 'A holding hit its stop: say which, the loss if sold now, and the exit plan.')],
      tools: ['Web search'], writes: ['holdings'], facts: [fact('Account size'), fact('Risk per trade', '1%'), fact('Max position size', '20% of the account')],
      after: 'Marks a holding Exit planned when it breaks its stop',
      instructions: '/size: shares = (account size × risk per trade) ÷ (entry − stop), rounded down, capped so the position stays under the max position size; show the dollar risk, the position value and its share of the account, and the R:R to the target if one is known. Refuse to size a trade with no stop. /risk and the daily check: for each holding, the distance to its stop in % and in R, holdings at or below their stop first (set status Exit planned), any position above the max size, and the total open risk if every stop hit. Plain verdicts, no hedging.' },
    { key: 'coach', name: 'Journal Coach', role: 'Reviews your trades each week: win rate, average R, and the mistakes that cost you', model: 'auto',
      brief: 'Every Friday at 5 pm, review #[Trades]: win rate, average R, best and worst setups, and the mistakes in my notes that keep costing me. End with one rule to keep next week.',
      automations: [sched('0 17 * * 5', 'Fridays 5:00 pm', 'Review this week\'s trades against the last month.')],
      tools: ['Uploads'], formats: ['chart', 'checklist'],
      instructions: 'From the trades list: count closed trades, win rate, average R (r_multiple) and total P&L, this week and over the last 30 days; break them down by setup (which setups make money, which lose it). Read the notes for behaviour: held through earnings, moved a stop, chased, sized too big, and tie each to its cost. End with one specific rule for next week and the setup to focus on. If a trade has no r_multiple or P&L, say it can\'t be scored and ask for it.' },
  ],
  dashboard: [
    { id: 'w1', type: 'banner', cols: 4, subtitle: 'Live holdings, a real journal, and agents that keep you honest.', buttons: [{ label: 'Analyze a ticker', command: '/analyze ' }, { label: 'Size a trade', command: '/size ' }, { label: 'Review my trades', command: '/review' }] },
    { id: 'w2', type: 'kpis', cols: 4, items: [
      { label: 'Trades (30 days)', collection: 'trades', agg: 'count', within: { field: 'date', days: 30 } },
      { label: 'Avg R', collection: 'trades', agg: 'avg', field: 'r_multiple', format: 'number' },
      { label: 'Realised P&L', collection: 'trades', agg: 'sum', field: 'pnl', format: 'money' },
      { label: 'Setups watched', collection: 'watchlist', agg: 'count', where: { field: 'status', equals: 'Watching' } } ] },
    { id: 'w3', type: 'positions', cols: 4, title: 'Portfolio', collection: 'holdings', symbol: 'ticker', shares: 'shares', cost: 'avg_cost', costType: 'per_share' },
    { id: 'w4', type: 'pricechart', cols: 2, title: 'Price', collection: 'holdings', field: 'ticker', range: '6mo', markers: { collection: 'trades', date: 'date', price: 'price', symbol: 'ticker' } },
    { id: 'w5', type: 'watchlist', cols: 2, title: 'Watchlist', collection: 'watchlist', symbol: 'ticker', note: 'setup', range: '1mo' },
    { id: 'w6', type: 'table', cols: 3, title: 'Trade journal', collection: 'trades', columns: ['date', 'ticker', 'side', 'shares', 'price', 'pnl', 'r_multiple', 'setup', 'notes'], editable: true },
    { id: 'w7', type: 'actions', cols: 1, title: 'Do it now', buttons: [
      { label: 'Log a trade', command: '/trade ', icon: 'pen' }, { label: 'Risk check', command: '/risk', icon: 'filter' },
      { label: 'Add holding', command: '/hold ', icon: 'list' }, { label: 'Watch a setup', command: '/watch ', icon: 'search' } ] },
    { id: 'w8', type: 'trend', cols: 2, title: 'Realised P&L', collection: 'trades', date: 'date', value: 'pnl', agg: 'sum', period: 'week', cumulative: true, format: 'money' },
    { id: 'w9', type: 'latest', cols: 2, title: 'Latest from your agents' },
  ],
},

// ═══════════════════════════════════════════════════════════ BUSINESS FINANCES
{
  id: 'bizfin', name: 'Business Finances', by: 'noctus', builtin: true,
  icon: 'wallet', tint: '#7c3aed', category: 'Business', layout: 'generic',
  tagline: 'Your P&L, cash and runway in one place, with a CFO that closes the month and forecasts the next six.',
  stats: { adds: 0, likes: 0, runs: 0 },
  integrations: ['gmail', 'gsheets'],
  readme: `## The problem
Small businesses run on a bank balance and a feeling. The P&L gets done at tax time, nobody knows the runway, and the expense that doubled in March is found in December.

## What it does
Business Finances keeps a monthly P&L (revenue, cost of sales, every expense line), your cash and runway, and every transaction by category. A CFO agent closes each month (what changed and why), forecasts the next six months, and answers "can we afford this?" by its effect on runway. A spending watcher flags expenses that jump.

## How it works
1. **Enter each month** (or upload your bookkeeping export): revenue, costs, cash at month end.
2. **Upload bank statements** and transactions land by category.
3. **\`/close <month>\`** writes the month's report; **\`/forecast\`** projects six months; **\`/afford <thing> | <cost>\`** tells you what it does to runway.

## Built for
Founders and owners of small businesses doing their own books, and anyone who wants to know their runway without opening a spreadsheet.`,
  uploads: [
    { key: 'books', label: 'Bookkeeping export (monthly P&L)', exts: ['csv', 'xlsx'], to: 'Monthly P&L', importTo: 'months' },
    { key: 'statements', label: 'Bank & card statements', exts: ['csv', 'xlsx', 'pdf'], to: 'Transactions', importTo: 'transactions' },
  ],
  collections: {
    months: { label: 'Monthly P&L', fields: ['month', 'revenue', 'cost_of_sales', 'payroll', 'marketing', 'software', 'rent', 'other', 'cash_end'],
      types: { revenue: 'money', cost_of_sales: 'money', payroll: 'money', marketing: 'money', software: 'money', rent: 'money', other: 'money', cash_end: 'money' } },
    transactions: { label: 'Transactions', fields: ['date', 'description', 'category', 'amount', 'type'],
      types: { date: 'date', amount: 'money' },
      options: { category: ['Sales', 'Cost of sales', 'Payroll', 'Marketing', 'Software', 'Rent', 'Travel', 'Professional fees', 'Other'], type: ['Income', 'Expense'] } },
  },
  sample: {
    months: [
      { month: '2026-05', revenue: 18400, cost_of_sales: 5520, payroll: 7200, marketing: 1400, software: 620, rent: 1800, other: 540, cash_end: 61200 },
      { month: '2026-06', revenue: 19950, cost_of_sales: 5985, payroll: 7200, marketing: 1650, software: 640, rent: 1800, other: 610, cash_end: 63750 },
      { month: '2026-07', revenue: 17800, cost_of_sales: 5340, payroll: 8400, marketing: 2100, software: 660, rent: 1800, other: 480, cash_end: 60770 },
      { month: '2026-08', revenue: 21300, cost_of_sales: 6390, payroll: 8400, marketing: 2300, software: 1180, rent: 1800, other: 520, cash_end: 61480 },
      { month: '2026-09', revenue: 22650, cost_of_sales: 6795, payroll: 8400, marketing: 2450, software: 1210, rent: 1800, other: 590, cash_end: 62895 },
    ],
    transactions: [
      { date: '2026-09-03', description: 'Packaging supplier', category: 'Cost of sales', amount: 2140, type: 'Expense' },
      { date: '2026-09-05', description: 'Google Ads', category: 'Marketing', amount: 1180, type: 'Expense' },
      { date: '2026-09-12', description: 'Figma + Notion + Slack', category: 'Software', amount: 610, type: 'Expense' },
      { date: '2026-09-28', description: 'Payroll', category: 'Payroll', amount: 8400, type: 'Expense' },
    ],
  },
  commands: [
    { name: '/close', args: '<month>', description: 'Close the month: what changed, why, and what to do', example: '/close 2026-09', agent: 'cfo', output: 'Month close' },
    { name: '/forecast', args: '', description: 'Project the next six months and the runway', example: '/forecast', agent: 'cfo', output: 'Forecast' },
    { name: '/afford', args: '<what> | <monthly or one-off cost>', description: 'What a cost does to profit and runway', example: '/afford a second hire | 5500/month', agent: 'cfo', output: 'Affordability' },
    { name: '/spend', args: '', description: 'Where the money goes, and what jumped', example: '/spend', agent: 'watcher', output: 'Spending' },
    { name: '/month', args: '<month> | <revenue> | <cost_of_sales> | <payroll> | <marketing> | <software> | <rent> | <other> | <cash_end>', description: 'Enter a month', example: '/month 2026-10 | 23100 | 6930 | 8400 | 2400 | 1210 | 1800 | 560 | 64400', output: 'Note',
      effect: { type: 'add', collection: 'months', fields: { month: '$1', revenue: '$2', cost_of_sales: '$3', payroll: '$4', marketing: '$5', software: '$6', rent: '$7', other: '$8', cash_end: '$9' }, unique: 'month' } },
    { name: '/spent', args: '<date> | <description> | <category> | <amount>', description: 'Log an expense', example: '/spent 2026-10-03 | Meta ads | Marketing | 450', output: 'Note',
      effect: { type: 'add', collection: 'transactions', fields: { date: '$1', description: '$2', category: '$3', amount: '$4', type: 'Expense' } } },
  ],
  agents: [
    { key: 'cfo', name: 'CFO', role: 'Closes each month, forecasts six months ahead, and answers whether you can afford it', model: 'auto',
      brief: 'On the 3rd of each month, close last month from #[Monthly P&L]: revenue, margins, every expense line against the month before and the 3-month average, cash and runway, and what to do about anything that moved. When I ask, forecast six months and tell me what a new cost does to runway.',
      automations: [sched('0 9 3 * *', '3rd of the month, 9:00 am', 'Close last month and update the forecast.')],
      tools: ['Uploads'], formats: ['chart', 'checklist'], facts: [fact('Minimum cash to keep'), fact('Revenue goal this year')],
      instructions: 'Month close: revenue and its change (vs last month and the 3-month average), gross margin = (revenue − cost_of_sales) ÷ revenue, each expense line with its change, net income, cash at month end and runway in months = cash_end ÷ average monthly net burn over the last 3 months (say "profitable, no burn" when net income is positive). Explain the two biggest changes in plain words and give up to three actions. Forecast: six months of revenue from the last 3-6 months\' trend (state the growth rate you used), costs held at the 3-month average unless told otherwise, cash month by month, and the month cash would fall below the minimum. Afford: the cost added to the forecast, its effect on monthly net income and runway, and a straight yes / not yet / no with the reason. Every number comes from the data; say so when a month is missing.' },
    { key: 'watcher', name: 'Spending Watcher', role: 'Flags expenses that jump and shows where the money goes', model: 'auto',
      brief: 'Whenever a transaction over $1,000 lands in #[Transactions], and when I ask, show spending by category this month against the last three and flag any line that jumped more than 25%.',
      automations: [watch({ collection: 'transactions', field: 'amount', op: '>=', value: 1000 }, 'A large transaction landed: is it expected, and what does it do to this month?')],
      tools: ['Uploads'], formats: ['chart'],
      instructions: 'Group expenses by category for this month and the three before; show a table and a chart; flag every category up more than 25% or new this month, naming the transactions that drove it. For a single large transaction, say whether it\'s in line with that category\'s history and what it does to this month\'s net income. Suggest a cut only when a line is clearly out of line, with the yearly saving.' },
  ],
  dashboard: [
    { id: 'w1', type: 'banner', cols: 4, subtitle: 'Know your numbers every month, and your runway every day.', buttons: [{ label: 'Close the month', command: '/close ' }, { label: 'Forecast', command: '/forecast' }, { label: 'Can we afford it?', command: '/afford ' }] },
    { id: 'w2', type: 'kpis', cols: 4, items: [
      { label: 'Revenue (latest month)', collection: 'months', agg: 'latest', field: 'revenue', format: 'money' },
      { label: 'Cash', collection: 'months', agg: 'latest', field: 'cash_end', format: 'money' },
      { label: 'Payroll (latest)', collection: 'months', agg: 'latest', field: 'payroll', format: 'money' },
      { label: 'Expenses logged', collection: 'transactions', agg: 'count' } ] },
    { id: 'w3', type: 'statement', cols: 4, title: 'Profit & loss', collection: 'months', period: 'month',
      items: ['revenue', 'cost_of_sales', 'payroll', 'marketing', 'software', 'rent', 'other'],
      totals: [{ label: 'Gross profit', plus: ['revenue'], minus: ['cost_of_sales'] }, { label: 'Net income', plus: ['revenue'], minus: ['cost_of_sales', 'payroll', 'marketing', 'software', 'rent', 'other'] }], periods: 6 },
    { id: 'w4', type: 'trend', cols: 2, title: 'Revenue by month', collection: 'months', date: 'month', value: 'revenue', agg: 'sum', period: 'month', format: 'money' },
    { id: 'w5', type: 'trend', cols: 2, title: 'Cash at month end', collection: 'months', date: 'month', value: 'cash_end', agg: 'last', period: 'month', format: 'money' },
    { id: 'w6', type: 'donut', cols: 1, title: 'Spend by category', collection: 'transactions', groupBy: 'category', value: 'amount' },   // transactions are expenses (income lives in the monthly P&L)
    { id: 'w7', type: 'table', cols: 3, title: 'Transactions', collection: 'transactions', columns: ['date', 'description', 'category', 'amount', 'type'], editable: true },
    { id: 'w8', type: 'latest', cols: 4, title: 'Latest from your CFO' },
  ],
},
];
