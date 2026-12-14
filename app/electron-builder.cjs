module.exports = {
  appId: 'app.tugou.studio',
  productName: '七巧·Tangram Studio',
  copyright: 'Copyright (c) 2026 Even',
  executableName: 'Tangram Studio',
  asar: true,
  extraResources: [{from:'studios/cut',to:'cut',filter:['cut-'+require('./core/cut-channel.json').offer.version+'.tar.gz']}],
  beforePack: async () => {
    for(const [name,digest] of Object.entries(require('./core/sculta-hashes.json'))){
      const file=require('node:path').join(__dirname,'runtime','sculta',name);
      if(await require('./core/runtime-files.cjs').hashFile(file)!==digest)throw Error('内置建模组件校验失败：'+name);
    }
    const {offer}=require('./core/cut-channel.json');
    const file=require('node:path').join(__dirname,'studios','cut','cut-'+offer.version+'.tar.gz');
    if(await require('./core/runtime-files.cjs').hashFile(file)!==offer.sha256) throw Error('内置剪辑包校验失败');
  },
  compression: 'maximum',
  electronLanguages: ['zh-CN', 'zh-TW', 'en-US', 'ja', 'ko'],
  publish: [{provider:'github',owner:'Even1997',repo:'tangram-studio',releaseType:'release'}],
  electronDist: process.platform === 'win32' && process.arch === 'x64' ? 'node_modules/electron/dist' : undefined,
  directories: { output: process.env.TUGOU_PACKAGE_DIR || 'release' },
  files: ['LICENSE', 'NOTICE', 'LICENSING.md', 'main.cjs', 'desktop-main.cjs', 'preload.cjs', 'core/**/*', 'runtime/**/*', 'scripts/extract-builtin-ttc.py', 'assets/brand/icon.png', 'assets/fonts/**/*', '!assets/fonts/**/*.{ttf,otf,ttc,woff,woff2}', {from:process.env.TUGOU_BUILD_DIR || 'dist',to:'dist',filter:['**/*']}, 'package.json'],
  asarUnpack: ['runtime/sculta/**/*', 'node_modules/sharp/**/*', 'node_modules/@img/**/*', 'runtime/font-*.py'],
  artifactName: 'tangram-studio-${version}-${os}-${arch}.${ext}',
  win: { icon: 'assets/brand/icon.ico', target: [{ target: 'nsis', arch: ['x64'] }] },
  nsis: { shortcutName: '七巧·Tangram Studio', oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, deleteAppDataOnUninstall: false, include:'scripts/installer-safety.nsh' },
  mac: { icon: 'assets/brand/icon.icns', category: 'public.app-category.graphics-design', minimumSystemVersion:'13.0', target: [{ target: 'dmg', arch: ['arm64', 'x64'] },{target:'zip',arch:['arm64','x64']}], hardenedRuntime: true },
};
