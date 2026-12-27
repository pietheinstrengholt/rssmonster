import { normalizeSrcset } from './srcset.js';

const URL_ATTRIBUTES = new Map([
  ['a', ['href']], ['area', ['href']], ['img', ['src', 'longdesc', 'srcset']],
  ['source', ['src', 'srcset']], ['video', ['src', 'poster']], ['audio', ['src']],
  ['track', ['src']], ['blockquote', ['cite']], ['q', ['cite']], ['del', ['cite']], ['ins', ['cite']]
]);
const URL_ELEMENTS = [...URL_ATTRIBUTES.keys()].join(',');

// This function validates the article URL for use as a resolution base.
function validBaseUrl(baseUrl) {
  try {
    // Derives the parsed required while performing valid base url.
    const parsed = new URL(String(baseUrl || '').trim());
    // Selects the result based on whether value contains parsed protocol.
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed : null;
  } catch {
    return null;
  }
}

// This function resolves one embedded URL according to its attribute category.
function resolveUrl(value, baseUrl, { link = false, preserveFragment = false } = {}) {
  // Normalizes the trimmed before resolving url.
  const trimmed = String(value || '').trim();
  // Returns no result when trimmed is unavailable.
  if (!trimmed) return null;

  // Returns early when starts with succeeds.
  if (trimmed.startsWith('#')) {
    // Selects the result based on whether preserve fragment is available.
    return preserveFragment ? trimmed : null;
  }

  try {
    // Selects the resolved based on whether base url is available.
    const resolved = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    // Selects the allowed protocols based on whether link is available.
    const allowedProtocols = link
      ? ['http:', 'https:', 'mailto:', 'tel:']
      : ['http:', 'https:'];
    // Selects the result based on whether allowed protocols contains resolved protocol.
    return allowedProtocols.includes(resolved.protocol) ? resolved.href : null;
  } catch {
    return null;
  }
}

// This function resolves embedded HTML URLs against the article URL.
function normalizeHtmlUrls($, baseUrl) {
  // Derives the base through valid base url while normalizing html url.
  const base = validBaseUrl(baseUrl);

  $(URL_ELEMENTS).each((_, el) => {
    const attributes = URL_ATTRIBUTES.get(el.name.toLowerCase());
    const node = $(el);
    for (const attribute of attributes) {
      if (!Object.hasOwn(el.attribs, attribute)) continue;
      const value = node.attr(attribute);
      const normalized = attribute === 'srcset'
        ? normalizeSrcset(value, base)
        : resolveUrl(value, base, { link: attribute === 'href', preserveFragment: el.name === 'a' });
      if (normalized) node.attr(attribute, normalized);
      else node.removeAttr(attribute);
    }
  });
}

export default normalizeHtmlUrls;
