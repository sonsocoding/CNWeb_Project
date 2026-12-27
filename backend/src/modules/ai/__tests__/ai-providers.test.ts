const generateContent = jest.fn();
const getConfig = jest.fn();
const getConfigBool = jest.fn();
jest.mock('@google/genai', () => ({ GoogleGenAI: jest.fn(() => ({ models: { generateContent } })) }));
jest.mock('../../system-config/system-config.service', () => ({ getConfig, getConfigBool }));

import { getAIProvider } from '../providers/ai.factory';
import { GeminiAIProvider } from '../providers/gemini.provider';
import { LocalAIProvider } from '../providers/local.provider';

const savedEnv = { ...process.env };
beforeEach(() => {
  delete process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_TIMEOUT_MS;
});
afterEach(() => {
  process.env = { ...savedEnv };
  jest.restoreAllMocks();
});

describe('getAIProvider', () => {
  it('uses Gemini when it is enabled and has a key', async () => {
    getConfigBool.mockResolvedValue(true);
    getConfig.mockResolvedValue('key');
    await expect(getAIProvider()).resolves.toBeInstanceOf(GeminiAIProvider);
  });

  it.each([
    ['Gemini is disabled', false, 'key'],
    ['the key is missing', true, ''],
  ])('falls back to the local model when %s', async (_name, enabled, key) => {
    getConfigBool.mockResolvedValue(enabled);
    getConfig.mockResolvedValue(key);
    await expect(getAIProvider()).resolves.toBeInstanceOf(LocalAIProvider);
  });
});

describe('GeminiAIProvider', () => {
  it('requires an API key', () => {
    expect(() => new GeminiAIProvider()).toThrow('GEMINI_API_KEY is not set');
  });

  it('sends the schema and parses the JSON answer', async () => {
    process.env.GEMINI_API_KEY = 'key';
    generateContent.mockResolvedValue({ text: '{"ok":true}' });
    const responseSchema = { type: 'OBJECT' };

    await expect(new GeminiAIProvider().generateJson({ system: 's', user: 'u', responseSchema })).resolves.toEqual({ ok: true });
    expect(generateContent.mock.calls[0][0].config).toMatchObject({ responseMimeType: 'application/json', responseSchema });
  });

  it('gives up when Gemini takes too long', async () => {
    process.env.GEMINI_API_KEY = 'key';
    process.env.GEMINI_TIMEOUT_MS = '10';
    generateContent.mockReturnValue(new Promise(() => {}));
    await expect(new GeminiAIProvider().generateJson({ system: 's', user: 'u' })).rejects.toThrow('timed out after 10ms');
  });
});

describe('LocalAIProvider', () => {
  const reply = (content: string) =>
    ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) }) as Response;

  it('parses JSON wrapped in a markdown code block', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(reply('```json\n{"ok":true}\n```'));
    await expect(new LocalAIProvider().generateJson({ system: 's', user: 'u' })).resolves.toEqual({ ok: true });
  });

  it('requests JSON mode when a schema is given', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(reply('{}'));
    await new LocalAIProvider().generateJson({ system: 's', user: 'u', responseSchema: {} });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).response_format).toEqual({ type: 'json_object' });
  });

  it('reports an HTTP error from the model server', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false, status: 503, statusText: 'Unavailable', text: async () => 'loading',
    } as Response);
    await expect(new LocalAIProvider().generateJson({ system: 's', user: 'u' })).rejects.toThrow('Local LLM error: 503');
  });
});
