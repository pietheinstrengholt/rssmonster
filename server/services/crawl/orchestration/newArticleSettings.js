import { QueryTypes } from 'sequelize';
import db from '../../../models/index.js';
import { isInferenceConfigured } from '../../inference/configuration.js';

// Read both settings at Article time, including when the user has no enabled sources.
// The local default and keyless endpoints are usable without decrypting credentials.
export const readNewArticleSettings = async userId => {
  const { sources, needsCredentialCheck } = await db.sequelize.query(`
    SELECT COALESCE(json_agg(source), '[]') AS sources,
    EXISTS (
      SELECT 1 FROM inference_settings
      WHERE id = 1 AND "baseUrl" <> '' AND "apiKeyEncrypted" <> ''
    ) AS "needsCredentialCheck"
    FROM (
      SELECT entity, domain FROM official_sources WHERE "userId" = $userId AND enabled
    ) source
  `, { bind: { userId }, type: QueryTypes.SELECT, plain: true });
  return { sources, inferenceConfigured: !needsCredentialCheck || await isInferenceConfigured() };
};
