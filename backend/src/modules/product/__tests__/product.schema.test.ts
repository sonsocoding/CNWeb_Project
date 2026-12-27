import { updateCategorySchema } from '../../category/category.schema';
import { createProductSchema, updateProductSchema } from '../product.schema';

it('an update without a status keeps the current one', () => {
  expect(updateProductSchema.parse({ price: 5 })).toEqual({ price: 5 });
  expect(updateProductSchema.safeParse({ status: 'SOLD' }).success).toBe(false);
});

it('a new product is a draft unless stated otherwise', () => {
  const product = { name: 'Phone', price: 5, stock: 1, categoryId: 1 };
  expect(createProductSchema.parse(product).status).toBe('DRAFT');
  expect(createProductSchema.parse({ ...product, status: 'AVAILABLE' }).status).toBe('AVAILABLE');
});

it('renaming a category requires a name', () => {
  expect(updateCategorySchema.safeParse({}).success).toBe(false);
});
