import { Injectable, signal } from '@angular/core';
import { CurrencyVndPipe } from '../../shared/pipes/currency-vnd.pipe';

export type CheckoutBlockReason = 'OUT_OF_STOCK' | 'TEMPORARILY_HELD' | 'CHECKOUT_CHANGED';

export type CheckoutBlockItem = {
  productId: number;
  requestedQuantity?: number;
  availableStock?: number;
  /** The next fields come with CHECKOUT_CHANGED only. */
  type?: 'DELETED' | 'UNAVAILABLE' | 'OUT_OF_STOCK' | 'PRICE_CHANGED';
  name?: string;
  oldPrice?: number;
  newPrice?: number;
  holdTtlSeconds?: number;
};

export type CheckoutBlock = {
  reason: CheckoutBlockReason;
  items: CheckoutBlockItem[];
  createdAtMs: number;
};

export function issueText(item: CheckoutBlockItem): string {
  if (item.type === 'DELETED' || item.type === 'UNAVAILABLE') return 'No longer sold. Please remove it.';
  if (item.type === 'PRICE_CHANGED') {
    const vnd = new CurrencyVndPipe();
    return `Price changed: ${vnd.transform(item.oldPrice)} → ${vnd.transform(item.newPrice)}`;
  }
  const left = item.availableStock ?? 0;
  return left > 0 ? `Only ${left} left.` : 'Out of stock.';
}

export function issueList(items: CheckoutBlockItem[]): string {
  return items.map((i) => (i.name ? `${i.name}: ${issueText(i)}` : issueText(i))).join('\n');
}

@Injectable({ providedIn: 'root' })
export class CheckoutBlockService {
  private readonly blockSignal = signal<CheckoutBlock | null>(null);
  readonly block = this.blockSignal.asReadonly();

  set(block: Omit<CheckoutBlock, 'createdAtMs'>): void {
    this.blockSignal.set({ ...block, createdAtMs: Date.now() });
  }

  clear(): void {
    this.blockSignal.set(null);
  }
}

