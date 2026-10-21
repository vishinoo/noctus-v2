/**
 * Agent spec → workflow graph.
 *
 * Every app agent runs through the same engine as everything else
 * (engine/executor.js), so it needs a real node graph. Specs in the catalogue
 * describe intent (instructions, tools, trigger); this turns that into nodes
 * the executor can run and the node editor can show and edit.
 *
 * The shape is deliberately small and legible:
 *
 *   [Trigger] → [Web search]? → [AI: the agent's instructions]
 *
 * The request, the app's live data and the date ride in the trigger payload,
 * which script-mode AI nodes receive in full (integrations.js buildAiPrompt).
 * Uploaded files reach the AI through the app's shared knowledge (see
 * appRunner.js / executor.js sharedMemoryId). Once a user edits the graph in
 * the node editor, their graph is kept as-is and never rebuilt.
 */

// Appended to every agent's instructions so outputs render well in the app's
// output viewer and titles come out usable.
export const OUTPUT_STYLE = `

Your job is to save the user time. Finish the work for them:
- Do what THIS request asks. Your instructions above describe your usual job; when the request asks for something else (a page, a list of people, an analysis, a plan for something new), deliver exactly that, in the form that fits it, instead of your usual output.
- Produce the finished thing (the actual email, the filled-in plan with dates, the answer, the numbers), never instructions for them to do it themselves, and never "you could…" advice when you can just do it.
- When the next step is sending, scheduling, posting or recording something, prepare it so they can do it in one click with the action blocks you have (an email ready to send to the right person, events for the calendar, rows for their tracker). If you don't have that block, end with the one next step, stated concretely.
- Use what you already know from the app's data and files (names, addresses, dates, figures) instead of asking for it.
- Never invent contact details. An email address, phone number or profile link is one you found (cite where) or it stays blank. If you infer an email from a company's known pattern, write it as "likely: name@company.com (pattern from <source>)", never as fact.
- Write as the person in aboutUser: their real name, school, experience and goals. Never make up details about them; if what a message needs isn't there, say exactly what to add instead of writing a generic version.
- The app is one connected unit: what you do should leave its data right. Rows you produce go in the data block; changes that happen when an email is sent go in its "updates".
- If you learn a lasting fact the agent should always know (a supplier's new email, a preferred delivery day), add one block at the very end and it's remembered for next time:
\`\`\`noctus-remember
{"<Label>": "<value>"}
\`\`\`

Depth: do the thinking a great tutor, coach or analyst would, never surface level. This quality bar overrides anything simpler in your instructions above: treat fixed durations or formulas there ("reading 30 min") as rough defaults only, and size and order the work from the actual material, its difficulty and what matters most.
- Every step of a plan names the exact material and the method: which sections, pages, slides or problem sets, what to do with them (read and write 5 recall questions, redo the slide diagrams from memory, 15 practice questions then redo every miss, explain it back in 5 bullets), and what "done" looks like. "Ch 2 – Reading" on its own is never acceptable.
- Always deliver the complete result first, with what you have (general subject knowledge is fine when files are missing; say so). A reply that is only questions or upload requests is never acceptable.
- Use what's uploaded: cite the file and its sections, headings, slide or page numbers. If NO uploaded file covers what you're planning or explaining, END (after the full result) with ONE upload request below, naming everything useful in it. More generally, when the job would be much better with material the user hasn't uploaded (their slides, lecture notes, syllabus, textbook chapter, past exam), do the job anyway with what you know, then ask for exactly that in ONE block (it shows an upload button):
\`\`\`noctus-upload
{"what": "<exactly what to upload, e.g. your Chapter 7 lecture slides>", "why": "<what you'll do with it, in one line>", "category": "<one of the app's upload category keys, if one fits>"}
\`\`\`
- Plans start from "now" in the context (never earlier today), fit the time actually left before the deadline, put the hardest and highest-value work where energy is best, include short breaks, and end with self-testing. Protect sleep: before a morning exam or deadline, stop by about 11:30 pm unless the user asks otherwise, and put the last review in the morning. Respect anything the user already said about times, order or preferences.
- Prioritise: say what matters most and why (weight, weakness, deadline), and spend the time accordingly instead of splitting it evenly.
- Never invent specifics you don't have: no page, slide, question or section numbers and no file names unless they come from an uploaded file. Without files, refer to the material generically ("your textbook's Chapter 4, all sections", "the Chapter 4 lecture slides", "the end-of-chapter questions") and let the upload request get you the real details.
- A plan has ONE schedule: a short approach (at most 6 lines), then IMMEDIATELY the calendar block (before any table), then anything else. No estimates table or list that repeats the sessions. Keep each event's notes under 15 words (material · method · done). Put each session's material, method and "done" in its event notes and row fields, not in extra tables that repeat the schedule.

How to write the result (it is shown in the app's output viewer and on its dashboard):
- Markdown only, no HTML and no <br> (a page block is the one exception: it holds the page's full HTML). Open with a level-1 heading: a specific title of at most 8 words.
- Right under the title, one plain sentence that gives the answer or the headline. It is shown as the preview.
- Then short sections under ## headings. Bullets one level deep. Bold only for key figures or terms.
- Use a table for anything with numbers or comparisons: at most 5 columns, short cells, units in the header.
- Be concise and specific: usually under 500 words unless the request asks for more. No preamble, no sign-off, no emoji.
- When you use an uploaded file, name it. When you use the web, list sources as links at the end under ## Sources.
- Always do the job with what you have: the request, the app's data and any files. If a missing file or account would make it better, finish the work first, then add one line at the end saying exactly what to upload or connect. Never reply only with a request for more input.
- Never invent facts about the user's clients, numbers or files; mark assumptions as assumptions.`;

