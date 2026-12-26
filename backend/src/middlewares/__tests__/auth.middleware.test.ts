import * as jwt from 'jsonwebtoken';
import { authMiddleware } from '../auth.middleware';
import { requireRole } from '../role.middleware';
import { isJwtBlacklisted } from '../../utils/jwt-blacklist';

jest.mock('../../utils/jwt-blacklist', () => ({ isJwtBlacklisted: jest.fn() }));

process.env.JWT_SECRET = 'test-secret';
const sign = (claims: object, secret = 'test-secret') => jwt.sign(claims, secret, { expiresIn: 60 });
const valid = { userId: 1, role: 'USER', jti: 'abc' };

async function run(token?: string) {
  const req: any = { headers: token ? { authorization: `Bearer ${token}` } : {} };
  const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const next = jest.fn();
  await authMiddleware(req, res, next);
  return { req, res, next };
}

describe('authMiddleware', () => {
  beforeEach(() => jest.mocked(isJwtBlacklisted).mockResolvedValue(false));

  it('accepts a valid token', async () => {
    const { req, next } = await run(sign(valid));
    expect(next).toHaveBeenCalled();
    expect(req.auth).toMatchObject({ userId: 1, role: 'USER' });
  });

  it.each([
    ['no token', undefined],
    ['a wrong signature', sign(valid, 'other-secret')],
    ['an unknown role', sign({ ...valid, role: 'ROOT' })],
  ])('rejects %s', async (_name, token) => {
    const { res, next } = await run(token);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a logged-out token', async () => {
    jest.mocked(isJwtBlacklisted).mockResolvedValue(true);
    const { res } = await run(sign(valid));
    expect(res.status).toHaveBeenCalledWith(401);
  });
});

describe('requireRole', () => {
  it('blocks a customer from admin routes', () => {
    const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    requireRole(['ADMIN'])({ auth: { role: 'USER' } } as any, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });
});
