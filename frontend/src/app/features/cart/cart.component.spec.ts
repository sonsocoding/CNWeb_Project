import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { CheckoutModalService } from '../../core/services/checkout-modal.service';
import { CartComponent } from './cart.component';

describe('CartComponent price change warning', () => {
  const api = `${environment.apiUrl}/api/cart`;
  const click = (addedPrice: number) => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const cart = TestBed.runInInjectionContext(() => new CartComponent());
    const http = TestBed.inject(HttpTestingController);
    const modal = TestBed.inject(CheckoutModalService);
    cart.openCheckoutModal();
    const items = [{ productId: 1, quantity: 2, name: 'Phone', unitPrice: 120, lineTotal: 240, addedPrice }];
    http.expectOne(`${api}/pricing`).flush({ success: true, data: { items, total: 240 } });
    http.expectOne(api);
    return { http, modal };
  };

  it('lists the old and new price, and saves the new one only on Continue', () => {
    const { http, modal } = click(100);
    expect(modal.state().message).toContain('Phone: 100');
    expect(modal.state().message).toContain('120');
    http.expectNone(`${api}/items/1`);
    modal.accept.subscribe();
    expect(http.expectOne(`${api}/items/1`).request.body).toEqual({ quantity: 2, name: 'Phone', mode: 'set', acceptPrice: true });
  });

  it('asks the usual question when the price is unchanged', () => {
    const { modal } = click(120);
    expect(modal.state().phase).toBe('confirm');
    expect(modal.state().message).toBeNull();
  });
});
