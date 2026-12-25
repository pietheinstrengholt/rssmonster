import api from './client';
import { requestCounts } from '../services/countRequests.js';

export const fetchSmartFolders = () =>
  api.get('/smartfolders?withCounts=false');

export const fetchSmartFolderCounts = account =>
  requestCounts(account, 'folders', () => api.get('/smartfolders/counts', { params: { refreshedAt: Date.now() } }));

/**
 * Save smart folders
 */
export const saveSmartFolders = (smartFolders, revision) =>
  api.post('/smartfolders', { smartFolders, revision });

/**
 * Fetch smart folder insights
 */
export const fetchSmartFolderInsights = () =>
  api.get('/smartfolders/insights');
