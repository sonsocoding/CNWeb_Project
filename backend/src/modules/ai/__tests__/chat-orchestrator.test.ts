const generateJson = jest.fn();
const searchSmartHybrid = jest.fn();
const findMany = jest.fn();
jest.mock('../providers/ai.factory', () => ({ getAIProvider: async () => ({ generateJson }) }));
jest.mock('../../../db', () => ({ prisma: { order: { findMany } } }));
jest.mock('../../cart/cart.service', () => ({}));
jest.mock('../../product/product.service', () => ({ searchSmartHybrid }));

import { processUserChat } from '../chatbot/chat-orchestrator.service';

describe('processUserChat', () => {
  afterEach(() => jest.clearAllMocks());

  it('asks a guest to sign in instead of reporting zero orders', async () => {
    generateJson.mockResolvedValueOnce({ intent: 'LIST_ORDERS' });
    const res = await processUserChat(undefined, 'where are my orders?');
    expect(res.text).toMatch(/sign in/i);
    expect(res.actions).toEqual([{ type: 'NAVIGATE_TO', payload: { path: '/login' } }]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('only shows products inside the price limit', async () => {
    generateJson
      .mockResolvedValueOnce({ intent: 'SEARCH_PRODUCTS', args: { queries: ['phone'], maxPrice: 10_000_000 } })
      .mockResolvedValueOnce({ text: 'ok' });
    searchSmartHybrid.mockResolvedValue([
      { id: 1, name: 'Dear', price: 22_000_000, imageUrl: null },
      { id: 2, name: 'Cheap', price: 9_990_000, imageUrl: null },
    ]);
    const res = await processUserChat(1, 'phones under 10 million');
    const shown = res.actions?.find((a) => a.type === 'SHOW_PRODUCTS') as any;
    expect(shown.payload.products.map((p: any) => p.name)).toEqual(['Cheap']);
  });
});
