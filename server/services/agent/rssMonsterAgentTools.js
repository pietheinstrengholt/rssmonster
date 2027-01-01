import { z } from 'zod';

import { registerRssMonsterTools } from '../../controllers/mcp.js';

// Narrower article lookups remain available to external MCP clients.
const chatTools = new Set([
  'categories', 'category_details', 'feeds', 'search_feed_by_name', 'search_articles',
  'get_article_content', 'popular_tags', 'search_tag_by_keyword', 'tags_opened_original_articles',
  'current_time', 'crawl'
]);

// The same handlers back MCP and inference callbacks; the server owns user scope.
export const createRssMonsterToolRegistry = userId => {
  const handlers = new Map();
  const definitions = [];
  const registrar = {
    tool(name, description, schemaOrHandler, possibleHandler) {
      const hasSchema = typeof schemaOrHandler !== 'function';
      const handler = hasSchema ? possibleHandler : schemaOrHandler;
      const fields = name === 'crawl'
        ? { scope: z.enum(['all', 'subset']).describe('Use subset for any named feed, category or restricted refresh.') }
        : hasSchema ? schemaOrHandler : {};
      const schema = z.object(fields).strict();
      // Only the reader can initiate a crawl from chat, via the authenticated crawl endpoint.
      if (name === 'crawl') description = 'Only for explicit refresh requests. All active feeds require confirmation. A subset cannot be refreshed. This tool never starts a refresh.';
      definitions.push({ name, description, parameters: z.toJSONSchema(schema, { target: 'draft-7', io: 'input' }) });
      handlers.set(name, async input => {
        const parsed = schema.parse(input);
        if (name === 'crawl') return { ok: true, data: { requiresConfirmation: parsed.scope === 'all' } };
        const result = hasSchema ? await handler(parsed) : await handler();
        return result?.structuredContent ?? result;
      });
    }
  };

  registerRssMonsterTools(registrar, userId);
  return { definitions, handlers, chatDefinitions: definitions.filter(tool => chatTools.has(tool.name)) };
};
