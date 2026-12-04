/**
 * The only mailboxes fygs.dev announces to the public and to its users.
 *
 * Fixed values, no environment variable: client components print them too, and server and browser must agree.
 * Each one is a Cloudflare Email Routing rule that forwards to the owner's inbox (zone fygs.dev); any other
 * address at the domain is dropped by the catch-all, so never write a new one in a template, a page or a
 * document without creating its rule first. `noreply@` and `dmarc@` are not here on purpose: the first only
 * sends, the second only receives DMARC reports.
 */
const DOMAIN = "fygs.dev";

export const CONTACT_ADDRESSES = {
  /** General questions, the contact form. */
  contact: `contact@${DOMAIN}`,
  /** Help with an account, a course or a subscription. */
  support: `support@${DOMAIN}`,
  /** Vulnerability reports and "this was not me" account alerts. */
  security: `security@${DOMAIN}`,
  /** Invoices, payments, refunds. */
  billing: `billing@${DOMAIN}`,
} as const;
