// Local simulator fixture. Only the test Article can be updated.
import { createServer } from 'node:http';

const accountKey = '1c586eef-03f4-4a3e-ab89-38ec1412351f';
const state = { id: 3, status: 'unread', savedInd: 0 };
const feed = { feedName: 'Observatory', favicon: null };
const moon = { id: 1, feed, publishedAt: '2026-02-02T18:24:00.000Z', title: 'Moonrise', contentText: 'A new moon.', status: 'unread', savedInd: 0 };
const aurora = () => ({ ...state, feed, title: 'Aurora', descriptionHtml: '<strong>Northern lights.</strong>',
  descriptionText: 'Northern lights.', url: 'https://example.org' });

createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');
  const reply = (data, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  let body = '';
  for await (const chunk of req) body += chunk;
  const data = body ? JSON.parse(body) : {};
  if (req.method === 'POST' && pathname === '/api/auth/login') {
    if (data.username === 'reader' && data.password === 'fixture' && data.rememberMe) {
      return reply({ token: 'test-session', user: { accountKey } });
    }
    return reply({}, 401);
  }
  if (req.headers.authorization !== 'Bearer test-session') return reply({}, 401);
  if (req.method === 'POST' && pathname === '/api/manager/overview' && data.grouping === 'none') {
    const unreadCount = state.status === 'unread' ? 2 : 1;
    return reply({ unreadCount, savedCount: 1 + state.savedInd, categories: [{ id: 2, name: 'Science', unreadCount, feeds: [
      { id: 5, categoryId: 2, feedName: 'Observatory', unreadCount }
    ] }] });
  }
  if (req.method === 'POST' && pathname === '/api/articles/sync-actions' && data.accountKey === accountKey) {
    const { actionId, articleId, kind, value } = data.actions[0];
    if (articleId !== state.id) return reply({}, 400);
    if (kind === 'set-status' && ['read', 'unread'].includes(value)) state.status = value;
    else if (kind === 'set-saved' && typeof value === 'boolean') state.savedInd = Number(value);
    else return reply({}, 400);
    return reply({ results: [{ actionId, outcome: 'applied' }], articles: [{ ...state, feedId: 5, feed: { id: 5, categoryId: 2 } }] });
  }
  if (req.method === 'POST' && pathname === '/api/articles/details') {
    return reply([moon, aurora()].filter(article => String(article.id) === data.articleIds));
  }
  if (req.method === 'GET' && pathname === '/api/articles' && searchParams.get('categoryId') === '%'
    && searchParams.get('feedId') === '%' && searchParams.get('persistSettings') === 'false'
    && searchParams.get('pagination') === 'cursor') {
    const status = searchParams.get('status');
    const all = [moon, aurora(), { id: 9, title: 'Moon atlas', status: 'read', savedInd: 1,
      feed: { feedName: 'Archive' } }];
    const articles = all.filter(row => status === '%' || status === row.status
      || (status === 'saved' && row.savedInd === 1));
    return reply({ page: { articles, hasMore: false, nextCursor: null } });
  }
  if (req.method === 'GET' && pathname === '/api/articles' && searchParams.get('categoryId') === '2'
    && searchParams.get('feedId') === '5' && searchParams.get('persistSettings') === 'false'
    && searchParams.get('status') === '%' && searchParams.get('pagination') === 'cursor') {
    const cursor = searchParams.get('cursor');
    if (!cursor) return reply({ page: {
      articles: [moon],
      hasMore: true, nextCursor: 'page-two'
    } });
    if (cursor === 'page-two') return reply({ page: {
      articles: [aurora()],
      hasMore: false, nextCursor: null
    } });
  }
  reply({}, 400);
}).listen(18761, '127.0.0.1');
