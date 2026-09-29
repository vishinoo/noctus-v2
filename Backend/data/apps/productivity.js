/**
 * The Explore line-up: productivity templates by Noctus, each built around
 * one real problem in someone's week and the agents that take it off their
 * plate. Every one follows the same rules the builder uses:
 *
 *   - every list has options and links, so entering data is picking (and "/"
 *     opens a form with a dropdown per field)
 *   - uploads land on the record they belong to (a syllabus on its course)
 *   - each agent has one clear job, a plain-words brief, the facts it must
 *     get right (filled in by whoever adds it), and what changes in the app
 *     after it acts, so the dashboard is always right without busywork
 *   - schedules start off (an app someone is trying out never spends runs on
 *     its own); watches on real data start on
 *
 * Dates in the sample data sit around late September / October 2026.
 */

const sched = (cron, label, task) => ({ type: 'schedule', cron, label, task, on: false });
const watch = (when, task) => ({ type: 'data', when, task, on: true });
const upload = (uploads, task) => ({ type: 'upload', uploads, task, on: true });
const fact = (label, value = '') => ({ label, value });

export const PRODUCTIVITY_APPS = [

// ═══════════════════════════════════════════════════════════ COURSE MANAGER
{
  id: 'semester', name: 'Course Manager', by: 'noctus', builtin: true,
  icon: 'cap', tint: '#3b5bdb', category: 'School', layout: 'generic',
  tagline: 'Every course, deadline and exam in one place, with a plan that gets you to the grade you want.',
  stats: { adds: 0, likes: 0, runs: 0 },
  integrations: ['gcal', 'gmail', 'gdrive'],
  readme: `## The problem
Five courses, five syllabi, deadlines in three different portals, and the exam you forgot about until Tuesday. Keeping track of school is a second job.

## What it does
Upload each syllabus and Course Manager fills in the course, the professor and every graded deadline with its weight. From then on it plans your week around what's due and what's worth the most, builds quizzes and practice exams from your own lecture notes, and tells you exactly what you need on the rest of the course to hit your target grade.

## How it works
1. **Upload your syllabi.** The Syllabus Reader adds each course and all its deadlines, weights included.
2. **Upload lectures under their course.** Quizzes, flashcards and practice exams come from your material, course by course.
3. **Sunday evening, it plans your week** on your calendar, heaviest and most urgent work first.
4. **When something is urgent,** it breaks it into steps tonight, and can write the extension request to your professor for you to send.

## Built for
University and college students juggling four or more courses who want to stop being surprised by deadlines.`,
  uploads: [
    { key: 'syllabi',  label: 'Syllabi',                     exts: ['pdf', 'docx', 'txt', 'md'], to: 'Courses & deadlines', linkTo: 'courses' },
    { key: 'lectures', label: 'Lecture notes & slides',      exts: ['pdf', 'docx', 'txt', 'md'], to: 'Study material', linkTo: 'courses' },
    { key: 'graded',   label: 'Graded work & feedback',      exts: ['pdf', 'docx'],             to: 'Weak topics', linkTo: 'courses' },
  ],
  collections: {
    courses: { label: 'Courses', fields: ['code', 'name', 'professor', 'professor_email', 'current_grade', 'target_grade', 'next_exam'],
      types: { current_grade: 'percent', target_grade: 'percent', next_exam: 'date' } },
    assignments: { label: 'Assignments', fields: ['title', 'course', 'type', 'due', 'weight', 'urgency', 'status', 'grade'],
      types: { due: 'date', weight: 'percent', grade: 'percent', status: 'status' },
      options: {
        type: ['Assignment', 'Problem set', 'Essay', 'Lab', 'Reading', 'Quiz', 'Midterm', 'Final', 'Presentation'],
        urgency: ['Urgent', 'Soon', 'Normal', 'Not urgent'],
        status: ['To do', 'In progress', 'Submitted', 'Graded', 'Extension requested'],
      },
      refs: { course: 'courses' } },
  },
  sample: {
    courses: [
      { code: 'FIN 312', name: 'Corporate Finance', professor: 'Dr. Alvarez', professor_email: 'alvarez@university.example', current_grade: 84, target_grade: 88, next_exam: '2026-10-19' },
      { code: 'PSYC 241', name: 'Social Psychology', professor: 'Dr. Okafor', professor_email: 'okafor@university.example', current_grade: 78, target_grade: 85, next_exam: '2026-10-22' },
      { code: 'CS 220', name: 'Data Structures', professor: 'Prof. Lindqvist', professor_email: 'lindqvist@university.example', current_grade: 91, target_grade: 90, next_exam: '2026-10-27' },
      { code: 'BUS 303', name: 'Business Law', professor: 'Prof. Chen', professor_email: 'chen@university.example', current_grade: 73, target_grade: 80, next_exam: '2026-10-15' },
    ],
    assignments: [
      { title: 'Problem Set 4', course: 'FIN 312', type: 'Problem set', due: '2026-09-29', weight: 5, urgency: 'Urgent', status: 'In progress', grade: '' },
      { title: 'Chapter 7 reading response', course: 'PSYC 241', type: 'Reading', due: '2026-09-30', weight: 2, urgency: 'Soon', status: 'To do', grade: '' },
      { title: 'Linked lists lab', course: 'CS 220', type: 'Lab', due: '2026-10-02', weight: 4, urgency: 'Soon', status: 'To do', grade: '' },
      { title: 'Contract law case brief', course: 'BUS 303', type: 'Essay', due: '2026-10-06', weight: 15, urgency: 'Normal', status: 'To do', grade: '' },
      { title: 'Midterm', course: 'BUS 303', type: 'Midterm', due: '2026-10-15', weight: 30, urgency: 'Normal', status: 'To do', grade: '' },
      { title: 'Quiz 2', course: 'FIN 312', type: 'Quiz', due: '2026-09-19', weight: 5, urgency: 'Not urgent', status: 'Graded', grade: 82 },
    ],
  },
  commands: [
    { name: '/plan', args: '[week]', description: 'Plan your week around what’s due and what’s worth most', example: '/plan this week', agent: 'planner', output: 'Study plan' },
    { name: '/quiz', args: '<course>', description: 'A quiz from that course’s own lectures', example: '/quiz FIN 312', agent: 'coach', output: 'Quiz' },
    { name: '/flashcards', args: '<course>', description: 'Flashcards of the terms and formulas you need', example: '/flashcards PSYC 241', agent: 'coach', output: 'Flashcards' },
    { name: '/exam', args: '<course>', description: 'A timed practice exam weighted to your weak topics', example: '/exam BUS 303', agent: 'coach', output: 'Practice exam' },
    { name: '/grades', args: '[course]', description: 'Where you stand, and what you need to hit your target', example: '/grades', agent: 'strategist', output: 'Grade plan' },
    { name: '/extension', args: '<title>', description: 'Write the extension request to the professor', example: '/extension Contract law case brief', agent: 'strategist', output: 'Email' },
    { name: '/add-assignment', args: '<title> | <course> | <type> | <due> | <weight> | <urgency>', description: 'Add an assignment or exam', example: '/add-assignment Essay 2 | PSYC 241 | Essay | 2026-10-20 | 10 | Normal', output: 'Note',
      effect: { type: 'add', collection: 'assignments', fields: { title: '$1', course: '$2', type: '$3', due: '$4', weight: '$5', urgency: '$6', status: 'To do' } } },
    { name: '/add-course', args: '<code> | <name> | <professor> | <professor_email> | <target_grade>', description: 'Add a course', example: '/add-course ECON 201 | Macroeconomics | Dr. Patel | patel@university.example | 85', output: 'Note',
      effect: { type: 'add', collection: 'courses', fields: { code: '$1', name: '$2', professor: '$3', professor_email: '$4', target_grade: '$5' }, unique: 'code' } },
    { name: '/done', args: '<title>', description: 'Mark an assignment submitted', example: '/done Problem Set 4', output: 'Note',
      effect: { type: 'update', collection: 'assignments', match: { title: '$args' }, set: { status: 'Submitted' } } },
  ],
  agents: [
    { key: 'reader', name: 'Syllabus Reader', role: 'Turns each syllabus into a course and every graded deadline', model: 'auto',
      brief: 'Whenever I upload a syllabus, add the course (code, name, professor and their email) and every graded item in it (title, type, due date, weight), so nothing on the syllabus lives only in a PDF.',
      automations: [upload(['syllabi'], 'Add this course and every graded deadline from the syllabus.')],
      tools: ['Uploads'], writes: ['courses', 'assignments'],
      instructions: 'Read the uploaded syllabus. Add the course once (code exactly as printed, name, professor, professor_email). Then add every graded item as its own assignment: title as the syllabus names it, the course code, the type from the list, the due date as YYYY-MM-DD (resolve "Week 6" or "Oct 14" against the term dates in the syllabus and today\'s date; if a date is truly unknown leave it empty and say so), the weight in percent, urgency Normal and status To do. Readings that aren\'t graded are left out. Finish with a short table of what you added and the three biggest-weight items, and list anything the syllabus left ambiguous so the student can check it.' },
    { key: 'planner', name: 'Study Planner', role: 'Plans your week on the calendar around deadlines and weights', model: 'auto',
      brief: 'Every Sunday at 6:00 pm, plan my week around what\'s due, heaviest and most urgent first, and put the study sessions on my calendar so I just follow them.',
      automations: [sched('0 18 * * 0', 'Sundays 6:00 pm', 'Plan the coming week of study around every deadline.')],
      tools: ['Uploads'], facts: [fact('Hours I can study on weekdays', '3'), fact('Days I don\'t study', 'None')],
      instructions: 'Plan the next 7 days from today. Start from the assignments that are not Submitted or Graded, ranked by due date, weight and urgency; include exam preparation in the days before each course\'s next_exam (spread over at least 3 days for a midterm or final). Size each session realistically (a problem set 2-3 h, an essay 4-8 h over several days, a 5% reading 1 h). Respect the hours and days-off facts, never schedule after 11 pm, and leave slack before anything worth 20% or more. Return the plan as calendar events with real dates, times and lengths, each titled "<course> · <what>", with one line above on the week\'s priorities. If the week can\'t fit, say what to drop or ask an extension for.' },
    { key: 'coach', name: 'Exam Coach', role: 'Quizzes, flashcards and practice exams from your own lectures', model: 'auto',
      brief: 'When I ask, quiz me or build flashcards and practice exams from that course\'s own lecture notes, weighted to the topics I got wrong on graded work.',
      tools: ['Uploads', 'Knowledge'],
      instructions: 'Work only from the files filed under the requested course (lectures first, then graded work to find weak topics), and name the file each question comes from. /quiz: 8 questions, mostly application not recall, each with the correct answer and why the others are wrong. /flashcards: 15-25 cards of terms, formulas and distinctions the exam is likely to test. /exam: a realistic timed exam (sections, points, time limit) weighted to weak topics, with the answer key hidden at the end. If the course has no lecture files yet, say so in one line and use general course knowledge, clearly marked.' },
    { key: 'strategist', name: 'Grade Strategist', role: 'Works out what you need to hit your target, and handles extension requests', model: 'auto',
      brief: 'When something turns Urgent, break it into steps I can do tonight. When I ask, show where I stand in each course and what I need on the rest to hit @[Target grades], and write any extension request to the professor for me to send.',
      automations: [watch({ collection: 'assignments', field: 'urgency', op: '==', value: 'Urgent' }, 'Break this urgent assignment into steps I can finish tonight, and say if an extension is worth asking for.')],
      tools: ['Uploads'], writes: ['assignments'], facts: [fact('Target grades', 'The target_grade on each course'), fact('Your name')],
      after: 'Sets the assignment to Extension requested once the email is sent',
      instructions: 'For an urgent assignment: a checklist of 4-8 concrete steps with time estimates that finish it before the due date, and one line on whether an extension is worth asking for. For /grades: per course, the weighted grade so far from Graded assignments, the weight still to come, and the average needed on the remaining work to reach target_grade, as a table and a bar chart; flag any course where the target needs more than 95%. When a course has a current_grade but little graded work recorded, treat current_grade as the grade on the work done so far and say the weights are estimated. Compute the table first and make every sentence agree with it. For /extension: write the email to the course\'s professor_email: polite, specific reason, the new date you propose (2-4 days later), signed with the student\'s name; in its updates set that assignment\'s status to Extension requested. Never invent grades.' },
  ],
  dashboard: [
    { id: 'w1', type: 'banner', cols: 4, subtitle: 'Your semester, planned around what matters most.', buttons: [{ label: 'Plan my week', command: '/plan this week' }, { label: 'Quiz me', command: '/quiz ' }, { label: 'Where do I stand?', command: '/grades' }] },
    { id: 'w2', type: 'kpis', cols: 4, items: [
      { label: 'To do', collection: 'assignments', agg: 'count', where: { field: 'status', equals: 'To do' } },
      { label: 'Urgent', collection: 'assignments', agg: 'count', where: { field: 'urgency', equals: 'Urgent' } },
      { label: 'Avg grade', collection: 'courses', agg: 'avg', field: 'current_grade', format: 'percent' },
      { label: 'Courses', collection: 'courses', agg: 'count' } ] },
    { id: 'w3', type: 'table', cols: 3, title: 'Assignments', collection: 'assignments', columns: ['title', 'course', 'type', 'due', 'weight', 'urgency', 'status'], editable: true },
    { id: 'w4', type: 'actions', cols: 1, title: 'Do it now', buttons: [
      { label: 'Plan my week', command: '/plan this week', icon: 'cal' }, { label: 'Quiz me', command: '/quiz ', icon: 'quiz' },
      { label: 'Practice exam', command: '/exam ', icon: 'checksq' }, { label: 'Add assignment', command: '/add-assignment ', icon: 'plus' } ] },
    { id: 'w5', type: 'board', cols: 4, title: 'Where everything is', collection: 'assignments', groupBy: 'status', lanes: ['To do', 'In progress', 'Submitted', 'Graded'] },
    { id: 'w6', type: 'chart', cols: 2, title: 'Grade vs target', collection: 'courses', x: 'code', y: 'current_grade', kind: 'bar' },
    { id: 'w7', type: 'latest', cols: 2, title: 'Latest from your agents' },
  ],
},

// ═══════════════════════════════════════════════════════════ INTERNSHIPS
{
  id: 'internships', name: 'Internship Tracker', by: 'noctus', builtin: true,
  icon: 'brief', tint: '#6d28d9', category: 'Career', layout: 'generic',
  tagline: 'Every application, deadline and follow-up tracked, with the writing done for you.',
  stats: { adds: 0, likes: 0, runs: 0 },
  integrations: ['gmail', 'gcal', 'web'],
  readme: `## The problem
Recruiting season means 40 applications, 40 deadlines, a spreadsheet you stopped updating in week two, and recruiters you forgot to follow up with.

## What it does
Internship Tracker is your pipeline. Add a posting and it tailors your resume bullets and cover letter to it and writes the application email to the recruiter, so applying is one click. It chases the ones that went quiet, preps you the moment an interview is booked, and finds new postings that fit.

## How it works
1. **Upload your resume** once. Everything it writes is built from it and never invents experience.
2. **Add postings** (or let the scout find them). Upload a posting PDF and it's filed on the right application.
3. **\`/apply\`** writes everything; when you send the email the application moves to Applied by itself.
4. **Automatic follow-through:** a quiet application gets a follow-up drafted, and an interview gets a prep pack and calendar sessions.

## Built for
Students applying to internships and new-grad roles who want a real system instead of a spreadsheet.`,
  uploads: [
    { key: 'resume',   label: 'Resume',                 exts: ['pdf', 'docx'],             to: 'Your profile' },
    { key: 'postings', label: 'Job postings',           exts: ['pdf', 'txt', 'md', 'docx'], to: 'Applications', linkTo: 'applications' },
    { key: 'writing',  label: 'Past cover letters',     exts: ['pdf', 'docx', 'txt', 'md'], to: 'Your voice' },
  ],
  collections: {
    applications: { label: 'Applications', fields: ['company', 'role', 'stage', 'priority', 'deadline', 'applied_on', 'contact_name', 'contact_email', 'link', 'next_step'],
      types: { deadline: 'date', applied_on: 'date', link: 'url', stage: 'status' },
      options: { stage: ['Wishlist', 'Applied', 'Online test', 'Interview', 'Offer', 'Rejected'], priority: ['Dream', 'Target', 'Safety'] } },
    contacts: { label: 'Contacts', fields: ['name', 'company', 'email', 'how_we_met', 'last_contact'],
      types: { last_contact: 'date' }, options: { how_we_met: ['Career fair', 'LinkedIn', 'Alumni', 'Referral', 'Info session', 'Cold email'] }, refs: { company: 'applications' } },
  },
  sample: {
    applications: [
      { company: 'Stripe', role: 'Strategy & Ops Intern', stage: 'Applied', priority: 'Dream', deadline: '2026-10-01', applied_on: '2026-09-12', contact_name: 'Maya Chen', contact_email: 'maya.chen@stripe.example', link: '', next_step: 'Follow up if no reply by Oct 1' },
      { company: 'Shopify', role: 'Product Intern', stage: 'Interview', priority: 'Target', deadline: '', applied_on: '2026-09-05', contact_name: 'Ravi Patel', contact_email: 'ravi@shopify.example', link: '', next_step: 'Interview Oct 2, 2 pm' },
      { company: 'Deloitte', role: 'Consulting Summer Analyst', stage: 'Online test', priority: 'Target', deadline: '2026-09-30', applied_on: '2026-09-15', contact_name: '', contact_email: '', link: '', next_step: 'Finish online assessment' },
      { company: 'Figma', role: 'Business Analyst Intern', stage: 'Wishlist', priority: 'Dream', deadline: '2026-10-10', applied_on: '', contact_name: '', contact_email: '', link: '', next_step: 'Tailor resume' },
      { company: 'RBC', role: 'Technology Co-op', stage: 'Wishlist', priority: 'Safety', deadline: '2026-10-18', applied_on: '', contact_name: '', contact_email: '', link: '', next_step: '' },
    ],
    contacts: [
      { name: 'Maya Chen', company: 'Stripe', email: 'maya.chen@stripe.example', how_we_met: 'Career fair', last_contact: '2026-09-12' },
      { name: 'Ravi Patel', company: 'Shopify', email: 'ravi@shopify.example', how_we_met: 'Alumni', last_contact: '2026-09-20' },
    ],
  },
  commands: [
    { name: '/apply', args: '<company>', description: 'Tailored bullets, cover letter and the application email', example: '/apply Figma', agent: 'writer', output: 'Application' },
    { name: '/follow-up', args: '<company>', description: 'Write the follow-up to the recruiter', example: '/follow-up Stripe', agent: 'writer', output: 'Follow-up' },
    { name: '/prep', args: '<company>', description: 'Interview practice with feedback, and prep on your calendar', example: '/prep Shopify', agent: 'coach', output: 'Interview prep' },
    { name: '/scout', args: '[kind of role]', description: 'Find new postings that fit your resume', example: '/scout product internships in Toronto', agent: 'scout', output: 'New postings' },
    { name: '/add-application', args: '<company> | <role> | <priority> | <deadline> | <link>', description: 'Add a posting to track', example: '/add-application Notion | Ops Intern | Target | 2026-10-12 | ', output: 'Note',
      effect: { type: 'add', collection: 'applications', fields: { company: '$1', role: '$2', priority: '$3', deadline: '$4', link: '$5', stage: 'Wishlist' }, unique: 'company' } },
    { name: '/move', args: '<company> | <stage>', description: 'Move an application to a new stage', example: '/move Deloitte | Interview', output: 'Note',
      effect: { type: 'update', collection: 'applications', match: { company: '$1' }, set: { stage: '$2' } } },
  ],
  agents: [
    { key: 'writer', name: 'Application Writer', role: 'Writes every application and follow-up, ready to send', model: 'auto',
      brief: 'When I ask, tailor my /[Resume] bullets and cover letter to the posting and write the application email to its recruiter. When I send it, move the application to Applied with today\'s date.',
      tools: ['Uploads'], writes: ['applications'], facts: [fact('Your name'), fact('School and program'), fact('Graduation date')],
      after: 'Moves the application to Applied with today’s date once it’s sent',
      instructions: 'Work only from the uploaded resume, past cover letters (for voice) and the posting filed on that application; never add experience, titles or numbers the candidate doesn\'t have. /apply: (1) the 4-6 resume bullets that matter for this role, rewritten and ready to paste, (2) a one-page cover letter that is specific to the company (one real reason they want it, two stories from the resume mapped to the posting\'s asks), (3) the application email to the contact_email on the board, with the cover letter in the body; its updates set stage Applied and applied_on today. /follow-up: a short follow-up to the contact, referring to when they applied and one new, relevant thing; its updates set next_step to "Followed up <today>". Leave the address empty if the board has none and say where to find the recruiter.' },
    { key: 'chaser', name: 'Follow-up Chaser', role: 'Catches applications that went quiet and drafts the nudge', model: 'auto',
      brief: 'Every weekday at 9:00 am, find applications I sent more than 7 days ago with no reply, and write the follow-up to each recruiter so I just press Send.',
      automations: [sched('0 9 * * 1-5', 'Weekdays 9:00 am', 'Find applications quiet for 7+ days and write each follow-up.')],
      tools: ['Uploads'], facts: [fact('Your name')],
      after: 'Notes the follow-up date on the application once it’s sent',
      instructions: 'Look at applications with stage Applied whose applied_on is 7 or more days before today and whose next_step doesn\'t already say they were followed up. For each one with a contact_email, write a 3-4 sentence follow-up in the candidate\'s voice with one clear ask; its updates set next_step to "Followed up <today>". List the ones without a contact and suggest where to find one (LinkedIn search terms). If nothing is quiet, say so in one line.' },
    { key: 'coach', name: 'Interview Coach', role: 'Preps you the moment an interview is booked', model: 'auto',
      brief: 'Whenever an application moves to Interview, build my prep: likely questions I answer out loud with feedback, what to know about the company, and prep sessions on my calendar before the date.',
      automations: [watch({ collection: 'applications', field: 'stage', op: '==', value: 'Interview' }, 'Build the interview prep for this application.')],
      tools: ['Web search', 'Uploads'],
      instructions: 'Build a prep pack for the application: what the company and team do and care about right now (from the web, cite links), then a practice round of 6-8 likely questions (behavioural and role-specific, most likely first) for the candidate to answer in their own words, each with what a strong answer covers and a model answer built from a real story in the resume. Add five sharp questions to ask them. If the interview date is in next_step, put two 45-minute prep sessions on the calendar before it.' },
    { key: 'scout', name: 'Posting Scout', role: 'Finds open postings that fit your resume', model: 'auto',
      brief: 'When I ask (or every Monday morning if I switch it on), find open internships that fit my resume and the roles already on my board, and add the good ones to my Wishlist.',
      automations: [sched('0 8 * * 1', 'Mondays 8:00 am', 'Find five new postings that fit.')],
      tools: ['Web search'], writes: ['applications'],
      instructions: 'Search for open internship and new-grad postings that match the resume and the kinds of roles already on the board (and any request detail like location or field). Skip anything already on the board, closed postings, and roles needing far more experience. For each good fit add an application: company, role, stage Wishlist, priority (Dream / Target / Safety by fit and selectivity), deadline if stated, and the link. Show a short table of what you added with one line on why each fits.' },
  ],
  dashboard: [
    { id: 'w1', type: 'banner', cols: 4, subtitle: 'Apply in one click. Never forget a follow-up.', buttons: [{ label: 'Apply to one', command: '/apply ' }, { label: 'Find postings', command: '/scout ' }, { label: 'Add posting', command: '/add-application ' }] },
    { id: 'w2', type: 'kpis', cols: 4, items: [
      { label: 'Applied', collection: 'applications', agg: 'count', where: { field: 'stage', equals: 'Applied' } },
      { label: 'Interviews', collection: 'applications', agg: 'count', where: { field: 'stage', equals: 'Interview' } },
      { label: 'Offers', collection: 'applications', agg: 'count', where: { field: 'stage', equals: 'Offer' } },
      { label: 'On the list', collection: 'applications', agg: 'count' } ] },
    { id: 'w3', type: 'board', cols: 4, title: 'Pipeline', collection: 'applications', groupBy: 'stage', lanes: ['Wishlist', 'Applied', 'Online test', 'Interview', 'Offer'] },
    { id: 'w4', type: 'table', cols: 3, title: 'Applications', collection: 'applications', columns: ['company', 'role', 'stage', 'priority', 'deadline', 'next_step'], editable: true, rowCommand: { label: 'Apply', command: '/apply {company}' } },
    { id: 'w5', type: 'actions', cols: 1, title: 'Do it now', buttons: [
      { label: 'Apply to one', command: '/apply ', icon: 'mail' }, { label: 'Follow up', command: '/follow-up ', icon: 'refresh' },
      { label: 'Interview prep', command: '/prep ', icon: 'bulb' }, { label: 'Find postings', command: '/scout ', icon: 'search' } ] },
    { id: 'w6', type: 'donut', cols: 2, title: 'By priority', collection: 'applications', groupBy: 'priority' },
    { id: 'w7', type: 'latest', cols: 2, title: 'Latest from your agents' },
  ],
},

// ═══════════════════════════════════════════════════════════ WEEK PLANNER
{
  id: 'week', name: 'Week Planner', by: 'noctus', builtin: true,
  icon: 'cal', tint: '#0f766e', category: 'Productivity', layout: 'generic',
  tagline: 'Dump every task in; get a week that actually fits, on your calendar.',
  stats: { adds: 0, likes: 0, runs: 0 },
  integrations: ['gcal', 'gmail'],
  readme: `## The problem
A to-do list isn't a plan. Forty tasks, no idea which three matter today, and a calendar that fills up before the real work happens.

## What it does
Week Planner turns your list into a schedule. Every Sunday it time-blocks the week on your calendar, deep work in your best hours and admin batched together, sized to your real estimates. Each morning you get today's three priorities. Big vague tasks get broken into steps you can start, and Friday's review tells you what got done and what rolls over.

## How it works
1. **Add tasks** in seconds (project, priority, estimate, deadline), or just tell the app in plain words.
2. **\`/plan week\`** (or Sunday evening, automatically) puts the week on your calendar.
3. **\`/today\`** gives the three things that matter today, in order.
4. **\`/break\`** splits a big task into small ones and adds them to the list.

## Built for
Anyone whose week is more than they can hold in their head.`,
  uploads: [
    { key: 'notes', label: 'Notes & brain dumps', exts: ['txt', 'md', 'docx', 'pdf'], to: 'Tasks' },
    { key: 'lists', label: 'Task lists (spreadsheet)', exts: ['csv', 'xlsx'], to: 'Tasks', importTo: 'tasks' },
  ],
  collections: {
    tasks: { label: 'Tasks', fields: ['task', 'project', 'priority', 'energy', 'estimate_min', 'due', 'status'],
      types: { estimate_min: 'number', due: 'date', status: 'status' },
      options: { priority: ['High', 'Medium', 'Low'], energy: ['Deep work', 'Admin', 'Quick win', 'Meeting'], status: ['To do', 'Doing', 'Done'] } },
  },
  sample: {
    tasks: [
      { task: 'Write the Q4 plan draft', project: 'Work', priority: 'High', energy: 'Deep work', estimate_min: 120, due: '2026-10-01', status: 'To do' },
      { task: 'Reply to landlord about lease', project: 'Life', priority: 'Medium', energy: 'Quick win', estimate_min: 15, due: '2026-09-29', status: 'To do' },
      { task: 'Book dentist', project: 'Life', priority: 'Low', energy: 'Quick win', estimate_min: 10, due: '', status: 'To do' },
      { task: 'Review Sam’s pull request', project: 'Work', priority: 'High', energy: 'Deep work', estimate_min: 45, due: '2026-09-29', status: 'Doing' },
      { task: 'Expense report for September', project: 'Work', priority: 'Medium', energy: 'Admin', estimate_min: 30, due: '2026-09-30', status: 'To do' },
      { task: 'Gym x3', project: 'Health', priority: 'Medium', energy: 'Meeting', estimate_min: 180, due: '', status: 'To do' },
    ],
  },
  commands: [
    { name: '/plan', args: 'week', description: 'Time-block the week on your calendar', example: '/plan week', agent: 'planner', output: 'Week plan' },
    { name: '/today', args: '', description: 'The three things that matter today, in order', example: '/today', agent: 'daily', output: 'Today' },
    { name: '/break', args: '<task>', description: 'Split a big task into steps you can start', example: '/break Write the Q4 plan draft', agent: 'daily', output: 'Steps' },
    { name: '/review', args: '', description: 'What got done this week, and what rolls over', example: '/review', agent: 'reviewer', output: 'Weekly review' },
    { name: '/add-task', args: '<task> | <project> | <priority> | <energy> | <estimate_min> | <due>', description: 'Add a task', example: '/add-task Draft newsletter | Work | Medium | Deep work | 60 | 2026-10-03', output: 'Note',
      effect: { type: 'add', collection: 'tasks', fields: { task: '$1', project: '$2', priority: '$3', energy: '$4', estimate_min: '$5', due: '$6', status: 'To do' } } },
    { name: '/done', args: '<task>', description: 'Mark a task done', example: '/done Book dentist', output: 'Note',
      effect: { type: 'update', collection: 'tasks', match: { task: '$args' }, set: { status: 'Done' } } },
  ],
  agents: [
    { key: 'planner', name: 'Week Planner', role: 'Time-blocks the week on your calendar', model: 'auto',
      brief: 'Every Sunday at 6:00 pm, turn my open tasks into a week on my calendar: deep work in @[Best focus hours], admin batched, meetings respected, nothing past @[Latest I work].',
      automations: [sched('0 18 * * 0', 'Sundays 6:00 pm', 'Plan the coming week on my calendar.')],
      tools: ['Uploads'], facts: [fact('Best focus hours', '9:00–11:30 am'), fact('Latest I work', '6:00 pm'), fact('Work days', 'Mon–Fri')],
      instructions: 'Plan the next 7 days from the tasks that aren\'t Done. Order by due date, then priority. Put Deep work tasks in the best focus hours in blocks of 45-120 min (split long ones across days), batch Admin and Quick wins into one or two 30-45 min blocks per day, and keep 20% of each day free for the unexpected. Only use work days unless a task is due sooner. Return calendar events with real dates, times and lengths titled "<project> · <task>", plus one line on what won\'t fit and what to drop or delegate.' },
    { key: 'daily', name: 'Daily Focus', role: 'Picks today’s top three and breaks big tasks down', model: 'auto',
      brief: 'Every weekday at 7:30 am, tell me the three things that matter today, in order. When I ask, break a big task into small steps and add them to my list.',
      automations: [sched('30 7 * * 1-5', 'Weekdays 7:30 am', 'Pick today’s three priorities.')],
      tools: ['Uploads'], writes: ['tasks'],
      instructions: '/today and the morning run: a checklist of the three tasks that matter most today (due soonest and highest priority first, one Deep work task at most), each with why it\'s today and a 5-minute first step, then quick wins that fit in gaps. /break: split the named task into 3-8 concrete steps of 15-60 minutes each, and add each as a task in the same project with the parent\'s priority, energy and due date, status To do.' },
    { key: 'reviewer', name: 'Weekly Review', role: 'Shows what got done and resets next week', model: 'auto',
      brief: 'Every Friday at 4:00 pm, show me what got done this week by project, what\'s rolling over, and what to drop.',
      automations: [sched('0 16 * * 5', 'Fridays 4:00 pm', 'Write this week’s review.')],
      tools: ['Uploads'], writes: ['tasks'],
      instructions: 'Summarise the week: tasks Done by project (a small table and a bar chart of minutes done per project), what is still open and overdue, and the one pattern worth changing (e.g. deep work keeps slipping to Friday). Recommend 1-3 tasks to drop or push, and lower their priority to Low in the data block if they are clearly stale. Keep it under 250 words.' },
  ],
  dashboard: [
    { id: 'w1', type: 'banner', cols: 4, subtitle: 'Your list, turned into a week that fits.', buttons: [{ label: 'Plan my week', command: '/plan week' }, { label: 'What’s today?', command: '/today' }, { label: 'Add task', command: '/add-task ' }] },
    { id: 'w2', type: 'kpis', cols: 4, items: [
      { label: 'Open', collection: 'tasks', agg: 'count', where: { field: 'status', equals: 'To do' } },
      { label: 'In progress', collection: 'tasks', agg: 'count', where: { field: 'status', equals: 'Doing' } },
      { label: 'High priority', collection: 'tasks', agg: 'count', where: { field: 'priority', equals: 'High' } },
      { label: 'Done', collection: 'tasks', agg: 'count', where: { field: 'status', equals: 'Done' } } ] },
    { id: 'w3', type: 'board', cols: 4, title: 'This week', collection: 'tasks', groupBy: 'status', lanes: ['To do', 'Doing', 'Done'] },
    { id: 'w4', type: 'table', cols: 3, title: 'All tasks', collection: 'tasks', columns: ['task', 'project', 'priority', 'energy', 'estimate_min', 'due'], editable: true, rowCommand: { label: 'Break down', command: '/break {task}' } },
    { id: 'w5', type: 'form', cols: 1, title: 'Quick add', collection: 'tasks', fields: ['task', 'project', 'priority', 'estimate_min'], submit: 'Add task' },
    { id: 'w6', type: 'donut', cols: 2, title: 'Time by project', collection: 'tasks', groupBy: 'project', value: 'estimate_min' },
    { id: 'w7', type: 'latest', cols: 2, title: 'Today’s focus' },
  ],
},

// ═══════════════════════════════════════════════════════════ MEETINGS
{
  id: 'meetings', name: 'Meeting Follow-ups', by: 'noctus', builtin: true,
  icon: 'list', tint: '#b45309', category: 'Productivity', layout: 'generic',
  tagline: 'Notes in, action items out, recap sent, and nothing falls through the cracks.',
  stats: { adds: 0, likes: 0, runs: 0 },
  integrations: ['gmail', 'gcal', 'slack'],
  readme: `## The problem
Great meeting, clear decisions, and then nobody writes the recap, the action items live in someone's notebook, and two weeks later nothing happened.

## What it does
Upload the notes or transcript and Meeting Follow-ups files it under the meeting, pulls out every decision and action item with an owner and a due date, and writes the recap email to the attendees, ready to send. Overdue actions get a friendly nudge to their owner. Before the next meeting, it writes the agenda from what's still open.

## How it works
1. **Add the meeting** (or let the notes create it) and upload the notes or transcript.
2. **The recap writes itself:** summary, decisions, and a table of actions, addressed to the attendees.
3. **Sending the recap** marks the meeting Recap sent.
4. **Every morning,** overdue actions get a reminder drafted to their owner.

## Built for
Team leads, project managers, founders and students running group projects.`,
  uploads: [
    { key: 'notes', label: 'Meeting notes & transcripts', exts: ['txt', 'md', 'docx', 'pdf'], to: 'Meetings', linkTo: 'meetings' },
  ],
  collections: {
    meetings: { label: 'Meetings', fields: ['title', 'date', 'attendees', 'attendee_emails', 'status'],
      types: { date: 'date', status: 'status' }, options: { status: ['Upcoming', 'Needs recap', 'Recap sent'] } },
    actions: { label: 'Action items', fields: ['action', 'owner', 'owner_email', 'meeting', 'due', 'status'],
      types: { due: 'date', status: 'status' }, options: { status: ['Open', 'Reminded', 'Done'] }, refs: { meeting: 'meetings' } },
  },
  sample: {
    meetings: [
      { title: 'Q4 planning kickoff', date: '2026-09-24', attendees: 'Priya, Jordan, Sam', attendee_emails: 'priya@team.example, jordan@team.example, sam@team.example', status: 'Recap sent' },
      { title: 'Client check-in: Harbor', date: '2026-09-25', attendees: 'Dana (Harbor), Jordan', attendee_emails: 'dana@harbor.example, jordan@team.example', status: 'Needs recap' },
      { title: 'Weekly team sync', date: '2026-10-01', attendees: 'Team', attendee_emails: '', status: 'Upcoming' },
    ],
    actions: [
      { action: 'Draft Q4 roadmap one-pager', owner: 'Priya', owner_email: 'priya@team.example', meeting: 'Q4 planning kickoff', due: '2026-09-30', status: 'Open' },
      { action: 'Share hiring plan numbers', owner: 'Sam', owner_email: 'sam@team.example', meeting: 'Q4 planning kickoff', due: '2026-09-25', status: 'Open' },
      { action: 'Send Harbor the revised proposal', owner: 'Jordan', owner_email: 'jordan@team.example', meeting: 'Client check-in: Harbor', due: '2026-09-29', status: 'Open' },
      { action: 'Book the offsite venue', owner: 'Priya', owner_email: 'priya@team.example', meeting: 'Q4 planning kickoff', due: '2026-09-22', status: 'Done' },
    ],
  },
  commands: [
    { name: '/recap', args: '<meeting>', description: 'Summary, decisions and actions, emailed to the attendees', example: '/recap Client check-in: Harbor', agent: 'recap', output: 'Recap' },
    { name: '/agenda', args: '<meeting>', description: 'The agenda, built from what’s still open', example: '/agenda Weekly team sync', agent: 'recap', output: 'Agenda' },
    { name: '/chase', args: '', description: 'Nudge the owners of overdue actions', example: '/chase', agent: 'chaser', output: 'Reminders' },
    { name: '/add-meeting', args: '<title> | <date> | <attendees> | <attendee_emails>', description: 'Add a meeting', example: '/add-meeting Design review | 2026-10-03 | Ana, Lee | ana@team.example, lee@team.example', output: 'Note',
      effect: { type: 'add', collection: 'meetings', fields: { title: '$1', date: '$2', attendees: '$3', attendee_emails: '$4', status: 'Upcoming' }, unique: 'title' } },
    { name: '/add-action', args: '<action> | <owner> | <owner_email> | <meeting> | <due>', description: 'Add an action item', example: '/add-action Send the deck | Lee | lee@team.example | Design review | 2026-10-06', output: 'Note',
      effect: { type: 'add', collection: 'actions', fields: { action: '$1', owner: '$2', owner_email: '$3', meeting: '$4', due: '$5', status: 'Open' } } },
    { name: '/done', args: '<action>', description: 'Mark an action done', example: '/done Share hiring plan numbers', output: 'Note',
      effect: { type: 'update', collection: 'actions', match: { action: '$args' }, set: { status: 'Done' } } },
  ],
  agents: [
    { key: 'recap', name: 'Recap Writer', role: 'Turns notes into decisions, owned actions and the recap email', model: 'auto',
      brief: 'Whenever I upload meeting notes or a transcript, pull out every decision and action item (owner, due date), add them to my list, and write the recap to the attendees. When I send it, mark the meeting Recap sent.',
      automations: [upload(['notes'], 'Write the recap and add the action items from these notes.')],
      tools: ['Uploads'], writes: ['meetings', 'actions'], facts: [fact('Your name')],
      after: 'Marks the meeting Recap sent once the recap is sent',
      instructions: 'From the notes filed under the meeting (or just uploaded): if the meeting isn\'t on the list yet, add it (title, date, attendees, status Needs recap). Extract every decision (one line each) and every action item with an owner and a due date (infer "by Friday" from the meeting date; if no date, give one sensible default and mark it). Add each action (owner_email from the attendees when you can match the name, status Open). Write the recap email to the attendee_emails: 3-line summary, Decisions, and an Actions table (what, who, when), signed with the user\'s name; its updates set the meeting\'s status to Recap sent. /agenda: an agenda for the named meeting from open actions and unresolved decisions, with time boxes.' },
    { key: 'chaser', name: 'Action Chaser', role: 'Nudges owners when their actions are overdue', model: 'auto',
      brief: 'Every weekday at 9:00 am, find open action items past their due date and write a short, friendly nudge to each owner. When I send it, mark the action Reminded.',
      automations: [sched('0 9 * * 1-5', 'Weekdays 9:00 am', 'Nudge the owners of overdue actions.')],
      tools: ['Uploads'], facts: [fact('Your name')],
      after: 'Marks the action Reminded once the nudge is sent',
      instructions: 'Find actions with status Open whose due date is before today. Group them by owner and write one short, friendly email per owner (to owner_email) listing their overdue items with the meeting each came from and offering help; its updates set each action\'s status to Reminded. Anything without an owner email goes in a checklist for the user to chase by hand. If nothing is overdue, say so in one line.' },
  ],
  dashboard: [
    { id: 'w1', type: 'banner', cols: 4, subtitle: 'Upload the notes. The recap and follow-ups are done for you.', buttons: [{ label: 'Write a recap', command: '/recap ' }, { label: 'Chase overdue', command: '/chase' }, { label: 'Add meeting', command: '/add-meeting ' }] },
    { id: 'w2', type: 'kpis', cols: 4, items: [
      { label: 'Open actions', collection: 'actions', agg: 'count', where: { field: 'status', equals: 'Open' } },
      { label: 'Needs recap', collection: 'meetings', agg: 'count', where: { field: 'status', equals: 'Needs recap' } },
      { label: 'Done', collection: 'actions', agg: 'count', where: { field: 'status', equals: 'Done' } },
      { label: 'Meetings', collection: 'meetings', agg: 'count' } ] },
    { id: 'w3', type: 'board', cols: 4, title: 'Action items', collection: 'actions', groupBy: 'status', lanes: ['Open', 'Reminded', 'Done'] },
    { id: 'w4', type: 'table', cols: 3, title: 'Meetings', collection: 'meetings', columns: ['title', 'date', 'attendees', 'status'], editable: true, rowCommand: { label: 'Recap', command: '/recap {title}' } },
    { id: 'w5', type: 'files', cols: 1, title: 'Notes', category: 'notes' },
    { id: 'w6', type: 'donut', cols: 2, title: 'Actions by owner', collection: 'actions', groupBy: 'owner' },
    { id: 'w7', type: 'latest', cols: 2, title: 'Latest recap' },
  ],
},

// ═══════════════════════════════════════════════════════════ BILLS
{
  id: 'bills', name: 'Bills & Subscriptions', by: 'noctus', builtin: true,
  icon: 'bank', tint: '#15803d', category: 'Life admin', layout: 'generic',
  tagline: 'Never miss a due date, and stop paying for things you don’t use.',
  stats: { adds: 0, likes: 0, runs: 0 },
  integrations: ['gmail', 'gcal'],
  readme: `## The problem
Rent, phone, three streaming services, a gym you haven't been to since March, and a credit card due date you remember the day after. Life admin leaks money and attention.

## What it does
Bills & Subscriptions keeps every recurring bill in one list with its amount and due date, reminds you before anything is due (and puts it on your calendar), shows what you spend each month, and flags subscriptions you aren't using. When you decide to cancel one, it writes the cancellation email for you.

## How it works
1. **Add your bills** in a few taps, or upload a bank or card statement and it finds the recurring charges.
2. **Every Monday** you get what's due this week, with calendar reminders.
3. **\`/cancel\`** writes the cancellation email; sending it marks the subscription Cancelled.
4. **\`/spend\`** shows where the money goes each month.

## Built for
Students and young professionals managing their own bills for the first time, and anyone with more subscriptions than they can name.`,
  uploads: [
    { key: 'statements', label: 'Bank & card statements', exts: ['pdf', 'csv', 'xlsx'], to: 'Bills' },
  ],
  collections: {
    bills: { label: 'Bills', fields: ['name', 'amount', 'frequency', 'due_day', 'category', 'autopay', 'status', 'cancel_email', 'last_used'],
      types: { amount: 'money', due_day: 'number', status: 'status', last_used: 'date' },
      options: { frequency: ['Monthly', 'Yearly', 'Weekly', 'Quarterly'], category: ['Housing', 'Utilities', 'Phone & internet', 'Streaming', 'Software', 'Fitness', 'Insurance', 'Debt', 'Other'],
        autopay: ['Yes', 'No'], status: ['Active', 'Review', 'Cancelled'] } },
  },
  sample: {
    bills: [
      { name: 'Rent', amount: 1450, frequency: 'Monthly', due_day: 1, category: 'Housing', autopay: 'No', status: 'Active', cancel_email: '', last_used: '' },
      { name: 'Phone plan', amount: 55, frequency: 'Monthly', due_day: 12, category: 'Phone & internet', autopay: 'Yes', status: 'Active', cancel_email: '', last_used: '' },
      { name: 'Spotify', amount: 11.99, frequency: 'Monthly', due_day: 8, category: 'Streaming', autopay: 'Yes', status: 'Active', cancel_email: '', last_used: '2026-09-25' },
      { name: 'Streaming+', amount: 16.99, frequency: 'Monthly', due_day: 19, category: 'Streaming', autopay: 'Yes', status: 'Review', cancel_email: 'support@streamingplus.example', last_used: '2026-06-02' },
      { name: 'Gym membership', amount: 49, frequency: 'Monthly', due_day: 3, category: 'Fitness', autopay: 'Yes', status: 'Review', cancel_email: 'members@citygym.example', last_used: '2026-03-14' },
      { name: 'Credit card', amount: 320, frequency: 'Monthly', due_day: 22, category: 'Debt', autopay: 'No', status: 'Active', cancel_email: '', last_used: '' },
    ],
  },
  commands: [
    { name: '/due', args: '', description: 'What’s due in the next 7 days, with calendar reminders', example: '/due', agent: 'watcher', output: 'Due this week' },
    { name: '/spend', args: '', description: 'Where your money goes each month', example: '/spend', agent: 'advisor', output: 'Spending' },
    { name: '/cancel', args: '<name>', description: 'Write the cancellation email', example: '/cancel Gym membership', agent: 'advisor', output: 'Cancellation' },
    { name: '/add-bill', args: '<name> | <amount> | <frequency> | <due_day> | <category> | <autopay>', description: 'Add a bill or subscription', example: '/add-bill Netflix | 16.49 | Monthly | 14 | Streaming | Yes', output: 'Note',
      effect: { type: 'add', collection: 'bills', fields: { name: '$1', amount: '$2', frequency: '$3', due_day: '$4', category: '$5', autopay: '$6', status: 'Active' }, unique: 'name' } },
  ],
  agents: [
    { key: 'watcher', name: 'Due Date Watcher', role: 'Tells you what’s due this week and puts it on your calendar', model: 'auto',
      brief: 'Every Monday at 8:00 am, tell me every bill due in the next 7 days, which ones aren\'t on autopay, and put a reminder on my calendar the day before each.',
      automations: [sched('0 8 * * 1', 'Mondays 8:00 am', 'List what’s due this week and add reminders.')],
      tools: ['Uploads'], facts: [fact('Payday', '15th and last day of the month')],
      instructions: 'From Active bills, work out each next due date from due_day and frequency relative to today. List everything due in the next 7 days as a table (bill, amount, date, autopay), total it, and flag bills that are not on autopay and anything due before the next payday. Add a calendar event the day before each non-autopay bill ("Pay <name> · $<amount>"). If a statement upload shows a bill that isn\'t in the list, mention it.' },
    { key: 'advisor', name: 'Subscription Advisor', role: 'Shows your spending and cancels what you don’t use', model: 'auto',
      brief: 'When I ask, show my monthly spending by category and flag subscriptions I haven\'t used in 60 days. When I cancel one, write the cancellation email, and when I send it, mark it Cancelled.',
      tools: ['Uploads'], writes: ['bills'], facts: [fact('Your name'), fact('Account email')],
      after: 'Marks the subscription Cancelled once the cancellation is sent',
      instructions: '/spend: monthly cost per bill (yearly ÷ 12, weekly × 4.33), totals by category as a table and a donut chart, the yearly total, and each subscription whose last_used is more than 60 days ago with what cancelling saves per year; set those to status Review in the data block. /cancel: write the cancellation email to the bill\'s cancel_email (or say where to cancel if there is none): account holder\'s name and account email, a clear request to cancel at the end of the current period and confirm in writing; its updates set the bill\'s status to Cancelled. When a statement is uploaded, find recurring charges and add any missing ones as bills.' },
  ],
  dashboard: [
    { id: 'w1', type: 'banner', cols: 4, subtitle: 'Every bill in one place. Nothing late, nothing wasted.', buttons: [{ label: 'What’s due?', command: '/due' }, { label: 'My spending', command: '/spend' }, { label: 'Add bill', command: '/add-bill ' }] },
    { id: 'w2', type: 'kpis', cols: 4, items: [
      { label: 'Monthly total', collection: 'bills', agg: 'sum', field: 'amount', format: 'money', where: { field: 'status', equals: 'Active' } },
      { label: 'To review', collection: 'bills', agg: 'count', where: { field: 'status', equals: 'Review' } },
      { label: 'Not on autopay', collection: 'bills', agg: 'count', where: { field: 'autopay', equals: 'No' } },
      { label: 'Bills', collection: 'bills', agg: 'count' } ] },
    { id: 'w3', type: 'table', cols: 3, title: 'Bills & subscriptions', collection: 'bills', columns: ['name', 'amount', 'frequency', 'due_day', 'category', 'autopay', 'status'], editable: true, rowCommand: { label: 'Cancel', command: '/cancel {name}' } },
    { id: 'w4', type: 'actions', cols: 1, title: 'Do it now', buttons: [
      { label: 'What’s due', command: '/due', icon: 'cal' }, { label: 'Spending', command: '/spend', icon: 'chart' },
      { label: 'Cancel one', command: '/cancel ', icon: 'mail' }, { label: 'Add bill', command: '/add-bill ', icon: 'plus' } ] },
    { id: 'w5', type: 'donut', cols: 2, title: 'Spend by category', collection: 'bills', groupBy: 'category', value: 'amount' },
    { id: 'w6', type: 'board', cols: 4, title: 'Keep, review, cancel', collection: 'bills', groupBy: 'status', lanes: ['Active', 'Review', 'Cancelled'] },
    { id: 'w7', type: 'latest', cols: 2, title: 'Latest from your agents' },
  ],
},
];
