import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../services/auth.service';
import { authInterceptor } from './auth.interceptor';

describe('authInterceptor', () => {
  const url = `${environment.apiUrl}/api/thing`;
  let auth: jasmine.SpyObj<AuthService>;

  beforeEach(() => {
    auth = jasmine.createSpyObj<AuthService>('AuthService', ['getToken', 'refreshAccessTokenSingleFlight', 'logout']);
    auth.getToken.and.returnValue('old');
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: auth },
      ],
    });
  });

  function expire(): HttpTestingController {
    const mock = TestBed.inject(HttpTestingController);
    TestBed.inject(HttpClient).get(url).subscribe({ error: () => {} });
    mock.expectOne(url).flush(null, { status: 401, statusText: 'Unauthorized' });
    return mock;
  }

  it('stays signed in when the retried request fails for another reason', () => {
    auth.refreshAccessTokenSingleFlight.and.returnValue(of('new'));
    expire().expectOne(url).flush(null, { status: 500, statusText: 'Server Error' });
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('signs out when the refresh itself fails', () => {
    auth.refreshAccessTokenSingleFlight.and.returnValue(throwError(() => new Error('expired')));
    expire();
    expect(auth.logout).toHaveBeenCalledWith({ reason: 'session_expired' });
  });
});
