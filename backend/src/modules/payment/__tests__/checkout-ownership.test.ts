/** Real Express app; the checkout hold belongs to customer 8. */
process.env.JWT_SECRET = 'test-secret';

const orders = { cancelOrderSystem: jest.fn(), createOrder: jest.fn() };
const stock = { releaseReservationBestEffort: jest.fn(), getReservationPayload: jest.fn(), reserveStockOrThrow: jest.fn() };
jest.mock('../../../db', () => ({ prisma: {} }));
jest.mock('../../../config/redis', () => ({ ensureRedisConnected: async () => {}, redisClient: jest.fn() }));
jest.mock('../../../utils/jwt-blacklist', () => ({ isJwtBlacklisted: async () => false }));
jest.mock('../../cart/cart.service', () => ({ getCartWithPricing: jest.fn(), clearCart: jest.fn() }));
jest.mock('../../order/order.service', () => orders);
jest.mock('../../inventory/stock-reservation.service', () => stock);

import express from 'express';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { errorMiddleware } from '../../../middlewares/error.middleware';
import { paymentRouter } from '../payment.route';

const app = express().use(express.json(), paymentRouter, errorMiddleware);
const bearer = (userId: number) => `Bearer ${jwt.sign({ userId, role: 'USER', jti: 'j' }, 'test-secret', { expiresIn: 60 })}`;
const cancel = (userId: number) => request(app).post('/cancel').set('Authorization', bearer(userId)).send({ txnRef: 'u8-1' });

beforeEach(() => {
  jest.resetAllMocks();
  stock.getReservationPayload.mockResolvedValue({ userId: 8, orderId: 42, items: [] });
  orders.cancelOrderSystem.mockResolvedValue({});
});

it.each([7, 80])("customer %i cannot cancel customer 8's checkout", async (userId) => {
  expect((await cancel(userId)).status).toBe(400);
  expect(orders.cancelOrderSystem).not.toHaveBeenCalled();
  expect(stock.releaseReservationBestEffort).not.toHaveBeenCalled();
});

it('the owner can still cancel', async () => {
  expect((await cancel(8)).status).toBe(200);
  expect(orders.cancelOrderSystem).toHaveBeenCalledWith(42);
});
