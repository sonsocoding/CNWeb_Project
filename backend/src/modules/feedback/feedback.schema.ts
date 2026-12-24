import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination-query.schema';

export const createFeedbackSchema = z.object({
  orderId:   z.number().min(1),
  productId: z.number().min(1),
  typeId:    z.number().min(1).optional(),
  rating:    z.number().min(1, 'Rating min is 1').max(5, 'Rating max is 5').int(),
  comment:   z.string()
    .trim()
    .max(8000)
    .optional()
    .or(z.literal('').transform(() => undefined)),
});

export const adminFeedbackQuerySchema = paginationQuerySchema.extend({
  search: z.string().optional(),
  sentiment: z.string().optional(),
  rating: z.string().optional(),
  typeId: z.string().optional(),
});
