import { buildOtpLoginTemplate } from '../mail-templates';

const params = { name: 'An', otp: '123456', expiresInMinutes: 5, shopName: 'TechNest' };

describe('buildOtpLoginTemplate', () => {
  it('words a password reset as a reset, not as failed logins', () => {
    const mail = buildOtpLoginTemplate({ ...params, purpose: 'reset' });
    expect(mail.subject).toBe('Your password reset code - TechNest');
    expect(mail.html).not.toContain('failed login');
    expect(mail.text).toContain('123456');
  });

  it('keeps the login verification wording by default', () => {
    expect(buildOtpLoginTemplate(params).subject).toBe('Your login verification code - TechNest');
  });
});