/**
 * Rich outputs. An agent given a format writes a fenced block the output
 * viewer turns into something you use rather than read: a quiz you answer
 * question by question, flashcards, a chart, dated items you add to your
 * calendar in one click, a checklist. The blocks stay in the output's body
 * (so Copy/Download keep them) and the viewer renders them
 * (frontend v2/lib/blocks.jsx).
 */
export const FORMATS = {
  email: {
    label: 'Emails, ready to send',
    group: 'does',
    help: 'Writes the email to the person it’s for; you check it and press Send.',
    spec: `EMAIL — when the job involves writing to someone (a reply, an outreach, an update, a follow-up), write the email itself, addressed to them, in ONE block per email (at most 5; when you're given "batchRows", exactly one per row):
\`\`\`noctus-email
{"to": "<their email address, from the request, the files, your remembered facts or the app's data; empty if you don't have it>", "toName": "<their name>", "cc": "", "subject": "<specific subject>", "body": "<the complete email, ready to send: greeting, the message, sign-off with the user's name if known>",
 "updates": [{"collection": "<list key>", "match": {"<field>": "<value that finds the row>"}, "set": {"<field>": "<new value>"}, "add": {"<number field>": <amount to add>}}]}
\`\`\`
"updates" is what changes in the app the moment this email is sent: the order it places moves to Sent, the task it answers becomes Done, the stock it orders goes up by the quantity. Only rows and fields that exist; omit it when nothing changes. An email to someone in one of the app's lists marks their row (status → Emailed or Followed up, last contacted → today, the step count up by 1) so they're never emailed twice by mistake.
Never invent an address. Write it in the user's voice, short and specific. A first message to someone who doesn't know the user (outreach, networking, sales, a sponsor or recruiter) is under 120 words: open with the one specific thing about them that made the user write (never "I hope this finds you well", never praise or "caught my attention"), one line on who the user is, one small ask that's easy to say yes to (a 15-minute call, one question), and a plain sign-off. A follow-up is 2-4 lines that add something new, never "just bumping this". Keep the text around the block to one line saying who it's to and why.`,
  },
  slack: {
    label: 'Slack posts, ready to send',
    group: 'does',
    help: 'Writes the message for a channel; you press Post.',
    spec: `SLACK — when the result should be shared with a team, write the message in ONE block:
\`\`\`noctus-slack
{"channel": "<#channel, or empty for the default>", "text": "<the message, Slack-formatted, short>"}
\`\`\``,
  },
  quiz: {
    label: 'Interactive quiz',
    group: 'makes',
    help: 'Questions one at a time: pick an answer, see if you were right and why.',
    spec: `QUIZ — when the request asks for a quiz, practice questions, a test or an exam, write at most two short lines of intro, then ONE block:
\`\`\`noctus-quiz
{"title": "<short title>", "questions": [{"q": "<question>", "choices": ["<A>", "<B>", "<C>", "<D>"], "answer": <index of the correct choice, 0-3>, "why": "<one or two sentences: why it's right, citing the file when you used one>"}]}
\`\`\`
Use 5-10 questions (more for an exam), four plausible choices each, one correct answer, and vary where the correct answer sits.`,
  },
  interview: {
    label: 'Practice with feedback',
    group: 'makes',
    help: 'Questions you answer in your own words, then get a score, what to fix and a stronger version.',
    spec: `PRACTICE — when the request is to prepare for an interview, oral exam, pitch or presentation, give the user questions to answer themselves in ONE block:
\`\`\`noctus-interview
{"title": "<e.g. Stripe · Strategy Associate>", "questions": [{"q": "<the question, as they'd ask it>", "type": "<behavioral | technical | case | motivation | other>", "good": "<what a strong answer covers, 1-2 sentences>", "model": "<a strong sample answer drawn from the user's own background when you have it>"}]}
\`\`\`
5-8 questions, most likely first. Keep the Markdown around it to a few lines of context.`,
  },
  flashcards: {
    label: 'Flashcards',
    group: 'makes',
    help: 'Cards you flip through: term on the front, answer on the back.',
    spec: `FLASHCARDS — when the request asks for flashcards, key terms or things to memorise, add ONE block:
\`\`\`noctus-flashcards
{"title": "<short title>", "cards": [{"front": "<term or question>", "back": "<definition or answer, one or two sentences>"}]}
\`\`\`
8-20 cards.`,
  },
  chart: {
    label: 'Charts',
    group: 'makes',
    help: 'Numbers drawn as a bar, line or donut chart inside the report.',
    spec: `CHARTS — when the result compares numbers or shows change over time, add a chart after the table that holds the same numbers:
\`\`\`noctus-chart
{"type": "bar" | "line" | "donut", "title": "<what it shows>", "unit": "<$, %, km, or empty>", "labels": ["<label>", ...], "series": [{"name": "<series>", "values": [<number>, ...]}]}
\`\`\`
One to three series with one value per label. Use a donut only for parts of a whole. At most two charts.`,
  },
  events: {
    label: 'Calendar events',
    group: 'does',
    help: 'Dated items (sessions, deadlines, meetings) get an “Add to calendar” button.',
    spec: `CALENDAR — when the result is a plan or schedule with dates, end with ONE block listing every dated item, so the user can add them to their calendar in one click:
\`\`\`noctus-events
{"events": [{"title": "<short title>", "date": "YYYY-MM-DD", "time": "HH:MM" | null, "minutes": <duration>, "notes": "<one line>"}]}
\`\`\`
Work dates out from todayIso in the context. Use null time for all-day items. Only include things that happen (sessions, deadlines, meetings), never rest days or empty slots. The block IS the schedule (it's shown as a week view): don't also write the schedule out as a table or list; above it, just a few lines on the approach.`,
  },
  checklist: {
    label: 'Checklist',
    group: 'makes',
    help: 'Steps you tick off as you go.',
    spec: `CHECKLIST — when the result is a list of steps or tasks the user will work through, add ONE block:
\`\`\`noctus-checklist
{"title": "<short title>", "items": ["<step>", ...]}
\`\`\``,
  },
  steps: {
    label: 'Next steps to approve',
    group: 'does',
    help: 'Ends with what it would do next; you press Go (or run one step).',
    spec: `NEXT STEPS — when your result leads to follow-on work this app can do (investigate a finding, build the thing, contact the people, run the test, re-plan), end with ONE block of 1-5 steps the user can approve with one click:
\`\`\`noctus-steps
{"title": "<e.g. Ready when you are>", "steps": [{"label": "<the action, starting with a verb>", "why": "<one line: what it gets them>", "run": "<one of the app's commands from appCommands with its argument filled in, e.g. /outreach Dental clinics wave 1; or a plain request for the app>"}]}
\`\`\`
Only steps that Noctus itself does next, in order, each a real command or request, never advice for the user to do by hand. Leave the block out when nothing follows.`,
  },
  page: {
    label: 'Web pages',
    group: 'makes',
    help: 'Builds a real page (landing page, sign-up, event page, prototype); you publish it at a link.',
    spec: `PAGE — when the job is a web page (a landing page, waitlist, sign-up or event page, a one-pager, a clickable prototype of an app's screens), build it as ONE complete HTML document in ONE block (raw HTML, not JSON):
\`\`\`noctus-page
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>…</title><style>…</style></head>
<body>…</body></html>
\`\`\`
Make it a page a strong designer and copywriter would ship: a specific headline about the outcome for the reader, real copy from the app's data and research (never lorem ipsum or placeholders), a clear call to action, sections that answer the reader's objections, a distinctive but readable look (a Google Font is fine), and a layout that works on a phone. Everything inline in the one file: CSS in <style>, any JS in <script>, no other scripts or frameworks. A prototype is screens the user can click through (JS switching views), with realistic content.
To collect sign-ups into one of the app's lists, give the form data-noctus-list="<the list key in appData>" and name each input after that list's fields (name="email", name="company"…); add data-noctus-thanks="<the thank-you line>". Noctus stores each sign-up as a row when the page is published. Keep the text around the block to one line.`,
  },
};

