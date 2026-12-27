/** Real Express app, auth, validation and services; only external systems are replaced. */
process.env.JWT_SECRET = 'test-secret';
process.env.APP_ENCRYPTION_KEY = 'a'.repeat(64);
process.env.NODE_ENV = 'test';

const generateJson = jest.fn();
const publishFeedbackAnalyze = jest.fn();
const db = {
  order: { findUnique: jest.fn(), findMany: jest.fn(), aggregate: jest.fn(), count: jest.fn(), groupBy: jest.fn() },
  orderItem: { findFirst: jest.fn(), groupBy: jest.fn() },
  feedbackType: { findFirst: jest.fn() },
  feedback: { findUnique: jest.fn(), create: jest.fn(), findMany: jest.fn(), count: jest.fn(), groupBy: jest.fn() },
  feedbackActionPlan: { create: jest.fn() },
  product: { count: jest.fn(), findMany: jest.fn() },
  user: { count: jest.fn(), findMany: jest.fn() },
  category: { findMany: jest.fn() },
  $transaction: jest.fn(),
};
jest.mock('../db', () => ({ prisma: db }));
jest.mock('../config/redis', () => ({ ensureRedisConnected: async () => {}, redisClient: () => ({ set: async () => null }) }));
jest.mock('../utils/jwt-blacklist', () => ({ isJwtBlacklisted: async () => false }));
jest.mock('../modules/ai/providers/ai.factory', () => ({ getAIProvider: async () => ({ generateJson }) }));
jest.mock('../rabbitmq/publisher', () => ({ publishFeedbackAnalyze }));
jest.mock('uuid', () => ({ v4: () => 'test-id' })); // ESM-only package, used by the upload module

import * as jwt from 'jsonwebtoken';
import request from 'supertest';
import { app, stopCleanupLoop } from '../app';

const bearer = (role: 'USER' | 'ADMIN') =>
  `Bearer ${jwt.sign({ userId: role === 'ADMIN' ? 2 : 1, role, jti: role }, 'test-secret', { expiresIn: 60 })}`;
const review = { orderId: 10, productId: 20, rating: 5, comment: 'Great' };

beforeEach(() => {
  jest.resetAllMocks();
  for (const level of ['log', 'warn', 'error'] as const) jest.spyOn(console, level).mockImplementation(() => {});
  db.$transaction.mockImplementation((queries: Promise<unknown>[]) => Promise.all(queries));
});
afterAll(() => stopCleanupLoop());

describe('access control', () => {
  const adminRoutes: ['get' | 'post' | 'patch' | 'delete', string][] = [
    ['get', '/api/feedbacks'],
    ['post', '/api/feedbacks/1/action-plans'],
    ['patch', '/api/feedbacks/action-plans/1'],
    ['delete', '/api/feedbacks/action-plans/1'],
    ['post', '/api/feedback-types'],
    ['get', '/api/dashboard/summary'],
    ['get', '/api/dashboard/export-pdf'],
    ['get', '/api/ai/mini-advice'],
    ['post', '/api/ai/admin/chat'],
    ['post', '/api/ai/enhance-product-description'],
  ];

  it.each(adminRoutes)('%s %s is for admins only', async (method, path) => {
    expect((await request(app)[method](path)).status).toBe(401);
    expect((await request(app)[method](path).set('Authorization', bearer('USER'))).status).toBe(403);
  });
});

describe('feedback API', () => {
  it('lets a customer review a completed order', async () => {
    db.order.findUnique.mockResolvedValue({ id: 10, userId: 1, status: 'DONE' });
    db.orderItem.findFirst.mockResolvedValue({ id: 1 });
    db.feedbackType.findFirst.mockResolvedValue({ id: 9 });
    db.feedback.create.mockResolvedValue({ id: 30 });
    publishFeedbackAnalyze.mockResolvedValue(undefined);

    const res = await request(app).post('/api/feedbacks').set('Authorization', bearer('USER')).send(review);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ success: true, data: { id: 30 } });
    expect(db.feedback.create.mock.calls[0][0].data.userId).toBe(1);
  });

  it('rejects an invalid rating before touching the database', async () => {
    const res = await request(app).post('/api/feedbacks').set('Authorization', bearer('USER')).send({ ...review, rating: 6 });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, message: 'Rating max is 5' });
    expect(db.order.findUnique).not.toHaveBeenCalled();
  });

  it("returns 403 for another customer's order", async () => {
    db.order.findUnique.mockResolvedValue({ id: 10, userId: 99, status: 'DONE' });
    const res = await request(app).post('/api/feedbacks').set('Authorization', bearer('USER')).send(review);
    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
  });

  it('shows product reviews to guests with page information', async () => {
    db.feedback.count.mockResolvedValue(11);
    db.feedback.findMany.mockResolvedValue([{ id: 1 }]);
    const res = await request(app).get('/api/feedbacks/product/20?page=2&limit=10');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ data: [{ id: 1 }], meta: { page: 2, limit: 10, total: 11, totalPages: 2 } });
  });

  it('lets an admin add an action plan', async () => {
    db.feedback.findUnique.mockResolvedValue({ id: 30 });
    db.feedbackActionPlan.create.mockResolvedValue({ id: 1 });
    const res = await request(app).post('/api/feedbacks/30/action-plans').set('Authorization', bearer('ADMIN')).send({ title: ' Call ' });
    expect(res.status).toBe(201);
    expect(db.feedbackActionPlan.create.mock.calls[0][0].data).toMatchObject({ title: 'Call', assigneeId: 2 });
  });
});

describe('chat API', () => {
  it('requires a message', async () => {
    expect((await request(app).post('/api/ai/chat').send({ message: ' ' })).status).toBe(400);
  });

  it('answers guests and still asks them to sign in for orders', async () => {
    generateJson.mockResolvedValue({ intent: 'LIST_ORDERS' });
    const res = await request(app).post('/api/ai/chat').send({ message: 'my orders' });
    expect(res.status).toBe(200);
    expect(res.body.data.actions).toEqual([{ type: 'NAVIGATE_TO', payload: { path: '/login' } }]);
  });

  it('uses the signed-in customer from the token', async () => {
    generateJson.mockResolvedValueOnce({ intent: 'LIST_ORDERS' }).mockResolvedValueOnce({ text: 'ok' });
    db.order.findMany.mockResolvedValue([]);
    await request(app).post('/api/ai/chat').set('Authorization', bearer('USER')).send({ message: 'my orders' });
    expect(db.order.findMany.mock.calls[0][0].where).toEqual({ userId: 1 });
  });
});

describe('dashboard API', () => {
  it('compares revenue for the requested period', async () => {
    db.order.findMany.mockResolvedValue([]);
    const res = await request(app).get('/api/dashboard/revenue-comparison?mode=quarter').set('Authorization', bearer('ADMIN'));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ mode: 'QUARTER', current: [0, 0, 0], summary: { changePercent: null } });
  });

  it('rejects an invalid report period', async () => {
    const res = await request(app).get('/api/dashboard/export-pdf?type=MONTH&month=13').set('Authorization', bearer('ADMIN'));
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('Invalid month');
  });

  it('downloads a PDF report', async () => {
    for (const model of [db.order, db.feedback, db.orderItem, db.product, db.user, db.category]) {
      for (const [name, mock] of Object.entries(model)) {
        mock.mockResolvedValue(name === 'aggregate' ? { _sum: { total: 0 } } : name === 'count' ? 0 : []);
      }
    }
    const res = await request(app).get('/api/dashboard/export-pdf?type=ALL').set('Authorization', bearer('ADMIN')).buffer().parse((r, done) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c)).on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
