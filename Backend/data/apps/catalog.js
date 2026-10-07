/**
 * The built-in app catalogue — Noctus 2's core unit.
 *
 * An app is what a user builds, adds from Explore, or publishes. It is not a
 * single workflow: it bundles
 *
 *   agents       each one a real workflow (built by ./workflows.js from its
 *                spec, editable in the node editor once the app is added)
 *   commands     the app's command set — "/quiz FIN 312" — each routed to an
 *                agent, and optionally carrying an `effect` that changes the
 *                app's own data (adding a course, a ticker, a deal)
 *   uploads      the kinds of file the app understands, and where each lands
 *   collections  the app's live data (courses, watchlist, pipeline…) — the
 *                schema here, the values on each installed instance
 *   layout       which UI the frontend draws for it
 *
 * `sample` is starter data so a freshly added app shows what it will look
 * like. Instances created from it are flagged `sampleData: true`, and the UI
 * says so and offers to clear it — sample rows are never presented as the
 * user's own.
 *
 * Integrations name keys from ./integrations.js, which maps them onto the
 * existing credential bindings (email/calendar/sheets/crm/…) or marks them as
 * built-in or planned. Nothing here claims a connector that doesn't exist.
 */

// Agents on a schedule start with the schedule OFF: an app someone adds to try
// out must not quietly spend runs every morning. The user turns it on.
const sched = (cron, label, task) => ({ cron, label, task, on: false });

