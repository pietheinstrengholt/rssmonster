import { DataTypes } from 'sequelize';

// PostgreSQL maintains this row independently of the account lock used by cleanup.
export default sequelize => sequelize.define('overview_revisions', {
  userId: { type: DataTypes.INTEGER, primaryKey: true },
  revision: { type: DataTypes.UUID, allowNull: false }
}, { timestamps: false });
