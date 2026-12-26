const name = 'articles_user_feed_identity_crawl_idx';

export async function up(queryInterface) {
  // A full utf8mb4 externalId can exceed InnoDB's key limit. The lookup
  // still compares the complete value for candidates sharing this prefix.
  const externalId = queryInterface.sequelize.getDialect() === 'mysql'
    ? { name: 'externalId', length: 255 } : 'externalId';
  await queryInterface.addIndex('articles', ['userId', 'feedId', 'externalIdType', externalId], { name });
}

export async function down(queryInterface) {
  await queryInterface.removeIndex('articles', name);
}
