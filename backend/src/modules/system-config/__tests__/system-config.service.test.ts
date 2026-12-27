process.env.APP_ENCRYPTION_KEY = 'a'.repeat(64);
const systemConfig = { findUnique: jest.fn(), findMany: jest.fn(), upsert: jest.fn() };
jest.mock('../../../db', () => ({ prisma: { systemConfig } }));

import { decryptValue, encryptValue } from '../../../utils/crypto';
import * as config from '../system-config.service';

const updatedAt = new Date('2026-01-01');
beforeEach(() => {
  jest.resetAllMocks();
  config.clearSystemConfigCache();
  systemConfig.upsert.mockImplementation(async ({ create }) => ({ ...create, updatedAt }));
});
afterEach(() => jest.useRealTimers());

describe('reading settings', () => {
  it('caches a value for 30 seconds', async () => {
    jest.useFakeTimers();
    systemConfig.findUnique.mockResolvedValue({ value: '120' });
    expect(await config.getConfigInt('idle_timeout_seconds', 900)).toBe(120);
    await config.getConfig('idle_timeout_seconds');
    expect(systemConfig.findUnique).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(30_001);
    await config.getConfig('idle_timeout_seconds');
    expect(systemConfig.findUnique).toHaveBeenCalledTimes(2);
  });

  it('uses the fallback for a value of the wrong type', async () => {
    systemConfig.findUnique.mockResolvedValue({ value: 'abc' });
    expect(await config.getConfigInt('idle_timeout_seconds', 900)).toBe(900);
    expect(await config.getConfigBool('use_gemini', true)).toBe(true);
  });

  it('decrypts a stored secret for the server but masks it for the admin page', async () => {
    const value = encryptValue('key-123');
    systemConfig.findUnique.mockResolvedValue({ value });
    systemConfig.findMany.mockResolvedValue([{ key: 'gemini_api_key', value, description: null, updatedAt }]);
    expect(await config.getConfig('gemini_api_key')).toBe('key-123');
    const shown = (await config.getAllConfigs()).find((c) => c.key === 'gemini_api_key');
    expect(shown!.value).toBe(config.MASKED_SECRET);
  });
});

describe('saving settings', () => {
  it('encrypts a secret and returns only the mask', async () => {
    const result = await config.updateConfig('gemini_api_key', ' key-123 ');
    const stored = systemConfig.upsert.mock.calls[0][0].update.value;
    expect(stored).not.toContain('key-123');
    expect(decryptValue(stored)).toBe('key-123');
    expect(result.value).toBe(config.MASKED_SECRET);
  });

  it('keeps the current secret when the mask is sent back', async () => {
    await config.updateConfig('gemini_api_key', config.MASKED_SECRET);
    await config.bulkUpdateConfigs([{ key: 'vnp_hash_secret', value: config.MASKED_SECRET }]);
    expect(systemConfig.upsert).not.toHaveBeenCalled();
  });

  it('uses the new value immediately', async () => {
    systemConfig.findUnique.mockResolvedValueOnce({ value: '120' }).mockResolvedValueOnce({ value: '300' });
    await config.getConfig('idle_timeout_seconds');
    await config.updateConfig('idle_timeout_seconds', '300');
    expect(await config.getConfig('idle_timeout_seconds')).toBe('300');
  });

  it.each([
    ['idle_timeout_seconds', '59'],
    ['checkout_reservation_ttl_seconds', '3601'],
    ['use_gemini', 'yes'],
    ['vnp_return_url', 'not a url'],
    ['unknown_key', '1'],
  ])('rejects %s = %s', async (key, value) => {
    await expect(config.updateConfig(key, value)).rejects.toMatchObject({ status: 400 });
    expect(systemConfig.upsert).not.toHaveBeenCalled();
  });

  it('saves nothing when one entry of a bulk update is invalid', async () => {
    const entries = [{ key: 'use_gemini', value: 'true' }, { key: 'idle_timeout_seconds', value: '1' }, { key: 'nope', value: '1' }];
    await expect(config.bulkUpdateConfigs(entries)).rejects.toMatchObject({ status: 400, message: expect.stringContaining('Unknown key: nope') });
    expect(systemConfig.upsert).not.toHaveBeenCalled();
    expect(await config.bulkUpdateConfigs(entries.slice(0, 1))).toMatchObject([{ key: 'use_gemini', value: 'true' }]);
  });
});
