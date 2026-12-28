/** Adding to the cart: stock limits, concurrent updates and abandoned payments. */
const exec = jest.fn();
const multi = { hSet: jest.fn(), hDel: jest.fn(), exec };
const redis = { watch: jest.fn(), hGet: jest.fn(), multi: () => multi };
const db = { product: { findUnique: jest.fn() }, order: { findMany: jest.fn() } };
const cancelOrderSystem = jest.fn();
jest.mock('../../../config/redis', () => ({ ensureRedisConnected: async () => {}, redisClient: () => redis }));
jest.mock('../../../db', () => ({ prisma: db }));
jest.mock('../../order/order.service', () => ({ cancelOrderSystem }));

import { upsertItemWithStock } from '../cart.service';

const put = (quantity: number, mode: 'inc' | 'set' = 'inc') => upsertItemWithStock({ userId: 7, productId: 3, quantity, name: 'Phone', mode });

beforeEach(() => {
  jest.resetAllMocks();
  exec.mockResolvedValue([]);
  redis.hGet.mockResolvedValue(JSON.stringify({ quantity: 3, name: 'Phone' }));
  db.product.findUnique.mockResolvedValue({ stock: 5, status: 'AVAILABLE' });
  db.order.findMany.mockResolvedValue([]);
});

describe('upsertItemWithStock', () => {
  it('adds to the existing quantity or replaces it', async () => {
    expect((await put(2)).quantity).toBe(5);
    expect((await put(2, 'set')).quantity).toBe(2);
    expect(multi.hSet).toHaveBeenLastCalledWith('cart:user:7', '3', JSON.stringify({ quantity: 2, name: 'Phone' }));
  });

  it('keeps the old price on a quantity change until the new one is accepted', async () => {
    redis.hGet.mockResolvedValue(JSON.stringify({ quantity: 1, name: 'Phone', addedPrice: 100 }));
    db.product.findUnique.mockResolvedValue({ stock: 5, status: 'AVAILABLE', price: 120 });
    const stored = () => JSON.parse(multi.hSet.mock.lastCall[2]).addedPrice;
    await put(2, 'set');
    expect(stored()).toBe(100);
    await upsertItemWithStock({ userId: 7, productId: 3, quantity: 1, name: 'Phone', mode: 'set', acceptPrice: true });
    expect(stored()).toBe(120);
  });

  it('counts what is already in the cart against the stock', async () => {
    await expect(put(3)).rejects.toMatchObject({ status: 422, errors: { availableStock: 5, requestedQuantity: 6 } });
    expect(exec).not.toHaveBeenCalled();
  });

  it('rejects unknown and unavailable products', async () => {
    db.product.findUnique.mockResolvedValue(null);
    await expect(put(1)).rejects.toMatchObject({ status: 404 });
    db.product.findUnique.mockResolvedValue({ stock: 5, status: 'DRAFT' });
    await expect(put(1)).rejects.toMatchObject({ status: 409 });
  });

  it('retries when the cart changed at the same time, then gives up', async () => {
    exec.mockResolvedValueOnce(null);
    expect((await put(1)).quantity).toBe(4);
    expect(exec).toHaveBeenCalledTimes(2);
    exec.mockResolvedValue(null);
    await expect(put(1)).rejects.toMatchObject({ status: 409 });
  });

  it('cancels unpaid online-payment orders but not cash orders after a cart change', async () => {
    db.order.findMany.mockResolvedValue([{ id: 42 }]);
    cancelOrderSystem.mockResolvedValue({});
    await put(1);
    await new Promise((resolve) => setImmediate(resolve));
    expect(db.order.findMany.mock.calls[0][0].where).toEqual({ userId: 7, status: 'PENDING', paymentStatus: 'PENDING', paymentMethod: { in: ['VNPAY', 'MOMO'] } });
    expect(cancelOrderSystem).toHaveBeenCalledWith(42);
  });
});
