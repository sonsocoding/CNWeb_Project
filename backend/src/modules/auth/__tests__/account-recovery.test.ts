/** Session refresh, email verification, OTP and password flows on an in-memory Redis. */
import { createFakeRedis } from '../../../__tests__/fake-redis';

const redis = createFakeRedis();
const db = { user: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() } };
const tokens = {
  generateRefreshToken: jest.fn(), generateTokenFamily: jest.fn(), storeRefreshToken: jest.fn(), rotateRefreshToken: jest.fn(),
  revokeRefreshToken: jest.fn(), revokeTokenFamily: jest.fn(), revokeAllUserRefreshTokens: jest.fn(),
};
const mail = { publishVerifyEmail: jest.fn(), publishOtpEmail: jest.fn(), publishForgotEmail: jest.fn() };
const sendMail = jest.fn();
jest.mock('../../../db', () => ({ prisma: db }));
jest.mock('../../../config/redis', () => ({ ensureRedisConnected: async () => {}, redisClient: () => redis.client }));
jest.mock('../../../utils/refresh-token', () => tokens);
jest.mock('../../../utils/mail', () => ({ sendMail }));
jest.mock('../../../rabbitmq/publisher', () => mail);
jest.mock('../../store-setting/store-setting.service', () => ({ StoreSettingService: { getSetting: async () => ({ name: 'Shop' }) } }));
jest.mock('../../system-config/system-config.service', () => ({
  getConfig: async () => '840',
  getConfigInt: async (_key: string, fallback: number) => fallback,
}));

import bcrypt from 'bcrypt';
import * as jwt from 'jsonwebtoken';
import * as auth from '../auth.service';

const email = 'an@example.com';
const user = { id: 7, name: 'An', email, role: 'USER' };
const savedSecret = process.env.JWT_SECRET;

