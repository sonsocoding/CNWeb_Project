const generateJson = jest.fn();
const generateContent = jest.fn();
const getWeeklyStatsComparison = jest.fn();
const insight = { findUnique: jest.fn(), create: jest.fn(), deleteMany: jest.fn() };
jest.mock('../providers/ai.factory', () => ({ getAIProvider: async () => ({ generateJson }) }));
jest.mock('@google/genai', () => ({
  ...jest.requireActual('@google/genai'),
  GoogleGenAI: class { models = { generateContent }; },
}));
jest.mock('../../../db', () => ({ prisma: { dashboardDailyInsight: insight } }));
jest.mock('../../dashboard/dashboard.service', () => ({ getWeeklyStatsComparison }));

import { getOrCreateTodayMiniAdvice } from '../daily-advice/mini-advice.service';
import { enhanceProductDescription } from '../product/product-description-enhancer';

const savedKey = process.env.GEMINI_API_KEY;
beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  delete process.env.GEMINI_API_KEY;
});
afterAll(() => {
  if (savedKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = savedKey;
});

describe('enhanceProductDescription', () => {
  it('returns the trimmed description', async () => {
    generateJson.mockResolvedValue({ description: '  A light laptop.  ' });
    await expect(enhanceProductDescription('Laptop', null)).resolves.toBe('A light laptop.');
  });

  it('passes the current draft to the model', async () => {
    generateJson.mockResolvedValue({ description: 'Better' });
    await enhanceProductDescription('Laptop', 'My draft');
    expect(generateJson.mock.calls[0][0].user).toContain('My draft');
  });

  it('rejects an over-long name before calling the model', async () => {
    await expect(enhanceProductDescription('x'.repeat(301), null)).rejects.toMatchObject({ status: 400 });
    expect(generateJson).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty answer', () => generateJson.mockResolvedValue({ description: ' ' })],
    ['a model failure', () => generateJson.mockRejectedValue(new Error('quota'))],
  ])('returns 502 on %s', async (_name, arrange) => {
    arrange();
    await expect(enhanceProductDescription('Laptop', null)).rejects.toMatchObject({ status: 502 });
  });
});

describe('getOrCreateTodayMiniAdvice', () => {
  const stats = (now: number, before: number) => ({
    thisWeek: { revenue: now, orders: 10 },
    lastWeek: { revenue: before, orders: 10 },
  });

  it('returns the cached advice without recalculating', async () => {
    insight.findUnique.mockResolvedValue({ bullets: ['Cached'] });
    await expect(getOrCreateTodayMiniAdvice()).resolves.toEqual(['Cached']);
    expect(getWeeklyStatsComparison).not.toHaveBeenCalled();
  });

  it('uses rules and saves the result when Gemini has no key', async () => {
    getWeeklyStatsComparison.mockResolvedValue(stats(150, 100));
    const bullets = await getOrCreateTodayMiniAdvice();
    expect(bullets).toEqual([expect.stringContaining('up about 50%')]);
    expect(insight.create).toHaveBeenCalledWith({ data: { date: expect.any(Date), bullets } });
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('deletes the saved advice first when asked to regenerate', async () => {
    getWeeklyStatsComparison.mockResolvedValue(stats(50, 100));
    await expect(getOrCreateTodayMiniAdvice(true)).resolves.toEqual([expect.stringContaining('down about 50%')]);
    expect(insight.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('replaces non-English model output with the rule-based advice', async () => {
    process.env.GEMINI_API_KEY = 'key';
    getWeeklyStatsComparison.mockResolvedValue(stats(150, 100));
    generateContent.mockResolvedValue({ text: JSON.stringify({ bullets: ['Doanh thu tăng mạnh'] }) });
    await expect(getOrCreateTodayMiniAdvice()).resolves.toEqual([expect.stringContaining('up about 50%')]);
  });

  it('does not save anything when Gemini fails', async () => {
    process.env.GEMINI_API_KEY = 'key';
    getWeeklyStatsComparison.mockResolvedValue(stats(150, 100));
    generateContent.mockRejectedValue(new Error('quota'));
    await expect(getOrCreateTodayMiniAdvice()).rejects.toMatchObject({ status: 502 });
    expect(insight.create).not.toHaveBeenCalled();
  });
});
