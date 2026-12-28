import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

// Opt in on a Linux host with a user manager. Only the disposable service receives SIGKILL.
it.runIf(process.env.TEST_INFERENCE_SYSTEMD === '1')('restarts a killed inference process under systemd', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'inference-recovery-'));
  const unit = 'rssmonster-inference-test-' + randomUUID();
  try {
    copyFileSync(new URL('../package.json', import.meta.url), join(cwd, 'package.json'));
    mkdirSync(join(cwd, 'src'));
    writeFileSync(join(cwd, 'src/index.js'), `
      import { appendFileSync } from 'node:fs';
      appendFileSync('starts', process.pid + '\\n');
      setInterval(() => {}, 1000);
    `);
    execFileSync('npm', ['run', 'dev:supervised'], {
      cwd, env: { ...process.env, RSSMONSTER_INFERENCE_UNIT: unit }
    });
    const starts = () => readFileSync(join(cwd, 'starts'), 'utf8').trim().split('\n');
    await vi.waitFor(() => expect(starts()).toHaveLength(1));
    execFileSync('systemctl', ['--user', 'kill', '--signal=SIGKILL', unit]);
    await vi.waitFor(() => expect(starts()).toHaveLength(2), { timeout: 45000, interval: 250 });
    expect(starts()[1]).not.toBe(starts()[0]);
  } finally {
    try {
      execFileSync('systemctl', ['--user', 'stop', unit], { stdio: 'ignore' });
    } finally {
      rmSync(cwd, { force: true, recursive: true });
    }
  }
}, 55000);
