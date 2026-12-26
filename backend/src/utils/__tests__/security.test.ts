const store = new Map<string, string>();

jest.mock('../../config/redis', () => ({
  ensureRedisConnected: jest.fn(),
  redisClient: () => ({
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: string) => void store.set(k, v),
    del: async (k: string) => void store.delete(k),
    incr: async (k: string) => {
      const n = Number(store.get(k) ?? 0) + 1;
      store.set(k, String(n));
      return n;
    },
    expire: async () => undefined,
  }),
}));

process.env.APP_ENCRYPTION_KEY = 'a'.repeat(64);
// require, not import: crypto.ts reads the key as soon as it loads
const { encryptValue, decryptValue } = require('../crypto');
const attempts = require('../login-attempts');

describe('crypto', () => {
  it('round-trips and does not store plain text', () => {
    const sealed = encryptValue('secret');
    expect(sealed).not.toContain('secret');
    expect(decryptValue(sealed)).toBe('secret');
  });

  it('rejects tampered data', () => {
    const sealed: string = encryptValue('secret');
    const tampered = sealed.slice(0, -1) + (sealed.endsWith('0') ? '1' : '0');
    expect(() => decryptValue(tampered)).toThrow();
  });
});

describe('login protection', () => {
  beforeEach(() => store.clear());

  it('requires OTP after 4 failed logins', async () => {
    for (let i = 0; i < 3; i++) await attempts.incrementLoginAttempts('a@b.co');
    expect(await attempts.isOtpGateActive('a@b.co')).toBe(false);
    await attempts.incrementLoginAttempts('a@b.co');
    expect(await attempts.isOtpGateActive('a@b.co')).toBe(true);
  });

  it('accepts an OTP only once', async () => {
    await attempts.storeOtp('a@b.co', '123456');
    expect(await attempts.checkAndConsumeOtp('a@b.co', '000000')).toBe(false);
    expect(await attempts.checkAndConsumeOtp('a@b.co', '123456')).toBe(true);
    expect(await attempts.checkAndConsumeOtp('a@b.co', '123456')).toBe(false);
  });
});
