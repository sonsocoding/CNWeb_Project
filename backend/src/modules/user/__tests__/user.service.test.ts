const user = { count: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() };
jest.mock('../../../db', () => ({ prisma: { user } }));

import { getMe, listUsers, updateMe } from '../user.service';
import { updateMeSchema } from '../user.schema';

beforeEach(() => jest.resetAllMocks());

describe('listUsers', () => {
  it('adds up paid orders and reports the latest one', async () => {
    const latest = new Date('2026-02-01');
    user.count.mockResolvedValue(1);
    user.findMany.mockResolvedValue([{ id: 1, _count: { orders: 3 }, orders: [{ total: 100, createdAt: latest }, { total: 50, createdAt: new Date('2026-01-01') }] }]);
    const { data } = await listUsers({ page: 1, limit: 20 });
    expect(data[0]).toMatchObject({ orderCount: 3, totalSpent: 150, lastOrderAt: latest });
    expect(user.findMany.mock.calls[0][0].select.orders.where).toEqual({ paymentStatus: 'PAID' });
  });

  it('limits the page size and applies the filters', async () => {
    user.count.mockResolvedValue(0);
    user.findMany.mockResolvedValue([]);
    const { meta } = await listUsers({ page: 0, limit: 500, search: ' an ', role: 'ADMIN' });
    expect(meta).toEqual({ page: 1, limit: 100, total: 0, totalPages: 1 });
    expect(user.findMany.mock.calls[0][0].where).toMatchObject({ role: 'ADMIN', OR: [{ email: { contains: 'an' } }, { name: { contains: 'an' } }] });
  });
});

describe('own profile', () => {
  it('never selects the password', async () => {
    user.findUnique.mockResolvedValue({ id: 1 });
    await getMe(1);
    expect(user.findUnique.mock.calls[0][0].select).not.toHaveProperty('password');
  });

  it('updates only the fields that were sent and cannot change the role', async () => {
    user.findUnique.mockResolvedValue({ id: 1 });
    await updateMe(1, { phone: null, role: 'ADMIN' } as never);
    expect(user.update.mock.calls[0][0].data).toEqual({ phone: null });
  });

  it('returns 404 for a deleted user', async () => {
    await expect(getMe(1)).rejects.toMatchObject({ status: 404 });
    await expect(updateMe(1, { name: 'An' })).rejects.toMatchObject({ status: 404 });
  });
});

describe('updateMeSchema', () => {
  it.each([
    [{ name: 'An' }, true],
    [{ phone: '0912345678' }, true],
    [{ phone: '09-abc' }, false],
    [{ provinceId: '1', wardId: '2', streetAddress: '1 Dai Co Viet' }, true],
    [{ provinceId: '1' }, false],
  ])('%o is valid: %s', (body, valid) => {
    expect(updateMeSchema.safeParse(body).success).toBe(valid);
  });
});
