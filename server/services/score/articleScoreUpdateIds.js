// Sequelize binds scalar IDs but embeds IN lists in the prepared statement text.
// Keep empty lists restrictive and update equal scores together.
export const articleScoreUpdateIds = ids => ids.length === 1 ? ids[0] : ids;
