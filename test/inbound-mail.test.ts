import { describe, expect, it } from 'vitest';
import { readEmail, senderVerified } from '../src/mail/read-email.js';

const ses = (from: string) => `amazonses.com;\r\n spf=pass (spfCheck: ok) client-ip=1.2.3.4; envelope-from=a@b.com;\r\n dkim=pass header.i=@${from};\r\n dmarc=pass header.from=${from};`;

describe('inbox mail', () => {
  it('trusts only a DMARC pass that SES itself reported for the sender', () => {
    expect(senderVerified(ses('venmo.com'), 'venmo@venmo.com')).toBe(true);
    expect(senderVerified(ses('paypal.com'), 'service@mail.paypal.com')).toBe(true);
    expect(senderVerified(ses('evil.example'), 'venmo@venmo.com')).toBe(false);
    expect(senderVerified(ses('venmo.com').replace('amazonses.com;', 'mx.evil.example;'), 'venmo@venmo.com')).toBe(false);
    expect(senderVerified('amazonses.com; spf=pass envelope-from="x; dmarc=pass header.from=venmo.com; y"@evil.example; dmarc=fail header.from=venmo.com', 'venmo@venmo.com')).toBe(false);
    expect(senderVerified(undefined, 'venmo@venmo.com')).toBe(false);
  });

  it('reads the first Authentication-Results header, not one the sender added', async () => {
    const raw = (top: string, extra: string) => `Authentication-Results: ${top}\r\nAuthentication-Results: ${extra}\r\nFrom: Venmo <venmo@venmo.com>\r\nSubject: Sam paid you $1.00\r\nContent-Type: text/plain\r\n\r\nhello`;
    expect(await readEmail(raw(ses('venmo.com'), 'x'))).toMatchObject({ from: 'venmo@venmo.com', verified: true, subject: 'Sam paid you $1.00' });
    expect((await readEmail(raw('amazonses.com; dmarc=fail header.from=venmo.com', ses('venmo.com')))).verified).toBe(false);
  });
});
