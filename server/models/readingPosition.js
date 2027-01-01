import { DataTypes } from 'sequelize';

export default sequelize => sequelize.define('reading_positions', {
  articleId: { type: DataTypes.INTEGER, primaryKey: true },
  userId: { type: DataTypes.INTEGER, allowNull: false },
  progress: { type: DataTypes.INTEGER, allowNull: false },
  changedAt: { type: DataTypes.DATE, allowNull: false }
}, { timestamps: false });
