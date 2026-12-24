import { Router } from 'express';
import { authMiddleware } from '../../middlewares/auth.middleware';
import { requireRole } from '../../middlewares/role.middleware';
import { validateBody, validateQuery } from '../../middlewares/validate.middleware';
import { paginationQuerySchema } from '../../utils/pagination-query.schema';
import { createFeedbackSchema, adminFeedbackQuerySchema } from './feedback.schema';
import * as feedbackController from './feedback.controller';

export const feedbackRouter = Router();

feedbackRouter.get('/product/:id', validateQuery(paginationQuerySchema), feedbackController.listByProduct);
feedbackRouter.post('/',           authMiddleware, validateBody(createFeedbackSchema), feedbackController.createFeedback);
feedbackRouter.get('/',            authMiddleware, requireRole(['ADMIN']), validateQuery(adminFeedbackQuerySchema), feedbackController.listAdminFeedbacks);
