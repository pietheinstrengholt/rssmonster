import express from 'express';
import { offlineManifest, readingPosition } from '../controllers/offline.js';
import articleController from '../controllers/article.js';
import userMiddleware from "../middleware/users.js";

export const router = express.Router();

// GET /api/articles
router.get('/', userMiddleware.isLoggedIn, articleController.getArticles);
router.get('/briefing', userMiddleware.isLoggedIn, articleController.getDailyBriefing);
router.get('/duplicates/:articleId', userMiddleware.isLoggedIn, articleController.getDuplicateArticles);
router.get('/:articleId/recommendations', userMiddleware.isLoggedIn, articleController.getArticleRecommendations);
router.get('/:articleId/developing-story', userMiddleware.isLoggedIn, articleController.getDevelopingStoryArticles);
router.get('/:articleId/story-sources', userMiddleware.isLoggedIn, articleController.getStorySourceArticles);
router.get('/:articleId', userMiddleware.isLoggedIn, articleController.getArticle);
router.post('/:articleId/tags', userMiddleware.isLoggedIn, articleController.articleAddTags);
router.delete('/:articleId/tags/:tagId', userMiddleware.isLoggedIn, articleController.articleRemoveTag);
router.post('/markasread/preview', userMiddleware.isLoggedIn, articleController.previewMarkAsRead);
router.post('/markasread', userMiddleware.isLoggedIn, articleController.markAsRead);
router.post('/offline', userMiddleware.isLoggedIn, userMiddleware.requireAccountKey, offlineManifest);
router.post('/position', userMiddleware.isLoggedIn, userMiddleware.requireAccountKey, readingPosition);
router.post('/sync-actions', userMiddleware.isLoggedIn, userMiddleware.requireAccountKey, articleController.syncActions);
router.post('/mark-opened-original', userMiddleware.isLoggedIn, articleController.markOpenedOriginal);
router.post('/mark-opened-original/:articleId', userMiddleware.isLoggedIn, articleController.markOpenedOriginal);
router.post('/marknotinterested/:articleId', userMiddleware.isLoggedIn, articleController.markNotInterested);
router.delete('/:articleId', userMiddleware.isLoggedIn, articleController.deleteArticle);
router.post('/markmorelikethis/:articleId', userMiddleware.isLoggedIn, articleController.markMoreLikeThis);
router.post('/details', userMiddleware.isLoggedIn, articleController.articleDetails);
router.post('/observations', userMiddleware.isLoggedIn, articleController.observations);
router.post('/markasseen/:articleId', userMiddleware.isLoggedIn, articleController.articleMarkAsSeen);
router.post('/marktounread/:articleId', userMiddleware.isLoggedIn, articleController.articleMarkToUnread);
router.post('/mark-saved', userMiddleware.isLoggedIn, articleController.articleMarkAsSaved);
router.post('/mark-saved/:articleId', userMiddleware.isLoggedIn, articleController.articleMarkAsSaved);
router.post('/markallasread', userMiddleware.isLoggedIn, articleController.articleMarkAllAsRead);

export default router;