// Earlier built-ins. Apps people already added from them keep working, but
// Explore now shows the productivity line-up (./productivity.js) instead.
const LEGACY_APPS = [

// ═══════════════════════════════════════════════════════════════════ STUDY
{
  id: 'study', name: 'Study System', by: 'noctus', builtin: true,
  icon: 'cap', tint: '#3b5bdb', category: 'Study', layout: 'study', template: '/study',
  tagline: 'Your personal university operating system.',
  stats: { adds: 22400, likes: 3100, runs: 410000 },
  integrations: ['gcal', 'gdrive', 'gmail', 'canvas'],
  readme: `## What it does
Study System turns a semester of scattered PDFs, recordings and deadlines into one workspace that knows your courses. Upload your syllabi and it builds each course and tracks every deadline. Upload lecture notes or slides and it writes study notes, flags key concepts and quizzes you on them.

## How it works
1. **Syllabi become courses.** Each syllabus you upload is read for the course code, schedule and due dates.
2. **Everything you upload is knowledge.** Every answer, quiz and exam is built from your own material first, and says which file it came from.
3. **Agents keep it current.** New lecture material is processed as it arrives, and a weekly review can run every Sunday.

## Built for
University and college students who want one place for every course, and an AI that has read their notes before answering.`,
  uploads: [
    { key: 'lectures',  label: 'Lecture notes & transcripts', exts: ['pdf', 'docx', 'txt', 'md'], to: 'Lectures' },
    { key: 'syllabi',   label: 'Syllabi',                     exts: ['pdf', 'docx'],             to: 'Courses & deadlines' },
    { key: 'readings',  label: 'Slides & readings',           exts: ['pdf', 'docx', 'txt', 'md'], to: 'Knowledge' },
    { key: 'graded',    label: 'Graded work',                 exts: ['pdf', 'docx'],             to: 'Weak topics' },
  ],
  collections: {
    courses:   { label: 'Courses',   fields: ['code', 'name', 'grade', 'progress'] },
    deadlines: { label: 'Deadlines', fields: ['due', 'course', 'title', 'level'] },
  },
  sample: {
    courses: [
      { code: 'FIN 312', name: 'Corporate Finance', grade: 'A-', progress: 72 },
      { code: 'BTM 418', name: 'Business Technology Strategy', grade: 'B+', progress: 58 },
      { code: 'BUS 303', name: 'Business Law', grade: 'A', progress: 64 },
      { code: 'PSYCH 241', name: 'Social Psychology', grade: 'B', progress: 49 },
    ],
    deadlines: [
      { due: 'Tue', course: 'PSYCH 241', title: 'Chapter 7 reading', level: 'normal' },
      { due: 'Thu', course: 'FIN 312', title: 'Problem Set 4', level: 'soon' },
      { due: 'Mon', course: 'BTM 418', title: 'Case write-up', level: 'normal' },
      { due: 'Oct 14', course: 'BUS 303', title: 'Midterm', level: 'urgent' },
    ],
  },
  commands: [
    { name: '/explain',    args: '<topic>',  description: 'Explain a concept using your own notes', example: '/explain NPV', agent: 'tutor', output: 'Explanation' },
    { name: '/quiz',       args: '<course>', description: 'Five practice questions from your material', example: '/quiz FIN 312', agent: 'tutor', output: 'Quiz' },
    { name: '/summarize',  args: '<lecture or topic>', description: 'A lecture or reading in five lines', example: '/summarize capital structure', agent: 'tutor', output: 'Summary' },
    { name: '/exam',       args: '<course>', description: 'A practice exam weighted to your weak topics', example: '/exam BUS 303', agent: 'exam', output: 'Practice exam' },
    { name: '/plan',       args: '[days]',   description: 'A study plan around every deadline', example: '/plan 7', agent: 'planner', output: 'Study plan' },
    { name: '/add-course', args: '<code> [name]', description: 'Add a course', example: '/add-course ECON 201 Macroeconomics', output: 'Note',
      effect: { type: 'add', collection: 'courses', fields: { code: '$code', name: '$rest', grade: '—', progress: 0 } } },
    { name: '/deadline',   args: '<course> <due> <title>', description: 'Add a deadline', example: '/deadline FIN 312 Fri Problem Set 5', output: 'Note',
      effect: { type: 'add', collection: 'deadlines', fields: { course: '$code', due: '$word', title: '$afterWord', level: 'normal' } } },
  ],
  agents: [
    { key: 'processor', name: 'Lecture Processor', role: 'Turns lecture material into study notes and quiz questions', model: 'auto',
      trigger: { type: 'upload', uploads: ['lectures', 'readings'] }, tools: ['Knowledge'],
      instructions: 'A new lecture file was just uploaded (its name is in "file"). Turn it into study notes a student can revise from in ten minutes: the key concepts as short headed sections, formulas written out exactly, and a "Likely on the exam" list. End with five practice questions and answers. Tag everything with the course code if you can tell it from the file.' },
    { key: 'tutor', name: 'Tutor', role: 'Answers from your own notes and readings', model: 'auto',
      trigger: { type: 'command' }, tools: ['Knowledge', 'Web search'],
      instructions: 'You are a patient university tutor. Answer the request using the student\'s uploaded material first and say which file each point comes from. Only fall back to general knowledge when their material does not cover it, and say so. For a quiz, write five questions of mixed difficulty with the answers in a separate section at the end.' },
    { key: 'exam', name: 'Exam Builder', role: 'Builds timed practice exams', model: 'auto',
      trigger: { type: 'command' }, tools: ['Knowledge'],
      instructions: 'Build a realistic practice exam for the requested course: sections by question type, point values, and a suggested time limit. Weight it toward topics that appear most in the uploaded material and any graded work. Put the answer key after a clear "Answer key" heading so the student can hide it.' },
    { key: 'planner', name: 'Planner', role: 'Plans study time around deadlines', model: 'auto',
      trigger: { type: 'command', schedule: sched('0 18 * * 0', 'Sundays 6:00 pm', 'Plan the coming week of study around every deadline.') }, tools: ['Courses', 'Google Calendar'],
      instructions: 'Make a day-by-day study plan as a table (Day | What | How long). Put work before each deadline, leave one day free, never schedule past 11 pm, and front-load anything marked urgent. Use the deadlines and courses in the app data. Then put each study session on the calendar as an event with a real date, start time and length, so the plan is in their week, not just on the page.' },
  ],
},

// ═══════════════════════════════════════════════════════════ MARKET BRIEF
{
  id: 'brief', name: 'Monday Market Brief', by: 'theo', builtin: true,
  icon: 'news', tint: '#15803d', category: 'Finance', layout: 'brief',
  tagline: 'Earnings, valuation moves and news for your watchlist, every Monday.',
  stats: { adds: 5100, likes: 760, runs: 48000 },
  integrations: ['web', 'edgar', 'gmail'],
  readme: `## What it does
Every week, Market Brief researches the companies on your watchlist: earnings releases, filings and the week's news. It compares results with expectations, notes how valuations moved, and writes you a five-minute read with its sources listed.

## How it works
1. **Build your watchlist** with \`/add\`, or upload a CSV or brokerage export.
2. **Research** runs over the web and SEC filings for each company.
3. **The briefing** leads with what changed, and can be emailed to you on a schedule.

## Built for
Investors who follow 5 to 50 companies and want the signal without reading every filing.`,
  uploads: [
    { key: 'watchlist', label: 'Watchlist', exts: ['csv', 'xlsx'], to: 'Watchlist', importTo: 'watchlist' },
    { key: 'holdings',  label: 'Brokerage export', exts: ['csv'], to: 'Watchlist', importTo: 'watchlist' },
    { key: 'notes',     label: 'Your research notes', exts: ['pdf', 'docx', 'txt', 'md'], to: 'Context' },
  ],
  collections: { watchlist: { label: 'Watchlist', fields: ['ticker', 'name', 'price', 'day', 'pe', 'peWeek', 'next'] } },
  sample: {
    watchlist: [
      { ticker: 'NVDA', name: 'NVIDIA', price: 182.40, day: 1.2, pe: 34.2, peWeek: 1.6, next: 'Nov 19' },
      { ticker: 'SHOP', name: 'Shopify', price: 148.10, day: -0.8, pe: 71.5, peWeek: -3.4, next: 'Nov 4' },
      { ticker: 'COST', name: 'Costco', price: 912.55, day: 0.3, pe: 48.9, peWeek: 0.2, next: 'Dec 11' },
      { ticker: 'UBER', name: 'Uber', price: 94.20, day: 2.4, pe: 29.8, peWeek: 0.9, next: 'Nov 5' },
    ],
  },
  commands: [
    { name: '/brief',    args: '', description: 'Write this week’s briefing now', example: '/brief', agent: 'writer', output: 'Briefing' },
    { hidden: true, name: '/add', args: '<ticker> [name]', description: 'Add a company to the watchlist', example: '/add TSLA Tesla', output: 'Note',
      effect: { type: 'add', collection: 'watchlist', fields: { ticker: '$codeUpper', name: '$rest' }, unique: 'ticker' } },
    { hidden: true, name: '/remove', args: '<ticker>', description: 'Remove a company', example: '/remove UBER', output: 'Note',
      effect: { type: 'remove', collection: 'watchlist', match: { ticker: '$codeUpper' } } },
    { name: '/earnings', args: '<ticker>', description: 'The latest quarter against expectations', example: '/earnings SHOP', agent: 'analyst', output: 'Earnings note' },
    { name: '/compare',  args: '<a> <b>',  description: 'Side-by-side valuation', example: '/compare NVDA AMD', agent: 'valuation', output: 'Comparison' },
  ],
  agents: [
    { key: 'researcher', name: 'Researcher', role: 'Collects news and filings for each company', model: 'auto',
      trigger: { type: 'command' }, tools: ['Web search', 'SEC EDGAR'],
      instructions: 'Collect what happened this week for each company in the watchlist: earnings releases, SEC filings, guidance changes and material news. List each item with its source. Do not invent numbers; if a figure is not in a source, leave it out.' },
    { key: 'analyst', name: 'Earnings Analyst', role: 'Compares results with expectations', model: 'auto',
      trigger: { type: 'command' }, tools: ['Web search'],
      instructions: 'For the requested company, report the latest quarter: revenue and EPS against consensus as a percentage surprise, guidance changes, and one paragraph on what drove the result. Use a small table. Cite sources for every number and say plainly when a number could not be found.' },
    { key: 'valuation', name: 'Valuation Tracker', role: 'Compares multiples across companies', model: 'auto',
      trigger: { type: 'command' }, tools: ['Web search'],
      instructions: 'Compare the requested companies on forward P/E, EV/Sales, revenue growth and free-cash-flow margin in a table, then write three sentences on what the gap implies. Round multiples to one decimal. Cite sources.' },
    { key: 'writer', name: 'Writer', role: 'Writes the weekly briefing', model: 'auto', deliver: 'email',
      trigger: { type: 'command', schedule: sched('0 7 * * 1', 'Mondays 7:00 am', 'Write this week’s briefing for the watchlist.') }, tools: ['Web search', 'Gmail'],
      instructions: 'Write a one-page weekly briefing on the watchlist. Lead with what changed and what matters. Include a table of each company with the week’s move and anything notable. End with a short "Worth your attention" section. Five minutes to read at most. List sources at the end.' },
  ],
},

// ═══════════════════════════════════════════════════════════ IB RESEARCHER
{
  id: 'ib', name: 'IB Researcher v4', by: 'marcus.k', builtin: true,
  icon: 'bank', tint: '#1e40af', category: 'Finance', layout: 'ib', template: '/finance',
  tagline: 'Equity research from filings to an investment memo, every number cited.',
  stats: { adds: 9200, likes: 1300, runs: 96000 },
  integrations: ['edgar', 'web', 'gsheets'],
  readme: `## What it does
IB Researcher does the first 80% of an equity initiation. Name a company and it researches the filings and recent news, builds a valuation view and a comparable-company set, and writes an investment memo where every figure says where it came from. Everything lands in a company database that grows as you cover more names.

## How it works
1. **Start coverage** with \`/research <ticker>\`. The company is added to your database.
2. **Upload what you have.** Annual reports, your own model template, expert-call notes. Everything uploaded is used as a primary source.
3. **Ask for the pieces.** \`/model\`, \`/comps\` and \`/memo\` build on what's already been researched.
4. **Check any number** with \`/cite\`.

## Built for
Analysts, students preparing for banking and buy-side interviews, and investors who want an analyst's process without the 40 hours.`,
  uploads: [
    { key: 'filings',   label: 'Annual reports & 10-Ks', exts: ['pdf'], to: 'Filings' },
    { key: 'models',    label: 'Your model template', exts: ['xlsx'], to: 'Models' },
    { key: 'calls',     label: 'Expert call notes', exts: ['docx', 'txt', 'md'], to: 'Research' },
    { key: 'comps',     label: 'Comparable set', exts: ['csv', 'xlsx'], to: 'Companies', importTo: 'companies' },
  ],
  collections: { companies: { label: 'Companies', fields: ['name', 'ticker', 'sector', 'cap', 'ev', 'status'] } },
  sample: {
    companies: [
      { name: 'Shopify', ticker: 'SHOP', sector: 'Software', cap: '$192B', ev: '88.0×', status: 'Memo ready' },
      { name: 'Costco', ticker: 'COST', sector: 'Retail', cap: '$405B', ev: '33.1×', status: 'Model ready' },
      { name: 'Lululemon', ticker: 'LULU', sector: 'Apparel', cap: '$21B', ev: '11.4×', status: 'Researching' },
    ],
  },
  commands: [
    { name: '/research', args: '<ticker>', description: 'Start coverage on a company', example: '/research LULU', agent: 'reader', output: 'Research',
      effect: { type: 'add', collection: 'companies', fields: { ticker: '$codeUpper', name: '$codeUpper', status: 'Researching' }, unique: 'ticker' } },
    { name: '/model',    args: '<ticker>', description: 'A five-year DCF with a sensitivity table', example: '/model COST', agent: 'modeler', output: 'DCF model',
      effect: { type: 'update', collection: 'companies', match: { ticker: '$codeUpper' }, set: { status: 'Model ready' } } },
    { name: '/comps',    args: '<ticker>', description: 'Comparable-company table', example: '/comps LULU', agent: 'modeler', output: 'Comps' },
    { name: '/memo',     args: '<ticker>', description: 'Write the investment memo', example: '/memo SHOP', agent: 'memo', output: 'Memo',
      effect: { type: 'update', collection: 'companies', match: { ticker: '$codeUpper' }, set: { status: 'Memo ready' } } },
    { name: '/cite',     args: '<claim>',  description: 'Find the source for a number', example: '/cite SHOP free cash flow margin', agent: 'checker', output: 'Citation' },
  ],
  agents: [
    { key: 'reader', name: 'Filings Reader', role: 'Researches filings, results and recent news', model: 'auto',
      trigger: { type: 'command' }, tools: ['SEC EDGAR', 'Web search', 'Uploads'],
      instructions: 'Start coverage on the requested company. Summarise the business in three sentences, then the last three years of revenue, margins and cash flow as a table, then the key risks and the last 90 days of material news. Prefer uploaded filings and SEC filings over news. Every figure must name its source.' },
    { key: 'modeler', name: 'Modeler', role: 'Builds valuation models and comps', model: 'auto',
      trigger: { type: 'command' }, tools: ['Web search', 'Uploads'],
      instructions: 'For a DCF: state the assumptions (growth path, margins, WACC with its build-up, terminal growth), show five years of projected free cash flow in a table, the implied value per share, and a 3×3 sensitivity table on WACC and terminal growth. For comps: pick 4-6 genuinely comparable companies and tabulate EV/EBITDA, P/E and growth. Label every assumption as an assumption.' },
    { key: 'memo', name: 'Memo Writer', role: 'Drafts the investment memo', model: 'auto',
      trigger: { type: 'command' }, tools: ['Knowledge'],
      instructions: 'Write a two-page investment memo. Open with the recommendation (Buy / Hold / Sell) and a one-line reason, then the thesis in three bullets, valuation, key risks, and what would change your mind. Use what has already been researched and uploaded; cite each number in brackets with its source.' },
    { key: 'checker', name: 'Citation Checker', role: 'Traces a number back to its source', model: 'auto',
      trigger: { type: 'command' }, tools: ['Uploads', 'Web search'],
      instructions: 'Find the original source for the requested figure: the document, page or section, and the exact wording. If you cannot find a source, say so plainly. An unsourced number is an error, not a warning.' },
  ],
},

// ═══════════════════════════════════════════════════════════ LIT REVIEW
{
  id: 'lit', name: 'Lit Review Engine', by: 'hkim', builtin: true,
  icon: 'book', tint: '#0f766e', category: 'Research', layout: 'lit', template: '/research',
  tagline: 'Finds papers, extracts claims, and writes a sourced literature review.',
  stats: { adds: 6800, likes: 922, runs: 61000 },
  integrations: ['web', 'scholar', 'zotero'],
  readme: `## What it does
Give it a research question. It finds relevant papers, reads the ones you upload, pulls out each claim with the evidence behind it, and groups the claims by finding. It marks which studies support or contradict each one. From that map it drafts a literature review where every sentence is cited, then points out where the evidence is thin.

## How it works
1. **Seed it** with a question, or upload papers you trust.
2. **\`/find\`** searches for more and adds them to Sources.
3. **\`/claims\`** records each paper's claims, method and sample size.
4. **\`/review\`** drafts a section, and **\`/gaps\`** shows where the evidence runs out.

## Built for
Grad students, researchers and analysts writing anything that needs a related-work section.`,
  uploads: [
    { key: 'papers',  label: 'Papers', exts: ['pdf'], to: 'Sources' },
    { key: 'library', label: 'Reference list', exts: ['csv', 'xlsx'], to: 'Sources', importTo: 'sources' },
    { key: 'notes',   label: 'Your notes', exts: ['docx', 'md', 'txt'], to: 'Notes' },
  ],
  collections: {
    sources:  { label: 'Sources', fields: ['title', 'authors', 'year', 'claims'] },
    findings: { label: 'Findings', fields: ['finding', 'support', 'contradict'] },
  },
  sample: {
    sources: [
      { title: 'Remote work and productivity: a meta-analysis', authors: 'Chen, Ortiz', year: 2024, claims: 12 },
      { title: 'Hybrid schedules and team output', authors: 'Patel et al.', year: 2023, claims: 9 },
      { title: 'Anchor days and collaboration networks', authors: 'Yang, Liu', year: 2022, claims: 7 },
    ],
    findings: [
      { finding: 'Hybrid beats fully remote on measured output', support: 9, contradict: 2 },
      { finding: 'Collaboration drops without shared anchor days', support: 7, contradict: 1 },
      { finding: 'Self-reported productivity overstates the gains', support: 5, contradict: 3 },
    ],
  },
  commands: [
    { name: '/find',   args: '<topic>', description: 'Find papers on a topic', example: '/find hybrid work output', agent: 'finder', output: 'Research' },
    { name: '/claims', args: '<paper>', description: 'Extract claims from one paper', example: '/claims Chen 2024', agent: 'extractor', output: 'Claims' },
    { name: '/review', args: '<section>', description: 'Draft a section of the review', example: '/review productivity', agent: 'synth', output: 'Review draft' },
    { name: '/bib',    args: '<style>', description: 'The bibliography in a citation style', example: '/bib APA', agent: 'synth', output: 'Bibliography' },
    { name: '/gaps',   args: '', description: 'Where the evidence is thin', example: '/gaps', agent: 'synth', output: 'Gaps' },
    { name: '/source', args: '<title>', description: 'Add a source by hand', example: '/source Office return and attrition', output: 'Note',
      effect: { type: 'add', collection: 'sources', fields: { title: '$args', authors: '—', year: '—', claims: 0 } } },
  ],
  agents: [
    { key: 'finder', name: 'Paper Finder', role: 'Finds relevant papers', model: 'auto',
      trigger: { type: 'command' }, tools: ['Web search', 'Google Scholar'],
      instructions: 'Search for peer-reviewed papers on the requested topic. List 5-8 of the most relevant with authors, year, venue, a one-line finding, and a link. Flag preprints as preprints. Prefer recent, well-cited work.' },
    { key: 'extractor', name: 'Claim Extractor', role: 'Pulls claims, methods and samples', model: 'auto',
      trigger: { type: 'command' }, tools: ['Uploads'],
      instructions: 'From the requested paper (use the uploaded file when there is one), list each claim with its exact wording in quotes, the evidence behind it, the method, and the sample size. Do not paraphrase claims into something stronger than the paper says.' },
    { key: 'synth', name: 'Synthesizer', role: 'Groups findings and drafts the review', model: 'auto',
      trigger: { type: 'command' }, tools: ['Uploads', 'Knowledge'],
      instructions: 'Group the evidence into findings, weigh support against contradiction, and write in academic prose with inline author-year citations. Never present a finding supported by a single study as settled. For /bib, format the sources in the requested style. For /gaps, list where the evidence is thin and why.' },
  ],
},

// ═══════════════════════════════════════════════════════════ FOUNDER OS
{
  id: 'founder', name: 'Founder OS', by: 'sam.builds', builtin: true,
  icon: 'rocket', tint: '#b45309', category: 'Startup', layout: 'founder', template: '/startup',
  tagline: 'Metrics, pipeline, investor updates and your week, in one workspace.',
  stats: { adds: 11000, likes: 1500, runs: 130000 },
  integrations: ['stripe', 'gmail', 'hubspot', 'gcal'],
  readme: `## What it does
Founder OS keeps a live picture of the company: revenue, burn, runway and every deal in flight. It drafts the monthly investor update from your real numbers, flags deals that have gone quiet, and plans your week around what moves revenue.

## How it works
1. **Add your numbers** by connecting Stripe, or uploading an export.
2. **Track deals** with \`/deal\`, or by connecting HubSpot.
3. **Ask for the work:** \`/update investors\`, \`/pipeline\`, \`/plan week\`.

Anything that would go out to a person is drafted for you to send, never sent on its own.

## Built for
Seed and pre-seed founders who are still doing sales, finance and ops themselves.`,
  uploads: [
    { key: 'stripe', label: 'Stripe export', exts: ['csv'], to: 'Metrics' },
    { key: 'leads',  label: 'Lead list', exts: ['csv', 'xlsx'], to: 'Pipeline', importTo: 'deals' },
    { key: 'deck',   label: 'Pitch deck', exts: ['pdf'], to: 'Company' },
    { key: 'board',  label: 'Board notes', exts: ['docx', 'md', 'txt'], to: 'Company' },
  ],
  collections: {
    metrics: { label: 'Metrics', fields: ['label', 'value', 'delta', 'tone'] },
    deals:   { label: 'Deals', fields: ['name', 'stage', 'value', 'note', 'contact'] },
  },
  sample: {
    metrics: [
      { label: 'MRR', value: '$18.4k', delta: '+12% MoM', tone: 'up' },
      { label: 'Customers', value: '146', delta: '+9 this month', tone: 'up' },
      { label: 'Burn', value: '$22k/mo', delta: '−4% MoM', tone: 'up' },
      { label: 'Runway', value: '14 mo', delta: 'at current burn', tone: '' },
    ],
    deals: [
      { name: 'Acme Dental', stage: 'Lead', value: '$400/mo', note: 'Inbound' },
      { name: 'Bluebird Clinics', stage: 'Call', value: '$2.1k/mo', note: 'Thu 2:00 pm' },
      { name: 'Harbor Realty', stage: 'Proposal', value: '$1.5k/mo', note: 'Quiet 8 days' },
      { name: 'Summit Physio', stage: 'Won', value: '$1.2k/mo', note: 'Sep 19' },
    ],
  },
  commands: [
    { name: '/update',   args: 'investors', description: 'Draft this month’s investor update', example: '/update investors', agent: 'investor', output: 'Investor update' },
    { name: '/pipeline', args: '', description: 'Review deals and what’s stalled', example: '/pipeline', agent: 'pipeline', output: 'Pipeline review' },
    { name: '/metrics',  args: '<period>', description: 'Revenue, burn and runway', example: '/metrics Q3', agent: 'metrics', output: 'Metrics' },
    { name: '/plan',     args: 'week', description: 'Plan the week around revenue', example: '/plan week', agent: 'cos', output: 'Weekly plan' },
    { name: '/draft',    args: '<email to>', description: 'Draft an email', example: '/draft Harbor Realty follow-up', agent: 'pipeline', output: 'Draft' },
    { name: '/deal',     args: '<name> [stage]', description: 'Add a deal', example: '/deal Northwind Legal Lead', output: 'Note',
      effect: { type: 'add', collection: 'deals', fields: { name: '$args', stage: 'Lead', value: '—', note: 'Added just now' }, unique: 'name' } },
  ],
  agents: [
    { key: 'metrics', name: 'Metrics Tracker', role: 'Reports revenue, burn and runway', model: 'auto',
      trigger: { type: 'command' }, tools: ['Stripe', 'Uploads'],
      instructions: 'Report MRR, growth, churn, burn and runway for the requested period from the metrics in the app data, connected Stripe data or uploaded exports. Show a small table and flag anything that moved more than you would expect. Say plainly which numbers are missing.' },
    { key: 'pipeline', name: 'Pipeline Manager', role: 'Keeps deals moving and drafts follow-ups', model: 'auto',
      after: 'Adds a dated line to the deal’s note once the follow-up is sent',
      trigger: { type: 'command' }, tools: ['Gmail', 'HubSpot'],
      instructions: 'For /pipeline: review every deal, flag anything quiet for 7+ days, and give each a concrete next step; for the stalled ones write the follow-up email to the deal\'s contact in an email block. For /draft: write the email to the person named, short and specific with one clear ask, in an email block. The founder presses Send; never claim anything was sent.' },
    { key: 'investor', name: 'Investor Update Writer', role: 'Drafts the monthly update from real numbers', model: 'auto',
      trigger: { type: 'command', schedule: sched('0 9 1-7 * 1', 'First Monday, 9:00 am', 'Draft this month’s investor update.') }, tools: ['Stripe', 'Gmail'],
      instructions: 'Write the monthly investor update, ready to send: numbers (MRR, growth, customers, burn, runway) as a small table plus a chart of MRR, highlights, lowlights (mandatory, be honest), and one or two specific asks. Use only numbers from the app data or uploads and mark any missing. Under 300 words. Put the update in an email block addressed to the investors listed in the uploads (all addresses in to, comma-separated), or leave to empty if there\'s no list.' },
    { key: 'cos', name: 'Chief of Staff', role: 'Plans the week and preps calls', model: 'auto',
      trigger: { type: 'command' }, tools: ['Google Calendar', 'HubSpot'],
      instructions: 'Plan the founder\'s week, ranked by revenue impact: which deals to push, what to ship, and which calls to prepare for, with a two-line brief for each call. Protect mornings for building. Put every call and focus block on the calendar as events with real dates and times.' },
  ],
},

// ═══════════════════════════════════════════════════════════ JOB HUNT
{
  id: 'jobs', name: 'Job Hunt HQ', by: 'lina', builtin: true,
  icon: 'brief', tint: '#6d28d9', category: 'Career', layout: 'jobs', template: '/jobs',
  tagline: 'Tracks applications, tailors every resume and preps you for interviews.',
  stats: { adds: 14000, likes: 2200, runs: 88000 },
  integrations: ['gmail', 'gcal', 'linkedin'],
  readme: `## What it does
Job Hunt HQ runs your search like a pipeline. Track a posting and it tailors your resume and cover letter to it, preps you before each interview with likely questions and company research, and drafts the follow-up when a recruiter goes quiet.

## How it works
1. **Upload your resume** once. Every tailored version is built from it and never invents experience.
2. **Track postings** with \`/track\`, and move them along the board as you go.
3. **Ask for the work:** \`/tailor\`, \`/cover\`, \`/prep\`, \`/follow-up\`.

## Built for
Students and early-career job seekers applying to more than a handful of roles.`,
  uploads: [
    { key: 'resume',   label: 'Resume', exts: ['pdf', 'docx'], to: 'Profile' },
    { key: 'postings', label: 'Job postings', exts: ['pdf', 'txt', 'md'], to: 'Saved' },
    { key: 'transcript', label: 'Transcript', exts: ['pdf'], to: 'Profile' },
  ],
  collections: { applications: { label: 'Applications', fields: ['company', 'role', 'stage', 'note', 'contact'] } },
  sample: {
    applications: [
      { company: 'Figma', role: 'Product Analyst', stage: 'Saved', note: '' },
      { company: 'Stripe', role: 'Strategy Associate', stage: 'Applied', note: '6 days' },
      { company: 'Notion', role: 'Operations', stage: 'Applied', note: '2 days' },
      { company: 'Shopify', role: 'Product Ops', stage: 'Interview', note: 'Thu 2 pm' },
    ],
  },
  commands: [
    { name: '/tailor',    args: '<company>', description: 'Tailor your resume to a posting', example: '/tailor Stripe', agent: 'tailor', output: 'Tailored resume' },
    { name: '/cover',     args: '<company>', description: 'Write a cover letter', example: '/cover Notion', agent: 'tailor', output: 'Cover letter' },
    { name: '/prep',      args: '<company>', description: 'An interview prep pack', example: '/prep Shopify', agent: 'coach', output: 'Interview prep' },
    { name: '/apply', args: '<company>', description: 'Everything to apply: tailored bullets, cover letter and the email. Moves it to Applied', example: '/apply Stripe', agent: 'tailor', output: 'Application',
      effect: { type: 'update', collection: 'applications', match: { company: '$args' }, set: { stage: 'Applied' } } },
    { name: '/follow-up', args: '<company>', description: 'Draft a follow-up email', example: '/follow-up Stripe', agent: 'tailor', output: 'Follow-up' },
    { name: '/track',     args: '<company> <role>', description: 'Add a posting to the board', example: '/track Linear BizOps', output: 'Note',
      effect: { type: 'add', collection: 'applications', fields: { company: '$code', role: '$rest', stage: 'Saved', note: 'Just added' } } },
    { name: '/move',      args: '<company> <stage>', description: 'Move an application (Saved, Applied, Interview, Offer)', example: '/move Stripe Interview', output: 'Note',
      effect: { type: 'update', collection: 'applications', match: { company: '$code' }, set: { stage: '$rest' } } },
  ],
  agents: [
    { key: 'tailor', name: 'Resume Tailor', role: 'Tailors resumes, cover letters and follow-ups', model: 'auto',
      after: 'Moves the application to Applied once it’s sent',
      trigger: { type: 'command' }, tools: ['Uploads'],
      instructions: 'Work only from the uploaded resume and the posting: never add experience, titles or numbers the candidate does not have. /tailor: rewrite the resume bullets that matter for this role, ready to paste, with a before/after for the three biggest changes. /cover: write the finished cover letter (warm, specific, one page) addressed to the hiring manager when you know them. /apply: produce everything to apply in one go: the tailored bullets, the cover letter, and the application email to the contact on the board (their address is the application\'s contact field). /follow-up: write the follow-up email to that contact, short, one clear ask, referring to when they applied. Emails go in email blocks so the user sends them in one click; leave the address empty if the board has none.' },
    { key: 'coach', name: 'Interview Coach', role: 'Preps you before each interview', model: 'auto',
      trigger: { type: 'command' }, tools: ['Web search', 'Uploads'],
      instructions: 'Build an interview prep pack the candidate can use tonight: what the company does and what this team likely cares about (from the web), and then the practice round: 6-8 likely questions (most likely first) for the candidate to answer in their own words, each with what a strong answer covers and a model answer built from a real story in the uploaded resume. End with five sharp questions to ask them. If the interview date is known, put prep sessions before it on the calendar.' },
    { key: 'scout', name: 'Job Scout', role: 'Finds matching roles', model: 'auto',
      trigger: { type: 'command', schedule: sched('0 8 * * 1-5', 'Weekdays 8:00 am', 'Find three new roles that match my resume and the roles already on my board.') }, tools: ['Web search'], writes: ['applications'],
      instructions: 'Find open roles that match the uploaded resume and the roles already on the board. For each: company, title, location, why it fits in one line, and the link. Skip roles that need far more experience than the resume shows. Add every role worth applying to onto the board as a Saved application (company, role, stage Saved, note with the link).' },
  ],
},

// ═══════════════════════════════════════════════════════════ CODE LAB
{
  id: 'code', name: 'Code Lab', by: 'noctus', builtin: true,
  icon: 'code', tint: '#4338ca', category: 'Code', layout: 'code', template: '/code',
  tagline: 'Reviews code, writes test plans and turns merged work into changelogs.',
  stats: { adds: 7700, likes: 980, runs: 150000 },
  integrations: ['github', 'slack'],
  readme: `## What it does
Code Lab is a careful reviewer that knows your conventions. Paste or upload a diff and it reviews it, most severe issue first. Upload your architecture docs and every review follows them. It also writes test plans and turns a list of merged work into a changelog your users can read.

## How it works
1. **Upload your conventions** (architecture docs, style guides) so reviews follow them.
2. **Upload or paste a diff**, then run \`/review\`.
3. **\`/test-plan\`**, **\`/explain\`** and **\`/changelog\`** do the rest.

A direct GitHub connection is planned. Until then, uploads and pasted diffs are the way in.

## Built for
Small teams and solo developers without a dedicated reviewer.`,
  uploads: [
    { key: 'docs',  label: 'Architecture docs', exts: ['md', 'pdf', 'txt'], to: 'Conventions' },
    { key: 'diffs', label: 'Diffs & patches', exts: ['txt', 'md'], to: 'Reviews' },
    { key: 'logs',  label: 'Error logs', exts: ['txt', 'json'], to: 'Debugging' },
  ],
  collections: {
    repos: { label: 'Repositories', fields: ['name', 'branch', 'status', 'tone', 'prs'] },
    prs:   { label: 'Pull requests', fields: ['num', 'title', 'repo', 'diff', 'status', 'tone'] },
  },
  sample: {
    repos: [
      { name: 'web-app', branch: 'main', status: '✓ passing', tone: 'gr', prs: 2 },
      { name: 'api-gateway', branch: 'main', status: '✗ 1 failing', tone: 'rd', prs: 1 },
    ],
    prs: [
      { num: '#412', title: 'Tag waitlist signups by source', repo: 'web-app', diff: '+48 −6', status: 'Ready', tone: 'gr' },
      { num: '#409', title: 'Bump express to 4.21.2', repo: 'web-app', diff: '+2 −2', status: 'Security', tone: 'rd' },
    ],
  },
  commands: [
    { name: '/review',    args: '<pr or file>', description: 'Review a diff or pull request', example: '/review #412', agent: 'reviewer', output: 'PR review' },
    { name: '/explain',   args: '<file or function>', description: 'Explain code in plain words', example: '/explain server.js', agent: 'reviewer', output: 'Explanation' },
    { name: '/test-plan', args: '<feature>', description: 'Write a test plan', example: '/test-plan waitlist', agent: 'reviewer', output: 'Test plan' },
    { name: '/changelog', args: '', description: 'A user-facing changelog from recent work', example: '/changelog', agent: 'docs', output: 'Changelog' },
    { name: '/pr',        args: '<number> <title>', description: 'Track a pull request', example: '/pr #415 Add retries', output: 'Note',
      effect: { type: 'add', collection: 'prs', fields: { num: '$code', title: '$rest', repo: '—', diff: '—', status: 'Open', tone: 'nt' } } },
  ],
  agents: [
    { key: 'reviewer', name: 'PR Reviewer', role: 'Reviews code against your conventions', model: 'auto',
      trigger: { type: 'upload', uploads: ['diffs'] }, tools: ['Uploads'],
      instructions: 'Review the code or diff: correctness first, then security, then clarity. List issues most severe first, each with the file and line when you can tell, why it matters, and a concrete fix. Maximum ten items. Follow any uploaded conventions. For /explain, explain in plain words; for /test-plan, list cases as a checklist.' },
    { key: 'docs', name: 'Docs Writer', role: 'Writes changelogs for users', model: 'auto',
      trigger: { type: 'command' }, tools: ['Uploads'],
      instructions: 'Turn the tracked pull requests and uploaded notes into a changelog for users, not engineers: grouped into New, Improved and Fixed, one line each, in plain words.' },
  ],
},

// ═══════════════════════════════════════════════════════════ INBOX
{
  id: 'inbox', name: 'Inbox Assistant', by: 'noctus', builtin: true, keepListed: true,
  icon: 'inbox', tint: '#0e7490', category: 'Productivity', layout: 'inbox',
  tagline: 'Sorts your inbox, drafts replies in your voice and digests newsletters.',
  stats: { adds: 0, likes: 0, runs: 0 },   // real numbers only, like the rest of the line-up
  integrations: ['gmail', 'gcal', 'slack'],
  readme: `## What it does
Inbox Assistant sorts mail into what needs you, what can wait and what can go. It drafts replies in your voice for anything routine and folds a week of newsletters into one short digest. Nothing is sent until you send it.

## How it works
1. **Upload a few sent emails** so drafts sound like you.
2. **Add rules in plain words**, like \`/rule anything from Dana is urgent\`.
3. **\`/triage\`**, **\`/reply\`** and **\`/digest\`** do the work.

## Built for
Anyone who gets 100+ emails a day and answers most of them the same way.`,
  uploads: [
    { key: 'voice',    label: 'Sent emails (for your voice)', exts: ['txt', 'md', 'docx'], to: 'Voice' },
    { key: 'contacts', label: 'Contacts', exts: ['csv'], to: 'People' },
    { key: 'mail',     label: 'Exported mail', exts: ['txt', 'md', 'json'], to: 'Inbox' },
  ],
  collections: {
    mail:  { label: 'Inbox', fields: ['from', 'subject', 'label', 'tone', 'address'] },
    rules: { label: 'Rules', fields: ['text'] },
  },
  sample: {
    mail: [
      { from: 'Priya Shah', subject: 'Deck feedback before Thursday?', label: 'Need you', tone: 'rd' },
      { from: 'Dana Wu', subject: 'Re: Harbor proposal', label: 'Need you', tone: 'rd' },
      { from: 'Stripe', subject: 'Your September invoice', label: 'Later', tone: 'nt' },
      { from: 'Jordan Lee', subject: 'Can we move our 1:1?', label: 'Scheduling', tone: 'am' },
    ],
    rules: [
      { text: 'Anything from my manager is urgent' },
      { text: 'Receipts go to Later' },
    ],
  },
  commands: [
    { name: '/triage', args: '', description: 'Sort everything into need-you, later and archive', example: '/triage', agent: 'triage', output: 'Triage' },
    { name: '/reply',  args: '<sender>', description: 'Draft a reply in your voice', example: '/reply Priya', agent: 'drafter', output: 'Draft' },
    { name: '/digest', args: '', description: 'This week’s newsletters in one read', example: '/digest', agent: 'digest', output: 'Digest' },
    { name: '/rule',   args: '<plain words>', description: 'Add a sorting rule', example: '/rule anything from Dana is urgent', output: 'Rule',
      effect: { type: 'add', collection: 'rules', fields: { text: '$args' } } },
  ],
  agents: [
    { key: 'triage', name: 'Triage', role: 'Sorts and labels mail', model: 'auto',
      trigger: { type: 'command' }, tools: ['Gmail'],
      instructions: 'Sort the inbox into Need you, Later, Newsletters and Archive, applying the user\'s rules first. Show a table of counts, then each Need-you item with one line on why it needs them and the one action to take. For the ones a short reply would close, write that reply in an email block to the sender so they can clear it in a click. When unsure, it needs them.' },
    { key: 'drafter', name: 'Reply Drafter', role: 'Drafts replies in your voice', model: 'auto',
      after: 'Labels the email Replied once your reply is sent',
      trigger: { type: 'command' }, tools: ['Gmail', 'Uploads'],
      instructions: 'Write the reply to the requested sender\'s latest message as a finished email addressed to them (their address is in the mail data\'s address field or the request), matching the tone of the uploaded sent emails. Short, no exclamation marks; for anything about scheduling offer two concrete times. Put it in an email block so the user checks it and presses Send. Never claim anything was sent.' },
    { key: 'digest', name: 'Newsletter Digest', role: 'Folds newsletters into one read', model: 'auto',
      trigger: { type: 'command', schedule: sched('0 17 * * 5', 'Fridays 5:00 pm', 'Write this week’s newsletter digest.') }, tools: ['Gmail'],
      instructions: 'Collect the week’s newsletters and pull the two or three best items from each into one short digest, grouped by newsletter. Skip anything promotional.' },
  ],
},
// ═══════════════════════════════════════════════════════════════════ KITCHEN
{
  id: 'kitchen', name: 'Kitchen Inventory', by: 'noctus', builtin: true,
  icon: 'list', tint: '#ea580c', category: 'Business', layout: 'generic', template: '/inventory',
  tagline: 'Knows what’s in stock and orders from your suppliers before you run out.',
  stats: { adds: 3100, likes: 540, runs: 61000 },
  integrations: ['gmail', 'gsheets'],
  readme: `## What it does
Kitchen Inventory keeps your stock list, your suppliers and your orders in one place, and does the ordering for you. When an item drops to its reorder level, the Reorder Agent writes the order to that item's supplier (their email, your usual quantities) and logs it. You check it and press Send, or switch on "Send without asking" once you trust it.

## How it works
1. **Stock.** Change a quantity in the table, log a count, or upload a count sheet (CSV or Excel).
2. **Suppliers.** Each item names its supplier; each supplier has an email and delivery days.
3. **Orders happen by themselves.** Anything at or below its reorder level triggers an order email and an entry on the Orders board.
4. **The rest of the week.** Count checklists, prep lists sized to your bookings, and a spend report on demand.

## Built for
Restaurant, café and bar managers who'd rather not find out they're out of limes at 7 pm on a Friday.`,
  uploads: [
    { key: 'counts',   label: 'Stock counts',      exts: ['csv', 'xlsx'],              to: 'Stock', importTo: 'stock' },
    { key: 'invoices', label: 'Supplier invoices', exts: ['pdf', 'csv', 'xlsx'],       to: 'Orders & costs', linkTo: 'suppliers' },
    { key: 'menu',     label: 'Menu & recipes',    exts: ['pdf', 'docx', 'txt', 'md'], to: 'Knowledge' },
  ],
  collections: {
    stock: { label: 'Stock', fields: ['item', 'qty', 'unit', 'reorder_at', 'order_qty', 'supplier', 'category'],
      types: { qty: 'number', reorder_at: 'number', order_qty: 'number' },
      options: { category: ['Produce', 'Protein', 'Dairy', 'Dry goods', 'Beverage', 'Cleaning'], unit: ['kg', 'lb', 'case', 'each', 'L', 'bottle', 'bag'] },
      refs: { supplier: 'suppliers' } },
    suppliers: { label: 'Suppliers', fields: ['name', 'email', 'phone', 'delivers', 'lead_days'], types: { lead_days: 'number' } },
    orders: { label: 'Orders', fields: ['date', 'supplier', 'items', 'total', 'status'], types: { date: 'date', total: 'money' },
      options: { status: ['Drafted', 'Sent', 'Confirmed', 'Delivered'] }, refs: { supplier: 'suppliers' } },
  },
  sample: {
    stock: [
      { item: 'Limes', qty: 7, unit: 'kg', reorder_at: 5, order_qty: 10, supplier: 'Green Valley Produce', category: 'Produce' },
      { item: 'Avocados', qty: 18, unit: 'each', reorder_at: 12, order_qty: 36, supplier: 'Green Valley Produce', category: 'Produce' },
      { item: 'Chicken thighs', qty: 9, unit: 'kg', reorder_at: 8, order_qty: 20, supplier: 'Harbour Meats', category: 'Protein' },
      { item: 'Whole milk', qty: 10, unit: 'L', reorder_at: 8, order_qty: 24, supplier: 'Northfield Dairy', category: 'Dairy' },
      { item: 'Arborio rice', qty: 11, unit: 'kg', reorder_at: 5, order_qty: 10, supplier: 'Pantry Wholesale', category: 'Dry goods' },
    ],
    suppliers: [
      { name: 'Green Valley Produce', email: 'orders@greenvalley.example', phone: '604-555-0142', delivers: 'Mon, Wed, Fri', lead_days: 1 },
      { name: 'Harbour Meats', email: 'sales@harbourmeats.example', phone: '604-555-0178', delivers: 'Tue, Fri', lead_days: 2 },
      { name: 'Northfield Dairy', email: 'dispatch@northfield.example', phone: '604-555-0119', delivers: 'Daily', lead_days: 1 },
      { name: 'Pantry Wholesale', email: 'orders@pantrywholesale.example', phone: '604-555-0166', delivers: 'Thu', lead_days: 3 },
    ],
    orders: [
      { date: '2026-09-22', supplier: 'Harbour Meats', items: 'Chicken thighs 20 kg, Pork shoulder 12 kg', total: 386, status: 'Delivered' },
      { date: '2026-09-24', supplier: 'Green Valley Produce', items: 'Avocados 36, Cilantro 10 bunches', total: 142, status: 'Confirmed' },
    ],
  },
  commands: [
    { name: '/order', args: '<supplier>', description: 'Write the order for everything low from a supplier', example: '/order Green Valley Produce', agent: 'buyer', output: 'Order' },
    { name: '/count', args: '', description: 'Tonight’s stock-count checklist, lowest items first', example: '/count', agent: 'manager', output: 'Checklist' },
    { name: '/prep', args: '<day and covers>', description: 'A prep list sized to your bookings and stock', example: '/prep Saturday, 120 covers', agent: 'manager', output: 'Prep list' },
    { name: '/costs', args: '[period]', description: 'What you spent, by supplier and category', example: '/costs this month', agent: 'analyst', output: 'Cost report' },
  ],
  agents: [
    { key: 'buyer', name: 'Reorder Agent', role: 'Orders from suppliers when stock runs low', model: 'auto',
      after: 'Marks the order Sent and adds each ordered quantity to its stock once it’s sent',
      trigger: { type: 'data', when: { collection: 'stock', field: 'qty', op: '<=', otherField: 'reorder_at' } },
      tools: ['Uploads'], writes: ['orders'], formats: ['email'], autoSend: false,
      instructions: 'You place orders for a restaurant kitchen. For the items that are low (or, for /order, everything at or below its reorder level from the named supplier), group them by supplier and write one order email per supplier, addressed to the supplier\'s email from the Suppliers list: a short greeting, a clear list of item, quantity (the item\'s order_qty) and unit, the delivery day you\'d like (their next delivery day, allowing for lead_days), and a sign-off. Add each order to Orders with today\'s date, the supplier, the items in one line and status Drafted. Never order something that isn\'t low, and never invent prices.' },
    { key: 'manager', name: 'Kitchen Manager', role: 'Counts, prep lists and the week ahead', model: 'auto',
      trigger: { type: 'command', schedule: sched('0 15 * * 5', 'Fridays 3:00 pm', 'Make tonight\'s stock-count checklist.') },
      tools: ['Uploads'], formats: ['checklist', 'events'],
      instructions: 'For /count: a checklist of every stock item to count, grouped by storage area (walk-in, dry store, bar), lowest and most expensive first. For /prep: a prep list sized to the covers given, from the uploaded menu and recipes, with quantities, who does it and when, flagging anything stock can\'t cover; put the prep blocks on the calendar with real times.' },
    { key: 'analyst', name: 'Cost Analyst', role: 'Food cost and spend', model: 'auto', trigger: { type: 'command' },
      tools: ['Uploads'], formats: ['chart'],
      instructions: 'Report spend for the period from Orders and uploaded invoices: total, by supplier and by category, as a table and a donut chart, compared with the previous period when there is one. Point out the two biggest drivers and one concrete saving. Only use numbers from the data.' },
  ],
  dashboard: [
    { id: 'w1', type: 'banner', cols: 4, subtitle: 'Low stock orders itself. You approve.', buttons: [{ label: 'Order what’s low', command: '/order ' }, { label: 'Count tonight', command: '/count' }] },
    { id: 'w2', type: 'kpis', cols: 4, items: [
      { label: 'Items tracked', collection: 'stock', agg: 'count' },
      { label: 'Orders drafted', collection: 'orders', agg: 'count', where: { field: 'status', equals: 'Drafted' } },
      { label: 'Spend on orders', collection: 'orders', agg: 'sum', field: 'total', format: 'money' },
      { label: 'Suppliers', collection: 'suppliers', agg: 'count' } ] },
    { id: 'w3', type: 'table', cols: 3, title: 'Stock', collection: 'stock', columns: ['item', 'qty', 'unit', 'reorder_at', 'supplier', 'category'], editable: true },
    { id: 'w4', type: 'actions', cols: 1, title: 'Do it now', buttons: [
      { label: 'Order what’s low', command: '/order ', icon: 'mail' }, { label: 'Count checklist', command: '/count', icon: 'checksq' },
      { label: 'Prep list', command: '/prep ', icon: 'list' }, { label: 'Spend report', command: '/costs this month', icon: 'chart' } ] },
    { id: 'w5', type: 'board', cols: 4, title: 'Orders', collection: 'orders', groupBy: 'status', lanes: ['Drafted', 'Sent', 'Confirmed', 'Delivered'] },
    { id: 'w6', type: 'donut', cols: 2, title: 'Stock by category', collection: 'stock', groupBy: 'category' },
    { id: 'w7', type: 'latest', cols: 2, title: 'Latest from your agents' },
  ],
},
];

