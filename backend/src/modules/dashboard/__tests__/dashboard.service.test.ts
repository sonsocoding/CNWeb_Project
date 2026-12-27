const db = {
  order: { aggregate: jest.fn(), count: jest.fn(), findMany: jest.fn(), groupBy: jest.fn() },
  product: { count: jest.fn(), findMany: jest.fn() },
  user: { count: jest.fn(), findMany: jest.fn() },
  feedback: { findMany: jest.fn(), groupBy: jest.fn() },
  orderItem: { groupBy: jest.fn() },
  category: { findMany: jest.fn() },
};
jest.mock('../../../db', () => ({ prisma: db }));

import {
  getDashboardSummary,
  getDateRangeForExport,
  getExportData,
  getRevenueComparison,
  getWeeklyStatsComparison,
} from '../dashboard.service';

const order = (total: number, month: number, day = 15, year = 2026) => ({ total, createdAt: new Date(year, month - 1, day, 12) });

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers({ now: new Date(2026, 4, 20, 12) }); // 20 May 2026
});
afterEach(() => jest.useRealTimers());

describe('getDateRangeForExport', () => {
  it.each([
    ['a leap-year February', { type: 'MONTH', month: '2', year: '2024' }, new Date(2024, 1, 1), new Date(2024, 1, 29, 23, 59, 59, 999)],
    ['a quarter', { type: 'QUARTER', quarter: '4', year: '2025' }, new Date(2025, 9, 1), new Date(2025, 11, 31, 23, 59, 59, 999)],
    ['a year', { type: 'YEAR', year: '2025' }, new Date(2025, 0, 1), new Date(2025, 11, 31, 23, 59, 59, 999)],
    ['all time', {}, new Date(0), new Date(2026, 4, 20, 12)],
  ])('covers %s', (_name, filter, gte, lte) => {
    expect(getDateRangeForExport(filter)).toEqual({ gte, lte });
  });

  it('swaps custom dates given in the wrong order', () => {
    const { gte, lte } = getDateRangeForExport({ type: 'CUSTOM', start: '2026-03-10', end: '2026-03-01' });
    expect(gte.getTime()).toBeLessThan(lte.getTime());
  });

  it.each([
    [{ type: 'MONTH', month: '13' }, 'Invalid month'],
    [{ type: 'QUARTER', quarter: '5' }, 'Invalid quarter'],
    [{ type: 'CUSTOM', start: '2026-03-01' }, 'start and end are required'],
    [{ type: 'CUSTOM', start: 'x', end: 'y' }, 'Invalid start or end date'],
  ])('rejects %j', (filter, message) => {
    expect(() => getDateRangeForExport(filter)).toThrow(message);
  });
});

describe('getExportData', () => {
  it('totals completed orders and feedback inside the period', async () => {
    db.order.aggregate.mockResolvedValue({ _sum: { total: 500 } });
    db.order.count.mockResolvedValue(3);
    db.feedback.groupBy.mockResolvedValue([{ sentiment: 'NEGATIVE', _count: { _all: 2 } }]);
    const data = await getExportData({ type: 'YEAR', year: '2025' });
    expect(db.order.count.mock.calls[0][0].where).toEqual({
      status: 'DONE', createdAt: { gte: new Date(2025, 0, 1), lte: new Date(2025, 11, 31, 23, 59, 59, 999) },
    });
    expect(data).toMatchObject({ revenue: 500, orders: 3, feedbacks: { positive: 0, neutral: 0, negative: 2 } });
  });
});

