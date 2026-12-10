import { describe, expect, it } from 'vitest';
import { senderAs } from './mail.service.js';

describe('senderAs', () => {
  it('keeps the MAIL_FROM address and shows the shop as the name', () => {
    expect(senderAs('BMERC <support@example.com>', 'Siam Hash Repair Co.')).toEqual({ name: 'Siam Hash Repair Co. via BMERC', address: 'support@example.com' });
    expect(senderAs('support@example.com', 'Shop')).toEqual({ name: 'Shop via BMERC', address: 'support@example.com' });
  });

  it('cannot break the header with new lines or angle brackets', () => {
    expect(senderAs('BMERC <a@b.c>', 'Evil\r\nBcc: x@y.z <z>').name).toBe('Evil Bcc: x@y.z z via BMERC');
  });
});
