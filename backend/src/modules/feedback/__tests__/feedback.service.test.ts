const publishFeedbackAnalyze = jest.fn();
const db = {
  order: { findUnique: jest.fn() },
  orderItem: { findFirst: jest.fn() },
  feedbackType: { findUnique: jest.fn(), findFirst: jest.fn() },
  feedback: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn() },
  feedbackActionPlan: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
  $transaction: jest.fn(),
};
jest.mock('../../../db', () => ({ prisma: db }));
jest.mock('../../../rabbitmq/publisher', () => ({ publishFeedbackAnalyze }));

import * as service from '../feedback.service';

const input = { userId: 1, orderId: 10, productId: 20, rating: 5, comment: '  Great  ' };

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  db.order.findUnique.mockResolvedValue({ id: 10, userId: 1, status: 'DONE' });
  db.orderItem.findFirst.mockResolvedValue({ id: 1 });
  db.feedback.findUnique.mockResolvedValue(null);
  db.feedbackType.findFirst.mockResolvedValue({ id: 9 });
  db.feedback.create.mockResolvedValue({ id: 30 });
  db.feedback.update.mockResolvedValue({});
  db.$transaction.mockImplementation((queries: Promise<unknown>[]) => Promise.all(queries));
  publishFeedbackAnalyze.mockResolvedValue(undefined);
});

describe('createFeedback', () => {
  it('saves a pending review and queues its comment for analysis', async () => {
    await service.createFeedback(input);
    expect(db.feedback.create.mock.calls[0][0].data).toMatchObject({ typeId: 9, comment: 'Great', sentiment: 'PENDING' });
    expect(publishFeedbackAnalyze).toHaveBeenCalledWith({ feedbackId: 30, comment: 'Great' });
  });

  it('marks a review without a comment as neutral and skips analysis', async () => {
    await service.createFeedback({ ...input, comment: undefined });
    expect(publishFeedbackAnalyze).not.toHaveBeenCalled();
    expect(db.feedback.update).toHaveBeenCalledWith({ where: { id: 30 }, data: { sentiment: 'NEUTRAL' } });
  });

  it('keeps the review when the queue is down', async () => {
    publishFeedbackAnalyze.mockRejectedValue(new Error('queue down'));
    await expect(service.createFeedback(input)).resolves.toEqual({ id: 30 });
  });

  it.each<[string, number, () => unknown]>([
    ['the order does not exist', 404, () => db.order.findUnique.mockResolvedValue(null)],
    ['the order belongs to someone else', 403, () => db.order.findUnique.mockResolvedValue({ userId: 2, status: 'DONE' })],
    ['the order is not completed', 400, () => db.order.findUnique.mockResolvedValue({ userId: 1, status: 'SHIPPING' })],
    ['the product is not in the order', 400, () => db.orderItem.findFirst.mockResolvedValue(null)],
    ['the product was already reviewed', 409, () => db.feedback.findUnique.mockResolvedValue({ id: 1 })],
  ])('rejects when %s', async (_name, status, arrange) => {
    arrange();
    await expect(service.createFeedback(input)).rejects.toMatchObject({ status });
    expect(db.feedback.create).not.toHaveBeenCalled();
  });

  it('rejects an inactive feedback type', async () => {
    db.feedbackType.findUnique.mockResolvedValue({ id: 3, isActive: false });
    await expect(service.createFeedback({ ...input, typeId: 3 })).rejects.toMatchObject({ status: 400 });
  });
});

describe('listAdminFeedbacks', () => {
  beforeEach(() => {
    db.feedback.count.mockResolvedValue(45);
    db.feedback.findMany.mockResolvedValue([]);
  });

  it('combines filters and returns page information', async () => {
    const { meta } = await service.listAdminFeedbacks({ page: '2', limit: '20', search: ' phone ', sentiment: 'NEGATIVE', rating: '1', typeId: '4' });
    const query = db.feedback.findMany.mock.calls[0][0];
    expect(query).toMatchObject({ skip: 20, take: 20, where: { sentiment: 'NEGATIVE', rating: 1, typeId: 4 } });
    expect(query.where.OR).toContainEqual({ comment: { contains: 'phone', mode: 'insensitive' } });
    expect(meta).toEqual({ page: 2, limit: 20, total: 45, totalPages: 3 });
  });

  it('ignores invalid filters', async () => {
    await service.listAdminFeedbacks({ sentiment: 'ANGRY', rating: '9', typeId: 'x' });
    expect(db.feedback.findMany.mock.calls[0][0].where).toEqual({});
  });
});

describe('action plans', () => {
  it('assigns a new plan to the admin who created it', async () => {
    db.feedback.findUnique.mockResolvedValue({ id: 30 });
    await service.createFeedbackActionPlan(30, 5, { title: 'Call customer' });
    expect(db.feedbackActionPlan.create.mock.calls[0][0].data).toMatchObject({ feedbackId: 30, assigneeId: 5, status: 'PENDING' });
  });

  it('updates only the fields that were sent', async () => {
    db.feedbackActionPlan.findUnique.mockResolvedValue({ id: 8 });
    await service.updateFeedbackActionPlan(8, { status: 'DONE' });
    expect(db.feedbackActionPlan.update.mock.calls[0][0].data).toEqual({ status: 'DONE' });
  });

  it('returns 404 for a plan that does not exist', async () => {
    db.feedbackActionPlan.findUnique.mockResolvedValue(null);
    await expect(service.updateFeedbackActionPlan(8, {})).rejects.toMatchObject({ status: 404 });
    await expect(service.deleteFeedbackActionPlan(8)).rejects.toMatchObject({ status: 404 });
    expect(db.feedbackActionPlan.delete).not.toHaveBeenCalled();
  });
});
