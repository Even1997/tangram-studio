// Use the same workspace switcher with either a project or an empty profile.
module.exports = async function openWorkspace(js, title) {
  await js(`(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true,cancelable:true}));
    const deadline=Date.now()+5000, label=${JSON.stringify('前往 '+title)};
    while(Date.now()<deadline) {
      const item=[...document.querySelectorAll('.command-palette-item')].find(button=>button.textContent.includes(label));
      if(item){item.click();return;}
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error('找不到工作区 '+label);
  })()`);
};
