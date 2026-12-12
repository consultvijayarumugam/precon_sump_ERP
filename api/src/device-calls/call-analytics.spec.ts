import { addCounts, callResult, callStats, directionsFor, EMPTY_COUNTS, fillDays, fillHours, hourHighlights, hourLabel, percent, resultCondition } from './call-analytics.js';

describe('what happened on a call', () => {
  it('answered, not answered, missed and rejected', () => {
    expect(callResult('OUTGOING', 42)).toBe('answered');
    expect(callResult('OUTGOING', 0)).toBe('not_answered');
    expect(callResult('INCOMING', 5)).toBe('answered');
    expect(callResult('INCOMING', 0)).toBe('not_answered');
    expect(callResult('MISSED', 0)).toBe('missed');
    expect(callResult('REJECTED', 0)).toBe('rejected');
  });

  it('inbound covers every call from the lead; outbound only the ones staff made', () => {
    expect(directionsFor('inbound')).toEqual(['INCOMING', 'MISSED', 'REJECTED']);
    expect(directionsFor('outbound')).toEqual(['OUTGOING']);
    expect(directionsFor(undefined)).toBeUndefined();
  });

  it('result filters as fixed conditions', () => {
    expect(resultCondition('answered')).toEqual({ direction: { in: ['OUTGOING', 'INCOMING'] }, durationSeconds: { gt: 0 } });
    expect(resultCondition('not_answered')).toEqual({ direction: { in: ['OUTGOING', 'INCOMING'] }, durationSeconds: 0 });
    expect(resultCondition('missed')).toEqual({ direction: 'MISSED' });
    expect(resultCondition(undefined)).toEqual({});
  });
});

describe('figures', () => {
  it('answered % is a whole number, and a dash (null) with no calls', () => {
    expect(percent(5, 8)).toBe(63);
    expect(percent(0, 4)).toBe(0);
    expect(percent(0, 0)).toBeNull();
  });

  it('average talk is per answered call', () => {
    const s = callStats({ calls: 10, answered: 4, inbound: 3, outbound: 7, missed: 2, talkSeconds: 600 });
    expect(s).toMatchObject({ answeredPct: 40, avgTalkSeconds: 150 });
    expect(callStats(EMPTY_COUNTS)).toMatchObject({ answeredPct: null, avgTalkSeconds: null });
    expect(addCounts({ ...EMPTY_COUNTS, calls: 2, talkSeconds: 5 }, { ...EMPTY_COUNTS, calls: 3, missed: 1 })).toEqual({ ...EMPTY_COUNTS, calls: 5, missed: 1, talkSeconds: 5 });
  });

  it('every day of the range is in the chart, with zeros', () => {
    const days = fillDays(['2026-12-01', '2026-12-02', '2026-12-03'], [{ day: '2026-12-02', ...EMPTY_COUNTS, calls: 4, answered: 1 }]);
    expect(days.map((d) => [d.day, d.calls, d.answeredPct])).toEqual([
      ['2026-12-01', 0, null],
      ['2026-12-02', 4, 25],
      ['2026-12-03', 0, null],
    ]);
  });

  it('24 hours with labels, the busiest hour and the best hour to reach leads (enough calls only)', () => {
    const hours = fillHours([
      { hour: 10, ...EMPTY_COUNTS, calls: 20, answered: 5 },
      { hour: 18, ...EMPTY_COUNTS, calls: 6, answered: 5 },
      { hour: 21, ...EMPTY_COUNTS, calls: 2, answered: 2 },
    ]);
    expect(hours).toHaveLength(24);
    expect([hours[0].label, hours[9].label, hours[12].label, hours[18].label]).toEqual(['12 am', '9 am', '12 pm', '6 pm']);
    expect(hourHighlights(hours)).toEqual({ busiest: 10, bestToReach: 18 });
    expect(hourHighlights(fillHours([]))).toEqual({ busiest: null, bestToReach: null });
    expect(hourLabel(23)).toBe('11 pm');
  });
});
