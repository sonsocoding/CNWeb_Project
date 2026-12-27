/** Status changes, automatic cancellation and order lists. Creation is covered in order.service.test.ts. */
const tx = {
  order: { findUnique: jest.fn(), update: jest.fn() },
  orderItem: { findMany: jest.fn() },
  product: { update: jest.fn() },
};
const db = {
  order: { findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
  feedback: { findMany: jest.fn() },
  orderEvent: { findMany: jest.fn() },
  $transaction: jest.fn(),
};
const mail = { publishOrderPlacedEmail: jest.fn(), publishOrderCompletedEmail: jest.fn(), publishOrderStatusEmail: jest.fn() };
jest.mock('../../../db', () => ({ prisma: db }));
jest.mock('../../../rabbitmq/publisher', () => mail);
jest.mock('../../store-setting/store-setting.service', () => ({ StoreSettingService: { getSetting: async () => ({ name: 'Shop' }) } }));

import * as orders from '../order.service';

const now = new Date('2026-01-01T00:00:00Z');
const order = {
  id: 1, userId: 7, status: 'PENDING', paymentStatus: 'PENDING', paymentMethod: 'VNPAY', total: 100, shippingAddress: 'HN',
  createdAt: now, updatedAt: now, user: { id: 7, email: 'an@example.com', name: 'An' }, paymentTransactions: [],
  items: [
    { productId: 3, quantity: 2, unitPrice: 25, product: { id: 3, name: 'Phone', imageUrl: null } },
    { productId: 4, quantity: 1, unitPrice: 50, product: { id: 4, name: 'Case', imageUrl: null } },
  ],
};
const statuses = ['PENDING', 'CONFIRMED', 'SHIPPING', 'DONE', 'CANCELLED'] as const;
const allowed = ['PENDING>CONFIRMED', 'PENDING>CANCELLED', 'CONFIRMED>SHIPPING', 'SHIPPING>DONE'];
const flush = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  db.$transaction.mockImplementation((arg: unknown) => (typeof arg === 'function' ? arg(tx) : Promise.all(arg as Promise<unknown>[])));
  tx.order.findUnique.mockResolvedValue(order);
  tx.order.update.mockImplementation(async ({ data }) => ({ ...order, status: data.status }));
  tx.orderItem.findMany.mockResolvedValue(order.items);
});

describe('updateOrderStatus', () => {
  const pairs = statuses.flatMap((from) => statuses.map((to) => [from, to] as const));
  it.each(pairs)('%s to %s follows the order rules', async (from, to) => {
    tx.order.findUnique.mockResolvedValue({ ...order, status: from });
    const change = orders.updateOrderStatus(1, to, 2, 'ADMIN');
    if (allowed.includes(`${from}>${to}`)) {
      await expect(change).resolves.toMatchObject({ status: to });
      expect(tx.order.update.mock.calls[0][0].data.events.create).toMatchObject({ oldValue: from, newValue: to, changedById: 2 });
    } else {
      await expect(change).rejects.toMatchObject({ status: 422 });
      expect(tx.order.update).not.toHaveBeenCalled();
    }
  });

  it('returns every item to stock when a pending order is cancelled', async () => {
    await orders.updateOrderStatus(1, 'CANCELLED');
    expect(tx.product.update.mock.calls.map(([arg]) => [arg.where.id, arg.data.stock.increment])).toEqual([[3, 2], [4, 1]]);
  });

  it.each([['COD', 'PAID'], ['VNPAY', undefined]])('delivering a %s order sets its payment status to %s', async (paymentMethod, paymentStatus) => {
    tx.order.findUnique.mockResolvedValue({ ...order, status: 'SHIPPING', paymentMethod });
    await orders.updateOrderStatus(1, 'DONE');
    expect(tx.order.update.mock.calls[0][0].data.paymentStatus).toBe(paymentStatus);
  });

  it('emails the customer about the change', async () => {
    await orders.updateOrderStatus(1, 'CONFIRMED');
    await flush();
    expect(mail.publishOrderStatusEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'an@example.com', oldStatus: 'PENDING', newStatus: 'CONFIRMED' }));
    tx.order.findUnique.mockResolvedValue({ ...order, status: 'SHIPPING' });
    await orders.updateOrderStatus(1, 'DONE');
    await flush();
    expect(mail.publishOrderCompletedEmail).toHaveBeenCalledTimes(1);
  });
});

describe('cancelOrderSystem', () => {
  it('cancels an unpaid pending order and returns its stock', async () => {
    expect((await orders.cancelOrderSystem(1)).status).toBe('CANCELLED');
    expect(tx.product.update).toHaveBeenCalledTimes(2);
  });

  it.each([{ paymentStatus: 'PAID' }, { status: 'CONFIRMED' }, { status: 'CANCELLED' }])('leaves an order with %o unchanged', async (change) => {
    tx.order.findUnique.mockResolvedValue({ ...order, ...change });
    await orders.cancelOrderSystem(1);
    expect(tx.product.update).not.toHaveBeenCalled();
    expect(tx.order.update).not.toHaveBeenCalled();
  });
});

describe('order lists', () => {
  beforeEach(() => {
    db.order.count.mockResolvedValue(21);
    db.order.findMany.mockResolvedValue([order]);
    db.feedback.findMany.mockResolvedValue([{ orderId: 1, productId: 3 }]);
  });

  it("lists only the customer's orders and marks reviewed products", async () => {
    const { data, meta } = await orders.listUserOrders(7, { page: '2', limit: '10', status: 'PENDING' });
    expect(db.order.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 7, status: 'PENDING' }, skip: 10, take: 10 }));
    expect(meta).toEqual({ page: 2, limit: 10, total: 21, totalPages: 3 });
    expect(data[0].items.map((i) => i.isReviewed)).toEqual([true, false]);
  });

  it("does not return another customer's order", async () => {
    db.order.findFirst.mockResolvedValue(null);
    await expect(orders.getUserOrder(8, 1)).rejects.toMatchObject({ status: 404 });
    expect(db.order.findFirst.mock.calls[0][0].where).toEqual({ id: 1, userId: 8 });
  });

  it.each([['12', 3], ['12a', 2]])('admin search for "%s" uses %i conditions', async (search, count) => {
    await orders.listAdminOrders({ search, status: 'DONE' });
    const { where } = db.order.findMany.mock.calls[0][0];
    expect(where.status).toBe('DONE');
    expect(where.AND[0].OR).toHaveLength(count);
  });
});
