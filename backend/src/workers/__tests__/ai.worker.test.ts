import { EventEmitter } from 'events';

const analyzeFeedback = jest.fn();
const upsertProductVector = jest.fn();
const tx = { feedback: { update: jest.fn() }, feedbackActionPlan: { createMany: jest.fn() } };
const db = {
  feedback: { findUnique: jest.fn() },
  feedbackType: { findFirst: jest.fn() },
  $transaction: jest.fn(),
};
const channel = {
  prefetch: jest.fn(), assertExchange: jest.fn(), assertQueue: jest.fn(), bindQueue: jest.fn(),
  on: jest.fn(), consume: jest.fn(), ack: jest.fn(), nack: jest.fn(),
};
const connection = Object.assign(new EventEmitter(), {
  createChannel: async () => channel,
  close: async () => { connection.emit('close'); },
});
jest.mock('amqplib', () => ({ connect: async () => connection }));
jest.mock('../../db', () => ({ prisma: db }));
jest.mock('../../modules/ai/ai.service', () => ({ upsertProductVector }));
jest.mock('../../modules/ai/feedback/feedback-analyzer', () => ({ analyzeFeedback }));

import { startAiWorker, stopAiWorker } from '../ai.worker';

const flush = () => new Promise((resolve) => setImmediate(resolve));
let deliver: (msg: unknown) => void;
async function send(routingKey: string, payload: object) {
  deliver({ content: Buffer.from(JSON.stringify(payload)), fields: { routingKey, deliveryTag: 1 } });
  await flush();
}

describe('AI worker', () => {
  let running: Promise<void>;
  const savedUrl = process.env.RABBITMQ_URL;

  beforeAll(async () => {
    for (const level of ['log', 'warn', 'error'] as const) jest.spyOn(console, level).mockImplementation(() => {});
    process.env.RABBITMQ_URL = 'amqp://test';
    running = startAiWorker();
    await flush();
    deliver = channel.consume.mock.calls[0][1];
  });
  afterAll(async () => {
    await stopAiWorker();
    await running;
    if (savedUrl === undefined) delete process.env.RABBITMQ_URL;
    else process.env.RABBITMQ_URL = savedUrl;
  });
  beforeEach(() => {
    for (const mock of [channel.ack, channel.nack, analyzeFeedback, upsertProductVector, tx.feedback.update, tx.feedbackActionPlan.createMany]) mock.mockReset();
    db.$transaction.mockImplementation((run: (t: typeof tx) => unknown) => run(tx));
  });

  it('saves the sentiment, type and suggested plans, then acknowledges', async () => {
    db.feedback.findUnique.mockResolvedValue({ id: 1, sentiment: 'PENDING' });
    analyzeFeedback.mockResolvedValue({ resolvedTypeId: 4, sentiment: 'NEGATIVE', suggestedActionPlans: [{ title: 'Call', description: 'Now' }] });
    await send('ai.feedback.analyze', { feedbackId: 1, comment: 'late' });
    expect(tx.feedback.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { sentiment: 'NEGATIVE', typeId: 4 } });
    expect(tx.feedbackActionPlan.createMany.mock.calls[0][0].data).toEqual([{ feedbackId: 1, title: 'Call', description: 'Now', status: 'PENDING' }]);
    expect(channel.ack).toHaveBeenCalledTimes(1);
  });

  it.each([['deleted', null], ['already analyzed', { id: 1, sentiment: 'POSITIVE' }]])('skips a review that was %s', async (_name, row) => {
    db.feedback.findUnique.mockResolvedValue(row);
    await send('ai.feedback.analyze', { feedbackId: 1, comment: 'late' });
    expect(analyzeFeedback).not.toHaveBeenCalled();
    expect(channel.ack).toHaveBeenCalledTimes(1);
  });

  it('rejects a failed job without requeueing it', async () => {
    upsertProductVector.mockRejectedValue(new Error('quota'));
    await send('ai.product.vector_sync', { productId: 1, name: 'Phone', description: null, price: 1, categoryName: null });
    expect(channel.nack).toHaveBeenCalledWith({ fields: { deliveryTag: 1 } }, false, false);
    expect(channel.ack).not.toHaveBeenCalled();
  });
});
