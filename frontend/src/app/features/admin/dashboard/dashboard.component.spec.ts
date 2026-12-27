import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NEVER, throwError } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { DashboardApiService } from '../../../core/services/dashboard-api.service';
import { AdminDashboardComponent } from './dashboard.component';

describe('AdminDashboardComponent', () => {
  const pdfUrl = `${environment.apiUrl}/api/dashboard/export-pdf`;
  let api: jasmine.SpyObj<DashboardApiService>;
  let http: HttpTestingController;
  let dashboard: AdminDashboardComponent;

  beforeEach(() => {
    api = jasmine.createSpyObj<DashboardApiService>('DashboardApiService', ['getSummary', 'getMiniAdvice']);
    api.getSummary.and.returnValue(NEVER);
    api.getMiniAdvice.and.returnValue(NEVER);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: DashboardApiService, useValue: api }],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(AdminDashboardComponent);
    dashboard = fixture.componentInstance;
    fixture.detectChanges();
  });
  afterEach(() => http.verify());

  it('reloads only when the period changes', () => {
    dashboard.setMode('WEEK');
    expect(api.getSummary).toHaveBeenCalledTimes(1);
    dashboard.setMode('YEAR');
    expect(api.getSummary.calls.mostRecent().args).toEqual(['YEAR']);
  });

  it('shows the error when loading fails', () => {
    api.getSummary.and.returnValue(throwError(() => new Error('Forbidden')));
    dashboard.load();
    expect(dashboard.error()).toBe('Forbidden');
    expect(dashboard.loading()).toBeFalse();
  });

  it('sends the selected quarter to the PDF export', () => {
    dashboard.pdfFilter = { ...dashboard.pdfFilter, type: 'QUARTER', quarter: 2, year: 2026 };
    dashboard.exportPdf();
    const { params, responseType } = http.expectOne((r) => r.url === pdfUrl).request;
    expect(params.toString()).toBe('type=QUARTER&quarter=2&year=2026');
    expect(responseType).toBe('blob');
  });

  it('asks for both dates before exporting a custom range', () => {
    const alert = spyOn(window, 'alert');
    dashboard.pdfFilter = { ...dashboard.pdfFilter, type: 'CUSTOM', start: '2026-01-01', end: '' };
    dashboard.exportPdf();
    expect(alert).toHaveBeenCalled();
    http.expectNone((r) => r.url === pdfUrl);
  });

  it('shortens large amounts', () => {
    expect([950, 1_500, 2_000_000, -3_400_000_000].map((n) => dashboard.formatCurrencyCompact(n))).toEqual(['950', '1.5K', '2M', '-3.4B']);
  });
});
