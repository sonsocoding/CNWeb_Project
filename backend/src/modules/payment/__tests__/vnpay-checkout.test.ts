/** Starting, resuming, cancelling and confirming a VNPay checkout. IPN is covered in vnpay.service.test.ts. */
const db = {
  product: { findMany: jest.fn() },
  order: { findUnique: jest.fn(), update: jest.fn() },
  paymentTransaction: { findUnique: jest.fn(), create: jest.fn() },
};
jest.mock('../../../db', () => ({ prisma: db }));
jest.mock('../../../config/redis', () => ({ ensureRedisConnected: jest.fn(), redisClient: jest.fn() }));
jest.mock('../../cart/cart.service');
jest.mock('../../order/order.service');
jest.mock('../../inventory/stock-reservation.service');
jest.mock('../../system-config/system-config.service', () => ({ getConfigInt: async () => 900 }));
jest.mock('../vnpay.store');
jest.mock('../vnpay.service');

import * as cart from '../../cart/cart.service';
import * as orders from '../../order/order.service';
import * as stock from '../../inventory/stock-reservation.service';
import * as store from '../vnpay.store';
import * as vnpay from '../vnpay.service';
import { cancelPayment, createPayment, payCheckout, reserveCheckout, verifyReturn } from '../vnpay.controller';

type Handler = (req: never, res: never, next: never) => Promise<void>;
async function call(handler: Handler, body: object = {}) {
  const req = { auth: { userId: 7, role: 'USER' }, body, headers: {}, ip: '10.0.0.1', query: {}, originalUrl: '/verify' };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const next = jest.fn();
  await handler(req as never, res as never, next as never);
  return { data: res.json.mock.calls[0]?.[0].data, error: next.mock.calls[0]?.[0] };
}
const items = [{ productId: 1, quantity: 2 }];
const pending = { userId: 7, orderId: 42, shippingAddress: 'HN', items };

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(cart.getCartWithPricing).mockResolvedValue({ items, total: 200 } as never);
  jest.mocked(cart.clearCart).mockResolvedValue(undefined);
  jest.mocked(orders.createOrder).mockResolvedValue({ id: 42 } as never);
  jest.mocked(orders.cancelOrderSystem).mockResolvedValue({} as never);
  jest.mocked(orders.getAdminOrder).mockResolvedValue({ id: 42 } as never);
  jest.mocked(vnpay.createVnpayPaymentUrl).mockResolvedValue({ paymentUrl: 'https://pay', vnp_Params: {} });
  db.product.findMany.mockResolvedValue([{ id: 1, stock: 5, status: 'AVAILABLE', name: 'Phone' }]);
  db.paymentTransaction.findUnique.mockResolvedValue(null);
  db.paymentTransaction.create.mockResolvedValue({});
});

describe('createPayment', () => {
  it('holds stock, creates the order and returns the payment link', async () => {
    const { data } = await call(createPayment, { shippingAddress: 'HN' });
    expect(data).toMatchObject({ paymentUrl: 'https://pay', orderId: 42 });
    expect(stock.reserveStockOrThrow).toHaveBeenCalledWith(expect.objectContaining({ items, ttlSeconds: 900 }));
    expect(vnpay.createVnpayPaymentUrl).toHaveBeenCalledWith(expect.objectContaining({ amountVnd: 200, txnRef: data.txnRef }));
  });

  it('releases the stock when the order cannot be created', async () => {
    jest.mocked(orders.createOrder).mockRejectedValue(new Error('db'));
    const { error } = await call(createPayment, { shippingAddress: 'HN' });
    expect(error.message).toBe('db');
    expect(stock.releaseReservationBestEffort).toHaveBeenCalled();
    expect(orders.cancelOrderSystem).not.toHaveBeenCalled();
  });

  it('cancels the order when the checkout cannot be saved', async () => {
    jest.mocked(store.putPendingVnpayCheckout).mockRejectedValue(new Error('redis'));
    await call(createPayment, { shippingAddress: 'HN' });
    expect(orders.cancelOrderSystem).toHaveBeenCalledWith(42);
    expect(stock.releaseReservationBestEffort).toHaveBeenCalled();
  });

  it('requires an address', async () => {
    expect((await call(createPayment, { shippingAddress: ' ' })).error).toMatchObject({ status: 400 });
    expect(stock.reserveStockOrThrow).not.toHaveBeenCalled();
  });
});

