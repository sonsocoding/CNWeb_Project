import { HttpClient, HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ToastService } from '../services/toast.service';
import { errorInterceptor } from './error.interceptor';

describe('errorInterceptor', () => {
  let toast: jasmine.SpyObj<ToastService>;
  let router: jasmine.SpyObj<Router>;

  beforeEach(() => {
    toast = jasmine.createSpyObj<ToastService>('ToastService', ['show']);
    router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([errorInterceptor])),
        provideHttpClientTesting(),
        { provide: ToastService, useValue: toast },
        { provide: Router, useValue: router },
      ],
    });
  });

  function fail(url: string, status: number, body: object | null = null): HttpErrorResponse {
    let error!: HttpErrorResponse;
    TestBed.inject(HttpClient).get(url).subscribe({ error: (e) => (error = e) });
    TestBed.inject(HttpTestingController).expectOne(url).flush(body, { status, statusText: 'x' });
    return error;
  }

  it('hides server error details from the page', () => {
    const error = fail('/api/products', 500, { message: 'SQL failed' });
    expect(error.error.message).toBe('Server error. Try again later.');
    expect(toast.show).toHaveBeenCalledTimes(1);
  });

  it('returns to the order list for an order the user cannot open', () => {
    fail('/api/orders/me/5', 404);
    expect(router.navigate).toHaveBeenCalledWith(['/orders']);
  });

  it('reports a forbidden action, except when login asks for a code', () => {
    fail('/api/auth/login', 403, { errors: { code: 'AUTH_OTP_REQUIRED' } });
    expect(toast.show).not.toHaveBeenCalled();
    fail('/api/users', 403);
    expect(toast.show).toHaveBeenCalledTimes(1);
  });

  it('shows the rate limit message, except on login forms that show it themselves', () => {
    fail('/api/auth/login', 429, { message: 'Wait' });
    expect(toast.show).not.toHaveBeenCalled();
    fail('/api/ai/chat', 429, { message: 'Wait' });
    expect(toast.show).toHaveBeenCalledOnceWith('Wait', 'error');
  });

  it('leaves validation errors to the form', () => {
    expect(fail('/api/users/me', 400, { message: 'Invalid phone' }).error.message).toBe('Invalid phone');
    expect(toast.show).not.toHaveBeenCalled();
  });
});
