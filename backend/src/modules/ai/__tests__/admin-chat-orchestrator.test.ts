const generateJson = jest.fn();
const getDashboardSummary = jest.fn();
const getAdminOrder = jest.fn();
const findProduct = jest.fn();
jest.mock('../providers/ai.factory', () => ({ getAIProvider: async () => ({ generateJson }) }));
jest.mock('../../../config/storage', () => ({ resolveImageUrl: (url: string | null) => url }));
jest.mock('../../../db', () => ({ prisma: { product: { findFirst: findProduct } } }));
jest.mock('../../dashboard/dashboard.service', () => ({ getDashboardSummary }));
jest.mock('../../order/order.service', () => ({ getAdminOrder }));
jest.mock('../../product/product.service', () => ({}));

import { processAdminChat } from '../chatbot/admin-chat-orchestrator.service';

function model(intent: object, answer: object = { text: 'ok' }) {
  generateJson.mockResolvedValueOnce(intent).mockResolvedValueOnce(answer);
}
const summary = {
  keyMetrics: { totalRevenue: 1234, avgOrderValue: 1, totalOrders: 2 },
  charts: { revenueComparison: {}, revenueLast7Days: [] },
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('processAdminChat', () => {
  it('answers revenue questions with dashboard data for the requested period', async () => {
    getDashboardSummary.mockResolvedValue(summary);
    model({ intent: 'GET_REVENUE', mode: 'MONTH' }, { text: 'Revenue is 1.234 VND' });
    const res = await processAdminChat(1, 'revenue this month');
    expect(getDashboardSummary).toHaveBeenCalledWith({ mode: 'MONTH' });
    expect(generateJson.mock.calls[1][0].system).toContain('"totalRevenue": 1234');
    expect(res.text).toBe('Revenue is 1.234 VND');
    expect(res.actions).toEqual([{ type: 'SUGGEST_PROMPTS', payload: { prompts: expect.any(Array) } }]);
  });

  it.each([
    ['/admin/orders', true],
    ['https://example.com', false],
  ])('navigates to %s: %s', async (navigateTo, allowed) => {
    getDashboardSummary.mockResolvedValue(summary);
    model({ intent: 'GET_REVENUE', mode: 'WEEK' }, { text: 'ok', navigateTo });
    const res = await processAdminChat(1, 'open the page');
    expect(res.actions.some((a) => a.type === 'NAVIGATE_TO')).toBe(allowed);
  });

  it('reports a missing order instead of failing', async () => {
    getAdminOrder.mockRejectedValue(Object.assign(new Error('missing'), { status: 404 }));
    model({ intent: 'GET_ORDER_DETAIL', args: { orderId: '42' } });
    await processAdminChat(1, 'order #42');
    expect(getAdminOrder).toHaveBeenCalledWith(42);
    expect(generateJson.mock.calls[1][0].system).toContain('Order #42 was not found.');
  });

  it('finds a product by part of its name', async () => {
    findProduct.mockResolvedValue({ id: 1, name: 'Laptop Pro', stock: 4 });
    model({ intent: 'GET_PRODUCT_DETAIL', args: { productName: 'laptop' } });
    await processAdminChat(1, 'show the laptop');
    expect(findProduct.mock.calls[0][0].where).toEqual({ name: { contains: 'laptop', mode: 'insensitive' } });
    expect(generateJson.mock.calls[1][0].system).toContain('Laptop Pro');
  });

  it('refuses questions outside store management without loading data', async () => {
    generateJson.mockResolvedValueOnce({ intent: 'UNKNOWN' });
    const res = await processAdminChat(1, 'write a poem');
    expect(res.text).toMatch(/only help with store admin data/i);
    expect(getDashboardSummary).not.toHaveBeenCalled();
  });

  it('returns an apology when loading data fails', async () => {
    getDashboardSummary.mockRejectedValue(new Error('db down'));
    generateJson.mockResolvedValueOnce({ intent: 'GET_SUMMARY', mode: 'WEEK' });
    await expect(processAdminChat(1, 'overview')).resolves.toMatchObject({ text: expect.stringMatching(/^Sorry/), actions: [] });
  });
});
