jest.mock('../../../db', () => ({ prisma: {} }));

import { buildSystemLogsPdfBuffer, buildSystemLogWhere, describeTimeFilter, parseDateRange } from '../system-log.service';

const day = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];
const range = (query: object) => {
  const r = parseDateRange(query)!;
  return [day(r.gte), day(r.lte)];
};

describe('parseDateRange', () => {
  it('covers whole months, quarters and years', () => {
    expect(range({ filterType: 'month', month: '2', year: '2024' })).toEqual([[2024, 2, 1], [2024, 2, 29]]);
    expect(range({ filterType: 'QUARTER', quarter: '4', year: '2025' })).toEqual([[2025, 10, 1], [2025, 12, 31]]);
    expect(range({ filterType: 'YEAR', year: '2025' })).toEqual([[2025, 1, 1], [2025, 12, 31]]);
    expect(parseDateRange({})).toBeUndefined();
  });

  it('swaps a reversed range and includes the whole last day', () => {
    const r = parseDateRange({ filterType: 'RANGE', startDate: '2026-01-10', endDate: '2026-01-05' })!;
    expect(r.gte.getTime()).toBeLessThan(r.lte.getTime());
    expect([r.lte.getHours(), r.lte.getMinutes()]).toEqual([23, 59]);
  });

  it.each([
    { filterType: 'MONTH', month: '13' },
    { filterType: 'QUARTER', quarter: '5' },
    { filterType: 'RANGE', startDate: '2026-01-01' },
    { filterType: 'RANGE', startDate: 'x', endDate: 'y' },
  ])('rejects %o', (query) => {
    expect(() => parseDateRange(query)).toThrow();
  });
});

describe('buildSystemLogWhere', () => {
  it('lets a status group take priority over an exact status', () => {
    expect(buildSystemLogWhere({ method: 'get', statusGroup: 'server', status: '404', url: ' /api ' }, undefined)).toEqual({
      method: 'GET', status: { gte: 500, lte: 599 }, url: { contains: '/api' },
    });
    expect(buildSystemLogWhere({ status: '404' }, undefined)).toEqual({ status: 404 });
    expect(buildSystemLogWhere({}, undefined)).toEqual({});
  });
});

it('builds a PDF from the filtered logs', async () => {
  const query = { filterType: 'QUARTER', quarter: '1', year: '2026' };
  const timeFilterLabel = describeTimeFilter(query, parseDateRange(query));
  expect(timeFilterLabel).toBe('Q1 2026');
  const log = { id: 1, method: 'GET', url: '/api/' + 'x'.repeat(300), status: 200, responseTime: 1.5, createdAt: new Date() };
  const pdf = await buildSystemLogsPdfBuffer([log] as never, { timeFilterLabel, extraFilters: 'none' });
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
});
