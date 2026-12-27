import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { environment } from '../../../environments/environment';
import type { User } from '../../shared/models/user.model';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  const api = `${environment.apiUrl}/api/auth`;
  const user = { id: 1, email: 'an@example.com', name: 'An', role: 'ADMIN' } as User;
  let http: HttpTestingController;
  let router: { url: string; navigate: jasmine.Spy };

  function create(): AuthService {
    router = { url: '/orders', navigate: jasmine.createSpy('navigate') };
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: Router, useValue: router }],
    });
    http = TestBed.inject(HttpTestingController);
    return TestBed.inject(AuthService);
  }
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('signs in and keeps the access token out of browser storage', () => {
    const auth = create();
    auth.login('an@example.com', 'pw').subscribe();
    http.expectOne(`${api}/login`).flush({ success: true, data: { user, token: 'secret-token' } });
    expect(auth.getToken()).toBe('secret-token');
    expect(auth.isAdmin()).toBeTrue();
    expect(JSON.stringify({ ...localStorage })).not.toContain('secret-token');
  });

  it('restores the user after a page reload', () => {
    localStorage.setItem('current_user', JSON.stringify(user));
    const auth = create();
    expect(auth.isAuthenticated()).toBeTrue();
    expect(auth.getToken()).toBeNull();
  });

  it('discards damaged stored data', () => {
    localStorage.setItem('current_user', '{broken');
    expect(create().isAuthenticated()).toBeFalse();
    expect(localStorage.getItem('current_user')).toBeNull();
  });

  it('sends one refresh request for several callers, then allows a new one', () => {
    const auth = create();
    const received: string[] = [];
    auth.refreshAccessTokenSingleFlight().subscribe((t) => received.push(t));
    auth.refreshAccessTokenSingleFlight().subscribe((t) => received.push(t));
    http.expectOne(`${api}/refresh`).flush({ success: true, data: { token: 'new' } });
    expect(received).toEqual(['new', 'new']);
    auth.refreshAccessTokenSingleFlight().subscribe();
    http.expectOne(`${api}/refresh`).flush({ success: true, data: { token: 'newer' } });
    expect(auth.getToken()).toBe('newer');
  });

  it('logs out locally even when the server request fails', () => {
    const auth = create();
    auth.loginStub(user, 'token');
    auth.logout({ reason: 'session_expired' });
    http.expectOne(`${api}/logout`).flush(null, { status: 500, statusText: 'x' });
    expect(auth.isAuthenticated()).toBeFalse();
    expect(auth.getToken()).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(['/login'], { queryParams: { returnUrl: '/orders', reason: 'session_expired' } });
  });

  it('revokes the cookie session when the access token was lost on reload', () => {
    localStorage.setItem('current_user', JSON.stringify(user));
    const auth = create();
    auth.logout();
    http.expectOne(`${api}/signout`).flush({ success: true, data: null });
    expect(auth.isAuthenticated()).toBeFalse();
  });

  it('does not return to an external address after logout', () => {
    create().logout({ returnUrl: 'https://evil.example' });
    expect(router.navigate).toHaveBeenCalledWith(['/login'], { queryParams: { returnUrl: '/' } });
  });
});
