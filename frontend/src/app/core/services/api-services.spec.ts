import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { OrderApiService } from './order-api.service';
import { ProductApiService } from './product-api.service';
import { normalizeDateSortParam, normalizePriceSortParam, parseCatsQueryParam } from './shop-browse-draft.service';
import { UserApiService } from './user-api.service';

const api = `${environment.apiUrl}/api`;
const meta = { page: 1, limit: 20, total: 0, totalPages: 1 };

describe('API services', () => {
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('sends every selected category and leaves out empty filters', () => {
    TestBed.inject(ProductApiService).list({ categoryIds: [1, 2], categoryId: 9, minPrice: 0, search: '' }).subscribe();
    const req = http.expectOne((r) => r.url === `${api}/products`);
    expect(req.request.params.toString()).toBe('categoryIds=1&categoryIds=2&minPrice=0');
    req.flush({ success: true, data: [], meta });
  });

  it('trims the user search', () => {
    TestBed.inject(UserApiService).getUsers(1, 20, ' an ', 'ADMIN').subscribe();
    const req = http.expectOne((r) => r.url === `${api}/users`);
    expect(req.request.params.toString()).toBe('page=1&limit=20&search=an&role=ADMIN');
    req.flush({ success: true, data: [], meta });
  });

  it('announces an order only after its status was changed', () => {
    const orders = TestBed.inject(OrderApiService);
    const updated: number[] = [];
    orders.orderUpdated$.subscribe((id) => updated.push(id));
    orders.updateStatus(5, 'DONE').subscribe({ error: () => {} });
    http.expectOne(`${api}/orders/5/status`).flush({ message: 'x' }, { status: 422, statusText: 'x' });
    expect(updated).toEqual([]);
    orders.updateStatus(5, 'CONFIRMED').subscribe();
    http.expectOne(`${api}/orders/5/status`).flush({ success: true, data: {} });
    expect(updated).toEqual([5]);
  });

  it('passes on the message from the server', () => {
    let message = '';
    TestBed.inject(OrderApiService).cancelMine(5).subscribe({ error: (e: Error) => (message = e.message) });
    http.expectOne(`${api}/orders/me/5/cancel`).flush({ message: 'Only pending orders can be cancelled' }, { status: 422, statusText: 'x' });
    expect(message).toBe('Only pending orders can be cancelled');
  });
});

describe('shop address parameters', () => {
  it('ignore invalid values', () => {
    expect(parseCatsQueryParam('3, 1,x,3')).toEqual([1, 3]);
    expect(parseCatsQueryParam(null)).toEqual([]);
    expect(normalizeDateSortParam('x')).toBe('newest');
    expect(normalizePriceSortParam('x')).toBe('any');
    expect(normalizePriceSortParam('desc')).toBe('desc');
  });
});
