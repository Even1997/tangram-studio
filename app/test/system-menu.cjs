// Exercise the current desktop header in packaged UI tests.
module.exports=async function systemMenu(js,label){
  await js(`(async()=>{
    const label=${JSON.stringify(label)};
    const theme=label==='切换浅色主题'?'light':label==='切换深色主题'?'dark':null;
    if(theme&&document.documentElement.dataset.theme===theme)return;
    const item=()=>[...document.querySelectorAll('.studio-system-menu button')].find(b=>b.getClientRects().length&&b.textContent.trim()===label);
    const trigger=document.querySelector('[aria-label="系统菜单"]');
    if(!item())trigger.click();
    const deadline=Date.now()+3000;
    while(!item()&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,30));
    if(!item())throw Error('找不到系统菜单项 '+label);
    item().click();
    if(theme){
      while(document.documentElement.dataset.theme!==theme&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,30));
      if(document.documentElement.dataset.theme!==theme)throw Error('切换主题失败');
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
      const visible=()=>[...document.querySelectorAll('.studio-system-menu')].some(e=>e.checkVisibility({opacityProperty:true,visibilityProperty:true}));
      while(visible()&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,30));
      if(visible())throw Error('系统菜单未关闭');
    }
  })()`);
};
