jest.mock('../../../db', () => ({ prisma: { order: { findUnique: jest.fn(), updateMany: jest.fn() } } }));
jest.mock('../../../config/redis', () => ({ ensureRedisConnected: jest.fn(), redisClient: jest.fn() }));
jest.mock('../../cart/cart.service');
jest.mock('../../order/order.service');
jest.mock('../../inventory/stock-reservation.service');

import { prisma } from '../../../db';
import * as cartService from '../../cart/cart.service';
import * as orderService from '../../order/order.service';
import * as reservations from '../../inventory/stock-reservation.service';
import { createMomoPayment, momoOrderIdFor, momoVerify } from '../momo.controller';

const order = { id: 5, userId: 7, total: 2000, status: 'PENDING', paymentStatus: 'PENDING', paymentMethod: 'MOMO' };

process.env.JWT_SECRET = 'test-secret';

async function verify(momoAnswer: object, orderId = momoOrderIdFor(5, 1)) {
  jest.spyOn(global, 'fetch').mockResolvedValue({ text: async () => JSON.stringify(momoAnswer) } as never);
  const res = { json: jest.fn() };
  await momoVerify({ query: { orderId } } as never, res as never, jest.fn());
  return res.json.mock.calls[0][0].data;
}

describe('momo payment', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(prisma.order.findUnique).mockResolvedValue(order as never);
    jest.mocked(prisma.order.updateMany).mockResolvedValue({ count: 1 });
    jest.mocked(cartService.clearCart).mockResolvedValue(undefined);
    jest.mocked(orderService.getAdminOrder).mockResolvedValue({ id: 5 } as never);
  });

  it('marks the order paid only when MoMo confirms the full amount', async () => {
    expect((await verify({ resultCode: 0, amount: 2000 })).order.paymentStatus).toBe('PAID');
    expect(cartService.clearCart).toHaveBeenCalledWith(7);
    expect(orderService.sendOrderPlacedEmail).toHaveBeenCalledTimes(1);
  });

  it('does not mark it paid for a smaller amount', async () => {
    await verify({ resultCode: 0, amount: 1000 });
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
    expect(orderService.sendOrderPlacedEmail).not.toHaveBeenCalled();
  });

  it('cancels the order when the payment failed', async () => {
    expect((await verify({ resultCode: 1006 })).order.status).toBe('CANCELLED');
    expect(orderService.cancelOrderSystem).toHaveBeenCalledWith(5);
  });

  it('leaves a payment in progress alone', async () => {
    await verify({ resultCode: 1000 });
    expect(orderService.cancelOrderSystem).not.toHaveBeenCalled();
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
  });

  it.each(['TN5-1', 'TN5-1-0000000000', momoOrderIdFor(6, 1).replace('TN6', 'TN5')])(
    'ignores the order id %s, which this server did not issue',
    async (forged) => {
      expect((await verify({ resultCode: 1006 }, forged)).order).toBeNull();
      expect(prisma.order.findUnique).not.toHaveBeenCalled();
      expect(orderService.cancelOrderSystem).not.toHaveBeenCalled();
    }
  );

  it("rejects another user's checkout session", async () => {
    const next = jest.fn();
    await createMomoPayment(
      { auth: { userId: 7 }, body: { txnRef: 'u8-1', shippingAddress: 'x' } } as never,
      {} as never,
      next
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('expired') }));
    expect(reservations.getReservationPayload).not.toHaveBeenCalled();
    expect(orderService.createOrder).not.toHaveBeenCalled();
  });
});
