import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { environment } from '../../../../environments/environment';
import { AdminFeedbackListComponent } from './feedback-list.component';

describe('AdminFeedbackListComponent', () => {
  const api = `${environment.apiUrl}/api`;
  const plan = { id: 5, feedbackId: 1, title: 'Call', description: null, status: 'PENDING', resolution: null, assigneeId: null, assignee: null };
  const review = { id: 1, userId: 1, productId: 1, orderId: 1, typeId: 1, rating: 1, comment: 'Late', sentiment: 'NEGATIVE', actionPlans: [plan] };
  const meta = { page: 1, limit: 5, total: 1, totalPages: 1 };
  let http: HttpTestingController;
  let list: AdminFeedbackListComponent;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(AdminFeedbackListComponent);
    list = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne(`${api}/feedback-types`).flush({ success: true, data: [] });
    http.expectOne((r) => r.url === `${api}/feedbacks`).flush({ success: true, data: [review], meta });
  });
  afterEach(() => http.verify());

  it('waits for typing to stop, then searches from page one', fakeAsync(() => {
    list.page = 3;
    list.onSearchChange('ph');
    tick(200);
    list.onSearchChange(' phone ');
    tick(1000);
    const req = http.expectOne((r) => r.url === `${api}/feedbacks`);
    expect(req.request.params.get('search')).toBe('phone');
    expect(req.request.params.get('page')).toBe('1');
    req.flush({ success: true, data: [], meta: { ...meta, total: 0 } });
    expect(list.feedbacks()).toEqual([]);
  }));

  it('requires a title before creating an action plan', () => {
    list.openModal(1);
    list.submitModal();
    expect(list.modalError()).toBe('Title is required.');
  });

  it('adds a created plan to its review', () => {
    list.openModal(1);
    list.modalTitle = ' Refund ';
    list.submitModal();
    const req = http.expectOne(`${api}/feedbacks/1/action-plans`);
    expect(req.request.body.title).toBe('Refund');
    req.flush({ success: true, data: { ...plan, id: 6, title: 'Refund' } });
    expect(list.feedbacks()[0].actionPlans.map((p) => p.id)).toEqual([6, 5]);
    expect(list.modal().open).toBeFalse();
  });

  it('removes a plan only after confirmation', () => {
    list.confirmDeletePlan(1, 5);
    http.expectNone(`${api}/feedbacks/action-plans/5`);
    list.executePlanDelete();
    http.expectOne(`${api}/feedbacks/action-plans/5`).flush({ success: true, data: null });
    expect(list.feedbacks()[0].actionPlans).toEqual([]);
  });
});
