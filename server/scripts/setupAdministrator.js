import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
if (args.length !== 1 || !args[0] || process.stdin.isTTY) {
  console.error('Usage: pipe the password on standard input to npm run setup:admin -- <new-username>');
  process.exitCode = 1;
} else {
  let db;
  try {
    db = (await import('../models/index.js')).default;
    db.sequelize.options.logging = false;
    const { createInitialAdministrator } = await import('../services/auth/bootstrap.js');
    await createInitialAdministrator({ username: args[0], password: readFileSync(0, 'utf8') });
    console.log('Initial administrator created. Sign in with the supplied credentials.');
  } catch {
    console.error('Administrator setup failed. Check the credentials and database configuration; the username must be new and no administrator may already exist.');
    process.exitCode = 1;
  } finally {
    if (db) await db.sequelize.close();
  }
}
