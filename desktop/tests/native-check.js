// Keep native profile cleanup outside Electron: Chromium holds files until the host exits on Windows.
import electron from 'electron';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = await mkdtemp(path.join(tmpdir(), 'rssmonster-native-'));
try {
  const run = () => new Promise((resolve, reject) => {
    const child = spawn(electron, [fileURLToPath(new URL(process.argv[2] === 'tray' ? './helpers/tray-check.js' : './helpers/electron-check.js', import.meta.url))], {
      env: { ...process.env, RSSMONSTER_TEST_DIRECTORY: directory }, stdio: 'inherit'
    });
    child.once('error', reject);
    child.once('exit', code => resolve(code ?? 1));
  });
  process.exitCode = await run();
  if (!process.exitCode && process.argv[2] !== 'tray') process.exitCode = await run();
} finally {
  await rm(directory, { recursive: true, force: true, maxRetries: 3 });
}
