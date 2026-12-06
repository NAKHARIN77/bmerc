// Pure helpers for the footer social links, kept apart from the controller so they can be tested alone.

export const SOCIAL_NETWORKS = ['line', 'facebook', 'instagram', 'tiktok', 'youtube', 'x', 'whatsapp', 'telegram'] as const;
export type Network = (typeof SOCIAL_NETWORKS)[number];
export type SocialLinks = Partial<Record<Network, string>>;

const HTTPS = /^https:\/\/[^\s/$.?#][^\s]*$/i;

/** Turns what the owner typed into a full https link: a LINE ID (@…), a WhatsApp number or a Telegram @name also work. */
export function toLink(network: Network, raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (HTTPS.test(v)) return v;
  if (/^http:\/\//i.test(v)) return HTTPS.test(v.replace(/^http:/i, 'https:')) ? v.replace(/^http:/i, 'https:') : null;
  if (network === 'line' && /^@[\w.-]{2,40}$/.test(v)) return `https://line.me/R/ti/p/${encodeURIComponent(v)}`;
  if (network === 'whatsapp' && /^\+?[\d\s()-]{7,20}$/.test(v)) return `https://wa.me/${v.replace(/\D/g, '')}`;
  if (network === 'telegram' && /^@[A-Za-z0-9_]{4,32}$/.test(v)) return `https://t.me/${v.slice(1)}`;
  // A bare address such as facebook.com/bmerc gets https:// in front.
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(v)) return `https://${v}`;
  return null;
}

export const HINT: Record<Network, string> = {
  line: 'Enter a LINE link (https://line.me/…) or a LINE ID starting with @',
  facebook: 'Enter the page link, e.g. https://facebook.com/yourpage',
  instagram: 'Enter the profile link, e.g. https://instagram.com/yourname',
  tiktok: 'Enter the profile link, e.g. https://tiktok.com/@yourname',
  youtube: 'Enter the channel link, e.g. https://youtube.com/@yourchannel',
  x: 'Enter the profile link, e.g. https://x.com/yourname',
  whatsapp: 'Enter a phone number with the country code, or a https://wa.me/ link',
  telegram: 'Enter a https://t.me/ link or a username starting with @',
};

/** Stored links, keeping only known networks with a https link (whatever an older version may have saved). */
export function clean(json: unknown): SocialLinks {
  const out: SocialLinks = {};
  if (json && typeof json === 'object') {
    for (const n of SOCIAL_NETWORKS) {
      const v = (json as Record<string, unknown>)[n];
      if (typeof v === 'string' && HTTPS.test(v)) out[n] = v;
    }
  }
  return out;
}

