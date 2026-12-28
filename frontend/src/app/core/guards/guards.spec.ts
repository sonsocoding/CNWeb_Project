import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CanActivateFn, UrlTree, provideRouter } from '@angular/router';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../services/auth.service';
import { CheckoutBlockService } from '../services/checkout-block.service';
import { CheckoutModalService } from '../services/checkout-modal.service';
import { CheckoutSessionService } from '../services/checkout-session.service';
import { adminGuard } from './admin.guard';
import { authGuard } from './auth.guard';
import { checkoutGuard } from './checkout.guard';

/** `true` when allowed, otherwise the address the user is sent to. */
const outcome = (result: unknown) => (result instanceof UrlTree ? result.toString() : result);
const run = (guard: CanActivateFn, url = '/orders') =>
  TestBed.runInInjectionContext(() => guard({} as never, { url } as never));

describe('authGuard and adminGuard', () => {
  function setup(role: 'guest' | 'USER' | 'ADMIN', platform = 'browser') {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: PLATFORM_ID, useValue: platform },
        { provide: AuthService, useValue: { isAuthenticated: () => role !== 'guest', isAdmin: () => role === 'ADMIN' } },
      ],
    });
  }

  it('send guests to login and remember the page', () => {
    setup('guest');
    expect(outcome(run(authGuard, '/orders/5'))).toBe('/login?returnUrl=%2Forders%2F5');
    expect(outcome(run(adminGuard, '/admin'))).toBe('/login?returnUrl=%2Fadmin');
  });

  it('do not return to the login page or to an external address', () => {
    setup('guest');
    expect(outcome(run(authGuard, '/login'))).toBe('/login');
    expect(outcome(run(authGuard, 'https://evil.example'))).toBe('/login?returnUrl=%2F');
  });

  it('let customers into their pages but not into admin', () => {
    setup('USER');
    expect(outcome(run(authGuard))).toBe(true);
    expect(outcome(run(adminGuard, '/admin'))).toBe('/');
  });

  it('let admins into admin', () => {
    setup('ADMIN');
    expect(outcome(run(adminGuard, '/admin'))).toBe(true);
  });

  it('leave the decision to the browser during server rendering', () => {
    setup('guest', 'server');
    expect(outcome(run(authGuard))).toBe(true);
  });
});

describe('checkoutGuard', () => {
  const url = `${environment.apiUrl}/api/payments/reserve`;
  let http: HttpTestingController;
  let result: unknown;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(CheckoutSessionService).set({ txnRef: 'old', ttlSeconds: 1 });
    (run(checkoutGuard) as Observable<unknown>).subscribe((r) => (result = outcome(r)));
    // The previous hold is released before a new one is asked for.
    const release = http.expectOne(`${environment.apiUrl}/api/payments/cancel`);
    expect(release.request.body).toEqual({ txnRef: 'old' });
    release.flush({ success: true });
  });
  afterEach(() => sessionStorage.clear());

  it('opens checkout with the reserved session', () => {
    http.expectOne(url).flush({ success: true, data: { txnRef: ' u1-1 ', ttlSeconds: 900 } });
    expect(result).toBe(true);
    expect(TestBed.inject(CheckoutSessionService).session()).toEqual(jasmine.objectContaining({ txnRef: 'u1-1', ttlSeconds: 900 }));
  });

  it('returns to the cart and shows which products are out of stock', () => {
    const items = [{ productId: 3, requestedQuantity: 2, availableStock: 0 }];
    http.expectOne(url).flush({ errors: { reason: 'OUT_OF_STOCK', items } }, { status: 409, statusText: 'Conflict' });
    expect(result).toBe('/cart');
    expect(TestBed.inject(CheckoutBlockService).block()?.items).toEqual(items);
    expect(TestBed.inject(CheckoutModalService).state().phase).toBe('blocked');
    expect(TestBed.inject(CheckoutSessionService).session()).toBeNull();
  });

  it('lists what the admin changed', () => {
    const items = [{ productId: 3, type: 'UNAVAILABLE', name: 'Phone', availableStock: 0 }];
    http.expectOne(url).flush({ errors: { reason: 'CHECKOUT_CHANGED', items } }, { status: 409, statusText: 'Conflict' });
    expect(result).toBe('/cart');
    expect(TestBed.inject(CheckoutModalService).state().message).toBe('Phone: No longer sold. Please remove it.');
  });

  it('returns to the cart when the server sends an unusable session', () => {
    http.expectOne(url).flush({ success: true, data: { txnRef: 'u1-1', ttlSeconds: 0 } });
    expect(result).toBe('/cart');
    expect(TestBed.inject(CheckoutBlockService).block()).toBeNull();
  });
});
