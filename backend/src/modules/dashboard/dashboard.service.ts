import { prisma } from '../../db';

export interface WeeklyStatsComparison {
  thisWeek: { revenue: number; orders: number };
  lastWeek: { revenue: number; orders: number };
}

/** 7 ngày gần nhất so với 7 ngày trước đó (đơn DONE cho doanh thu). */
export async function getWeeklyStatsComparison(): Promise<WeeklyStatsComparison> {
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

  const [thisWeekRev, thisWeekOrders, lastWeekRev, lastWeekOrders] = await Promise.all([
    prisma.order.aggregate({
      where: { status: 'DONE', createdAt: { gte: sevenDaysAgo, lte: now } },
      _sum: { total: true },
    }),
    prisma.order.count({
      where: { createdAt: { gte: sevenDaysAgo, lte: now } },
    }),
    prisma.order.aggregate({
      where: { status: 'DONE', createdAt: { gte: fourteenDaysAgo, lt: sevenDaysAgo } },
      _sum: { total: true },
    }),
    prisma.order.count({
      where: { createdAt: { gte: fourteenDaysAgo, lt: sevenDaysAgo } },
    }),
  ]);

  return {
    thisWeek: { revenue: thisWeekRev._sum.total || 0, orders: thisWeekOrders },
    lastWeek: { revenue: lastWeekRev._sum.total || 0, orders: lastWeekOrders },
  };
}

export type RevenueComparisonMode = 'WEEK' | 'MONTH' | 'QUARTER' | 'YEAR';

export type RevenueComparisonDto = {
  mode: RevenueComparisonMode;
  labels: string[];
  current: number[];
  previous: number[];
  summary: {
    currentTotal: number;
    prevTotal: number;
    changePercent: number | null;
  };
};

function getQueryString(q: Record<string, unknown>, key: string): string | undefined {
  const v = q[key];
  if (typeof v === 'string') return v;
  if (Array.isArray(v) && typeof v[0] === 'string') return v[0];
  return undefined;
}

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function endOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}

function isoDate(d: Date): string {
  return d.toISOString().split('T')[0];
}

export async function getRevenueComparison(query: Record<string, unknown>): Promise<RevenueComparisonDto> {
  const rawMode = (getQueryString(query, 'mode') ?? 'WEEK').toUpperCase();
  const mode: RevenueComparisonMode =
    rawMode === 'MONTH' || rawMode === 'QUARTER' || rawMode === 'YEAR' ? (rawMode as RevenueComparisonMode) : 'WEEK';

  const now = new Date();

  let currentGte: Date;
  let currentLte: Date;
  let prevGte: Date;
  let prevLte: Date;
  let labels: string[] = [];

  if (mode === 'WEEK') {
    // Current: last 7 days (including today). Previous: 7 days right before that.
    const today = startOfDay(now);
    currentGte = new Date(today.getTime() - 6 * 86400000);
    currentLte = endOfDay(now);

    prevLte = new Date(currentGte.getTime() - 1);
    prevGte = new Date(startOfDay(prevLte).getTime() - 6 * 86400000);

    labels = Array.from({ length: 7 }, (_, i) => isoDate(new Date(currentGte.getTime() + i * 86400000)));
  } else if (mode === 'MONTH') {
    // Group by 4 fixed weeks: W4 absorbs day 22 to end-of-month.
    const y = now.getFullYear();
    const m = now.getMonth();
    currentGte = new Date(y, m, 1, 0, 0, 0, 0);
    currentLte = new Date(y, m + 1, 0, 23, 59, 59, 999);
    prevGte    = new Date(y, m - 1, 1, 0, 0, 0, 0);
    prevLte    = new Date(y, m, 0, 23, 59, 59, 999);

    labels = ['Week 1 (1-7)', 'Week 2 (8-14)', 'Week 3 (15-21)', 'Week 4 (22+)'];
  } else if (mode === 'QUARTER') {
    const y = now.getFullYear();
    const q = Math.floor(now.getMonth() / 3); // 0..3
    currentGte = new Date(y, q * 3, 1, 0, 0, 0, 0);
    currentLte = new Date(y, q * 3 + 3, 0, 23, 59, 59, 999);

    prevGte = new Date(y, (q - 1) * 3, 1, 0, 0, 0, 0);
    prevLte = new Date(y, q * 3, 0, 23, 59, 59, 999);

    labels = [0, 1, 2].map((i) =>
      new Date(y, q * 3 + i, 1).toLocaleString('en-US', { month: 'short' })
    );
  } else {
    // YEAR
    const y = now.getFullYear();
    currentGte = new Date(y, 0, 1, 0, 0, 0, 0);
    currentLte = new Date(y, 11, 31, 23, 59, 59, 999);

    prevGte = new Date(y - 1, 0, 1, 0, 0, 0, 0);
    prevLte = new Date(y - 1, 11, 31, 23, 59, 59, 999);

    labels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  }

  const [currentOrders, prevOrders] = await Promise.all([
    prisma.order.findMany({
      where: { status: 'DONE', createdAt: { gte: currentGte, lte: currentLte } },
      select: { total: true, createdAt: true },
    }),
    prisma.order.findMany({
      where: { status: 'DONE', createdAt: { gte: prevGte, lte: prevLte } },
      select: { total: true, createdAt: true },
    }),
  ]);

  function groupByLabel(orders: { total: number; createdAt: Date }[], m: RevenueComparisonMode): Record<string, number> {
    const map: Record<string, number> = {};
    for (const o of orders) {
      let key: string;
      if (m === 'YEAR' || m === 'QUARTER') {
        key = o.createdAt.toLocaleString('en-US', { month: 'short' });
      } else if (m === 'MONTH') {
        const d = o.createdAt.getDate();
        key = d <= 7 ? 'Week 1 (1-7)' : d <= 14 ? 'Week 2 (8-14)' : d <= 21 ? 'Week 3 (15-21)' : 'Week 4 (22+)';
      } else {
        key = isoDate(o.createdAt);
      }
      map[key] = (map[key] ?? 0) + o.total;
    }
    return map;
  }

  const currentMap = groupByLabel(currentOrders, mode);
  const prevMap    = groupByLabel(prevOrders, mode);

  const currentTotal = currentOrders.reduce((s, o) => s + o.total, 0);
  const prevTotal = prevOrders.reduce((s, o) => s + o.total, 0);
  const changePercent =
    prevTotal > 0 ? Math.round((((currentTotal - prevTotal) / prevTotal) * 100) * 10) / 10 : null;

  return {
    mode,
    labels,
    current: labels.map((l) => currentMap[l] ?? 0),
    previous: labels.map((l) => prevMap[l] ?? 0),
    summary: { currentTotal, prevTotal, changePercent },
  };
}
