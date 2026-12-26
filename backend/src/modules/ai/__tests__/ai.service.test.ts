const embedContent = jest.fn();
const queryRaw = jest.fn();
jest.mock('@google/genai', () => ({ GoogleGenAI: jest.fn(() => ({ models: { embedContent } })) }));
jest.mock('../../../db', () => ({ prisma: { $queryRaw: queryRaw } }));

import { searchVectors } from '../ai.service';

describe('searchVectors', () => {
  afterEach(() => { delete process.env.GEMINI_API_KEY; jest.restoreAllMocks(); });

  it('returns [] without a Gemini key', async () => {
    delete process.env.GEMINI_API_KEY;
    await expect(searchVectors('laptop', 5)).resolves.toEqual([]);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('returns [] when the query fails, so lexical search still works', async () => {
    process.env.GEMINI_API_KEY = 'test';
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    embedContent.mockResolvedValue({ embeddings: [{ values: [1, 0] }] });
    queryRaw.mockRejectedValue(new Error('db down'));
    await expect(searchVectors('laptop', 5)).resolves.toEqual([]);
  });
});
