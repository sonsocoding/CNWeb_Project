import { ensureRedisConnected, redisClient } from '../../config/redis';
import { httpError } from '../../utils/http-error';
import { prisma } from '../../db';
import { cancelOrderSystem } from '../order/order.service';

export type CartItem = {
  productId: number;
  quantity: number;
  name: string;
  /** Price the user last saw when adding/accepting; missing on carts saved before this field. */
  addedPrice?: number;
};

export type CartPricedItem = CartItem & {
  unitPrice: number;
  lineTotal: number;
};

type StoredCartItem = {
  quantity: number;
  name: string;
  addedPrice?: number;
};

function cartKey(userId: number): string {
  return `cart:user:${userId}`;
}

function parseProductId(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : parseInt(String(raw ?? ''), 10);
  return Number.isFinite(n) ? n : NaN;
}

function parseQty(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : parseInt(String(raw ?? ''), 10);
  return Number.isFinite(n) ? n : NaN;
}

type CartWriteMode = 'inc' | 'set';

function safeParseStored(raw: string): StoredCartItem | null {
  try {
    const v = JSON.parse(raw) as Partial<StoredCartItem>;
    const quantity = parseQty(v.quantity);
    const name = typeof v.name === 'string' ? v.name : '';
    if (!Number.isFinite(quantity) || quantity <= 0) return null;
    if (!name.trim()) return null;
    return { quantity, name, addedPrice: typeof v.addedPrice === 'number' ? v.addedPrice : undefined };
  } catch {
    return null;
  }
}

/**
 * When cart changes, cancel pending unpaid orders (avoid online-payment / checkout hang with Redis cart).
 * Only PENDING online-payment orders with PENDING payment — don't touch PAID orders even if shop is not CONFIRMED.
 */
