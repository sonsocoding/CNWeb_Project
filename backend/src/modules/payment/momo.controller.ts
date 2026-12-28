import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { success } from '../../utils/response';
import { httpError } from '../../utils/http-error';
import { prisma } from '../../db';
import { ensureRedisConnected, redisClient } from '../../config/redis';
import * as cartService from '../cart/cart.service';
import * as orderService from '../order/order.service';
import { assertCheckoutUnchanged } from './checkout-check';
import {
  attachReservationOrderIdBestEffort,
  getReservationPayload,
  releaseReservationBestEffort,
} from '../inventory/stock-reservation.service';

// MoMo's published sandbox keys (github.com/momo-wallet/payment): test money only.
// Because they are public, a callback signature proves nothing, so payment status
// is always read back from MoMo's query API.
const config = () => ({
  partnerCode: process.env.MOMO_PARTNER_CODE || 'MOMO',
  accessKey: process.env.MOMO_ACCESS_KEY || 'F8BBA842ECF85',
  secretKey: process.env.MOMO_SECRET_KEY || 'K951B6PE1waDMi640xX08PD3vg6EkVlz',
  endpoint: process.env.MOMO_ENDPOINT || 'https://test-payment.momo.vn/v2/gateway/api',
});

/** 1000: waiting for the customer; 7000/7002: processing; 9000: authorized, not captured yet. */
const IN_PROGRESS = [1000, 7000, 7002, 9000];

type MomoResponse = { resultCode: number; message?: string; amount?: number; payUrl?: string };

function sign(raw: string): string {
  return crypto.createHmac('sha256', config().secretKey).update(raw).digest('hex');
}

// MoMo's orderId carries the database order id: TN<id>-<timestamp>-<mac>. The mac uses our own
// secret, so the public verify and IPN endpoints ignore ids this server did not issue.
export function momoOrderIdFor(orderId: number, timestamp: number | string = Date.now()): string {
  const base = `TN${orderId}-${timestamp}`;
  const mac = crypto.createHmac('sha256', String(process.env.JWT_SECRET)).update(`momo:${base}`).digest('hex');
  return `${base}-${mac.slice(0, 10)}`;
}

