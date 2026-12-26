import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { environment } from '../../../environments/environment';

/**
 * 401 on these URLs means wrong credentials / business auth failure, not expired access token.
 * Do not run refresh+retry (would loop on change-password, OTP verify, forgot flow, etc.).
 */
function shouldSkipTokenRefresh(url: string): boolean {
  return (
    url.includes('/api/auth/login') ||
    url.includes('/api/auth/refresh') ||
    url.includes('/api/auth/logout') ||
    url.includes('/api/auth/signout') ||
    url.includes('/api/auth/change-password') ||
    url.includes('/api/auth/otp/verify') ||
    url.includes('/api/auth/forgot-password/')
  );
}

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const token = auth.getToken();
  const api = environment.apiUrl;

  // Only our own API gets the token; apiUrl is empty in production, so match the /api/ path too.
  if (!req.url.startsWith(`${api}/api/`)) {
    return next(req);
  }

  let authReq = req.clone({ withCredentials: true });

  if (token) {
    authReq = authReq.clone({
      setHeaders: { Authorization: `Bearer ${token}` },
    });
  }

  return next(authReq).pipe(
    catchError((error: HttpErrorResponse) => {
      if (error.status !== 401 || shouldSkipTokenRefresh(req.url)) {
        return throwError(() => error);
      }

      return auth.refreshAccessTokenSingleFlight().pipe(
        // Only a failed refresh ends the session; the retried request may fail for its own reasons.
        catchError((refreshErr) => {
          auth.logout({ reason: 'session_expired' });
          return throwError(() => refreshErr);
        }),
        switchMap((newToken) =>
          next(
            req.clone({
              withCredentials: true,
              setHeaders: { Authorization: `Bearer ${newToken}` },
            })
          )
        )
      );
    })
  );
};
