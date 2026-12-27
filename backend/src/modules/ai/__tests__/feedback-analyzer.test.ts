const generateJson = jest.fn();
const findMany = jest.fn();
jest.mock('../providers/ai.factory', () => ({ getAIProvider: async () => ({ generateJson }) }));
jest.mock('../../../db', () => ({ prisma: { feedbackType: { findMany } } }));

import { analyzeFeedback, analyzeFeedbackWithTypes } from '../feedback/feedback-analyzer';

const types = [{ id: 1, name: 'Delivery', description: 'Shipping speed' }, { id: 2, name: 'Quality', description: null }];
const plan = { title: 'Call customer', description: 'Apologize' };

beforeEach(() => jest.resetAllMocks());

describe('feedback analyzer', () => {
  it('maps the answer to a known type and keeps suggested plans', async () => {
    generateJson.mockResolvedValue({ response: { feedbacktype: 'delivery', sentiment: 'NEGATIVE', suggestedActionPlans: [plan] } });
    await expect(analyzeFeedbackWithTypes('late', types)).resolves.toMatchObject({
      resolvedTypeId: 1, sentiment: 'NEGATIVE', suggestedActionPlans: [plan],
    });
  });

  it('offers only the given types to the model', async () => {
    generateJson.mockResolvedValue({ response: {} });
    await analyzeFeedbackWithTypes('late', types);
    expect(generateJson.mock.calls[0][0].responseSchema.properties.response.properties.feedbacktype.enum).toEqual(['Delivery', 'Quality']);
  });

  it('cleans up values outside the allowed lists', async () => {
    generateJson.mockResolvedValue({ response: { feedbacktype: 'Other', sentiment: 'ANGRY', suggestedActionPlans: 'none' } });
    await expect(analyzeFeedbackWithTypes('late', types)).resolves.toMatchObject({
      resolvedTypeId: null, sentiment: 'NEUTRAL', suggestedActionPlans: [],
    });
  });

  it('skips the model when no type is active', async () => {
    findMany.mockResolvedValue([]);
    await expect(analyzeFeedback('late')).resolves.toMatchObject({ resolvedTypeId: null });
    expect(generateJson).not.toHaveBeenCalled();
  });
});
