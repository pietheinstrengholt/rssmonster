import { load } from 'cheerio';
import sanitizeHtml from 'sanitize-html';

// Lists the presentation classes emitted by RSSMonster's MCP article formatter.
const AGENT_OUTPUT_CLASSES = {
  a: ['article-link'],
  div: [
    'article-card',
    'article-body',
    'article-layout',
    'feedname',
    'article-content-wrapper',
    'article-full-content'
  ],
  h5: ['article-header'],
  span: ['article-published', 'break', 'article-source']
};

// Hardens links opened outside RSSMonster against access to the originating window.
function hardenAgentLink(tagName, attribs) {
  if (attribs.target !== '_blank') return { tagName, attribs };

  return {
    tagName,
    attribs: {
      ...attribs,
      rel: 'noopener noreferrer'
    }
  };
}

// Sanitizes agent-authored HTML before it is returned for client-side rendering.
function sanitizeAgentOutput(html, { streaming = false } = {}) {
  return sanitizeHtml(String(html || ''), {
    allowedTags: [
      'div',
      'p',
      'br',
      'hr',
      'blockquote',
      'pre',
      'code',
      'strong',
      'b',
      'em',
      'i',
      'u',
      's',
      'small',
      'span',
      'ul',
      'ol',
      'li',
      'dl',
      'dt',
      'dd',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'table',
      'thead',
      'tbody',
      'tfoot',
      'tr',
      'th',
      'td',
      'a'
    ],
    allowedAttributes: {
      a: streaming ? [] : ['class', 'href', 'target', 'rel'],
      div: ['class'],
      h5: ['class'],
      span: ['class'],
      th: ['colspan', 'rowspan'],
      td: ['colspan', 'rowspan']
    },
    allowedClasses: AGENT_OUTPUT_CLASSES,
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowProtocolRelative: false,
    transformTags: {
      a: hardenAgentLink
    }
  });
}

// Converts rendered assistant HTML into compact plain text for conversational history.
export function agentOutputToText(html) {
  return sanitizeHtml(String(html || '').replace(/<\/(?:li|p|div|h[1-6]|td)>|<br\s*\/?>/gi, ' '), {
    allowedTags: [],
    allowedAttributes: {}
  })
    .replace(/\s+/g, ' ')
    .trim();
}

export default sanitizeAgentOutput;

// The model sometimes mixes Markdown into HTML. Normalize the small presentation
// subset used in chat, then constrain links to the current tool results.
export function formatAgentAnswer(output, results) {
  const sources = results.flatMap(({ result }) => {
    const data = result?.data;
    return data?.articles ?? data?.feeds ?? data?.category?.feeds ?? data?.matches ?? [];
  }).filter(item => /^https?:\/\//i.test(item.url));
  const links = new Set(sources.map(item => item.url));
  const titles = new Map();
  for (const { title, url } of sources) {
    if (title) titles.set(title, titles.has(title) && titles.get(title) !== url ? null : url);
  }
  const markup = output
    .replace(/^\s*```(?:html)?\s*|\s*```\s*$/g, '')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s"<>]+?)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(?:^(?:[-*]|\d+\.)[ \t]+[^\n]+(?:\n|$))+/gm, block => {
      const tag = /^\d/.test(block) ? 'ol' : 'ul';
      const items = block.trim().split('\n').map(line => `<li>${line.replace(/^(?:[-*]|\d+\.)\s+/, '')}</li>`);
      return `<${tag}>${items.join('')}</${tag}>`;
    });
  const $ = load(sanitizeAgentOutput(markup), null, false);
  $('a').each((_, node) => {
    const anchor = $(node);
    const href = titles.get(anchor.text().trim()) ?? anchor.attr('href');
    if (!links.has(href)) anchor.replaceWith(anchor.contents());
    else anchor.attr('href', href).removeAttr('target');
  });
  $('li, strong, p').each((_, node) => {
    const item = $(node);
    if (item.closest('a').length || item.find('a').length) return;
    const href = titles.get(item.text().trim());
    if (href) item.wrapInner($('<a>').attr('href', href));
  });
  const urls = $('a[href]').map((_, node) => $(node).attr('href')).get();
  return { html: sanitizeAgentOutput($.html()), urls };
}