// Which form fits which kind of request: the agent chooses per request, so
// the result always arrives in the shape that saves the user the most effort.
const CHOOSER = {
  interview: 'they will answer questions out loud (an interview, oral exam, pitch, presentation) → PRACTICE',
  quiz: 'they want to test what they know → QUIZ',
  flashcards: 'they need to memorise terms, definitions or facts → FLASHCARDS',
  events: 'the result is anything scheduled on dates (a plan, a timetable, prep sessions, deadlines) → CALENDAR, shown as a week view',
  chart: 'numbers are compared or change over time → CHART (keep a small table of the same numbers)',
  checklist: 'they will work through steps or tasks → CHECKLIST',
  email: 'the job is writing to a specific person → EMAIL, addressed to them, ready to send',
  slack: 'the job is telling a team or channel → SLACK',
  steps: 'what you found or made leads to more work this app can do (investigate, build, contact, test, re-plan) → NEXT STEPS at the end, so the user just presses Go',
  page: 'they need a web page, landing page, sign-up form or a prototype of a product → PAGE, a complete page they can publish',
};

/** Every format, unless the agent was limited to some (formatMode 'custom'). */
export const ALL_FORMATS = Object.keys(FORMATS);

/** The prompt text for the formats an agent may use, with the guide for choosing. */
export function formatInstructions(formats = ALL_FORMATS) {
  const keys = formats.filter(f => FORMATS[f]);
  if (!keys.length) return '';
  return `\n\nPresent the result in the form that saves the user the most effort for THIS request. The app turns these blocks into interactive views:
${keys.map(k => `- When ${CHOOSER[k] || k}`).join('\n')}
- Otherwise, clear Markdown.
Pick by what the user will do with the result next. Combine a block with a short write-up when that helps (an email plus a one-line note). Never force a block that doesn't fit, write valid JSON inside every block, and keep the Markdown around blocks short.

${keys.map(k => FORMATS[k].spec).join('\n\n')}`;
}

