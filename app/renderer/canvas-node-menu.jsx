import React, { useEffect, useRef, useState } from 'react';
import { Dropdown } from 'antd';
import {groups,icons as toolIcons} from '../core/canvas-tools.cjs';
import { Button, Icon, Input } from './components.jsx';

const entries = [
  ['emptyImage', '图片节点', 'assets', '图像 image picture'],
  ['text', '文字提示词', 'text', '文本 prompt text'],
  ['config','图片生成台','generate','生成 生图 image generator'],
  ['model3d','3D 建模','layers','三维 模型 立体 参数 建模 3D model sculta'],
  ['emptyVideo','视频节点','video','视频 video clip'],
  ['video','视频生成台','video','视频生成 video generator'],
  ['emptyAudio','音频节点','audio','导入音频 上传音频 录音 音乐 audio mp3 wav m4a flac ogg weba'],
  ...groups.flatMap(([group,tools])=>Object.entries(tools).map(([id,name])=>[id,name,toolIcons[id]||'tools',id,group])),
];
const groupIcons={'智能工具':'generate','基础处理':'adjust','素材处理':'layers','动图':'assets'};

export function CanvasNodeMenu({ position, close, choose, disabled, canChoose, actions }) {
  const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[activeKey,setActiveKey]=useState();
  const [expanded,setExpanded]=useState('');
  const input=useRef(null),panel=useRef(null),trigger=useRef(null),previousFocus=useRef(null),visible=!!position||open;
  const term=query.trim().toLowerCase();
  const filtered=entries.filter(([key,label,,aliases,group=''])=>(!canChoose||canChoose(key))&&`${label} ${aliases} ${group}`.toLowerCase().includes(term));
  const dismiss=restore=>{setOpen(false);close();if(restore)requestAnimationFrame(()=>{if(!position)trigger.current?.focus();else if(previousFocus.current?.isConnected)previousFocus.current.focus();});};
  const pick=key=>{setOpen(false);choose(key,position?.point);requestAnimationFrame(()=>document.querySelector('.canvas-workspace')?.focus());};
  useEffect(()=>{
    if(!visible)return;
    previousFocus.current=document.activeElement;
    setQuery('');setActiveKey(undefined);setExpanded('');
    const frame=requestAnimationFrame(()=>input.current?.focus());
    return ()=>cancelAnimationFrame(frame);
  },[visible]);
  useEffect(()=>{
    if(!position)return;
    const outside=event=>{if(!event.target.closest('.canvas-node-dropdown'))close();};
    document.addEventListener('pointerdown',outside,true);
    return ()=>document.removeEventListener('pointerdown',outside,true);
  },[position,close]);
  const option=([key,label,icon,aliases,group])=>({key,label,icon:<Icon name={icon}/>,className:group&&!term?'node-tool-option':undefined,onFocus:()=>setActiveKey(key)});
  const items=filtered.filter(entry=>term||!entry[4]).map(option);
  if(!term){
    const categories=groups.filter(([group])=>filtered.some(entry=>entry[4]===group));
    if(items.length && categories.length)items.push({type:'divider'});
    for(const [group] of categories){
      const isOpen=expanded===group;
      items.push({key:group,label:group,icon:<Icon name={groupIcons[group]}/>,extra:<Icon name={isOpen?'collapse':'expand'}/>,
        'aria-expanded':isOpen,onFocus:()=>setActiveKey(group)});
      if(isOpen)items.push(...filtered.filter(entry=>entry[4]===group).map(option));
    }
  }
  return <Dropdown
    classNames={{root:'canvas-node-dropdown'}}
    disabled={disabled}
    trigger={position ? [] : ['click']}
    open={visible&&!disabled}
    destroyOnHidden
    onOpenChange={(next,info)=>{if(info.source==='menu')return;setOpen(next);if(!next)close();}}
    popupRender={menu=><div ref={panel} className="canvas-node-picker" onKeyDown={event=>{
      event.stopPropagation();
      if(event.key==='Escape'&&!event.nativeEvent.isComposing){event.preventDefault();dismiss(true);}
    }}>
      <Input ref={input} aria-label="搜索节点类型" prefix={<Icon name="search"/>} allowClear value={query} placeholder={canChoose?'搜索可连接节点…':'搜索节点…'} onChange={e=>{setQuery(e.target.value);setActiveKey(undefined);}} onKeyDown={event=>{
        if(event.nativeEvent.isComposing||event.keyCode===229)return;
        if(event.key==='ArrowDown'||event.key==='ArrowUp'){
          event.preventDefault();event.stopPropagation();
          const options=panel.current.querySelectorAll('[role=menuitem]');
          const next=options[event.key==='ArrowDown'?0:options.length-1];next?.focus();next?.scrollIntoView({block:'nearest'});
        }else if(event.key==='Enter'&&filtered.length){event.preventDefault();event.stopPropagation();pick(filtered[0][0]);}
      }}/>
      {filtered.length?menu:<p className="node-search-empty" role="status">没有匹配的节点，试试“图片”或“生成”</p>}
      {actions&&!term&&<div className="node-picker-actions">{actions.map(action=>
        <Button key={action.key} icon={action.icon} disabled={action.disabled} onClick={()=>{dismiss(false);action.onClick();}}>{action.label}</Button>
      )}</div>}
    </div>}
    menu={{ items, activeKey, style:{maxHeight:'min(420px, 55vh)',overflowY:'auto'}, onClick: ({key}) => {
      if(groups.some(([group])=>group===key))setExpanded(current=>current===key?'':key);
      else pick(key);
    } }}
  >
    {position
      ? <span style={{position:'fixed',left:position.x,top:position.y,width:1,height:1,pointerEvents:'none'}}/>
      : <Button ref={trigger} iconOnly icon="add" disabled={disabled}>添加节点</Button>}
  </Dropdown>;
}
