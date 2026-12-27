import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination-query.schema';

const productFields = z.object({
  name:        z.string().trim().min(1, 'Name is required').max(300),
  description: z.string().trim().max(8000).optional().nullable(),
  price:       z.number().min(0).finite(),
  stock:       z.number().min(0).int(),
  imageUrl:    z.string().trim().min(1).optional().nullable().or(z.literal('')),
  categoryId:  z.number().min(1),
  status:      z.enum(['AVAILABLE', 'UNAVAILABLE', 'DRAFT']),
});

export const createProductSchema = productFields.extend({
  status: productFields.shape.status.default('DRAFT'),
});

// No default here: an update without a status must keep the current one.
export const updateProductSchema = productFields.partial();

export const productQuerySchema = paginationQuerySchema.extend({
  search: z.string().optional(),
  categoryId: z.string().optional(),
  categoryIds: z.union([z.string(), z.array(z.string())]).optional(),
  minPrice: z.string().optional(),
  maxPrice: z.string().optional(),
  status: z.string().optional(),
  sort: z.string().optional(),
  q: z.string().optional(),
});
