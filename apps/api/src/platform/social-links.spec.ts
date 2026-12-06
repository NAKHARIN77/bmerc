import { describe, expect, it } from 'vitest';
import { toLink } from './social-links.js';

describe('toLink', () => {
  it('keeps https links and upgrades http', () => {
    expect(toLink('facebook', ' https://facebook.com/bmerc ')).toBe('https://facebook.com/bmerc');
    expect(toLink('youtube', 'http://youtube.com/@bmerc')).toBe('https://youtube.com/@bmerc');
  });
  it('adds https to a bare address', () => {
    expect(toLink('instagram', 'instagram.com/bmerc')).toBe('https://instagram.com/bmerc');
  });
  it('turns a LINE ID, a WhatsApp number and a Telegram name into links', () => {
    expect(toLink('line', '@bmerc')).toBe('https://line.me/R/ti/p/%40bmerc');
    expect(toLink('whatsapp', '+66 81-234-5678')).toBe('https://wa.me/66812345678');
    expect(toLink('telegram', '@bmerc_support')).toBe('https://t.me/bmerc_support');
  });
  it('refuses anything that is not a web link', () => {
    expect(toLink('facebook', 'javascript:alert(1)')).toBeNull();
    expect(toLink('x', 'my page')).toBeNull();
    expect(toLink('line', '@')).toBeNull();
    expect(toLink('facebook', '')).toBeNull();
  });
});
