import express from 'express';
import { streamOverviewEvents } from '../controllers/overviewEvents.js';
import managerController from '../controllers/manager.js';
import userMiddleware from "../middleware/users.js";

export const router = express.Router();

router.get('/overview-events', userMiddleware.isLoggedIn, streamOverviewEvents);
// POST /api/manager/overview
router.post('/overview', userMiddleware.isLoggedIn, managerController.getOverview);
// GET /api/manager/overview-lite
router.get('/overview-lite', userMiddleware.isLoggedIn, managerController.getOverviewLite);
// POST /api/manager/overview-counts
router.post('/overview-counts', userMiddleware.isLoggedIn, managerController.getOverviewCounts);
router.post('/updateorder', userMiddleware.isLoggedIn, managerController.categoryUpdateOrder);
router.post('/feedorder', userMiddleware.isLoggedIn, managerController.feedUpdateOrder);
router.post('/changecategory', userMiddleware.isLoggedIn, managerController.feedChangeCategory);

export default router;