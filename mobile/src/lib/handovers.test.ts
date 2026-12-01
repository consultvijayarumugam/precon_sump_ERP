import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handoverQuery, isLate, salespersonChip, sinceLabel, stageLine, summaryLine, type SalespersonSummary } from './handovers.ts';

const meena: SalespersonSummary = {
  id: 's2',
  fullName: 'Meena',
  total: 58,
  open: 40,
  won: 12,
  lost: 6,
  untouched: 3,
  byStage: [
    { stageId: 'won', count: 12 },
    { stageId: 'fu', count: 40 },
    { stageId: 'lost', count: 6 },
  ],
};

test('handed over: the query carries only the filters in use', () => {
  assert.equal(handoverQuery({ page: 1 }), '/handovers?page=1&pageSize=30');
  assert.equal(
    handoverQuery({ salespersonId: 's2', stageId: 'fu', constructionStageId: 'none', search: ' Ravi ', from: '2026-11-01', to: '2026-11-30', page: 2 }),
    '/handovers?salespersonId=s2&stageId=fu&constructionStageId=none&search=Ravi&from=2026-11-01&to=2026-11-30&page=2&pageSize=30',
  );
  assert.equal(handoverQuery({ telecallerId: 't1', salespersonId: null, page: 1, pageSize: 10 }), '/handovers?telecallerId=t1&page=1&pageSize=10');
});

test('handed over: chips, summary lines, days and overdue', () => {
  assert.equal(salespersonChip(meena), 'Meena 58');
  assert.equal(summaryLine(meena), '58 handed over · 12 won · 6 lost · 3 not touched');
  assert.equal(
    stageLine(meena, [
      { id: 'fu', name: 'Follow Up' },
      { id: 'won', name: 'Won' },
      { id: 'lost', name: 'Lost' },
    ]),
    'Follow Up 40 · Won 12 · Lost 6',
  );
  assert.equal(sinceLabel(0), 'Handed over today');
  assert.equal(sinceLabel(1), 'Handed over 1 day ago');
  assert.equal(sinceLabel(9), 'Handed over 9 days ago');
  assert.equal(isLate('2026-11-01T10:00:00Z', Date.parse('2026-11-02T00:00:00Z')), true);
  assert.equal(isLate(null), false);
});
