function isFinderPackage(platform, name) {
  return platform === 'darwin' && /\.(app|appex|bundle|framework|plugin|prefpane|workflow|rtfd|pages|key|numbers|photoslibrary|xcodeproj)$/i.test(name);
}

function fileManagerLabel(platform, folder, name = '') {
  const manager = platform === 'darwin' ? ' Finder ' : platform === 'win32' ? '资源管理器' : '文件管理器';
  return '在' + manager + '中' + (folder && !isFinderPackage(platform, name) ? '打开' : '显示');
}

function folderName(fullPath, platform) {
  return fullPath?.split(platform === 'win32' ? /[\\/]/ : '/').filter(Boolean).at(-1);
}

function folderPickerOptions(platform, currentFolder, bind) {
  const options = {
    title: bind ? '关联当前工程的磁盘文件夹' : '打开文件夹',
    buttonLabel: bind ? '关联文件夹' : '打开',
    properties: ['openDirectory'],
  };
  if (currentFolder) options.defaultPath = currentFolder;
  if (platform === 'darwin') {
    options.properties.push('createDirectory');
    if (bind) options.message = '已有作品会同步保存到所选文件夹。';
  }
  return options;
}

module.exports = {fileManagerLabel, folderName, folderPickerOptions, isFinderPackage};