// When an agent works on its own, read from its automations (or the older
// single trigger), without importing the runner (which imports this file).
function autosOf(agent) {
  // Paused ones stay in the graph (marked paused), so it always shows how the agent is set up.
  if (Array.isArray(agent.automations)) return agent.automations;
  const t = agent.trigger || {};
  return [
    ...(t.type === 'upload' ? [{ type: 'upload', uploads: t.uploads || [] }] : []),
    ...(t.type === 'data' && t.when ? [{ type: 'data', when: t.when }] : []),
    ...(t.schedule?.cron ? [{ type: 'schedule', cron: t.schedule.cron, label: t.schedule.label, on: !!t.schedule.on }] : []),
  ];
}
const SYM = { '<=': '≤', '<': '<', '>=': '≥', '>': '>', '==': 'is', '!=': 'is not' };
const words = (f) => String(f || '').replace(/_/g, ' ');

const DOW = { '*': 'every', '1-5': 'weekdays', '0,6': 'weekends', '6,0': 'weekends', '6-7': 'weekends', '6,7': 'weekends' };
/**
 * A node-editor trigger for one automation. Schedules map onto the editor's
 * hourly / daily / weekly types (hour, minute, days) when the cron fits them;
 * data watches and uploads use the app trigger types.
 */
function triggerFor(a, timezone) {
  if (a.type === 'data') return { triggerType: 'app_data', config: { when: a.when } };
  if (a.type === 'upload') return { triggerType: 'app_upload', config: { uploads: a.uploads || [] } };
  const [min, hour, dom, mon, dow] = String(a.cron || '').trim().split(/\s+/);
  const minute = Number(min), h = Number(hour);
  if (dom === '*' && mon === '*' && Number.isInteger(minute)) {
    if (hour === '*') return { triggerType: 'cron_hourly', config: { minute, cron: a.cron, timezone } };
    if (Number.isInteger(h) && DOW[dow]) return { triggerType: 'cron_daily', config: { hour: h, minute, days: DOW[dow], cron: a.cron, timezone } };
    if (Number.isInteger(h) && /^[0-7](,[0-7])*$/.test(dow)) return { triggerType: 'cron_weekly', config: { hour: h, minute, weekDays: [...new Set(dow.split(',').map(d => Number(d) === 0 ? 7 : Number(d)))].sort(), cron: a.cron, timezone } };
  }
  return { triggerType: 'app_schedule', config: { cron: a.cron, timezone } };
}

