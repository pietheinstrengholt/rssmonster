import { desktopFiles, verifyPackagedRuntime } from './verify-package.js';

export default {
  appId: 'com.rssmonster.client',
  productName: 'RSSMonster Client',
  directories: { output: 'release', buildResources: 'resources' },
  npmRebuild: false,
  afterPack: context => verifyPackagedRuntime(context.packager.getResourcesDir(context.appOutDir)),
  files: [...desktopFiles],
  artifactName: 'RSSMonster-${version}-${arch}.${ext}',
  mac: {
    target: ['dir', 'dmg'],
    category: 'public.app-category.news',
    icon: '../client/public/img/icons/apple-touch-icon-1024x1024.png',
    identity: null,
    notarize: false
  },
  win: {
    target: ['nsis', 'portable'],
    icon: '../client/public/img/icons/apple-touch-icon-1024x1024.png',
    signExecutable: false
  },
  nsis: { artifactName: 'RSSMonster-Setup-${version}-${arch}.${ext}' },
  portable: { artifactName: 'RSSMonster-Portable-${version}-${arch}.${ext}' },
  linux: {
    target: ['AppImage', 'deb'],
    category: 'Network',
    icon: '../client/public/img/icons/android-chrome-512x512.png',
    executableName: 'rssmonster-client',
    maintainer: 'Piethein Strengholt'
  },
  publish: null
};
