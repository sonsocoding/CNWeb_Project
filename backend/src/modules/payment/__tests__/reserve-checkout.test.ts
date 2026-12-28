const db = { product: { findMany: jest.fn() } };
jest.mock('../../../db', () => ({ prisma: db }));
jest.mock('../../../config/redis', () => ({ ensureRedisConnected: jest.fn(), redisClient: jest.fn() }));
jest.mock('../../cart/cart.service');
jest.mock('../../order/order.service');
jest.mock('../../inventory/stock-reservation.service');
jest.mock('../../system-config/system-config.service', () => ({ getConfigInt: async () => 900 }));

import * as cart from '../../cart/cart.service';
import * as stock from '../../inventory/stock-reservation.service';
import { reserveCheckout } from '../checkout.controller';

async function call() {
  const next = jest.fn();
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await reserveCheckout({ auth: { userId: 7, role: 'USER' }, body: {} } as never, res as never, next);
  return { data: res.json.mock.calls[0]?.[0].data, error: next.mock.calls[0]?.[0] };
}
const items = [{ productId: 1, quantity: 2 }];

describe('reserveCheckout', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(cart.getCartWithPricing).mockResolvedValue({ items, total: 200 } as never);
    db.product.findMany.mockResolvedValue([{ id: 1, stock: 5, status: 'AVAILABLE', name: 'Phone', price: 100 }]);
  });

  it('holds the stock under a reference owned by the customer', async () => {
    const { data } = await call();
    expect(data.txnRef).toMatch(/^u7-/);
    expect(stock.reserveStockOrThrow).toHaveBeenCalledWith(expect.objectContaining({ items, ttlSeconds: 900 }));
  });

  it('rejects an empty cart', async () => {
    jest.mocked(cart.getCartWithPricing).mockResolvedValue({ items: [], total: 0 });
    expect((await call()).error).toMatchObject({ status: 422 });
  });

  it('rejects a product that is no longer sold', async () => {
    db.product.findMany.mockResolvedValue([{ id: 1, stock: 5, status: 'UNAVAILABLE', name: 'Phone' }]);
    expect((await call()).error).toMatchObject({
      status: 409,
      errors: { reason: 'CHECKOUT_CHANGED', items: [{ productId: 1, name: 'Phone', type: 'UNAVAILABLE' }] },
    });
    expect(stock.reserveStockOrThrow).not.toHaveBeenCalled();
  });
});
