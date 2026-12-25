import { articleStateActions } from '../services/articleStateActions.js';
import api from './client';

/**
 * Create a new category
 */
export const createCategory = (name, iconName, clusteringBehavior = null) =>
  api.post('/categories', { name, iconName, clusteringBehavior });

/**
 * Update a category
 */
export const updateCategory = (categoryId, name, iconName, clusteringBehavior, pinned) =>
  api.put(`/categories/${categoryId}`, {
    name, iconName, clusteringBehavior,
    ...(pinned === undefined ? {} : { pinned })
  });

/**
 * Delete a category
 */
export const deleteCategory = (categoryId) =>
  articleStateActions.changeMembership(() => api.delete(`/categories/${categoryId}`));
