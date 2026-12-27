const evalScript = jest.fn();
const get = jest.fn();
const del = jest.fn();
const calls: unknown[][] = [];
const chain: Record<string, unknown> = new Proxy({}, {
  get: (_t, name) => (...args: unknown[]) => {
    calls.push([name, ...args]);
    return name === 'exec' ? Promise.resolve([]) : chain;
  },
});
const getConfigInt = jest.fn();
jest.mock('../../config/redis', () => ({
  ensureRedisConnected: async () => {},
  redisClient: () => ({ eval: evalScript, get, del, multi: () => chain }),
}));
jest.mock('../../modules/system-config/system-config.service', () => ({ getConfigInt }));

import { createHash } from 'crypto';
import { revokeRefreshToken, revokeTokenFamily, rotateRefreshToken, storeRefreshToken } from '../refresh-token';

const sha = (raw: string) => createHash('sha256').update(raw).digest('hex');
const payload = { userId: 7, role: 'USER' as const, familyId: 'fam:1' };

beforeEach(() => {
  jest.resetAllMocks();
  calls.length = 0;
  getConfigInt.mockResolvedValue(3600);
});

describe('refresh tokens', () => {
  it('stores only the hash of a token, with the configured lifetime', async () => {
    await storeRefreshToken('raw-token', payload);
    expect(calls).toContainEqual(['set', `refresh:token:${sha('raw-token')}`, JSON.stringify(payload), { EX: 3600 }]);
    expect(JSON.stringify(calls)).not.toContain('raw-token');
  });

  it.each([[1, 60], [99_999_999, 2_592_000]])('limits a configured lifetime of %i seconds to %i', async (configured, applied) => {
    getConfigInt.mockResolvedValue(configured);
    await storeRefreshToken('raw-token', payload);
    expect(calls.find(([name]) => name === 'set')![3]).toEqual({ EX: applied });
  });

  it('returns a new token when rotation succeeds', async () => {
    evalScript.mockResolvedValue(['ok', JSON.stringify(payload)]);
    const result = await rotateRefreshToken('old');
    if (result.status !== 'ok') throw new Error('rotation failed');
    expect(result.payload).toEqual(payload);
    expect(result.newRaw).not.toBe('old');
    expect(evalScript.mock.calls[0][1].keys).toEqual([
      `refresh:token:${sha('old')}`, `refresh:used:${sha('old')}`, `refresh:token:${sha(result.newRaw)}`,
    ]);
  });

  it('reports which session a replayed token belongs to', async () => {
    evalScript.mockResolvedValue(['reuse', '7:fam:1']);
    expect(await rotateRefreshToken('old')).toEqual({ status: 'reuse_detected', userId: 7, familyId: 'fam:1' });
  });

  it('reports an unknown token as not found', async () => {
    evalScript.mockResolvedValue(['not_found', null]);
    expect(await rotateRefreshToken('old')).toEqual({ status: 'not_found' });
  });

  it('removes a revoked token from the user and family indexes', async () => {
    get.mockResolvedValue(JSON.stringify(payload));
    await revokeRefreshToken('raw');
    expect(calls).toEqual([
      ['zRem', 'user:7:sessions', sha('raw')],
      ['zRem', 'refresh:family:fam:1', sha('raw')],
      ['del', `refresh:token:${sha('raw')}`],
      ['exec'],
    ]);
  });

  it('still deletes a stored token whose data is corrupted', async () => {
    get.mockResolvedValue('{broken');
    await revokeRefreshToken('raw');
    expect(del).toHaveBeenCalledWith(`refresh:token:${sha('raw')}`);
  });

  it('revokes one family without touching the other sessions', async () => {
    await revokeTokenFamily('fam:1', 7);
    expect(evalScript.mock.calls[0][1].keys).toEqual(['refresh:family:fam:1', 'user:7:sessions']);
  });
});
