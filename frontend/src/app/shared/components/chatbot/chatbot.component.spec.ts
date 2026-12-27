import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { ChatbotService, type ChatAction } from '../../../core/services/chatbot.service';
import { ServerCartService } from '../../../core/services/server-cart.service';
import { ChatbotComponent } from './chatbot.component';

describe('ChatbotComponent', () => {
  let api: jasmine.SpyObj<ChatbotService>;
  let cart: jasmine.SpyObj<ServerCartService>;
  let chat: ChatbotComponent;
  let navigate: jasmine.Spy;

  const reply = (actions: ChatAction[] = []) => of({ success: true as const, message: 'OK', data: { text: 'ok', actions }, meta: null });
  function send(text: string) {
    chat.inputText = text;
    chat.sendMessage();
  }

  beforeEach(() => {
    api = jasmine.createSpyObj<ChatbotService>('ChatbotService', ['sendMessage']);
    cart = jasmine.createSpyObj<ServerCartService>('ServerCartService', ['refresh']);
    cart.refresh.and.returnValue(of([]) as unknown as ReturnType<ServerCartService['refresh']>);
    api.sendMessage.and.returnValue(reply());
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ChatbotService, useValue: api },
        { provide: ServerCartService, useValue: cart },
      ],
    });
    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const fixture = TestBed.createComponent(ChatbotComponent);
    chat = fixture.componentInstance;
    fixture.detectChanges();
    api.sendMessage.calls.reset();
  });

  it('does not send a blank message', () => {
    send('   ');
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it('shows products and sends them as context with the next message', () => {
    api.sendMessage.and.returnValue(reply([
      { type: 'SHOW_PRODUCTS', payload: { products: [{ id: 7, name: 'Phone', price: 1, imageUrl: null }] } },
    ]));
    send('find a phone');
    expect(chat.messages().at(-1)?.products?.length).toBe(1);
    send('add the first one');
    expect(api.sendMessage.calls.mostRecent().args).toEqual(['add the first one', { lastShownProducts: [{ id: 7, name: 'Phone' }] }]);
  });

  it('refreshes the cart and opens the requested page', () => {
    api.sendMessage.and.returnValue(reply([{ type: 'REFRESH_CART' }, { type: 'NAVIGATE_TO', payload: { path: '/cart' } }]));
    send('add it');
    expect(cart.refresh).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(['/cart']);
  });

  it('handles the cart quick reply without calling the API', () => {
    chat.sendQuickReply('View cart');
    expect(navigate).toHaveBeenCalledWith(['/cart']);
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it('shows an error and accepts new messages when the request fails', () => {
    api.sendMessage.and.returnValue(throwError(() => new Error('down')));
    send('find a phone');
    expect(chat.messages().at(-1)?.text).toContain('busy');
    expect(chat.isTyping()).toBeFalse();
  });
});
