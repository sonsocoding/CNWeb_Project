import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { CartService } from './cart.service';
import { CheckoutSessionService } from './checkout-session.service';
import { ServerCartService } from './server-cart.service';

const phone = { productId: 1, quantity: 1, unitPrice: 100, name: 'Phone' };

describe('CartService', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('merges the same product, totals the cart and saves it', () => {
    const cart = TestBed.inject(CartService);
    cart.add(phone);
    cart.add({ ...phone, quantity: 2 });
    cart.add({ productId: 2, quantity: 1, unitPrice: 50, name: 'Case' });
    expect(cart.itemCount()).toBe(2);
    expect(cart.subtotal()).toBe(350);
    cart.remove(1);
    expect(JSON.parse(localStorage.getItem('cart')!)).toEqual(cart.lines());
    cart.clear();
    expect(cart.lines()).toEqual([]);
  });
});

describe('ServerCartService', () => {
  const url = `${environment.apiUrl}/api/cart`;
  let cart: ServerCartService;
  let http: HttpTestingController;
  let updates: number;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    cart = TestBed.inject(ServerCartService);
    http = TestBed.inject(HttpTestingController);
    updates = 0;
    cart.cartUpdated$.subscribe(() => updates++);
  });

  it('loads the cart and announces it unless silent', () => {
    cart.refresh().subscribe();
    http.expectOne(url).flush({ success: true, data: { items: [phone] } });
    expect(cart.hasItems()).toBeTrue();
    cart.refresh({ silent: true }).subscribe();
    http.expectOne(url).flush({ success: true, data: { items: [phone] } });
    expect(updates).toBe(1);
  });

  it('shows an empty cart when loading fails', () => {
    cart.refresh().subscribe();
    http.expectOne(url).flush(null, { status: 401, statusText: 'x' });
    expect(cart.itemCount()).toBe(0);
  });
});

describe('CheckoutSessionService', () => {
  const key = 'checkout_session_vnpay';
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  it('keeps the session across a reload until it is cleared', () => {
    TestBed.inject(CheckoutSessionService).set({ txnRef: 'u1-1', ttlSeconds: 900 });
    TestBed.resetTestingModule();
    const reloaded = TestBed.inject(CheckoutSessionService);
    expect(reloaded.session()?.txnRef).toBe('u1-1');
    reloaded.clear();
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it('ignores damaged or incomplete stored data', () => {
    for (const raw of ['{broken', '{"txnRef":"u1-1","ttlSeconds":0,"createdAtMs":1}', '{"ttlSeconds":900,"createdAtMs":1}']) {
      sessionStorage.setItem(key, raw);
      TestBed.resetTestingModule();
      expect(TestBed.inject(CheckoutSessionService).session()).withContext(raw).toBeNull();
    }
  });
});
