/** Filters, search ranking, cache and search index updates. */
const db = {
  product: { findMany: jest.fn(), findUnique: jest.fn(), count: jest.fn(), update: jest.fn(), delete: jest.fn() },
  category: { findUnique: jest.fn() },
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
};
const redis = { get: jest.fn(), set: jest.fn(), del: jest.fn() };
const ai = { searchVectors: jest.fn(), deleteProductVector: jest.fn() };
const publishProductVectorSync = jest.fn();
jest.mock('../../../db', () => ({ prisma: db }));
jest.mock('../../../config/redis', () => ({ ensureRedisConnected: async () => {}, redisClient: () => redis }));
jest.mock('../../ai/ai.service', () => ai);
jest.mock('../../../rabbitmq/publisher', () => ({ publishProductVectorSync }));
jest.mock('../../system-config/system-config.service', () => ({ getConfigInt: async () => 5 }));

import * as products from '../product.service';

const product = (id: number, extra: object = {}) => ({
  id, name: `P${id}`, title_unaccent: `p${id}`, description: null, price: id * 10, stock: 1, imageUrl: null,
  status: 'AVAILABLE', categoryId: 1, category: { id: 1, name: 'Phones' }, ...extra,
});
const ids = (rows: { id: number }[]) => rows.map((r) => r.id);

beforeEach(() => {
  jest.resetAllMocks();
  db.$transaction.mockImplementation((queries: Promise<unknown>[]) => Promise.all(queries));
  db.product.count.mockResolvedValue(0);
  db.product.findMany.mockResolvedValue([]);
  db.$queryRaw.mockResolvedValue([]);
  ai.searchVectors.mockResolvedValue([]);
  publishProductVectorSync.mockResolvedValue(undefined);
});

describe('listProducts', () => {
  it('combines the search, category, price and status filters', async () => {
    await products.listProducts({ search: ' Điện ', categoryIds: '1,2,x', categoryId: '2', minPrice: '10', maxPrice: 'abc', status: 'DRAFT', sort: 'price_asc' });
    const { where, orderBy } = db.product.findMany.mock.calls[0][0];
    expect(where).toMatchObject({ categoryId: { in: [1, 2] }, price: { gte: 10 }, status: 'DRAFT' });
    expect(where.price).not.toHaveProperty('lte');
    expect(where.OR[1].title_unaccent.contains).toBe('dien');
    expect(orderBy).toEqual({ price: 'asc' });
  });
});

describe('search', () => {
  /** First findMany call returns prefix matches, second loads the rows that may be shown. */
  const found = (prefix: number[], visible: number[]) =>
    db.product.findMany.mockResolvedValueOnce(prefix.map((id) => ({ id }))).mockResolvedValueOnce(visible.map((id) => product(id)));

  it('orders results by prefix, then similar text, then meaning, without repeats', async () => {
    found([3], [1, 2, 3]);
    db.$queryRaw.mockResolvedValue([{ id: 1 }, { id: 3 }]);
    ai.searchVectors.mockResolvedValue([{ id: 2, score: 0.9 }, { id: 9, score: 0.8 }]);
    const { data, meta } = await products.searchSmartHybridList({ search: 'p' });
    expect(ids(data)).toEqual([3, 1, 2]);
    expect(meta.total).toBe(3);
  });

  it('applies the chosen sort and page', async () => {
    found([1, 2, 3], [1, 2, 3]);
    expect(ids((await products.searchSmartHybridList({ q: 'p', sort: 'price_desc', page: '2', limit: '2' })).data)).toEqual([1]);
  });

  it('still answers when the text similarity query fails', async () => {
    found([1], [1]);
    db.$queryRaw.mockRejectedValue(new Error('no pg_trgm'));
    expect(ids((await products.searchSmartHybridList({ search: 'p' })).data)).toEqual([1]);
  });

  it('quick search ranks a product found by several methods first and drops weak matches', async () => {
    found([1, 2], [1, 2]);
    db.$queryRaw.mockResolvedValue([{ id: 2 }]);
    ai.searchVectors.mockResolvedValue([{ id: 5, score: 0.1 }]);
    expect(ids(await products.searchSmartHybrid('p'))).toEqual([2, 1]);
    expect(db.product.findMany.mock.calls[1][0].where.id.in).toEqual([2, 1]);
  });

  it('quick search ignores blank input', async () => {
    expect(await products.searchSmartHybrid('  ')).toEqual([]);
    expect(ai.searchVectors).not.toHaveBeenCalled();
  });
});

describe('product detail cache', () => {
  it('reads the database when the cached value is damaged', async () => {
    redis.get.mockResolvedValue('{"id":1}');
    db.product.findUnique.mockResolvedValue(product(1));
    expect((await products.getProductById(1)).name).toBe('P1');
    expect(redis.set).toHaveBeenCalledWith('product:detail:1', expect.any(String), { EX: 5 });
  });

  it('is cleared after an update or a delete', async () => {
    db.product.findUnique.mockResolvedValue(product(1));
    db.product.update.mockResolvedValue(product(1));
    await products.updateProduct(1, { price: 5 });
    await products.deleteProduct(1);
    expect(redis.del.mock.calls).toEqual([['product:detail:1'], ['product:detail:1']]);
  });
});

describe('search index after an update', () => {
  const update = async (from: string, to: string, body: object) => {
    db.product.findUnique.mockResolvedValue(product(1, { status: from }));
    db.product.update.mockResolvedValue(product(1, { status: to }));
    await products.updateProduct(1, body);
  };

  it('adds a product that becomes available or whose text changes', async () => {
    await update('DRAFT', 'AVAILABLE', { status: 'AVAILABLE' });
    await update('AVAILABLE', 'AVAILABLE', { name: 'New' });
    expect(publishProductVectorSync).toHaveBeenCalledTimes(2);
  });

  it('does nothing when only the stock changes', async () => {
    await update('AVAILABLE', 'AVAILABLE', { stock: 9 });
    expect(publishProductVectorSync).not.toHaveBeenCalled();
    expect(ai.deleteProductVector).not.toHaveBeenCalled();
  });

  it('removes a product that is hidden', async () => {
    await update('AVAILABLE', 'UNAVAILABLE', { status: 'UNAVAILABLE' });
    expect(ai.deleteProductVector).toHaveBeenCalledWith(1);
  });
});
