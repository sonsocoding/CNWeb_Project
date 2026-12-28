import { prisma } from '../../db';
import { httpError } from '../../utils/http-error';
import type { CartPricedItem } from '../cart/cart.service';

export type CheckoutIssue = {
  productId: number;
  name: string;
  type: 'DELETED' | 'UNAVAILABLE' | 'OUT_OF_STOCK' | 'PRICE_CHANGED';
  availableStock?: number;
  oldPrice?: number;
  newPrice?: number;
};

/**
 * Compares the cart with the products as they are now and throws one 409 listing every difference.
 * `expected` holds the prices the customer is looking at; it is only compared, never charged.
 */
export async function assertCheckoutUnchanged(
  items: CartPricedItem[],
  options: { checkStock: boolean; expected?: unknown }
) {
  const products = await prisma.product.findMany({
    where: { id: { in: items.map((i) => i.productId) } },
    select: { id: true, name: true, price: true, stock: true, status: true },
  });
  const byId = new Map(products.map((p) => [p.id, p]));
  const seenPrice = new Map<number, number>();
  if (Array.isArray(options.expected)) {
    for (const e of options.expected) {
      if (typeof e?.productId === 'number' && typeof e?.unitPrice === 'number') seenPrice.set(e.productId, e.unitPrice);
    }
  }

  const issues: CheckoutIssue[] = [];
  for (const { productId, quantity, name } of items) {
    const p = byId.get(productId);
    if (!p) {
      issues.push({ productId, name, type: 'DELETED', availableStock: 0 });
      continue;
    }
    if (p.status !== 'AVAILABLE') {
      issues.push({ productId, name: p.name, type: 'UNAVAILABLE', availableStock: 0 });
      continue;
    }
    if (options.checkStock && p.stock < quantity) {
      issues.push({ productId, name: p.name, type: 'OUT_OF_STOCK', availableStock: p.stock });
    }
    const oldPrice = seenPrice.get(productId);
    if (oldPrice !== undefined && oldPrice !== p.price) {
      issues.push({ productId, name: p.name, type: 'PRICE_CHANGED', oldPrice, newPrice: p.price });
    }
  }

  if (issues.length > 0) {
    throw httpError(409, 'Some items in your order have changed', { reason: 'CHECKOUT_CHANGED', items: issues });
  }
  return products;
}
