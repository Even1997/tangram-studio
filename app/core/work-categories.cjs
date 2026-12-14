const workCategories = {canvas:'画布', layers:'图层', model3d:'3D 建模', ppt:'PPT', word:'Word', excel:'Excel', text:'文本'};

function categoryForFolder(relative = '') {
  const top = relative.split('/')[0].toLowerCase();
  return Object.keys(workCategories).find(type => workCategories[type].toLowerCase() === top);
}

module.exports = {workCategories, categoryForFolder};
