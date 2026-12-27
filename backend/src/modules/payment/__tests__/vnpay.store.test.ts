import { createFakeRedis } from '../../../__tests__/fake-redis';

const redis = createFakeRedis();
jest.mock('../../../config/redis', () => ({ ensureRedisConnected: async () => {}, redisClient: () => redis.client }));

import * as store from '../vnpay.store';

const pending = { userId: 7, orderId: 42, shippingAddress: 'HN', items: [{ productId: 1, quantity: 2 }] };

describe('VNPay checkout store', () => {
  beforeEach(() => redis.clear());

  it('keeps a pending checkout for its lifetime and hands it out once', async () => {
    await store.putPendingVnpayCheckout('ref', pending, 120);
    expect(redis.ttls.get('vnpay:pending:ref')).toBe(120);
    expect(await store.getPendingVnpayCheckout('ref')).toEqual(pending);
    expect(await store.consumePendingVnpayCheckout('ref')).toEqual(pending);
    expect(await store.consumePendingVnpayCheckout('ref')).toBeNull();
  });

  it('treats corrupted data as missing', async () => {
    redis.values.set('vnpay:pending:ref', '{broken');
    redis.values.set('vnpay:completed:ref', 'abc');
    expect(await store.getPendingVnpayCheckout('ref')).toBeNull();
    expect(await store.getCompletedOrderId('ref')).toBeNull();
  });

  it('remembers the order of a completed payment', async () => {
    await store.markCompletedOrderId('ref', 42);
    expect(await store.getCompletedOrderId('ref')).toBe(42);
  });
});