async function callMomo(path: 'create' | 'query', body: Record<string, unknown>): Promise<MomoResponse> {
  const res = await fetch(`${config().endpoint}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  }).catch((e: Error & { cause?: unknown }) => {
    // eslint-disable-next-line no-console
    console.error(`[MoMo] ${path} could not connect:`, e.cause ?? e);
    throw httpError(502, 'Could not reach MoMo. Please try another payment method.');
  });
  const text = await res.text();
  try {
    return JSON.parse(text) as MomoResponse;
  } catch {
    // eslint-disable-next-line no-console
    console.error(`[MoMo] ${path} answered HTTP ${res.status}: ${text.slice(0, 300)}`);
    throw httpError(502, `MoMo is unavailable (HTTP ${res.status})`);
  }
}

async function createPayUrl(orderId: number, amount: number): Promise<string> {
  const { partnerCode, accessKey } = config();
  const momoOrderId = momoOrderIdFor(orderId);
  const clientUrl = (process.env.CLIENT_URL || 'http://localhost:4200').trim().replace(/\/$/, '');
  const apiUrl = process.env.RENDER_EXTERNAL_URL || `http://localhost:${process.env.PORT || 3000}`;
  const redirectUrl = `${clientUrl}/checkout/result`;
  const ipnUrl = `${apiUrl}/api/payments/momo/ipn`;
  const orderInfo = `TechNest order ${orderId}`;
  const requestType = 'payWithMethod';
  const signature = sign(
    `accessKey=${accessKey}&amount=${amount}&extraData=&ipnUrl=${ipnUrl}&orderId=${momoOrderId}` +
      `&orderInfo=${orderInfo}&partnerCode=${partnerCode}&redirectUrl=${redirectUrl}` +
      `&requestId=${momoOrderId}&requestType=${requestType}`
  );
  const result = await callMomo('create', {
    partnerCode, requestId: momoOrderId, orderId: momoOrderId, amount, orderInfo,
    redirectUrl, ipnUrl, requestType, extraData: '', lang: 'en', signature,
  });
  if (result.resultCode !== 0 || !result.payUrl) {
    throw httpError(502, `MoMo: ${result.message || 'could not start the payment'}`);
  }
  return result.payUrl;
}

/** Brings our order in line with what MoMo says. Safe to call any number of times. */
async function syncOrder(momoOrderId: string) {
  const [, rawId, timestamp] = /^TN(\d+)-(\d+)-[0-9a-f]{10}$/.exec(momoOrderId) ?? [];
  const id = Number(rawId);
  if (!id || momoOrderIdFor(id, timestamp) !== momoOrderId) return null;
  const select = { id: true, userId: true, total: true, status: true, paymentStatus: true, paymentMethod: true } as const;
  const order = await prisma.order.findUnique({ where: { id }, select });
  if (!order || order.paymentMethod !== 'MOMO') return null;
  if (order.status !== 'PENDING' || order.paymentStatus !== 'PENDING') return order;

  const { partnerCode, accessKey } = config();
  const requestId = `${momoOrderId}-q${Date.now()}`;
  const signature = sign(`accessKey=${accessKey}&orderId=${momoOrderId}&partnerCode=${partnerCode}&requestId=${requestId}`);
  const result = await callMomo('query', { partnerCode, requestId, orderId: momoOrderId, lang: 'en', signature });

  if (result.resultCode === 0 && result.amount === Math.round(order.total)) {
    const { count } = await prisma.order.updateMany({
      where: { id, status: 'PENDING', paymentStatus: 'PENDING' },
      data: { paymentStatus: 'PAID' },
    });
    // count guards against sending twice when the IPN and the return page both arrive.
    if (count) {
      await cartService.clearCart(order.userId).catch(() => undefined);
      await orderService
        .getAdminOrder(id)
        .then(orderService.sendOrderPlacedEmail)
        .catch((e) => console.error('[MoMo] order email failed:', e));
    }
    return { ...order, paymentStatus: 'PAID' as const };
  }
  if (result.resultCode !== 0 && !IN_PROGRESS.includes(result.resultCode)) {
    await orderService.cancelOrderSystem(id);
    return { ...order, status: 'CANCELLED' as const };
  }
  return order;
}

/** Turns a reserved checkout into a pending order and returns MoMo's payment page. */
export async function createMomoPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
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
    const lockKey = `checkout:momo:${txnRef}`;
    const locked = await redisClient().set(lockKey, '1', { NX: true, EX: 60 });
    if (!locked) throw httpError(409, 'This order is already being placed');

    try {
      // An earlier payment attempt for this checkout is replaced.
      if (reservation.orderId) await orderService.cancelOrderSystem(reservation.orderId);

      const cart = await cartService.getCartWithPricing(auth.userId);
      if (cart.items.length === 0) throw httpError(422, 'Cart is empty');
      await assertCheckoutUnchanged(cart.items, { checkStock: true, expected: b.expectedItems });

      const order = await orderService.createOrder({
        userId: auth.userId,
        items: cart.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
        shippingAddress,
        role: auth.role,
        paymentMethod: 'MOMO',
      });
      try {
        // Lets the expired-hold cleanup cancel the order if the customer never pays.
        await attachReservationOrderIdBestEffort(txnRef, order.id);
        const paymentUrl = await createPayUrl(order.id, Math.round(cart.total));
        res.json(success({ paymentUrl, orderId: order.id }, 'OK'));
      } catch (e) {
        await orderService.cancelOrderSystem(order.id).catch(() => undefined);
        throw e;
      }
    } finally {
      await redisClient().del(lockKey);
    }
  } catch (err) {
    next(err);
  }
}

export async function momoIpn(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await syncOrder(String((req.body as Record<string, unknown>)?.orderId ?? ''));
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}

/** Called by the result page; answers with the order's payment state. */
export async function momoVerify(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const order = await syncOrder(String(req.query.orderId ?? ''));
    res.json(
      success(
        {
          verify: { isSuccess: order?.paymentStatus === 'PAID' || order?.status === 'PENDING' },
          order: order && { id: order.id, status: order.status, paymentStatus: order.paymentStatus },
        },
        'OK'
      )
    );
  } catch (err) {
    next(err);
  }
}
