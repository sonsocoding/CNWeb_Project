import { CurrencyVndPipe } from './currency-vnd.pipe';
import { OrderStatusLabelPipe } from './order-status-label.pipe';
import { VnpayStatusPipe } from './vnpay-status.pipe';

describe('pipes', () => {
  it('currencyVnd formats whole dong and shows a dash for missing values', () => {
    const pipe = new CurrencyVndPipe();
    expect(pipe.transform(1234567.4)).toMatch(/^1\.234\.567\s₫$/);
    expect(pipe.transform(0)).toMatch(/^0\s₫$/);
    expect(pipe.transform(null)).toBe('—');
    expect(pipe.transform(NaN)).toBe('—');
  });

  it('orderStatusLabel names the status', () => {
    expect(new OrderStatusLabelPipe().transform('SHIPPING')).toBe('Shipping');
    expect(new OrderStatusLabelPipe().transform(null)).toBe('—');
  });

  it('vnpayStatus explains known codes and shows unknown ones', () => {
    expect(new VnpayStatusPipe().transform('24')).toBe('Customer cancelled transaction');
    expect(new VnpayStatusPipe().transform('88')).toBe('Unknown error (88)');
    expect(new VnpayStatusPipe().transform('')).toBe('Unknown status');
  });
});
