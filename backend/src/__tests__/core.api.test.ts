/** Real Express app, auth, validation and services; only external systems are replaced. */
process.env.JWT_SECRET = 'test-secret';
process.env.APP_ENCRYPTION_KEY = 'a'.repeat(64);
process.env.NODE_ENV = 'test';
delete process.env.CLIENT_URL;

import { createFakeRedis } from './fake-redis';

const redis = createFakeRedis();
const db = {
  user: { findUnique: jest.fn(), update: jest.fn() },
  product: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn(), update: jest.fn() },
  category: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn(), delete: jest.fn() },
  order: { findFirst: jest.fn() },
  systemConfig: { findUnique: jest.fn() },
  systemLog: { create: jest.fn(), findMany: jest.fn() },
  $transaction: jest.fn(),
};
const tokens = {
  generateRefreshToken: jest.fn(), generateTokenFamily: jest.fn(), storeRefreshToken: jest.fn(), rotateRefreshToken: jest.fn(),
  revokeRefreshToken: jest.fn(), revokeTokenFamily: jest.fn(), revokeAllUserRefreshTokens: jest.fn(),
};
const getSignedUrl = jest.fn();
jest.mock('../db', () => ({ prisma: db }));
jest.mock('../config/redis', () => ({ ensureRedisConnected: async () => {}, redisClient: () => redis.client }));
jest.mock('../utils/refresh-token', () => tokens);
jest.mock('../rabbitmq/publisher', () => ({}));
jest.mock('../modules/inventory/stock-reservation.service', () => ({ startReservationCleanupLoop: () => ({ stop: () => {} }) }));
jest.mock('../modules/feedback/feedback-sweeper.service', () => ({ startFeedbackSweeperLoop: () => ({ stop: () => {} }) }));
jest.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl }));
jest.mock('uuid', () => ({ v4: () => 'test-id' })); // ESM-only package

import { Prisma } from '@prisma/client';
import bcrypt from 'bcrypt';
import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { app } from '../app';

const bearer = (role: 'USER' | 'ADMIN') =>
  `Bearer ${jwt.sign({ userId: role === 'ADMIN' ? 2 : 1, role, jti: role }, 'test-secret', { expiresIn: 60 })}`;
const user = { id: 1, name: 'An', email: 'an@example.com', role: 'USER' };

beforeEach(() => {
  jest.resetAllMocks();
  redis.clear();
  for (const level of ['log', 'warn', 'error'] as const) jest.spyOn(console, level).mockImplementation(() => {});
  db.$transaction.mockImplementation((queries: Promise<unknown>[]) => Promise.all(queries));
  db.systemLog.create.mockResolvedValue({});
  tokens.generateRefreshToken.mockReturnValue('refresh-1');
});

describe('access control', () => {
  type Route = ['get' | 'post' | 'put' | 'patch' | 'delete', string];
  const adminRoutes: Route[] = [
    ['get', '/api/users'],
    ['get', '/api/products/admin-list'],
    ['post', '/api/products'],
    ['put', '/api/products/1'],
    ['delete', '/api/products/1'],
    ['post', '/api/categories'],
    ['patch', '/api/categories/1'],
    ['delete', '/api/categories/1'],
    ['get', '/api/orders'],
    ['get', '/api/orders/1'],
    ['get', '/api/orders/1/events'],
    ['patch', '/api/orders/1/status'],
    ['put', '/api/store-settings'],
    ['get', '/api/system-config'],
    ['put', '/api/system-config/bulk'],
    ['put', '/api/system-config/use_gemini'],
    ['get', '/api/system-logs'],
    ['get', '/api/system-logs/export-pdf'],
    ['get', '/api/upload/presigned-url'],
  ];
  const customerRoutes: Route[] = [
    ['get', '/api/auth/me'],
    ['post', '/api/auth/logout'],
    ['post', '/api/auth/change-password'],
    ['get', '/api/users/me'],
    ['patch', '/api/users/me'],
    ['get', '/api/cart'],
    ['get', '/api/cart/pricing'],
    ['put', '/api/cart/items/1'],
    ['delete', '/api/cart/items/1'],
    ['post', '/api/orders'],
    ['get', '/api/orders/me'],
    ['get', '/api/orders/me/1'],
    ['patch', '/api/orders/me/1/cancel'],
    ['post', '/api/payments/cod'],
    ['post', '/api/payments/vnpay/create'],
    ['post', '/api/payments/vnpay/reserve'],
    ['post', '/api/payments/vnpay/init'],
    ['post', '/api/payments/vnpay/pay'],
    ['post', '/api/payments/vnpay/cancel'],
  ];

  it.each(adminRoutes)('%s %s is for admins only', async (method, path) => {
    expect((await request(app)[method](path)).status).toBe(401);
    expect((await request(app)[method](path).set('Authorization', bearer('USER'))).status).toBe(403);
  });

  it.each(customerRoutes)('%s %s needs a signed-in user', async (method, path) => {
    expect((await request(app)[method](path)).status).toBe(401);
  });
});