import { PRODUCTIVITY_APPS } from './productivity.js';
import { FINANCE_APPS } from './finance.js';

export const BUILTIN_APPS = [
  ...PRODUCTIVITY_APPS,
  ...FINANCE_APPS,
  ...LEGACY_APPS.map(a => (a.keepListed ? a : { ...a, listed: false })),
];

// Rich output formats each built-in agent uses (see workflows.js FORMATS).
// Kept here as a table so apps added before formats existed pick them up too
// (appRunner falls back to this when an installed agent has none set).
export const DEFAULT_FORMATS = {
  study:   { processor: ['flashcards'], tutor: ['quiz', 'flashcards', 'chart'], exam: ['quiz'], planner: ['events', 'checklist'] },
  brief:   { researcher: ['chart'], analyst: ['chart'], valuation: ['chart'], writer: ['chart', 'slack'] },
  ib:      { modeler: ['chart'], memo: ['chart'], checker: ['checklist'] },
  lit:     { synth: ['chart'] },
  founder: { metrics: ['chart'], pipeline: ['email', 'checklist'], investor: ['email', 'chart'], cos: ['events', 'checklist'] },
  jobs:    { tailor: ['email', 'checklist'], coach: ['interview', 'flashcards', 'events'], scout: [] },
  code:    { reviewer: ['checklist'], docs: ['slack'] },
  inbox:   { triage: ['email', 'checklist'], drafter: ['email'] },
};

// Upload categories whose files belong to one record of a collection: a
// lecture belongs to a course, a filing to a company. Files are matched to
// the record when they're uploaded, and a command naming the record reads
// that record's files first.
export const LINKS = {
  study: { lectures: 'courses', syllabi: 'courses', readings: 'courses', graded: 'courses' },
  brief: { notes: 'watchlist' },
  ib:    { filings: 'companies', models: 'companies', calls: 'companies' },
  jobs:  { postings: 'applications' },
};

for (const app of BUILTIN_APPS) {
  for (const agent of app.agents || []) agent.formats ||= DEFAULT_FORMATS[app.id]?.[agent.key] || [];
  for (const u of app.uploads || []) if (LINKS[app.id]?.[u.key]) u.linkTo = LINKS[app.id][u.key];
}

export const BUILTIN_APPS_BY_ID = new Map(BUILTIN_APPS.map(a => [a.id, a]));

// The launcher's slash templates map onto built-in apps.
export const TEMPLATE_COMMANDS = Object.fromEntries(
  BUILTIN_APPS.filter(a => a.template).map(a => [a.template, a.id]),
);
