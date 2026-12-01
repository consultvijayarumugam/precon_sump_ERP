import { LINK_LATE_MS, pairCalls } from './call-link.js';

const t = (min: number) => new Date(Date.UTC(2026, 11, 1, 10, 0) + min * 60_000);

describe('pairing a logged outcome with the phone\'s record of the call', () => {
  it('takes the outgoing call on the same lead that started closest after the dialer opened', () => {
    const pairs = pairCalls(
      [{ id: 'log1', leadId: 'L1', placedAt: t(0) }],
      [
        { id: 'other-lead', leadId: 'L2', startedAt: t(0.1) },
        { id: 'right', leadId: 'L1', startedAt: t(0.2) },
        { id: 'later', leadId: 'L1', startedAt: t(5) },
      ],
    );
    expect(pairs).toEqual([{ callLogId: 'log1', deviceCallId: 'right' }]);
  });

  it('two calls to the same lead pair in order, each phone call used once', () => {
    const pairs = pairCalls(
      [
        { id: 'second', leadId: 'L1', placedAt: t(8) },
        { id: 'first', leadId: 'L1', placedAt: t(0) },
      ],
      [
        { id: 'c1', leadId: 'L1', startedAt: t(0.3) },
        { id: 'c2', leadId: 'L1', startedAt: t(8.2) },
      ],
    );
    expect(pairs).toEqual([
      { callLogId: 'first', deviceCallId: 'c1' },
      { callLogId: 'second', deviceCallId: 'c2' },
    ]);
  });

  it('leaves calls outside the window alone (another call, or a clock far off)', () => {
    expect(pairCalls([{ id: 'log', leadId: 'L1', placedAt: t(0) }], [{ id: 'old', leadId: 'L1', startedAt: t(-5) }])).toEqual([]);
    expect(pairCalls([{ id: 'log', leadId: 'L1', placedAt: t(0) }], [{ id: 'much-later', leadId: 'L1', startedAt: new Date(t(0).getTime() + LINK_LATE_MS + 1000) }])).toEqual([]);
    // A phone clock a little behind still pairs.
    expect(pairCalls([{ id: 'log', leadId: 'L1', placedAt: t(0) }], [{ id: 'skewed', leadId: 'L1', startedAt: t(-0.5) }])).toEqual([{ callLogId: 'log', deviceCallId: 'skewed' }]);
  });
});
