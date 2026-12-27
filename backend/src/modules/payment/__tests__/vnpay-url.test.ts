jest.mock('../../system-config/system-config.service', () => ({ getConfig: async () => 'https://shop/return' }));

import { createVnpayPaymentUrl, verifyVnpayReturn } from '../vnpay.service';

const saved = { ...process.env };
beforeEach(() => Object.assign(process.env, { VNP_TMN_CODE: 'TEST', VNP_HASH_SECRET: 'secret', VNP_URL: 'https://vnpay/pay' }));
afterAll(() => { process.env = saved; });

const input = { amountVnd: 150000, ipAddr: '10.0.0.1', orderInfo: 'Thanh toán đơn 42', txnRef: 'u7-1' };

describe('createVnpayPaymentUrl', () => {
  it('builds a signed link with the amount in VNPay units', async () => {
    const url = new URL((await createVnpayPaymentUrl(input)).paymentUrl);
    const params = Object.fromEntries(url.searchParams);
    expect(url.origin + url.pathname).toBe('https://vnpay/pay');
    expect(params).toMatchObject({ vnp_Amount: '15000000', vnp_TxnRef: 'u7-1', vnp_OrderInfo: input.orderInfo, vnp_ReturnUrl: 'https://shop/return' });
    expect(verifyVnpayReturn(params, url.search).isValidSignature).toBe(true);
    expect(verifyVnpayReturn({ ...params, vnp_Amount: '100' }).isValidSignature).toBe(false);
  });

  it('refuses an invalid amount or missing merchant settings', async () => {
    await expect(createVnpayPaymentUrl({ ...input, amountVnd: 0 })).rejects.toThrow('Invalid amount');
    delete process.env.VNP_HASH_SECRET;
    await expect(createVnpayPaymentUrl(input)).rejects.toThrow('VNP_HASH_SECRET');
  });
});
