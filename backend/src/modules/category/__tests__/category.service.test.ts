const category = { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() };
jest.mock('../../../db', () => ({ prisma: { category } }));

import { createCategory, deleteCategory, updateCategory } from '../category.service';

beforeEach(() => jest.resetAllMocks());

describe('categories', () => {
  it('creates with a trimmed name', async () => {
    await createCategory(' Phones ');
    expect(category.create.mock.calls[0][0].data).toEqual({ name: 'Phones' });
  });

  it('rejects a blank name and a name that differs only in case', async () => {
    await expect(createCategory(' ')).rejects.toMatchObject({ status: 400 });
    category.findFirst.mockResolvedValue({ id: 1 });
    await expect(createCategory('PHONES')).rejects.toMatchObject({ status: 409 });
    expect(category.findFirst.mock.calls[0][0].where.name).toEqual({ equals: 'PHONES', mode: 'insensitive' });
  });

  it('ignores the category itself when checking for a duplicate on rename', async () => {
    category.findUnique.mockResolvedValue({ id: 1 });
    await updateCategory(1, 'phones');
    expect(category.findFirst.mock.calls[0][0].where.NOT).toEqual({ id: 1 });
    expect(category.update).toHaveBeenCalled();
  });

  it('deletes only an existing category without products', async () => {
    await expect(deleteCategory(1)).rejects.toMatchObject({ status: 404 });
    category.findUnique.mockResolvedValue({ id: 1, _count: { products: 2 } });
    await expect(deleteCategory(1)).rejects.toMatchObject({ status: 409 });
    expect(category.delete).not.toHaveBeenCalled();
    category.findUnique.mockResolvedValue({ id: 1, _count: { products: 0 } });
    await deleteCategory(1);
    expect(category.delete).toHaveBeenCalledWith({ where: { id: 1 } });
  });
});
