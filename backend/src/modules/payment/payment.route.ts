import { Router } from 'express';
import { authMiddleware } from '../../middlewares/auth.middleware';
import * as checkoutController from './checkout.controller';
import * as momoController from './momo.controller';

export const paymentRouter = Router();

paymentRouter.post('/reserve', authMiddleware, checkoutController.reserveCheckout);
paymentRouter.post('/cancel', authMiddleware, checkoutController.cancelCheckout);
paymentRouter.post('/cod', authMiddleware, checkoutController.codCheckout);
paymentRouter.post('/momo/create', authMiddleware, momoController.createMomoPayment);
paymentRouter.post('/momo/ipn', momoController.momoIpn);
paymentRouter.get('/momo/verify', momoController.momoVerify);
