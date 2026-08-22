/**
 * sanitizeConfig.ts - Shared sanitization configurations and regexes in utils layer.
 */

// URI whitelist: standard protocols + blob: protocol support without disabling URI validation
export const EPUB_ALLOWED_URI_REGEXP =
  /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|blob):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;
