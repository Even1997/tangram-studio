import {AssetTime} from './asset-time.jsx';
import React from 'react';
import {Collapse} from 'antd';
import {Button,Input,TextArea,Icon} from './components.jsx';
import {modeOf,retiredMode,inputsOf,nodeName,connectedFrames,connectedImages,resolveVideoMode} from '../core/workflow-nodes.cjs';
import {MediaPreview} from './media-preview.jsx';
import {GenerationChoice,ModelChoice,OfficialImageChoices,modelPatch} from './generation-choice.jsx';
import {CanvasContext} from './canvas-nodes.jsx';
import {nativeModels} from '../core/video-settings.cjs';
import {providerOf} from '../core/official-providers.cjs';
import {VideoOutputChoices} from './video-output-choices.jsx';
import './workflow-settings.css';

export function WorkflowSettings({node,document,compiled,patch,run,openScene,disabled,task,sharedModel,videoProtocol}){
  const {connection,openConnection}=React.useContext(CanvasContext);
  const d={...node.data,name:nodeName(node)},mode=modeOf(node),inputs=inputsOf(document.tugouCanvas,node);
  if(retiredMode(node))return <p className="muted">音频生成已移除，已有结果保留在工程中。</p>;
  const compact=['config','image','video','panorama'].includes(node.type),busy=disabled||['queued','running'].includes(task?.status);
  const inherited=!!compiled?.parameterSourceId,settings=inherited?compiled:d;
  const image=mode==='image'&&node.type!=='panorama',cliImage=image&&providerOf(settings.model)?.image;
  const field=(label,key,type='text')=><label className="inspector-field" key={key}><span>{label}</span><Input aria-label={label} type={type} value={(key==='name'?d:settings)[key]??''} disabled={busy||(inherited&&key!=='name')} onChange={e=>patch({[key]:type==='number'?Number(e.target.value):e.target.value})}/></label>;
  const choice=(label,key)=><div className="generation-field"><span>{label}</span><GenerationChoice kind={key} model={settings.model||sharedModel} mode={mode} aria-label={label} value={settings[key]} disabled={disabled||inherited||['queued','running'].includes(task?.status)} onChange={value=>patch({[key]:value})}/></div>;
  const move=(index,step)=>{const ids=inputs.map(e=>e.source);[ids[index],ids[index+step]]=[ids[index+step],ids[index]];patch({inputOrder:ids});};
  const frames=mode==='video'&&d.videoMode==='frames'?connectedFrames(document.tugouCanvas,document.assets,node):null;
  const outputs=(d.outputAssetIds||[d.outputAssetId]).map(id=>document.assets.find(a=>a.id===id)).filter(Boolean);
  const basics=<div className="inspector-generation-body">
    {mode==='video'||cliImage?<div className="inspector-field desk-controls"><span>模型</span>
      <ModelChoice kind={mode} models={mode==='video'?(connection?.videoModels?.length?connection.videoModels:nativeModels[videoProtocol]):undefined} settings={settings} shared={sharedModel} disabled={busy||inherited} onChange={patch} openConnection={openConnection}/>
    </div>:<div className="inspector-field"><span className="inspector-model-label">模型<small>{inherited?'继承上游':settings.model?'单独指定':'共享连接'}</small></span>
      <div className="inspector-model-options">
        <Input prefix={<Icon name="model"/>} aria-label="模型（留空使用共享连接）" value={settings.model||''} placeholder={sharedModel||'沿用共享模型'} disabled={busy||inherited} onChange={e=>patch(image?modelPatch(settings,mode,e.target.value):{model:e.target.value})}/>
        {image&&<ModelChoice kind={mode} shortcut settings={settings} shared={sharedModel} disabled={busy||inherited} onChange={patch} openConnection={openConnection}/>}
      </div>
    </div>}
    {inherited&&<p className="inspector-inherited">参数沿用上游生成台</p>}
    {mode==='video'&&<VideoOutputChoices videoMode={compiled?.videoMode||resolveVideoMode(d.videoMode,connectedImages(document.tugouCanvas,document.assets,node).length)} settings={settings} model={settings.model||sharedModel} protocol={videoProtocol} disabled={busy||inherited} onChange={patch}/>}
    {node.type==='panorama'?<label>全景请求尺寸<Input aria-label="全景请求尺寸" disabled value="2048 × 1024（2:1）"/></label>:cliImage?<OfficialImageChoices settings={settings} disabled={busy||inherited} onChange={patch}/>:image&&choice('生成尺寸','size')}
    {mode==='image'&&!cliImage&&<label className="inspector-count"><span>生成数量</span><Input aria-label="生成数量" type="number" min={1} max={15} step={1} suffix="张" value={settings.count??1} disabled={busy||inherited} onChange={e=>patch({count:Number(e.target.value)})}/></label>}
  </div>;
  return <div className="generation-inspector">
    {field('节点名称','name')}
    {node.type==='model3d'?<Button onClick={openScene} disabled={disabled}>打开 3D 建模</Button>:node.type==='director'?<><Button onClick={openScene}>打开 3D 导演台</Button><p className="muted">连接图片或全景作为场景背景。场景、角色与机位保存在工程中。</p></>:<>
      {(!compact||node.type==='panorama')&&<label>提示词<TextArea className="canvas-prompt-editor" aria-label="节点提示词" rows={4} value={d.prompt||''} disabled={busy} onChange={e=>patch({prompt:e.target.value})}/></label>}
      {compact?<details key={node.id} open className="inspector-generation-params"><summary><span><Icon name="settings"/>生成参数</span><Icon name="collapse"/></summary>{basics}</details>:basics}
      <Collapse className="inspector-disclosure" ghost size="small" items={[{key:'advanced',label:'更多参数',children:<div className="inspector-advanced">
        {mode==='image'&&!cliImage&&choice('质量','quality')}
        {field('负面提示词','negativePrompt')}{field('镜头要求','camera')}
        {node.type!=='config'&&<label className="inspector-checkbox"><input type="checkbox" disabled={busy} checked={!!d.excludeUpstreamText} onChange={e=>patch({excludeUpstreamText:e.target.checked})}/>不拼入上游文字</label>}
      </div>}]} />
      {task&&<div className="inspector-task-status" role="status"><strong>{{queued:'等待中',running:'生成中',completed:'已完成',failed:'失败',cancelled:'已取消',interrupted:'已中断'}[task.status]}{task.progress!==undefined?` ${task.progress}%`:''}</strong>{task.message&&<span>{task.message}</span>}</div>}
    </>}
    {inputs.length>0&&<Collapse className="inspector-disclosure" ghost size="small" defaultActiveKey={compact?[]:['inputs']} items={[{key:'inputs',label:`${frames?'输入内容':'输入顺序'} · ${inputs.length}`,children:inputs.map((e,i)=>{const n=document.tugouCanvas.nodes.find(n=>n.id===e.source);const frame=frames?.first?.nodeId===e.source?'首帧':frames?.last?.nodeId===e.source?'尾帧':null;if(frame)return <p key={e.id}>{frame} · {document.assets.find(a=>a.id===(n.data.assetId||n.data.outputAssetId))?.name}</p>;return <div key={e.id} style={{marginBottom:10}}><div style={{display:'flex',gap:4,alignItems:'center'}}><span style={{flex:1}}>{n?.data.name||n?.data.binding?.snapshot?.name||document.assets.find(a=>a.id===n?.data.assetId)?.name||n?.type}</span><Button iconOnly icon="up" aria-label={`输入 ${i+1} 上移`} disabled={busy||!i} onClick={()=>move(i,-1)}>↑</Button><Button iconOnly icon="down" aria-label={`输入 ${i+1} 下移`} disabled={busy||i===inputs.length-1} onClick={()=>move(i,1)}>↓</Button>{node.type!=='config'&&<Button iconOnly icon="prompts" title="在提示词中插入此输入" disabled={busy} onClick={()=>patch({prompt:(d.prompt||'')+` @[node:${e.source}]`})}>引用</Button>}</div><Input aria-label={`输入 ${i+1} 职责`} placeholder="参考职责" disabled={busy} value={d.inputRoles?.[e.source]||e.role||''} onChange={event=>patch({inputRoles:{...d.inputRoles,[e.source]:event.target.value}})}/></div>;})}]} />}
    {!compact&&d.resultText!==undefined&&<label>节点文本（可继续编辑）<TextArea aria-label="节点文本" value={d.resultText} onChange={e=>patch({resultText:e.target.value})}/></label>}
    {!compact&&outputs.length>0&&<><p className="muted">结果 · {outputs.length}</p>{outputs.map(asset=><div key={asset.id} style={{marginBottom:12}}><MediaPreview asset={asset} style={{width:'100%',maxHeight:160,objectFit:'contain'}}/><strong>{asset.name}</strong><AssetTime asset={asset}/>{outputs.length>1&&<Button aria-pressed={d.outputAssetId===asset.id} onClick={()=>patch({outputAssetId:asset.id})}>设为引用结果</Button>}{asset.kind==='text'&&<Button iconOnly icon="copy" onClick={()=>run(()=>window.tugou.copyText(d.resultText??asset.text))}>复制文本结果</Button>}</div>)}</>}
  </div>;
}
