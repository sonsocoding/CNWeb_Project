import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { AuthService } from './auth.service';
import { IdleService } from './idle.service';

describe('IdleService', () => {
  let auth: { isAuthenticated: () => boolean; logout: jasmine.Spy };
  let idle: IdleService;
  let signedIn: boolean;

  beforeEach(() => {
    signedIn = true;
    auth = { isAuthenticated: () => signedIn, logout: jasmine.createSpy('logout') };
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: auth }],
    });
    idle = TestBed.inject(IdleService);
  });

  function start(seconds: number | null): void {
    idle.startWatching();
    const req = TestBed.inject(HttpTestingController).expectOne(`${environment.apiUrl}/api/system-config/public`);
    if (seconds === null) req.flush(null, { status: 500, statusText: 'x' });
    else req.flush({ success: true, data: { idle_timeout_seconds: seconds } });
  }

  it('logs out after the configured time without activity', fakeAsync(() => {
    start(60);
    tick(59_000);
    document.dispatchEvent(new Event('keydown'));
    tick(59_000);
    expect(auth.logout).not.toHaveBeenCalled();
    tick(1_000);
    expect(auth.logout).toHaveBeenCalledOnceWith({ reason: 'idle_timeout' });
    idle.stopWatching();
  }));

  it('uses 15 minutes when the setting cannot be loaded', fakeAsync(() => {
    start(null);
    tick(899_000);
    expect(auth.logout).not.toHaveBeenCalled();
    tick(1_000);
    expect(auth.logout).toHaveBeenCalledTimes(1);
    idle.stopWatching();
  }));

  it('does nothing for guests or after it is stopped', fakeAsync(() => {
    signedIn = false;
    start(60);
    tick(60_000);
    signedIn = true;
    document.dispatchEvent(new Event('click'));
    idle.stopWatching();
    tick(60_000);
    expect(auth.logout).not.toHaveBeenCalled();
    discardPeriodicTasks();
  }));
});