beforeEach(() => {
  redis.clear();
  jest.resetAllMocks();
  process.env.JWT_SECRET = 'test-secret';
  tokens.generateRefreshToken.mockReturnValue('refresh-1');
  tokens.generateTokenFamily.mockReturnValue('family-1');
  sendMail.mockResolvedValue(undefined);
  db.user.findUnique.mockResolvedValue(user);
});
afterAll(() => {
  if (savedSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = savedSecret;
});

describe('refreshAccessToken', () => {
  it('issues a new access token for the same user', async () => {
    tokens.rotateRefreshToken.mockResolvedValue({ status: 'ok', payload: { userId: 7, role: 'USER', familyId: 'f' }, newRaw: 'next' });
    const result = await auth.refreshAccessToken('old');
    expect(result.newRefreshToken).toBe('next');
    const claims = jwt.verify(result.token, 'test-secret') as jwt.JwtPayload;
    expect(claims).toMatchObject({ userId: 7, role: 'USER', sub: '7' });
    expect(claims.exp! - claims.iat!).toBe(840);
  });

  it('revokes the whole session when a used token is replayed', async () => {
    tokens.rotateRefreshToken.mockResolvedValue({ status: 'reuse_detected', userId: 7, familyId: 'f' });
    await expect(auth.refreshAccessToken('old')).rejects.toMatchObject({ status: 401, errors: { code: 'AUTH_REFRESH_REUSE_DETECTED' } });
    expect(tokens.revokeTokenFamily).toHaveBeenCalledWith('f', 7);
  });

  it('rejects a missing or unknown token', async () => {
    await expect(auth.refreshAccessToken('')).rejects.toMatchObject({ status: 401 });
    tokens.rotateRefreshToken.mockResolvedValue({ status: 'not_found' });
    await expect(auth.refreshAccessToken('old')).rejects.toMatchObject({ status: 401 });
    expect(tokens.revokeTokenFamily).not.toHaveBeenCalled();
  });
});

describe('email verification', () => {
  const lastLinkToken = () => new URL(mail.publishVerifyEmail.mock.calls.at(-1)![0].verifyLink).searchParams.get('token')!;
  const makePending = (change: object) => {
    const key = `pending:register:${email}`;
    redis.values.set(key, JSON.stringify({ ...JSON.parse(redis.values.get(key)!), ...change }));
  };
  beforeEach(async () => {
    db.user.findUnique.mockResolvedValue(null);
    db.user.create.mockResolvedValue(user);
    await auth.register({ name: ' An ', email: ' AN@example.com ', password: 'Passw0rd' });
  });

  it('creates the account only after the link is opened, and only once', async () => {
    expect(db.user.create).not.toHaveBeenCalled();
    const token = lastLinkToken();
    await auth.verifyEmail({ token });
    const { data } = db.user.create.mock.calls[0][0];
    expect(data).toMatchObject({ email, name: 'An', role: 'USER' });
    expect(await bcrypt.compare('Passw0rd', data.password)).toBe(true);
    await expect(auth.verifyEmail({ token })).rejects.toMatchObject({ status: 400 });
  });

  it('makes the previous link invalid after a resend', async () => {
    const first = lastLinkToken();
    makePending({ lastSentAt: new Date(Date.now() - 31_000).toISOString() });
    await auth.resendVerification({ email });
    await expect(auth.verifyEmail({ token: first })).rejects.toMatchObject({ status: 400 });
    await expect(auth.verifyEmail({ token: lastLinkToken() })).resolves.toMatchObject({ user: { id: 7 } });
  });

  it('limits how often and how many times the email is resent', async () => {
    await expect(auth.resendVerification({ email })).rejects.toMatchObject({ status: 429 });
    makePending({ lastSentAt: null, resendCount: 5 });
    await expect(auth.resendVerification({ email })).rejects.toMatchObject({ status: 429 });
    expect(mail.publishVerifyEmail).toHaveBeenCalledTimes(1);
  });

  it('answers the same way for an unknown email', async () => {
    const unknown = await auth.resendVerification({ email: 'nobody@example.com' });
    db.user.findUnique.mockResolvedValue({ id: 7 });
    const registered = await auth.resendVerification({ email });
    expect(unknown.message).toBe(registered.message);
  });
});

describe('login with a code', () => {
  it('signs in with the emailed code and lifts the login lock', async () => {
    redis.values.set(`login_attempts:${email}`, '4');
    await auth.requestOtp({ email });
    const { otp } = mail.publishOtpEmail.mock.calls[0][0];
    const result = await auth.verifyOtpAndLogin({ email, otp, oldRefreshToken: 'old' });
    expect(result).toMatchObject({ refreshToken: 'refresh-1', user: { id: 7 } });
    expect(tokens.revokeRefreshToken).toHaveBeenCalledWith('old');
    expect(redis.values.size).toBe(0);
  });

  it('rejects a wrong code', async () => {
    await auth.requestOtp({ email });
    await expect(auth.verifyOtpAndLogin({ email, otp: '000000' })).rejects.toMatchObject({ status: 401 });
    expect(tokens.storeRefreshToken).not.toHaveBeenCalled();
  });

  it('makes the user wait before requesting another code', async () => {
    await auth.requestOtp({ email });
    await expect(auth.requestOtp({ email })).rejects.toMatchObject({ status: 429 });
    expect(mail.publishOtpEmail).toHaveBeenCalledTimes(1);
  });
});

describe('forgotten password', () => {
  const startReset = async () => {
    await auth.requestForgotPasswordOtp({ email });
    const { otp } = mail.publishForgotEmail.mock.calls[0][0];
    return (await auth.verifyForgotPasswordOtp({ email, otp })).resetToken;
  };

  it('sets the new password, signs out every device and accepts the reset token once', async () => {
    const resetToken = await startReset();
    await auth.resetPassword({ email, resetToken, newPassword: 'NewPassw0rd' });
    expect(await bcrypt.compare('NewPassw0rd', db.user.update.mock.calls[0][0].data.password)).toBe(true);
    expect(tokens.revokeAllUserRefreshTokens).toHaveBeenCalledWith(7);
    await expect(auth.resetPassword({ email, resetToken, newPassword: 'Other1234' })).rejects.toMatchObject({ status: 403 });
  });

  it("does not accept a reset token for another user's email", async () => {
    const resetToken = await startReset();
    await expect(auth.resetPassword({ email: 'other@example.com', resetToken, newPassword: 'NewPassw0rd' })).rejects.toMatchObject({ status: 403 });
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('rejects a wrong code', async () => {
    await auth.requestForgotPasswordOtp({ email });
    await expect(auth.verifyForgotPasswordOtp({ email, otp: '000000' })).rejects.toMatchObject({ status: 401 });
  });

  it('sends nothing for an unknown email but applies the same waiting time', async () => {
    db.user.findUnique.mockResolvedValue(null);
    await auth.requestForgotPasswordOtp({ email });
    expect(mail.publishForgotEmail).not.toHaveBeenCalled();
    await expect(auth.requestForgotPasswordOtp({ email })).rejects.toMatchObject({ status: 429 });
  });
});

describe('changePassword', () => {
  beforeEach(async () => {
    db.user.findUnique.mockResolvedValue({ ...user, password: await bcrypt.hash('Current1', 4) });
  });

  it('saves a hash and signs out every device', async () => {
    await auth.changePassword({ userId: 7, currentPassword: 'Current1', newPassword: 'NewPassw0rd' });
    expect(await bcrypt.compare('NewPassw0rd', db.user.update.mock.calls[0][0].data.password)).toBe(true);
    expect(tokens.revokeAllUserRefreshTokens).toHaveBeenCalledWith(7);
  });

  it('locks after 5 wrong attempts, even for the correct password', async () => {
    for (let i = 0; i < 5; i++) {
      await expect(auth.changePassword({ userId: 7, currentPassword: 'wrong', newPassword: 'NewPassw0rd' })).rejects.toMatchObject({ status: 401 });
    }
    await expect(auth.changePassword({ userId: 7, currentPassword: 'Current1', newPassword: 'NewPassw0rd' })).rejects.toMatchObject({ status: 429 });
    expect(redis.ttls.get('change_password_attempts:7')).toBe(900);
    expect(db.user.update).not.toHaveBeenCalled();
  });
});
