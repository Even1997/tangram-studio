// Exercise the current desktop header in packaged UI tests.
module.exports=async function systemMenu(js,label){
  await js(`(async()=>{
    const label=${JSON.stringify(label)};
    const theme=label==='切换浅色主题'?'light':label==='切换深色主题'?'dark':null;
    if(theme&&document.documentElement.dataset.theme===theme)return;
    const visible=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.right>0&&r.left<innerWidth&&r.bottom>0&&r.top<innerHeight&&e.checkVisibility({opacityProperty:true,visibilityProperty:true});};
    const item=()=>[...document.querySelectorAll('.studio-system-menu button')].find(b=>visible(b)&&b.textContent.trim()===label);
    const trigger=document.querySelector('[aria-label="系统菜单"]');
    if(!item())trigger.click();
    const deadline=Date.now()+3000;
    while(!item()&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,30));
    if(!item())throw Error('找不到系统菜单项 '+label+'，当前菜单 '+[...document.querySelectorAll('.studio-system-menu button')].map(b=>b.textContent).join(' / '));
    item().click();
    if(theme){
      while(document.documentElement.dataset.theme!==theme&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,30));
      if(document.documentElement.dataset.theme!==theme)throw Error('切换主题失败');
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
      const isOpen=()=>document.querySelector('[aria-label="系统菜单"]').getAttribute('aria-expanded')==='true';
      const hiding=()=>isOpen()||[...document.querySelectorAll('.studio-system-menu')].some(visible);
      while(hiding()&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,30));
      if(hiding())throw Error('系统菜单未关闭');
      await new Promise(resolve=>setTimeout(resolve,250));
    }
  })()`);
};
