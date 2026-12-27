import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { ChatbotService } from './chatbot.service';

describe('ChatbotService', () => {
  const url = `${environment.apiUrl}/api/ai/chat`;
  let service: ChatbotService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ChatbotService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('sends recently shown products as context', () => {
    const lastShownProducts = [{ id: 1, name: 'Phone' }];
    service.sendMessage('add the first one', { lastShownProducts }).subscribe();
    expect(http.expectOne(url).request.body).toEqual({ message: 'add the first one', context: { lastShownProducts } });
  });

  it('leaves out an empty context', () => {
    service.sendMessage('hello', { lastShownProducts: [] }).subscribe();
    expect(http.expectOne(url).request.body).toEqual({ message: 'hello' });
  });
});
