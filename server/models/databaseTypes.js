import { DataTypes } from 'sequelize';

// PostgreSQL enforces unsigned ranges through column checks.
export const unsignedIntegerType = sequelize => {
  if (sequelize.getDialect() === 'postgres') return DataTypes.BIGINT;
  return sequelize.getDialect() === 'mysql' ? DataTypes.INTEGER.UNSIGNED : DataTypes.INTEGER;
};

// PostgreSQL uses signed bigint identities with a nonnegative check.
export const unsignedBigIntType = sequelize => sequelize.getDialect() !== 'mysql'
  ? DataTypes.BIGINT
  : DataTypes.BIGINT.UNSIGNED;

// Preserve the larger publisher fields in the MySQL test schema.
export const publisherTextType = sequelize => sequelize.getDialect() === 'mysql'
  ? DataTypes.TEXT('medium')
  : DataTypes.TEXT;
