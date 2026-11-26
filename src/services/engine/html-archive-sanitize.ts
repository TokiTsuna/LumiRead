import {
  freezeSanitizeConfig,
  SHARED_FORBID_ATTR,
  SHARED_FORBID_TAGS,
} from '@/utils/sanitizeConfig';

export const HTML_ARCHIVE_DOMPURIFY_CONFIG = freezeSanitizeConfig({
  USE_PROFILES: Object.freeze({ html: true }),
  ADD_ATTR: ['data-heading-level', 'data-heading-id'],
  ALLOW_DATA_ATTR: false,
  ALLOWED_URI_REGEXP: /^(?:#|(?:https?|mailto|tel):)/i,
  FORBID_TAGS: [
    ...SHARED_FORBID_TAGS,
    'style',
    'video',
    'audio',
    'source',
    'track',
    'input',
    'link',
    'meta',
  ],
  FORBID_ATTR: [...SHARED_FORBID_ATTR, 'style', 'srcset', 'poster', 'background', 'ping'],
  BLOCK_REMOTE_RESOURCES: true,
});
