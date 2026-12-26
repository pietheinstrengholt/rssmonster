import { expect, it } from 'vitest';
import db from '../../models/index.js';

it('maps image dimensions and Island identifiers to PostgreSQL bigint', () => {
  expect(db.Article.rawAttributes.imageWidth.type.toString()).toBe('BIGINT');
  expect(db.Article.rawAttributes.imageHeight.type.toString()).toBe('BIGINT');
  expect(db.Island.rawAttributes.id.type.toString()).toBe('BIGINT');
  expect(db.IslandTaxonomy.rawAttributes.id.type.toString()).toBe('BIGINT');
});
