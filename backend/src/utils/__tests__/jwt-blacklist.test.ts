import { createFakeRedis } from '../../__tests__/fake-redis';

const redis = createFakeRedis();
const ensureRedisConnected = jest.fn();
jest.mock('../../config/redis', () => ({ ensureRedisConnected, redisClient: () => redis.client }));

import { blacklistJwt, isJwtBlacklisted } from '../jwt-blacklist';

const inSeconds = (s: number) => Math.floor(Date.now() / 1000) + s;

beforeEach(() => {
  redis.clear();
  ensureRedisConnected.mockReset();
  for (const level of ['warn', 'error'] as const) jest.spyOn(console, level).mockImplementation(() => {});
});

describe('JWT blacklist', () => {
  it('rejects a logged-out token until it would have expired', async () => {
    await blacklistJwt('a', inSeconds(100));
    expect(await isJwtBlacklisted('a')).toBe(true);
    expect(await isJwtBlacklisted('b')).toBe(false);
    expect(redis.ttls.get('jwt:blacklist:a')).toBeGreaterThan(95);
    expect(redis.ttls.get('jwt:blacklist:a')).toBeLessThanOrEqual(100);
  });

  it('does not store a token that already expired', async () => {
    await blacklistJwt('a', inSeconds(-1));
    expect(redis.values.size).toBe(0);
  });

  it('when Redis is down, rejects long-lived tokens and accepts nearly expired ones', async () => {
    ensureRedisConnected.mockRejectedValue(new Error('down'));
    expect(await isJwtBlacklisted('a', inSeconds(600))).toBe(true);
    expect(await isJwtBlacklisted('a', inSeconds(60))).toBe(false);
  });

  it('does not block logout when Redis is down', async () => {
    ensureRedisConnected.mockRejectedValue(new Error('down'));
    await expect(blacklistJwt('a', inSeconds(100))).resolves.toBeUndefined();
  });
});
