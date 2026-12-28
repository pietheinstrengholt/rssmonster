// Provides small Sequelize expression helpers shared by server utilities.
// These wrappers keep common SQL snippets consistent across search code.
import { Op, fn, col, where } from 'sequelize';

// Let PostgreSQL lowercase both sides because JavaScript can fold İ differently.
export const ciLike = (column, value) => (
  where(fn('LOWER', col(column)), { [Op.like]: fn('LOWER', `%${value}%`) })
);
