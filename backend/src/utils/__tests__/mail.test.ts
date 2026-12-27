import { sendMail } from '../mail';

const input = { to: 'a@b.co', subject: 'Code', text: '123456' };

describe('sendMail through the relay', () => {
  beforeAll(() => {
    process.env.MAIL_WEBHOOK_URL = 'https://relay.example/exec';
    process.env.MAIL_WEBHOOK_SECRET = 's3cret';
  });
  afterAll(() => {
    delete process.env.MAIL_WEBHOOK_URL;
    delete process.env.MAIL_WEBHOOK_SECRET;
  });

  it('posts the message with the secret', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({ text: async () => '{"ok":true}' } as never);
    await sendMail(input);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ ...input, secret: 's3cret' });
  });

  it.each(['{"ok":false,"error":"forbidden"}', '<html>Sign in</html>'])('fails on the answer %s', async (body) => {
    jest.spyOn(global, 'fetch').mockResolvedValue({ status: 200, text: async () => body } as never);
    await expect(sendMail(input)).rejects.toThrow('Mail relay failed');
  });
});
