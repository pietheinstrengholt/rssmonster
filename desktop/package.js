import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, Platform, archFromString } from 'electron-builder';
import configuration from './electron-builder.js';

const desktopDirectory = path.dirname(fileURLToPath(import.meta.url));

const packageApplication = async () => {
  const platformName = process.argv[2] || process.platform;
  const platform = { darwin: Platform.MAC, mac: Platform.MAC, win32: Platform.WINDOWS, win: Platform.WINDOWS, linux: Platform.LINUX }[platformName];
  if (!platform) throw new Error(`Unsupported build platform: ${platformName}`);
  const arch = process.argv[3] || process.arch;
  if (!['x64', 'arm64'].includes(arch)) throw new Error(`Unsupported build architecture: ${arch}`);
  // Explicitly disable certificate discovery even on machines with signing credentials installed.
  process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  const artifacts = await build({
    projectDir: desktopDirectory,
    targets: platform.createTarget(undefined, archFromString(arch)),
    config: configuration,
    publish: 'never'
  });
  console.log('Desktop artifacts:', artifacts.join('\n'));
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await packageApplication();
}
