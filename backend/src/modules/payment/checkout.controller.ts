import type { NextFunction, Request, Response } from 'express';
import { success } from '../../utils/response';
import { httpError } from '../../utils/http-error';
import * as cartService from '../cart/cart.service';
import * as orderService from '../order/order.service';
import { assertCheckoutUnchanged } from './checkout-check';
import { ensureRedisConnected, redisClient } from '../../config/redis';
import {
  getReservationPayload,
  reserveStockOrThrow,
  releaseReservationBestEffort,
} from '../inventory/stock-reservation.service';

export async function reserveCheckout(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ success: false, message: 'Unauthorized', errors: null });
      return;
    }

    const cartPricing = await cartService.getCartWithPricing(auth.userId);
    if (cartPricing.items.length === 0) throw httpError(422, 'Cart is empty');

    const txnRef = `u${auth.userId}-${Date.now()}`;

    const ttlSecondsRaw = (process.env.CHECKOUT_RESERVATION_TTL_SECONDS || '').trim();
    const ttlSeconds = Math.min(60 * 60, Math.max(60, parseInt(ttlSecondsRaw || '900', 10) || 900));

    const items = cartPricing.items.map((i) => ({ productId: i.productId, quantity: i.quantity }));
    // Stock is judged by the reservation below, which also counts other customers' holds.
    const products = await assertCheckoutUnchanged(cartPricing.items, { checkStock: false });
    const stockById = new Map(products.map((p) => [p.id, p.stock]));

    await reserveStockOrThrow({ txnRef, items, stockByProductId: stockById, ttlSeconds });

    res.json(success({ txnRef, ttlSeconds }, 'OK'));
  } catch (err) {
    next(err);
  }
}

/** Cash on delivery: turns a reserved checkout into an order without a payment gateway. */
export async function codCheckout(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ success: false, message: 'Unauthorized', errors: null });
      return;
    }

    const b = req.body as Record<string, unknown>;
    const txnRef = typeof b.txnRef === 'string' ? b.txnRef.trim() : '';
    const shippingAddress = typeof b.shippingAddress === 'string' ? b.shippingAddress.trim() : '';
    if (!shippingAddress) throw httpError(400, 'shippingAddress is required');

    const reservation = txnRef.startsWith(`u${auth.userId}-`) ? await getReservationPayload(txnRef) : null;
    if (!reservation) throw httpError(409, 'Checkout session expired. Please try again.');

    // Blocks a double submit from creating two orders.
    await ensureRedisConnected();
    const lockKey = `checkout:cod:${txnRef}`;
    const locked = await redisClient().set(lockKey, '1', { NX: true, EX: 60 });
    if (!locked) throw httpError(409, 'This order is already being placed');

    try {
      // The customer may have started a MoMo payment first.
      if (reservation.orderId) await orderService.cancelOrderSystem(reservation.orderId);

      const cart = await cartService.getCartWithPricing(auth.userId);
      if (cart.items.length === 0) throw httpError(422, 'Cart is empty');
      await assertCheckoutUnchanged(cart.items, { checkStock: true, expected: b.expectedItems });

      const order = await orderService.createOrder({
        userId: auth.userId,
        items: cart.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
        shippingAddress,
        role: auth.role,
        paymentMethod: 'COD',
      });

      await releaseReservationBestEffort(txnRef, reservation.items);
      await cartService.clearCart(auth.userId).catch(() => undefined);
      res.status(201).json(success({ orderId: order.id }, 'Created'));
    } catch (e) {
      await redisClient().del(lockKey);
      throw e;
    }
  } catch (err) {
    next(err);
  }
}

export async function cancelCheckout(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ success: false, message: 'Unauthorized', errors: null });
      return;
    }
    const b = req.body as Record<string, unknown>;
    const txnRef = typeof b.txnRef === 'string' ? b.txnRef.trim() : '';
    if (!txnRef.startsWith(`u${auth.userId}-`)) throw httpError(400, 'txnRef is required');

    const reservation = await getReservationPayload(txnRef);
    const orderId = reservation?.orderId ?? null;
    if (orderId) {
      await orderService.cancelOrderSystem(orderId).catch((err) => {
        // eslint-disable-next-line no-console
        console.error('[cancelCheckout] Failed to cancel order:', err);
      });
    }
    await releaseReservationBestEffort(txnRef, reservation?.items);
    res.json(success({ cancelled: true, orderId }, 'OK'));
  } catch (err) {
    next(err);
  }
}
