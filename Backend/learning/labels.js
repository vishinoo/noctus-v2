/** Feature keys in plain words, for the builder's brief, rules and the insights page. */
const WIDGET = {
  banner: 'a header banner', kpis: 'a row of KPI numbers', table: 'a table', list: 'a list', board: 'a board of stages',
  chart: 'a chart', donut: 'a donut breakdown', heatmap: 'an activity heatmap', ring: 'a goal ring', form: 'a quick log form',
  progress: 'progress bars', actions: 'an actions panel', latest: 'the latest result', outputs: 'a results list',
  files: 'a files list', text: 'a text note', goal: 'a goal countdown with progress',
};
const FORMAT = { quiz: 'interactive quizzes', flashcards: 'flashcards', chart: 'charts in its output', events: 'add-to-calendar events', checklist: 'checklists', email: 'drafted emails', slack: 'Slack posts', interview: 'interview practice' };

export function labelOf(feature) {
  const [group, a, b] = String(feature).split(':');
  if (group === 'widget') {
    const [type, cols] = a.split('@');
    const w = WIDGET[type] || `a ${type} widget`;
    return cols ? `${w} ${cols} column${cols === '1' ? '' : 's'} wide` : w;
  }
  if (group === 'chart') return `${a} charts`;
  if (group === 'agent') {
    if (a === 'trigger') return b === 'upload' ? 'an agent that runs when a file is uploaded' : b === 'command' ? 'an agent run by command' : b === 'data' ? 'an agent that runs when the data changes' : `an agent triggered by ${b}`;
    if (a === 'auto-send') return 'an agent that sends its drafts itself';
    if (a === 'schedule') return `an agent that runs ${b === 'several-days' ? 'on several days a week' : b}`;
    if (a === 'format') return `an agent that produces ${FORMAT[b] || b}`;
    if (a === 'deliver') return `an agent that delivers by ${b}`;
    if (a === 'tool') return `an agent that uses ${b.replace(/-/g, ' ')}`;
    if (a === 'writes-data') return 'an agent that adds rows to the app';
  }
  if (group === 'command') return a === 'data' ? 'commands that add or update rows' : 'commands that run agents';
  return feature;
}
