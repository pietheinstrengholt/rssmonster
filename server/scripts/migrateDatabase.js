import 'dotenv/config';
import { migrateDatabase } from '../config/migrateDatabase.js';

const args = process.argv.slice(2);
if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
  console.log('Usage: npm run db\nValidate and apply PostgreSQL migrations to an empty or known RSSMonster 3.0 database.');
} else if (args.length) {
  console.error('Unsupported migration arguments. Use npm run db -- --help.');
  process.exitCode = 1;
} else {
  try {
    const { default: config } = await import('../config/config.cjs');
    const { applied } = await migrateDatabase(config[process.env.NODE_ENV || 'development']);
    console.log(`PostgreSQL schema is current (${applied} migrations).`);
  } catch (error) {
    console.error(`Migration failed: ${error.message}`);
    process.exitCode = 1;
  }
}