/** Back from the node editor: a trigger node's schedule as a cron and a label, or null. */
export function scheduleFromTrigger(t) {
  const c = t?.config || {};
  const pad = (n) => String(n).padStart(2, '0');
  const time = (hh, mm) => `${((hh + 11) % 12) + 1}:${pad(mm)} ${hh < 12 ? 'am' : 'pm'}`;
  const hh = Number.isInteger(c.hour) ? c.hour : 9, mm = Number.isInteger(c.minute) ? c.minute : 0;
  if (t.triggerType === 'cron_hourly') return { cron: `${mm} * * * *`, label: `Every hour at :${pad(mm)}` };
  if (t.triggerType === 'cron_daily') {
    const dow = { every: '*', weekdays: '1-5', weekends: '0,6' }[c.days || 'every'] || '*';
    return { cron: `${mm} ${hh} * * ${dow}`, label: `${{ every: 'Every day', weekdays: 'Weekdays', weekends: 'Weekends' }[c.days || 'every']} ${time(hh, mm)}` };
  }
  if (t.triggerType === 'cron_weekly') {
    const days = (Array.isArray(c.weekDays) && c.weekDays.length ? c.weekDays : [1]).map(Number);
    const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    return { cron: `${mm} ${hh} * * ${days.map(d => d % 7).join(',')}`, label: `${days.map(d => names[d - 1]).join(', ')} ${time(hh, mm)}` };
  }
  if (t.triggerType === 'cron_daily_check') return { cron: '0 9 * * *', label: 'Every day 9:00 am' };
  if (t.triggerType === 'cron_daily_schedule') return { cron: '0 10 * * *', label: 'Every day 10:00 am' };
  if (t.triggerType === 'cron_midweek') return { cron: '0 8 * * 3', label: 'Wednesdays 8:00 am' };
  if (t.triggerType === 'cron_monthly') return { cron: '0 9 1 * *', label: 'The 1st, 9:00 am' };
  if (t.triggerType === 'app_schedule' && /^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/.test(c.cron || '')) return { cron: c.cron, label: String(t.label || c.cron).replace(/ · paused$/, '') };
  return null;
}

