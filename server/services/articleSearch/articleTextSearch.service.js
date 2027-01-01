// Builds Sequelize text-search predicates for article title and visible-text content fields.
// It centralizes how quoted phrases, title filters, and free-text terms combine with AND/OR logic.
import { Op } from 'sequelize';
import { ciLike } from '../../utils/sequelize.utils.js';

// Appends a condition to a Sequelize Op.and array, creating the array when needed.
const appendAndCondition = (whereClause, condition) => {
  whereClause[Op.and] ??= [];
  whereClause[Op.and].push(condition);
};

// Adds a grouped OR predicate as one AND condition.
const appendOrGroup = (whereClause, conditions) => {
  appendAndCondition(whereClause, { [Op.or]: conditions });
};

// Adapts a plain keyword/phrase input to the shared normalized-text search contract.
export const buildArticleKeywordWhereClause = ({
  search
}) => {
  const normalized = String(search || '').trim();
  const quotedMatch = normalized.match(/^"([\s\S]+)"$/);
  const quotedPhrase = quotedMatch?.[1]?.trim() || null;
  const remainingTokens = quotedPhrase
    ? []
    : normalized.split(/\s+/).filter(Boolean);

  return buildTextSearchWhereClause({
    titleFilter: null,
    quotedPhrase,
    remainingTokens
  });
};

// Builds the text portion of an article search WHERE clause.
export const buildTextSearchWhereClause = ({
  titleFilter,
  quotedPhrase,
  remainingTokens
}) => {
  // Builds the text where clause assembled while building text search where clause.
  const textWhereClause = {};

  // Handles the case where title filter is available.
  if (titleFilter) {
    appendAndCondition(textWhereClause, ciLike('title', titleFilter));

    // Handles the case where quoted phrase is available.
    if (quotedPhrase) {
      appendAndCondition(textWhereClause, ciLike('contentText', quotedPhrase));
    }
    if (remainingTokens.length > 0) {
      // Title-filter body terms retain their existing OR semantics.
      appendOrGroup(textWhereClause, remainingTokens.map(token => ciLike('contentText', token)));
    }
  } else {
    const terms = quotedPhrase ? [quotedPhrase, ...remainingTokens] : remainingTokens;
    // Deterministic predicates preserve the public requirement that every term must occur.
    for (const token of terms) {
      appendOrGroup(textWhereClause, [
        ciLike('title', token),
        ciLike('contentText', token)
      ]);
    }
  }

  return textWhereClause;
};
