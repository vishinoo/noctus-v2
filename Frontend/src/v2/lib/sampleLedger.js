/**
 * A made-up life, for seeing the Life page before Grove has one of yours.
 * Dates are relative to now so it always reads as current. Shown with a
 * label saying it is a sample, never mixed with a real ledger.
 */
export function SAMPLE_LEDGER(now = Date.now()) {
  const ago = (d, h = 10) => new Date(now - d * 86_400_000 - (h - 10) * 3_600_000).toISOString();
  return {
    v: 1, at: ago(0),
    people: [
      { id: 'p1', kind: 'person', name: 'Maya Chen', relation: 'cofounder', summary: 'Cofounder, runs product', facts: [{ text: 'Wants the investor deck before the Thursday call', at: ago(2) }], lastSeen: ago(1), mentions: 14 },
      { id: 'p2', kind: 'person', name: 'Tom Alvarez', relation: 'ops lead at Fernbrook Supply', summary: 'Our contact at Fernbrook', facts: [{ text: 'Offered net-60 terms if we commit to a year', at: ago(24) }], lastSeen: ago(6), mentions: 5 },
      { id: 'p3', kind: 'person', name: 'Dr. Okafor', relation: 'thesis supervisor', summary: 'Supervises the capstone', facts: [], lastSeen: ago(9), mentions: 3 },
      { id: 'o1', kind: 'org', name: 'Fernbrook Supply', summary: 'Packaging supplier, chosen over Halden', facts: [{ text: '12% cheaper than Halden on the 10k run', at: ago(24) }], lastSeen: ago(6), mentions: 6 },
      { id: 'o2', kind: 'org', name: 'Halden Packaging', summary: 'Supplier we passed on', facts: [], lastSeen: ago(24), mentions: 2 },
      { id: 'o3', kind: 'org', name: 'Northwind Capital', summary: 'Seed fund, intro via Maya', facts: [{ text: 'Partner meeting set for Thursday', at: ago(3) }], lastSeen: ago(3), mentions: 4 },
    ],
    episodes: [
      { id: 'e1', kind: 'commitment', at: ago(3), title: 'Send Maya the investor deck by Wednesday', summary: 'Said at standup, before the Northwind call', about: ['Maya Chen', 'Northwind Capital'], open: true, source: 'conversation' },
      { id: 'e2', kind: 'commitment', at: ago(19), title: 'Send Dr. Okafor the capstone outline', summary: 'Promised after the October check-in', about: ['Dr. Okafor'], open: true, source: 'conversation' },
      { id: 'e3', kind: 'commitment', at: ago(6), title: 'Confirm the order quantity with Tom tomorrow', summary: '10k units, matte finish', about: ['Tom Alvarez', 'Fernbrook Supply'], open: true, source: 'conversation' },
      { id: 'e4', kind: 'meeting', at: ago(24), title: 'Decided to go with Fernbrook over Halden', summary: 'Fernbrook 12% cheaper and offered net-60; Halden faster but over budget', about: ['Fernbrook Supply', 'Halden Packaging', 'Tom Alvarez'], source: 'conversation' },
      { id: 'e5', kind: 'conversation', at: ago(1), title: 'Talked through the deck story with Maya', summary: 'Lead with retention, move the market slide later', about: ['Maya Chen'], source: 'conversation' },
      { id: 'e6', kind: 'commitment', at: ago(8), title: 'Book the dentist', summary: '', about: [], open: false, source: 'conversation' },
      { id: 'e7', kind: 'event', at: ago(0, 8), title: 'Northwind moved the partner meeting to Thursday 2pm', summary: '', about: ['Northwind Capital'], source: 'conversation' },
    ],
    facts: [
      { id: 'f1', subject: 'me', value: 'Final year at university, building a packaging startup with Maya', source: 'told', at: ago(40) },
      { id: 'f2', subject: 'tom', value: 'Ask Tom whether matte adds lead time', source: 'noticed', at: ago(6), open: true },
    ],
    goals: [{ id: 'g1', value: 'Close a seed round before March', at: ago(30) }],
    frictions: [{ id: 's1', what: 'Forgets to attach the file when emailing', about: 'email', raised: 3, lastAt: ago(2) }],
    watches: [{ id: 'w1', from: 'Northwind Capital', about: 'the data room', since: ago(1) }],
    docs: [{ title: 'Investor deck outline', url: 'https://docs.google.com/', at: ago(2) }],
  };
}
