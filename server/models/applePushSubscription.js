import { DataTypes } from 'sequelize';

export default sequelize => sequelize.define('apple_push_subscriptions', {
  token: { type: DataTypes.STRING(512), primaryKey: true },
  userId: { type: DataTypes.INTEGER, allowNull: false },
  installation: { type: DataTypes.UUID, allowNull: false },
  sandbox: { type: DataTypes.BOOLEAN, allowNull: false },
  alerts: { type: DataTypes.BOOLEAN, allowNull: false },
  badge: { type: DataTypes.BOOLEAN, allowNull: false },
  expiresAt: { type: DataTypes.DATE, allowNull: false }
});
