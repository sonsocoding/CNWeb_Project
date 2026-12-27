const generateJson = jest.fn();
const searchSmartHybrid = jest.fn();
const upsertItemWithStock = jest.fn();
const findProduct = jest.fn();
const findOrders = jest.fn();
jest.mock('../providers/ai.factory', () => ({ getAIProvider: async () => ({ generateJson }) }));
jest.mock('../../../db', () => ({
  prisma: { product: { findUnique: findProduct }, order: { findMany: findOrders } },
}));
jest.mock('../../cart/cart.service', () => ({ upsertItemWithStock }));
jest.mock('../../product/product.service', () => ({ searchSmartHybrid }));

import { processUserChat } from '../chatbot/chat-orchestrator.service';
import { FALLBACK_RESPONSE, GREETING_RESPONSE } from '../chatbot/chat.constants';

const context = { lastShownProducts: [{ id: 7, name: 'Headphones' }] };
/** First model call classifies the message, second one writes the answer. */
function model(intent: string, args: object = {}, answer: object = { text: 'ok' }) {
  generateJson.mockResolvedValueOnce({ intent, args }).mockResolvedValueOnce(answer);
}

beforeEach(() => {
  jest.resetAllMocks();
  for (const level of ['log', 'warn', 'error'] as const) jest.spyOn(console, level).mockImplementation(() => {});
});

describe('navigation', () => {
  it('greets without calling the model', async () => {
    await expect(processUserChat(1, 'hello')).resolves.toBe(GREETING_RESPONSE);
    expect(generateJson).not.toHaveBeenCalled();
  });

  it.each([
    ['/orders', '/orders'],
    ['/checkout', '/cart'],
    ['/admin/users', '/'],
  ])('opens %s as %s', async (requested, opened) => {
    model('NAVIGATE', { path: requested });
    const res = await processUserChat(1, 'open the page');
    expect(res.actions).toEqual([{ type: 'NAVIGATE_TO', payload: { path: opened } }]);
  });

  it('drops actions the model is not allowed to request', async () => {
    model('UNKNOWN', {}, {
      text: 'ok',
      actions: [
        { type: 'NAVIGATE_TO', payload: { path: '/admin/users' } },
        { type: 'SUGGEST_OPTIONS', payload: { options: ['view orders', 'Delete account'] } },
      ],
    });
    const res = await processUserChat(1, 'what can you do?');
    expect(res.actions).toEqual([{ type: 'SUGGEST_OPTIONS', payload: { options: ['My orders'] } }]);
  });
});

describe('orders', () => {
  it("lists only the signed-in customer's orders, filtered by status", async () => {
    const createdAt = new Date('2026-12-01T00:00:00Z');
    findOrders.mockResolvedValue([{ id: 5, status: 'SHIPPING', total: 100, createdAt }]);
    model('LIST_ORDERS', { status: 'shipping' }, { text: 'ok', actions: [{ type: 'SHOW_ORDERS', payload: { orders: [{ id: 999 }] } }] });

    const res = await processUserChat(1, 'orders being shipped');
    expect(findOrders.mock.calls[0][0].where).toEqual({ userId: 1, status: 'SHIPPING' });
    expect(res.actions.filter((a) => a.type === 'SHOW_ORDERS')).toEqual([
      { type: 'SHOW_ORDERS', payload: { orders: [{ id: 5, status: 'SHIPPING', total: 100, date: createdAt.toISOString() }] } },
    ]);
  });
});

describe('add to cart', () => {
  it('sends a guest to the login page', async () => {
    model('ADD_TO_CART', { productName: 'phone' });
    const res = await processUserChat(undefined, 'add a phone to my cart');
    expect(res.actions).toEqual([{ type: 'NAVIGATE_TO', payload: { path: '/login' } }]);
    expect(upsertItemWithStock).not.toHaveBeenCalled();
  });

  it('adds a product that was just shown and refreshes the cart', async () => {
    findProduct.mockResolvedValue({ id: 7, name: 'Headphones', status: 'AVAILABLE' });
    model('ADD_TO_CART', { productId: 7, quantity: 2, mode: 'set' });
    const res = await processUserChat(1, 'I want 2 of the first one', context);
    expect(upsertItemWithStock).toHaveBeenCalledWith({ userId: 1, productId: 7, quantity: 2, name: 'Headphones', mode: 'set' });
    expect(res.actions).toEqual([{ type: 'REFRESH_CART' }]);
  });

  it('ignores a product id that was not in the shown list', async () => {
    model('ADD_TO_CART', { productId: 99 });
    await processUserChat(1, 'add that one', context);
    expect(findProduct).not.toHaveBeenCalled();
    expect(upsertItemWithStock).not.toHaveBeenCalled();
  });

  it('tells the model when stock is too low and keeps the cart unchanged', async () => {
    searchSmartHybrid.mockResolvedValue([{ id: 3, name: 'Phone' }]);
    upsertItemWithStock.mockRejectedValue(Object.assign(new Error('stock'), { status: 422 }));
    model('ADD_TO_CART', { productName: 'phone', quantity: 500 });
    const res = await processUserChat(1, 'add 500 phones');
    expect(upsertItemWithStock.mock.calls[0][0].quantity).toBe(99);
    expect(generateJson.mock.calls[1][0].system).toContain('insufficient_stock');
    expect(res.actions).toEqual([]);
  });
});

it('returns the fallback answer when a lookup fails', async () => {
  findOrders.mockRejectedValue(new Error('db down'));
  model('LIST_ORDERS');
  await expect(processUserChat(1, 'my orders')).resolves.toBe(FALLBACK_RESPONSE);
});
