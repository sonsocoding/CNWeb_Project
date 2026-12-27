/** Real Express app; checkout data belongs to customer 8. */
process.env.JWT_SECRET = 'test-secret';
process.env.VNP_HASH_SECRET = 'vnp-secret';
process.env.APP_ENCRYPTION_KEY = 'a'.repeat(64);

const cart = { getCartWithPricing: jest.fn(), clearCart: jest.fn() };
const orders = { cancelOrderSystem: jest.fn(), getAdminOrder: jest.fn(), createOrder: jest.fn() };
const stock = { releaseReservationBestEffort: jest.fn(), getReservationPayload: jest.fn(), reserveStockOrThrow: jest.fn() };
const store = { consumePendingVnpayCheckout: jest.fn(), getCompletedOrderId: jest.fn() };
jest.mock('../../../db', () => ({ prisma: { paymentTransaction: { findUnique: async () => null } } }));
jest.mock('../../../config/redis', () => ({ ensureRedisConnected: async () => {}, redisClient: jest.fn() }));
jest.mock('../../../utils/jwt-blacklist', () => ({ isJwtBlacklisted: async () => false }));
jest.mock('../../cart/cart.service', () => cart);
jest.mock('../../order/order.service', () => orders);
jest.mock('../../inventory/stock-reservation.service', () => stock);
jest.mock('../vnpay.store', () => store);

import { createHmac } from 'crypto';
import express from 'express';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorMiddleware } from '../../../middlewares/error.middleware';
import { paymentRouter } from '../payment.route';

const app = express().use(express.json(), paymentRouter, errorMiddleware);
const bearer = (userId: number) => `Bearer ${jwt.sign({ userId, role: 'USER', jti: 'j' }, 'test-secret', { expiresIn: 60 })}`;
const post = (path: string, userId: number, body: object) => request(app).post(path).set('Authorization', bearer(userId)).send(body);

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  store.consumePendingVnpayCheckout.mockResolvedValue({ userId: 8, orderId: 42, items: [] });
  store.getCompletedOrderId.mockResolvedValue(42);
  orders.cancelOrderSystem.mockResolvedValue({});
  orders.getAdminOrder.mockResolvedValue({ id: 42, shippingAddress: '1 Dai Co Viet' });
});

it.each([7, 80])("customer %i cannot cancel customer 8's checkout", async (userId) => {
  expect((await post('/vnpay/cancel', userId, { txnRef: 'u8-1' })).status).toBe(403);
  expect(store.consumePendingVnpayCheckout).not.toHaveBeenCalled();
  expect(orders.cancelOrderSystem).not.toHaveBeenCalled();
  expect(stock.releaseReservationBestEffort).not.toHaveBeenCalled();
});

it('the owner can still cancel', async () => {
  expect((await post('/vnpay/cancel', 8, { txnRef: 'u8-1' })).status).toBe(200);
  expect(orders.cancelOrderSystem).toHaveBeenCalledWith(42);
});

it("cannot start a checkout on another customer's reservation", async () => {
  expect((await post('/vnpay/init', 7, { txnRef: 'u8-1', shippingAddress: 'HN' })).status).toBe(403);
  expect(stock.reserveStockOrThrow).not.toHaveBeenCalled();
});

it('returns the order only for a link signed by VNPay', async () => {
  const query = 'vnp_ResponseCode=24&vnp_TxnRef=u8-1';
  const unsigned = await request(app).get(`/vnpay/verify?${query}`);
  expect(unsigned.body.data).toMatchObject({ verify: { isValidSignature: false }, order: null });
  const hash = createHmac('sha512', 'vnp-secret').update(query).digest('hex');
  const signed = await request(app).get(`/vnpay/verify?${query}&vnp_SecureHash=${hash}`);
  expect(signed.body.data.order.id).toBe(42);
});
