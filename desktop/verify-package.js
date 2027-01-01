import assert from 'node:assert/strict';
import path from 'node:path';
import { readdir } from 'node:fs/promises';

export const desktopFiles = [
  'main.js', 'connection.js', 'storage.js', 'settings.js', 'tray.js',
  'resources/tray.png', 'resources/connect.html', 'resources/connect.js'
];

export const verifyEntries = entries => {
  const files = entries.map(name => name.replaceAll(path.sep, '/').replace(/^\//, ''));
  assert.deepEqual(files.sort(), [...desktopFiles, 'resources', 'package.json'].sort());
};

export const verifyPackagedRuntime = async resourcesDirectory => {
  const { listPackage, extractFile } = await import('@electron/asar');
  const archive = path.join(resourcesDirectory, 'app.asar');
  verifyEntries(listPackage(archive));
  const manifest = JSON.parse(extractFile(archive, 'package.json').toString());
  assert.equal(manifest.main, 'main.js');
  assert.deepEqual(manifest.dependencies || {}, {});
  for (const name of await readdir(resourcesDirectory)) {
    if (['app.asar', 'apparmor-profile', 'elevate.exe'].includes(name)) continue;
    if (/\.(lproj|icns)$/.test(name)) continue;
    assert.fail(`Unexpected packaged resource: ${name}`);
  }
};