describe('getRevenueComparison', () => {
  it.each([
    ['MONTH', [order(10, 5, 7), order(20, 5, 8), order(30, 5, 31)], [10, 20, 0, 30]],
    ['QUARTER', [order(10, 4), order(20, 6)], [10, 0, 20]],
    ['YEAR', [order(10, 1), order(5, 1), order(20, 12)], [15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 20]],
  ])('groups %s revenue into chart buckets', async (mode, orders, expected) => {
    db.order.findMany.mockResolvedValueOnce(orders).mockResolvedValueOnce([]);
    const result = await getRevenueComparison({ mode });
    expect(result.current).toEqual(expected);
    expect(result.labels).toHaveLength(expected.length);
  });

  it('compares January with December of the previous year', async () => {
    jest.setSystemTime(new Date(2026, 0, 10, 12));
    db.order.findMany.mockResolvedValue([]);
    await getRevenueComparison({ mode: 'MONTH' });
    expect(db.order.findMany.mock.calls[1][0].where.createdAt).toEqual({
      gte: new Date(2025, 11, 1), lte: new Date(2025, 11, 31, 23, 59, 59, 999),
    });
  });

  it.each([[[order(100, 4)], 50], [[], null]])('calculates the change against the previous period', async (previous, change) => {
    db.order.findMany.mockResolvedValueOnce([order(150, 5)]).mockResolvedValueOnce(previous);
    const { summary } = await getRevenueComparison({ mode: 'MONTH' });
    expect(summary.changePercent).toBe(change);
  });

  it('uses the weekly view for an unknown mode', async () => {
    db.order.findMany.mockResolvedValue([]);
    await expect(getRevenueComparison({ mode: 'DECADE' })).resolves.toMatchObject({ mode: 'WEEK' });
  });
});

describe('getWeeklyStatsComparison', () => {
  it('returns both weeks and treats missing revenue as zero', async () => {
    db.order.aggregate.mockResolvedValueOnce({ _sum: { total: 70 } }).mockResolvedValueOnce({ _sum: { total: null } });
    db.order.count.mockResolvedValueOnce(4).mockResolvedValueOnce(1);
    await expect(getWeeklyStatsComparison()).resolves.toEqual({
      thisWeek: { revenue: 70, orders: 4 }, lastWeek: { revenue: 0, orders: 1 },
    });
  });
});

describe('getDashboardSummary', () => {
  function emptyStore() {
    db.order.aggregate.mockResolvedValue({ _sum: { total: null } });
    for (const mock of [db.order.count, db.product.count, db.user.count]) mock.mockResolvedValue(0);
    for (const mock of [
      db.order.findMany, db.order.groupBy, db.product.findMany, db.user.findMany,
      db.feedback.findMany, db.feedback.groupBy, db.orderItem.groupBy, db.category.findMany,
    ]) mock.mockResolvedValue([]);
  }

  it('returns zeros for a store without orders', async () => {
    emptyStore();
    const { keyMetrics, charts } = await getDashboardSummary({ mode: 'YEAR' });
    expect(keyMetrics).toMatchObject({ totalRevenue: 0, avgOrderValue: 0, cancellationRate: 0, avgProcessingDays: 0 });
    expect(charts.revenueLast7Days).toHaveLength(12);
  });

  it('calculates rates, averages and repeat customers', async () => {
    emptyStore();
    const events = [
      { newValue: 'PENDING', createdAt: new Date(2026, 4, 1) },
      { newValue: 'DONE', createdAt: new Date(2026, 4, 3) },
    ];
    db.order.count.mockImplementation(async ({ where }) => (where.status === 'CANCELLED' ? 1 : 4));
    db.order.findMany.mockImplementation(async ({ where }) =>
      where.status === 'DONE' ? [{ ...order(100, 5), events }, { ...order(201, 5), events: [] }] : []);
    db.order.groupBy.mockImplementation(async ({ by }) =>
      by[0] === 'userId' ? [{ userId: 1, _count: { id: 2 }, _sum: { total: 301 } }, { userId: 2, _count: { id: 1 }, _sum: { total: 1 } }] : []);
    db.user.findMany.mockResolvedValue([{ id: 1, name: 'An', email: 'an@example.com' }]);

    const { keyMetrics, charts } = await getDashboardSummary({ mode: 'MONTH' });
    expect(keyMetrics).toMatchObject({ cancellationRate: 25, avgOrderValue: 151, avgProcessingDays: 2, repeatCustomers: 1, totalBuyers: 2 });
    expect(charts.topCustomers[0]).toEqual({ userId: 1, name: 'An', email: 'an@example.com', totalSpent: 301, orderCount: 2 });
  });
});