describe('sessions', () => {
  it('keeps the refresh token in an HttpOnly cookie, not in the response body', async () => {
    db.user.findUnique.mockResolvedValue({ ...user, password: await bcrypt.hash('Passw0rd', 4) });
    const res = await request(app).post('/api/auth/login').send({ email: ' AN@example.com', password: 'Passw0rd' });
    expect(res.status).toBe(200);
    expect(res.body.data.user).toEqual(user);
    expect(JSON.stringify(res.body)).not.toContain('refresh-1');
    expect(res.headers['set-cookie'][0]).toMatch(/^refresh_token=refresh-1;.*Path=\/api\/auth;.*HttpOnly; Secure/);
  });

  it('rejects the access token after logout', async () => {
    const token = bearer('USER');
    db.user.findUnique.mockResolvedValue(user);
    expect((await request(app).get('/api/auth/me').set('Authorization', token)).status).toBe(200);
    const res = await request(app).post('/api/auth/logout').set('Authorization', token).set('Cookie', 'refresh_token=r1');
    expect(res.status).toBe(200);
    expect(tokens.revokeRefreshToken).toHaveBeenCalledWith('r1');
    expect((await request(app).get('/api/auth/me').set('Authorization', token)).status).toBe(401);
  });

  it('replaces the cookie on refresh and clears it when the token is invalid', async () => {
    tokens.rotateRefreshToken.mockResolvedValueOnce({ status: 'ok', payload: { userId: 1, role: 'USER' }, newRaw: 'r2' });
    const ok = await request(app).post('/api/auth/refresh').set('Cookie', 'refresh_token=r1');
    expect(ok.headers['set-cookie'][0]).toContain('refresh_token=r2');
    tokens.rotateRefreshToken.mockResolvedValueOnce({ status: 'not_found' });
    const failed = await request(app).post('/api/auth/refresh').set('Cookie', 'refresh_token=r1');
    expect(failed.status).toBe(401);
    expect(failed.headers['set-cookie'][0]).toMatch(/^refresh_token=;/);
  });

  it('rejects a weak password at registration', async () => {
    const res = await request(app).post('/api/auth/register').send({ name: 'An', email: 'an@example.com', password: 'password' });
    expect(res.status).toBe(400);
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });
});

describe('orders and cart', () => {
  it("hides another customer's order", async () => {
    db.order.findFirst.mockResolvedValue(null);
    expect((await request(app).get('/api/orders/me/5').set('Authorization', bearer('USER'))).status).toBe(404);
    expect(db.order.findFirst.mock.calls[0][0].where).toEqual({ id: 5, userId: 1 });
  });

  it.each([0, 1.5, 100])('rejects a cart quantity of %d', async (quantity) => {
    const res = await request(app).put('/api/cart/items/1').set('Authorization', bearer('USER')).send({ quantity, name: 'Phone' });
    expect(res.status).toBe(400);
  });
});

describe('catalogue', () => {
  it('lists products for guests with page details', async () => {
    db.product.count.mockResolvedValue(0);
    db.product.findMany.mockResolvedValue([]);
    const res = await request(app).get('/api/products?limit=5');
    expect(res.body).toMatchObject({ success: true, data: [], meta: { page: 1, limit: 5, total: 0 } });
    expect((await request(app).get('/api/products?limit=101')).status).toBe(400);
  });

  it('answers 409 when a duplicate reaches the database', async () => {
    db.category.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('raw database text', { code: 'P2002', clientVersion: 'x' }));
    const res = await request(app).post('/api/categories').set('Authorization', bearer('ADMIN')).send({ name: 'Phones' });
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).not.toContain('raw database text');
  });
});

describe('image upload', () => {
  const ask = (query: object) => request(app).get('/api/upload/presigned-url').query(query).set('Authorization', bearer('ADMIN'));
  const image = { mimeType: 'image/webp', ext: 'webp', size: 1000 };

  it('returns an upload link and the address of the image', async () => {
    getSignedUrl.mockResolvedValue('https://upload');
    const res = await ask(image);
    expect(res.body.data).toMatchObject({ uploadUrl: 'https://upload', key: 'products/test-id.webp' });
    expect(res.body.data.publicUrl).toMatch(/\/products\/test-id\.webp$/);
  });

  it.each([{ size: 5 * 1024 * 1024 + 1 }, { size: 0 }, { mimeType: 'text/html' }, { ext: 'svg' }, { ext: undefined }])('rejects %o', async (change) => {
    expect((await ask({ ...image, ...change })).status).toBe(400);
    expect(getSignedUrl).not.toHaveBeenCalled();
  });
});

it('shares only the idle timeout with guests', async () => {
  db.systemConfig.findUnique.mockResolvedValue({ value: '600' });
  const res = await request(app).get('/api/system-config/public');
  expect(res.body.data).toEqual({ idle_timeout_seconds: 600 });
});
