import { getLandingPageData } from '../product.service';

jest.mock('../../../config/redis', () => ({ ensureRedisConnected: jest.fn(), redisClient: jest.fn() }));
jest.mock('../../ai/ai.service', () => ({}));
jest.mock('../../../rabbitmq/publisher', () => ({}));
jest.mock('../../system-config/system-config.service', () => ({}));
jest.mock('../../../db', () => {
  const product = { id: 1, name: 'Phone', price: 1, imageUrl: 'products/phone.jpg' };
  return {
    prisma: {
      orderItem: { groupBy: jest.fn().mockResolvedValue([{ productId: 1, _sum: { quantity: 2 } }]) },
      category: { findMany: jest.fn().mockResolvedValue([{ id: 1, name: 'Phones', products: [product] }]) },
      feedback: { findMany: jest.fn().mockResolvedValue([]) },
      product: { findMany: jest.fn().mockResolvedValue([product]) },
    },
  };
});

describe('landing page images', () => {
  it('sends full addresses, not storage keys', async () => {
    const data = await getLandingPageData();
    expect(data.topSellers[0].imageUrl).toMatch(/^https?:\/\/.+\/products\/phone\.jpg$/);
    expect(data.categoriesWithProducts[0].products[0].imageUrl).toMatch(/^https?:\/\//);
  });
});