async function invalidatePendingUnpaidOrdersForUser(userId: number): Promise<void> {
  try {
    const rows = await prisma.order.findMany({
      // COD orders are placed orders, not abandoned checkouts.
      where: { userId, status: 'PENDING', paymentStatus: 'PENDING', paymentMethod: { in: ['VNPAY', 'MOMO'] } },
      select: { id: true },
    });
    for (const { id } of rows) {
      await cancelOrderSystem(id).catch((err) => {
        // eslint-disable-next-line no-console
        console.error(`[CartService] cancelOrderSystem failed for order ${id}:`, err);
      });
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[CartService] Error invalidating pending unpaid orders for user ${userId}:`, err);
  }
}

async function withWatchRetry<T>(fn: () => Promise<T>): Promise<T> {
  // Best-effort optimistic concurrency control for Redis updates.
  // eslint-disable-next-line no-plusplus
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      // eslint-disable-next-line no-await-in-loop
      return await fn();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // `redis@5` throws an error containing "WATCH" when transaction is aborted.
      if (!msg.toLowerCase().includes('watch')) {
        throw e;
      }
    }
  }
  throw httpError(409, 'Cart was updated concurrently. Please retry.');
}

async function getSellableProduct(productId: number): Promise<{ stock: number; price: number }> {
  const p = await prisma.product.findUnique({
    where: { id: productId },
    select: { stock: true, status: true, price: true },
  });
  if (!p) throw httpError(404, 'Product not found');
  if (p.status !== 'AVAILABLE') throw httpError(409, 'Product is not available');
  return p;
}

export async function upsertItemWithStock(input: {
  userId: number;
  productId: number;
  quantity: number;
  name: string;
  mode: CartWriteMode;
  acceptPrice?: boolean;
}): Promise<CartItem> {
  const userId = input.userId;
  const productId = parseProductId(input.productId);
  const quantity = parseQty(input.quantity);
  const name = (input.name || '').trim();

  if (!Number.isFinite(userId) || userId <= 0) throw httpError(400, 'Invalid user');
  if (!Number.isFinite(productId) || productId <= 0) throw httpError(400, 'Invalid productId');

  await ensureRedisConnected();
  const redis = redisClient();
  const key = cartKey(userId);
  const field = String(productId);

  return withWatchRetry(async () => {
    await redis.watch(key);
    const existingRaw = await redis.hGet(key, field);
    const existing = existingRaw ? safeParseStored(existingRaw) : null;
    const desiredQty = input.mode === 'set' ? quantity : (existing?.quantity ?? 0) + quantity;
    const nextName = name || existing?.name || '';

    const { stock, price } = await getSellableProduct(productId);
    if (desiredQty > stock) {
      throw httpError(422, 'Insufficient stock', {
        productId,
        availableStock: stock,
        requestedQuantity: desiredQty,
      });
    }

    // A quantity change keeps the old price, so checkout can still warn about it.
    const addedPrice = input.mode === 'set' && !input.acceptPrice ? existing?.addedPrice ?? price : price;

    const tx = redis.multi();
    if (desiredQty <= 0) {
      tx.hDel(key, field);
    } else {
      tx.hSet(key, field, JSON.stringify({ quantity: desiredQty, name: nextName, addedPrice }));
    }
    const res = await tx.exec();
    if (res === null) {
      // Transaction aborted due to WATCH change.
      throw new Error('WATCH conflict');
    }
    void invalidatePendingUnpaidOrdersForUser(userId).catch((err) => {
      // eslint-disable-next-line no-console
      console.error('[CartService] invalidatePendingUnpaidOrdersForUser:', err);
    });
    return { productId, quantity: desiredQty, name: nextName };
  });
}

export async function getCart(userId: number): Promise<CartItem[]> {
  if (!Number.isFinite(userId) || userId <= 0) throw httpError(400, 'Invalid user');
  await ensureRedisConnected();
  const redis = redisClient();
  const key = cartKey(userId);
  const raw = await redis.hGetAll(key);

  const items: CartItem[] = [];
  for (const [field, value] of Object.entries(raw)) {
    const productId = parseProductId(field);
    const stored = safeParseStored(value);
    if (!Number.isFinite(productId) || productId <= 0) continue;
    if (!stored) continue;
    items.push({ productId, ...stored });
  }

  items.sort((a, b) => a.productId - b.productId);
  return items;
}

export async function removeItem(input: { userId: number; productId: number }): Promise<{ removed: boolean }> {
  const userId = input.userId;
  const productId = parseProductId(input.productId);
  if (!Number.isFinite(userId) || userId <= 0) throw httpError(400, 'Invalid user');
  if (!Number.isFinite(productId) || productId <= 0) throw httpError(400, 'Invalid productId');

  await ensureRedisConnected();
  const redis = redisClient();
  const key = cartKey(userId);
  const removedCount = await redis.hDel(key, String(productId));
  if (removedCount > 0) {
    void invalidatePendingUnpaidOrdersForUser(userId).catch((err) => {
      // eslint-disable-next-line no-console
      console.error('[CartService] invalidatePendingUnpaidOrdersForUser:', err);
    });
  }
  return { removed: removedCount > 0 };
}

export async function clearCart(userId: number): Promise<void> {
  if (!Number.isFinite(userId) || userId <= 0) throw httpError(400, 'Invalid user');
  await ensureRedisConnected();
  const redis = redisClient();
  await redis.del(cartKey(userId));
  void invalidatePendingUnpaidOrdersForUser(userId).catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[CartService] invalidatePendingUnpaidOrdersForUser:', err);
  });
}

export async function getCartWithPricing(userId: number): Promise<{ items: CartPricedItem[]; total: number }> {
  const items = await getCart(userId);
  if (items.length === 0) return { items: [], total: 0 };

  const productIds = items.map((i) => i.productId);
  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true, price: true },
  });
  const priceById = new Map<number, number>(products.map((p) => [p.id, p.price]));

  const priced: CartPricedItem[] = items.map((i) => {
    const price = priceById.get(i.productId);
    const unitPrice = price ?? 0;
    const lineTotal = unitPrice * i.quantity;
    // A deleted product is not a price change.
    return { ...i, addedPrice: price === undefined ? undefined : i.addedPrice, unitPrice, lineTotal };
  });

  const total = priced.reduce((sum, i) => sum + i.lineTotal, 0);
  return { items: priced, total };
}