describe('reserveCheckout', () => {
  it('rejects an empty cart', async () => {
    jest.mocked(cart.getCartWithPricing).mockResolvedValue({ items: [], total: 0 });
    expect((await call(reserveCheckout)).error).toMatchObject({ status: 422 });
  });

  it('rejects a product that is no longer sold', async () => {
    db.product.findMany.mockResolvedValue([{ id: 1, stock: 5, status: 'UNAVAILABLE', name: 'Phone' }]);
    expect((await call(reserveCheckout)).error).toMatchObject({ status: 422, message: expect.stringContaining('Phone') });
    expect(stock.reserveStockOrThrow).not.toHaveBeenCalled();
  });
});

describe('payCheckout', () => {
  const order = { id: 42, userId: 7, total: 150, status: 'PENDING' };
  beforeEach(() => {
    jest.mocked(store.getPendingVnpayCheckout).mockResolvedValue(pending);
    db.order.findUnique.mockResolvedValue(order);
  });

  it('charges the total stored on the order', async () => {
    expect((await call(payCheckout, { txnRef: 'u7-1' })).data.paymentUrl).toBe('https://pay');
    expect(vnpay.createVnpayPaymentUrl).toHaveBeenCalledWith(expect.objectContaining({ amountVnd: 150 }));
  });

  it("rejects another customer's checkout", async () => {
    jest.mocked(store.getPendingVnpayCheckout).mockResolvedValue({ ...pending, userId: 8 });
    expect((await call(payCheckout, { txnRef: 'u8-1' })).error).toMatchObject({ status: 403 });
  });

  it('rejects an expired checkout and an order that is no longer pending', async () => {
    db.order.findUnique.mockResolvedValue({ ...order, status: 'CANCELLED' });
    expect((await call(payCheckout, { txnRef: 'u7-1' })).error).toMatchObject({ status: 422 });
    jest.mocked(store.getPendingVnpayCheckout).mockResolvedValue(null);
    expect((await call(payCheckout, { txnRef: 'u7-1' })).error).toMatchObject({ status: 409 });
  });
});

it('cancelPayment cancels the order and releases its stock', async () => {
  jest.mocked(store.consumePendingVnpayCheckout).mockResolvedValue(pending);
  expect((await call(cancelPayment, { txnRef: 'u7-1' })).data).toEqual({ cancelled: true, orderId: 42 });
  expect(orders.cancelOrderSystem).toHaveBeenCalledWith(42);
  expect(stock.releaseReservationBestEffort).toHaveBeenCalledWith('u7-1', items);
});

describe('verifyReturn', () => {
  const returned = (isSuccess: boolean) =>
    jest.mocked(vnpay.verifyVnpayReturn).mockReturnValue({ isValidSignature: isSuccess, isSuccess, raw: { vnp_TxnRef: 'u7-1', vnp_Amount: '15000' } });
  beforeEach(() => jest.mocked(store.getCompletedOrderId).mockResolvedValue(42));

  it('marks a pending order as paid and records the amount in VND', async () => {
    returned(true);
    db.order.findUnique.mockResolvedValue({ id: 42, userId: 7, paymentStatus: 'PENDING' });
    await call(verifyReturn);
    expect(db.order.update).toHaveBeenCalledWith({ where: { id: 42 }, data: { paymentStatus: 'PAID' } });
    expect(db.paymentTransaction.create.mock.calls[0][0].data).toMatchObject({ orderId: 42, vnp_Amount: 150, isSuccess: true });
    expect(cart.clearCart).toHaveBeenCalledWith(7);
  });

  it('changes nothing when the order was already paid', async () => {
    returned(true);
    db.order.findUnique.mockResolvedValue({ id: 42, userId: 7, paymentStatus: 'PAID' });
    await call(verifyReturn);
    expect(db.order.update).not.toHaveBeenCalled();
  });

  it('never marks an order as paid when verification fails', async () => {
    returned(false);
    await call(verifyReturn);
    expect(db.order.update).not.toHaveBeenCalled();
  });
});
