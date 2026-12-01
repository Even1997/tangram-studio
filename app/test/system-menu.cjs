// Exercise the real header menu. Its expanded state belongs to the trigger;
// Ant keeps the previous popup DOM during the exit animation.
module.exports=async function systemMenu(js,label){
  await js(`(async()=>{
    const label=${JSON.stringify(label)};
    const theme=label==='切换浅色主题'?'light':label==='切换深色主题'?'dark':null;
    const trigger=()=>document.querySelector('[aria-label="系统菜单"]');
    const isOpen=()=>trigger()?.getAttribute('aria-expanded')==='true';
    const panel=()=>document.querySelector('.ant-popover:not(.ant-popover-hidden) .studio-system-menu');
    const until=async(predicate,message)=>{
      const end=Date.now()+6000;
      while(!predicate()){
        if(Date.now()>=end)throw Error(message+' ('+document.documentElement.dataset.theme+', expanded='+isOpen()+', '+(panel()?.textContent||'')+')');
        await new Promise(resolve=>setTimeout(resolve,40));
      }
    };
    const close=async()=>{
      if(isOpen())trigger().click();
      await until(()=>!isOpen()&&!panel(),'系统菜单未关闭');
    };
    if(theme&&document.documentElement.dataset.theme===theme){await close();return;}
    if(!isOpen())trigger().click();
    const item=()=>isOpen()&&[...(panel()?.querySelectorAll('button')||[])].find(b=>!b.disabled&&b.textContent.trim()===label);
    await until(item,'找不到系统菜单项 '+label);
    item().click();
    if(theme){
      await until(()=>document.documentElement.dataset.theme===theme,'切换主题失败');
      await close();
    }
  })()`);
};
