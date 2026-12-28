import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { AuthService } from '../../core/services/auth.service';
import { CheckoutBlockService } from '../../core/services/checkout-block.service';
import { CheckoutComponent } from './checkout.component';

describe('CheckoutComponent when products changed before paying', () => {
  const api = `${environment.apiUrl}/api`;

  const pay = (issue: object) => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'cart', children: [] }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { isAuthenticated: () => true } },
      ],
    });
    const page = TestBed.runInInjectionContext(() => new CheckoutComponent());
    const http = TestBed.inject(HttpTestingController);
    page.items.set([{ productId: 1, quantity: 2, name: 'Phone', unitPrice: 100, lineTotal: 200 }]);
    page.user.set({ phone: '0900000000' } as never);
    page.shippingAddress = '1 Dai Co Viet';
    page.placeCodOrder();
    const req = http.expectOne(`${api}/payments/cod`);
    expect(req.request.body.expectedItems).toEqual([{ productId: 1, unitPrice: 100 }]);
    req.flush({ errors: { reason: 'CHECKOUT_CHANGED', items: [issue] } }, { status: 409, statusText: 'Conflict' });
    return { page, http };
  };

  it('asks before using a new price, and stays on checkout', () => {
    const { page, http } = pay({ productId: 1, type: 'PRICE_CHANGED', name: 'Phone', oldPrice: 100, newPrice: 120 });
    expect(page.priceMessage()).toContain('Phone: Price changed');
    expect(page.paying()).toBeFalse();
    page.acceptNewPrices();
    expect(http.expectOne(`${api}/cart/items/1`).request.body.acceptPrice).toBeTrue();
  });

  it('goes back to the cart when a product can no longer be bought', () => {
    const { page, http } = pay({ productId: 1, type: 'DELETED', name: 'Phone', availableStock: 0 });
    expect(page.priceChanges()).toEqual([]);
    expect(TestBed.inject(CheckoutBlockService).block()?.reason).toBe('CHECKOUT_CHANGED');
  });
});