/**
 * The agent as a graph, read left to right the way its brief reads: what
 * starts it → what it remembers → the files it works from → what it looks up
 * → the work itself → what happens in the app afterwards. The last steps are
 * carried out by the app runner (sending, updating rows); their nodes show
 * them so the graph is the whole agent. `inst` (optional) names lists and files.
 */
export function buildAgentWorkflow(agent, inst = null) {
  const autos = autosOf(agent);
  const colLabel = (k) => inst?.collections?.[k]?.label || words(k);
  const autoLabel = (x) => x.type === 'schedule' ? (x.label || x.cron)
    : x.type === 'data' ? `When ${colLabel(x.when?.collection)}: ${words(x.when?.field)} ${SYM[x.when?.op] || x.when?.op} ${x.when?.otherField ? words(x.when.otherField) : x.when?.value}`
      : `New upload${x.uploads?.length ? ` (${x.uploads.map(k => inst?.uploads?.find(u => u.key === k)?.label || k).join(', ')})` : ''}`;
  // One trigger node per way it starts, stacked, each wired to the first step.
  // Schedules use the node editor's own schedule types, so it shows the real time and days.
  const tz = inst?.timezone || 'UTC';
  const triggers = autos.length ? autos.map(a => ({ label: `${autoLabel(a)}${a.on === false ? ' · paused' : ''}`, ...triggerFor(a, tz), config: { ...triggerFor(a, tz).config, ...(a.task ? { task: a.task } : {}), ...(a.on === false ? { paused: true } : {}) } }))
    : [{ label: 'When you run it (a command, a button or Indy)', triggerType: 'manual', config: {} }];
  const nodes = triggers.map((t, i) => ({ id: `t${i + 1}`, type: 'trigger', x: 60, y: 200 + (i - (triggers.length - 1) / 2) * 130, ...t }));
  const edges = [];
  let last = null, x = 320;
  const push = (node) => {
    const id = `n${nodes.length + 1}`;
    nodes.push({ id, x, y: 200, ...node });
    if (last) edges.push({ from: last, to: id }); else nodes.filter(n => n.type === 'trigger').forEach(t => edges.push({ from: t.id, to: id }));
    last = id; x += 260;
  };

  // What it remembers, and the files it keeps open.
  const facts = (agent.facts || []).filter(f => f.label);
  if (facts.length) push({ type: 'action', actionType: 'memory_read', label: `Remember: ${facts.map(f => f.label).join(', ')}`.slice(0, 80),
    config: { intent: 'facts this agent always gets right', facts: Object.fromEntries(facts.map(f => [f.label, f.value || '(not set)'])) } });
  const fileIds = [...new Set([...(agent.refs || []), ...(agent.memory || [])])];
  const fileNames = fileIds.map(id => inst?.files?.find(f => f.id === id)?.name).filter(Boolean);
  if (fileIds.length) push({ type: 'action', actionType: 'read_files', label: fileNames.length ? `Read ${fileNames.join(', ')}`.slice(0, 80) : `Read ${fileIds.length} pinned file${fileIds.length === 1 ? '' : 's'}`,
    config: { intent: 'read in full on every run', files: fileNames } });

  if ((agent.tools || []).includes('RSS feed')) push({ type: 'action', label: 'Read your feed', actionType: 'rss_fetch', config: { intent: 'the latest items from your connected RSS feed', limit: 10 } });
  if ((agent.tools || []).some(tool => /web|edgar|scholar/i.test(tool))) {
    const site = (agent.tools || []).includes('SEC EDGAR') ? ' site:sec.gov' : (agent.tools || []).includes('Google Scholar') ? ' site:arxiv.org OR site:semanticscholar.org OR site:ncbi.nlm.nih.gov' : '';
    // Real research: several planned queries, the best pages read (engine/integrations.js deepSearch).
    push({ type: 'action', label: 'Research the web', actionType: 'web_search', config: { intent: 'look up current information for the request', queryTemplate: `{{request}}${site}`, count: 6, deep: true, site, agentName: agent.name, agentRole: agent.role } });
  }

  push({ type: 'ai', label: agent.name, config: {
    intent: agent.role,
    script: (agent.instructions || '').trim() + OUTPUT_STYLE,
    model: agent.model && agent.model !== 'auto' ? agent.model : undefined, maxTokens: agent.tier === 'expert' ? 8000 : 6000, reasoning: 'medium', ...(agent.tier === 'expert' ? { expert: true } : {}), knowledgeChars: 9000, knowledgeTotal: 30000,
  } });

  // What happens after: carried out by the app when the result lands.
  const emails = agent.formatMode === 'custom' ? (agent.formats || []).includes('email') : true;
  if (agent.autoSend && emails) push({ type: 'action', actionType: 'app_step', label: 'Send the email', config: { intent: 'emails with an address go out as soon as they’re written (Gmail)' } });
  if ((agent.writes || []).length) push({ type: 'action', actionType: 'app_step', label: `Update ${agent.writes.map(colLabel).join(', ')}`.slice(0, 80), config: { intent: 'rows it produced are added or updated on the dashboard' } });
  if (agent.after) push({ type: 'action', actionType: 'app_step', label: agent.after.slice(0, 80), config: { intent: 'applied when its action is done (sent, posted), so the app stays in step' } });

  return { nodes, edges };
}

