import 'dotenv/config';
import { databaseStatus } from '../config/migrateDatabase.js';

const args = process.argv.slice(2);
if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
  console.log('Usage: npm run db:status -- [--json]\nCheck PostgreSQL migration history and schema without writing.');
} else if (args.length && !(args.length === 1 && args[0] === '--json')) {
  console.error('Unsupported status arguments. Use npm run db:status -- --help.');
  process.exitCode = 1;
} else {
  try {
    const { default: config } = await import('../config/config.cjs');
    const status = await databaseStatus(config[process.env.NODE_ENV || 'development']);
    console.log(args[0] === '--json' ? JSON.stringify(status) :
      `PostgreSQL migrations: ${status.applied} applied, ${status.pending} pending.`);
  } catch (error) {
    console.error(`Database status unavailable: ${error.message}`);
    process.exitCode = 1;
  }
}
