import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPackage } from '@electron/asar';
import { verifyEntries, verifyPackagedRuntime } from '../verify-package.js';
import configuration from '../electron-builder.js';

test('desktop has no production dependencies and ships only native client files', async () => {
  const desktop = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(desktop.dependencies || {}, {});
  for (const file of configuration.files) await access(new URL('../' + file, import.meta.url));
  const entries = [...configuration.files, 'resources', 'package.json'].map(file => '/' + file);
  verifyEntries(entries);
  assert.throws(() => verifyEntries(entries.filter(file => file !== '/main.js')));
  assert.throws(() => verifyEntries([...entries, '/server/app.js']));
  assert.throws(() => verifyEntries([...entries, '/node_modules/example/index.js']));
});

test('Windows produces separate installer and portable artifacts', () => {
  assert.deepEqual(configuration.win.target, ['nsis', 'portable']);
  assert.match(configuration.nsis.artifactName, /-Setup-/);
  assert.match(configuration.portable.artifactName, /-Portable-/);
});

test('rejects backend and model files outside the archive', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'rssmonster-archive-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const app = join(directory, 'app');
  const resources = join(directory, 'resources');
  await mkdir(join(app, 'resources'), { recursive: true });
  await mkdir(resources);
  for (const file of configuration.files) await writeFile(join(app, file), '');
  await writeFile(join(app, 'package.json'), JSON.stringify({ main: 'main.js' }));
  await createPackage(app, join(resources, 'app.asar'));
  await verifyPackagedRuntime(resources);
  for (const extra of ['app.asar.unpacked', 'server', 'inference', 'node_modules', 'weights.onnx']) {
    await writeFile(join(resources, extra), '');
    await assert.rejects(verifyPackagedRuntime(resources), /Unexpected/);
    await rm(join(resources, extra));
  }
});

test('3.0 has separate installation, launcher and desktop package identities from 2.4', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.notEqual(manifest.name, 'rssmonster-desktop');
  assert.notEqual(configuration.appId, 'com.rssmonster.desktop');
  assert.notEqual(configuration.productName, 'RSSMonster');
  assert.equal(manifest.productName, configuration.productName);
  assert.notEqual(configuration.linux.executableName, 'rssmonster');
});
