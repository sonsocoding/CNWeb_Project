const analyzeFeedbackWithTypes = jest.fn();
const feedbackType = { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), count: jest.fn() };
jest.mock('../../../db', () => ({
  prisma: { feedbackType, $transaction: (run: (tx: unknown) => unknown) => run({ feedbackType }) },
}));
jest.mock('../../ai/feedback/feedback-analyzer', () => ({ analyzeFeedbackWithTypes }));

import { createFeedbackType, demoAnalyzeFeedback, updateFeedbackType } from '../feedback-type.service';

beforeEach(() => jest.resetAllMocks());

describe('feedback types', () => {
  it('trims the name and rejects duplicates', async () => {
    feedbackType.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 1 });
    await createFeedbackType({ name: ' Delivery ' });
    expect(feedbackType.create).toHaveBeenCalledWith({ data: { name: 'Delivery', description: null } });
    await expect(createFeedbackType({ name: 'Delivery' })).rejects.toMatchObject({ status: 409 });
  });

  it('never deactivates the default type', async () => {
    feedbackType.findUnique.mockResolvedValue({ id: 1, name: 'Unknown' });
    await expect(updateFeedbackType(1, { isActive: false })).rejects.toMatchObject({ status: 409 });
  });

  it.each([[0, false], [1, true]])('with %i other active types, deactivating succeeds: %s', async (others, allowed) => {
    feedbackType.findUnique.mockResolvedValue({ id: 2, name: 'Delivery' });
    feedbackType.count.mockResolvedValue(others);
    feedbackType.update.mockResolvedValue({ id: 2 });
    const result = updateFeedbackType(2, { isActive: false });
    if (allowed) await expect(result).resolves.toEqual({ id: 2 });
    else await expect(result).rejects.toMatchObject({ status: 409 });
    expect(feedbackType.update).toHaveBeenCalledTimes(allowed ? 1 : 0);
  });
});

describe('demoAnalyzeFeedback', () => {
  it('analyzes with active types only', async () => {
    await demoAnalyzeFeedback(' slow ', [
      { id: 1, name: ' Delivery ', isActive: true },
      { id: 2, name: 'Price', isActive: false },
    ]);
    expect(analyzeFeedbackWithTypes).toHaveBeenCalledWith('slow', [{ id: 1, name: 'Delivery', description: null }]);
  });

  it.each([
    ['an empty comment', ' ', [{ id: 1, name: 'Delivery', isActive: true }]],
    ['no active type', 'slow', [{ id: 1, name: 'Delivery', isActive: false }]],
  ])('rejects %s', async (_name, comment, types) => {
    await expect(demoAnalyzeFeedback(comment, types)).rejects.toMatchObject({ status: 400 });
  });
});
