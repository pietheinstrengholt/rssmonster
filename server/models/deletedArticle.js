import { DataTypes } from 'sequelize';

// Only explicit user deletions retain the Feed-scoped identity, never the Article body.
export default sequelize => sequelize.define('deleted_articles', {
  id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
  userId: { type: DataTypes.INTEGER, allowNull: false },
  feedId: { type: DataTypes.INTEGER, allowNull: false },
  externalIdType: DataTypes.STRING(64),
  externalId: DataTypes.STRING(1024),
  normalizedUrlHash: DataTypes.STRING(64),
  urlHash: DataTypes.STRING(64),
  deletedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW }
}, { timestamps: false });