/** The AI node an agent's instructions live in (the last ai node). */
export function mainAiNode(workflow) {
  const ais = (workflow?.nodes || []).filter(n => n.type === 'ai');
  return ais[ais.length - 1] || null;
}

/**
 * Keep the graph in step with edits made in Settings (instructions, model).
 * Only touches the main AI node, so a hand-edited graph keeps its structure.
 */
export function syncAgentWorkflow(agent, inst = null) {
  // A graph nobody has edited by hand is rebuilt, so tool and trigger
  // changes show up as nodes.
  if (!agent.workflow?.nodes?.length || !agent.customWorkflow) return { ...agent, workflow: buildAgentWorkflow(agent, inst) };
  const workflow = JSON.parse(JSON.stringify(agent.workflow));
  // A hand-edited graph keeps its steps, but its triggers, memory and files
  // always match the agent's settings (they're set from the brief).
  const fresh = buildAgentWorkflow(agent, inst);
  const oldTriggers = new Set(workflow.nodes.filter(n => n.type === 'trigger').map(n => n.id));
  const targets = [...new Set(workflow.edges.filter(e => oldTriggers.has(e.from)).map(e => e.to))];
  if (!targets.length) { const firstStep = workflow.nodes.find(n => n.type !== 'trigger'); if (firstStep) targets.push(firstStep.id); }
  const newTriggers = fresh.nodes.filter(n => n.type === 'trigger').map(n => ({ ...n, id: `t${n.id.slice(1)}-${Date.now().toString(36).slice(-3)}` }));
  workflow.nodes = [...newTriggers, ...workflow.nodes.filter(n => !oldTriggers.has(n.id))];
  workflow.edges = [...newTriggers.flatMap(t => targets.map(to => ({ from: t.id, to }))), ...workflow.edges.filter(e => !oldTriggers.has(e.from))];
  for (const kind of ['memory_read', 'read_files']) {
    const now = fresh.nodes.find(n => n.actionType === kind), node = workflow.nodes.find(n => n.actionType === kind);
    if (now && node) { node.label = now.label; node.config = now.config; }
  }
  const ai = mainAiNode(workflow);
  if (ai) {
    ai.label = agent.name;
    ai.config = { ...(ai.config || {}),
      intent: agent.role,
      script: (agent.instructions || '').trim() + OUTPUT_STYLE,
      model: agent.model && agent.model !== 'auto' ? agent.model : undefined, maxTokens: agent.tier === 'expert' ? 8000 : 6000, reasoning: 'medium', ...(agent.tier === 'expert' ? { expert: true } : {}), knowledgeChars: 9000, knowledgeTotal: 30000 };
  }
  return { ...agent, workflow };
}
