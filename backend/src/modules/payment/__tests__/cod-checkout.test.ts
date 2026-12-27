jest.mock('../../../db', () => ({ prisma: {} }));
jest.mock('../../../config/redis', () => ({ ensureRedisConnected: jest.fn(), redisClient: jest.fn() }));
jest.mock('../../cart/cart.service');
jest.mock('../../order/order.service');
jest.mock('../../inventory/stock-reservation.service');
jest.mock('../vnpay.store');
jest.mock('../vnpay.service');

import { redisClient } from '../../../config/redis';
import * as cartService from '../../cart/cart.service';
import * as orderService from '../../order/order.service';
import * as reservations from '../../inventory/stock-reservation.service';
import * as store from '../vnpay.store';
import { codCheckout } from '../vnpay.controller';

const redis = { set: jest.fn(), del: jest.fn() };

async function call(txnRef: string) {
  const req = { auth: { userId: 7, role: 'USER' }, body: { txnRef, shippingAddress: '1 Dai Co Viet' } };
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
    jest.mocked(reservations.getReservationPayload).mockResolvedValue({ txnRef: 'u7-1', expiresAtMs: 0, items: [] });
    jest.mocked(store.consumePendingVnpayCheckout).mockResolvedValue(null);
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
});
