import { beforeEach, describe, expect, it } from 'vitest';
import bcrypt from 'bcryptjs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import db from '../../models/index.js';
import { resetDatabase } from '../helpers/resetDb.js';
import { createInitialAdministrator } from '../../services/auth/bootstrap.js';

const { User } = db;
beforeEach(resetDatabase);

describe('local administrator setup', () => {
  it('accepts a CLI password on standard input without printing credentials', async () => {
    const password = 'local-command-password';
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['scripts/setupAdministrator.js', 'cli-owner'], {
        cwd: fileURLToPath(new URL('../../', import.meta.url)), env: process.env
      });
      let output = '';
      child.stdout.on('data', chunk => { output += chunk; });
      child.stderr.on('data', chunk => { output += chunk; });
      child.on('error', reject);
      child.on('close', code => resolve({ code, output }));
      child.stdin.end(password);
    });
    expect(result.code).toBe(0);
    expect(result.output).toContain('Initial administrator created');
    const user = await User.findOne({ where: { username: 'cli-owner' } });
    expect(user.role).toBe('admin');
    expect(await bcrypt.compare(password, user.password)).toBe(true);
    expect(result.output).not.toContain(password);
    expect(result.output).not.toContain(user.password);
  });
  it('creates an administrator without promoting an existing public account', async () => {
    const publicUser = await User.create({ username: 'public-user', password: 'unused' });
    const admin = await createInitialAdministrator({ username: 'owner', password: 'owner-password' });
    expect(admin).toMatchObject({ role: 'admin', bootstrapAdminClaim: true });
    expect(await bcrypt.compare('owner-password', admin.password)).toBe(true);
    expect((await publicUser.reload()).role).toBe('user');
    await expect(createInitialAdministrator({ username: 'another-owner', password: 'password' }))
      .rejects.toThrow('already been created');
  });

  it('refuses to take over an existing username', async () => {
    const user = await User.create({ username: 'owner', password: 'unchanged' });
    await expect(createInitialAdministrator({ username: 'owner', password: 'password' })).rejects.toThrow();
    expect(await user.reload()).toMatchObject({ role: 'user', password: 'unchanged' });
  });

  it('allows only one concurrent administrator claim', async () => {
    const results = await Promise.allSettled(['owner-one', 'owner-two'].map(username =>
      createInitialAdministrator({ username, password: 'password' })
    ));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await User.count({ where: { role: 'admin' } })).toBe(1);
  });

  it.each([{ username: 'a', password: 'password' }, { username: 'owner', password: 'a' }])(
    'rejects invalid setup credentials', async credentials => {
      await expect(createInitialAdministrator(credentials)).rejects.toThrow('Provide a username');
      expect(await User.count()).toBe(0);
    }
  );
});
