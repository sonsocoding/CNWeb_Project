const db = { product: { findMany: jest.fn() } };
jest.mock('../../../db', () => ({ prisma: db }));
jest.mock('../../../config/redis', () => ({ ensureRedisConnected: jest.fn(), redisClient: jest.fn() }));
jest.mock('../../cart/cart.service');
jest.mock('../../order/order.service');
jest.mock('../../inventory/stock-reservation.service');

import { redisClient } from '../../../config/redis';
import * as cartService from '../../cart/cart.service';
import * as orderService from '../../order/order.service';
import * as reservations from '../../inventory/stock-reservation.service';
import { codCheckout } from '../checkout.controller';

const redis = { set: jest.fn(), del: jest.fn() };

const product = { id: 1, name: 'Phone', price: 5, stock: 5, status: 'AVAILABLE' };

async function call(txnRef: string, expectedItems?: unknown) {
  const req = { auth: { userId: 7, role: 'USER' }, body: { txnRef, shippingAddress: '1 Dai Co Viet', expectedItems } };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const next = jest.fn();
  await codCheckout(req as never, res as never, next);
  return { res, next };
}

describe('codCheckout', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(redisClient).mockReturnValue(redis as never);
    redis.set.mockResolvedValue('OK');
    db.product.findMany.mockResolvedValue([product]);
    jest.mocked(reservations.getReservationPayload).mockResolvedValue({ txnRef: 'u7-1', expiresAtMs: 0, items: [] });
    jest.mocked(cartService.getCartWithPricing).mockResolvedValue({ items: [{ productId: 1, quantity: 2 }], total: 10 } as never);
    jest.mocked(cartService.clearCart).mockResolvedValue(undefined);
    jest.mocked(orderService.createOrder).mockResolvedValue({ id: 42 } as never);
  });

  it('places a COD order from the cart, then frees the hold and the cart', async () => {
    const { res, next } = await call('u7-1');
    expect(next).not.toHaveBeenCalled();
    expect(orderService.createOrder).toHaveBeenCalledWith(expect.objectContaining({ userId: 7, paymentMethod: 'COD' }));
    expect(reservations.releaseReservationBestEffort).toHaveBeenCalled();
    expect(cartService.clearCart).toHaveBeenCalledWith(7);
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it("rejects another user's checkout session", async () => {
    const { next } = await call('u8-1');
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('expired') }));
    expect(orderService.createOrder).not.toHaveBeenCalled();
  });

  it('does not create a second order on a double submit', async () => {
    redis.set.mockResolvedValue(null);
    await call('u7-1');
    expect(orderService.createOrder).not.toHaveBeenCalled();
  });

  it.each([
    ['a changed price', [product], 4, [{ type: 'PRICE_CHANGED', oldPrice: 4, newPrice: 5 }]],
    ['too little stock', [{ ...product, stock: 1 }], 5, [{ type: 'OUT_OF_STOCK', availableStock: 1 }]],
    ['a hidden product', [{ ...product, status: 'DRAFT' }], 5, [{ type: 'UNAVAILABLE' }]],
    ['a deleted product', [], 5, [{ type: 'DELETED' }]],
  ])('creates no order for %s and says what changed', async (_, products, seenPrice, issues) => {
    db.product.findMany.mockResolvedValue(products);
    const { next } = await call('u7-1', [{ productId: 1, unitPrice: seenPrice }]);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 409, errors: { reason: 'CHECKOUT_CHANGED', items: issues } });
    expect(orderService.createOrder).not.toHaveBeenCalled();
    expect(redis.del).toHaveBeenCalledWith('checkout:cod:u7-1');
  });
});
