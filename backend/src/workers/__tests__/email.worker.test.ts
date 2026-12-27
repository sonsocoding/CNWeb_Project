import { EventEmitter } from 'events';

const sendMail = jest.fn();
const channel = {
  prefetch: jest.fn(), assertExchange: jest.fn(), assertQueue: jest.fn(), bindQueue: jest.fn(),
  on: jest.fn(), consume: jest.fn(), ack: jest.fn(), nack: jest.fn(),
};
const connection = Object.assign(new EventEmitter(), {
  createChannel: async () => channel,
  close: async () => { connection.emit('close'); },
});
jest.mock('amqplib', () => ({ connect: async () => connection }));
jest.mock('../../utils/mail', () => ({ sendMail }));

import { startEmailWorker, stopEmailWorker } from '../email.worker';

const flush = () => new Promise((resolve) => setImmediate(resolve));
const order = { to: 'an@example.com', shopName: 'Shop', orderId: 42, customerName: 'An', orderUrl: 'https://shop/orders/42', items: [{ name: 'Phone', quantity: 2 }], totalVnd: '100 VND' };
const code = { to: 'an@example.com', name: 'An', otp: '123456', expiresInMinutes: 5, shopName: 'Shop' };
async function send(routingKey: string, payload: object) {
  const queue = routingKey.startsWith('email.auth') ? 'q.notification.email.auth' : 'q.notification.email.order';
  const deliver = channel.consume.mock.calls.find(([name]) => name === queue)![1];
  deliver({ content: Buffer.from(JSON.stringify(payload)), fields: { routingKey, deliveryTag: 1 } });
  await flush();
}

describe('email worker', () => {
  let running: Promise<void>;
  const savedUrl = process.env.RABBITMQ_URL;

  beforeAll(async () => {
    for (const level of ['log', 'warn', 'error'] as const) jest.spyOn(console, level).mockImplementation(() => {});
    process.env.RABBITMQ_URL = 'amqp://test';
    running = startEmailWorker();
    await flush();
  });
  afterAll(async () => {
    await stopEmailWorker();
    await running;
    if (savedUrl === undefined) delete process.env.RABBITMQ_URL;
    else process.env.RABBITMQ_URL = savedUrl;
  });
  beforeEach(() => {
    for (const mock of [sendMail, channel.ack, channel.nack]) mock.mockReset();
  });

  it.each([
    ['email.auth.verify', { to: 'an@example.com', name: 'An', verifyLink: 'https://shop/verify', expiresInMinutes: 3, shopName: 'Shop' }, 'https://shop/verify'],
    ['email.auth.otp', code, '123456'],
    ['email.auth.forgot', code, '123456'],
    ['email.order.placed', order, 'https://shop/orders/42'],
    ['email.order.completed', order, 'https://shop/orders/42'],
    ['email.order.status_changed', { ...order, oldStatus: 'PENDING', newStatus: 'CONFIRMED' }, 'https://shop/orders/42'],
  ])('%s sends the matching email, then acknowledges', async (key, payload, expected) => {
    await send(key, payload);
    const email = sendMail.mock.calls[0][0];
    expect(email.to).toBe('an@example.com');
    expect(email.subject).toBeTruthy();
    expect(email.text).toContain(expected);
    expect(email.html).toContain(expected);
    expect(channel.ack).toHaveBeenCalledTimes(1);
  });

  it('rejects a message without requeueing it when sending fails', async () => {
    sendMail.mockRejectedValue(new Error('smtp'));
    await send('email.order.placed', order);
    expect(channel.nack).toHaveBeenCalledWith(expect.anything(), false, false);
    expect(channel.ack).not.toHaveBeenCalled();
  });

  it('sends failed order emails to the dead-letter queue', () => {
    const options = channel.assertQueue.mock.calls.find(([name]) => name === 'q.notification.email.order')![1];
    expect(options.arguments['x-dead-letter-exchange']).toBe('ex.dlq');
  });
});
