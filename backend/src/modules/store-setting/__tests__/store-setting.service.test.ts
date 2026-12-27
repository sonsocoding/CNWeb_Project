const storeSetting = { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() };
jest.mock('../../../db', () => ({ prisma: { storeSetting } }));

import { StoreSettingService } from '../store-setting.service';

beforeEach(() => jest.resetAllMocks());

describe('StoreSettingService', () => {
  it('creates the default store once and returns a full logo address', async () => {
    storeSetting.create.mockResolvedValue({ id: 1, name: 'My E-Commerce Shop', logoUrl: null });
    expect(await StoreSettingService.getSetting()).toMatchObject({ id: 1, logoUrl: null });
    storeSetting.findFirst.mockResolvedValue({ id: 1, name: 'Shop', logoUrl: 'products/logo.webp' });
    expect((await StoreSettingService.getSetting())!.logoUrl).toMatch(/^https?:\/\/.+\/products\/logo\.webp$/);
    expect(storeSetting.create).toHaveBeenCalledTimes(1);
  });

  it('updates the existing row', async () => {
    storeSetting.findFirst.mockResolvedValue({ id: 5 });
    storeSetting.update.mockResolvedValue({ id: 5, name: 'New', logoUrl: null });
    await StoreSettingService.updateSetting({ name: 'New' });
    expect(storeSetting.update).toHaveBeenCalledWith({ where: { id: 5 }, data: { name: 'New' } });
    expect(storeSetting.create).not.toHaveBeenCalled();
  });
});
