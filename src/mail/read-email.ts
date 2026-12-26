import PostalMime from 'postal-mime';
import type { InboundEmail } from '../api/payment-email.js';

/**
 * True when Amazon SES, which received the message, says DMARC passed for the sender's domain.
 * SES adds its Authentication-Results header above anything the sender wrote, so only the first one
 * counts. Quoted text and comments are dropped first because the sender controls parts of them.
 */
export function senderVerified(authResults: string | undefined, fromAddress: string): boolean {
  const domain = fromAddress.split('@')[1]?.toLowerCase();
  if (!authResults || !domain) return false;
  const [server, ...checks] = authResults.replace(/"(\\.|[^"\\])*"/g, '""').replace(/\([^()]*\)/g, '').split(';');
  if (server?.trim().toLowerCase() !== 'amazonses.com') return false;
  return checks.some((c) => {
    const m = c.trim().match(/^dmarc=pass\s+header\.from=([a-z0-9.-]+)$/i);
    const passed = m?.[1]?.toLowerCase();
    return !!passed && (domain === passed || domain.endsWith(`.${passed}`));
  });
}

export async function readEmail(raw: Uint8Array | string): Promise<InboundEmail> {
  const mail = await PostalMime.parse(raw);
  const from = mail.from?.address ?? '';
  const header = (name: string) => mail.headers.find((h) => h.key === name)?.value;
  return {
    from,
    subject: mail.subject ?? '',
    text: mail.text ?? '',
    ...(mail.html ? { html: mail.html } : {}),
    verified: senderVerified(header('authentication-results'), from) && header('x-ses-virus-verdict') !== 'FAIL',
  };
}
