import {AssetTime} from './asset-time.jsx';
import {Select} from './select.jsx';
import {useUiView} from './ui-view.js';
import {usePreferences} from './preferences.jsx';
import { commandFor,bindings,formatBinding,shortcutBlocked } from "../core/shortcuts.cjs";
import {
  Button,
  Input,
  TextArea,
  Icon,
  SearchField,
  EmptyState,
  useTheme,
  ToolPopover,
  FormDialog,
} from "./components.jsx";
import React, {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  ReactFlow,
  Background,
  MiniMap,
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  applyNodeChanges,
  applyEdgeChanges,
  ReactFlowProvider,
  useReactFlow,
  useStoreApi,
  useViewport,
  useKeyPress,
  ConnectionLineType,
  getNodesBounds,
  getViewportForBounds,
} from "@xyflow/react";
import {
  emptyCanvas,
  createNode,
  canConnect,
  compileNode,
  nodeStatus,
  refreshNode,
} from "../core/prompts.cjs";
import { CanvasNodeMenu } from './canvas-node-menu.jsx';
import {ContextMenu,useContextMenu,menuAction as item,menuDivider as divider} from './context-menu.jsx';
import {types as workflowTypes,nodeName,nodeWidth,compileWorkflow,workflowNode,inputsOf,connectedFrames,pinnedFrameNodes,connectFrame} from '../core/workflow-nodes.cjs';
import {CanvasContext,ContentNode,GroupNode} from './canvas-nodes.jsx';
import {connectionVideoProtocol} from '../core/video-settings.cjs';
import {WorkflowSettings} from './workflow-settings.jsx';
import {MediaPreview} from './media-preview.jsx';
import {formatBytes,formatClock} from './directory-reader.jsx';
import {ModelStudio} from './model-studio.jsx';
import {updateModel} from '../core/modeling.cjs';
import {SceneView} from './scene-view.jsx';
import {groupNodes,ungroupNodes,fitGroups} from '../core/canvas-groups.cjs';
import {layoutSelection,arrangeNodes} from '../core/canvas-layout.cjs';
import {MediaTools} from './media-tools.jsx';
import {CanvasToolNode,CanvasToolSettings} from './canvas-tool-node.jsx';
import {compileTool,names as toolNames} from '../core/canvas-tools.cjs';
import { ReferenceEditor, PromptPreview, statusLabels } from "./recipes.jsx";
import {PromptHoverPreview} from './prompt-hover-preview.jsx';
import { CloudMaskEditor } from './cloud-mask-editor.jsx';
import { ReplaceImageDialog } from "./replace-image.jsx";
import { copyAssetPrompt } from "./material-details.jsx";
import { CanvasImageDetails } from './canvas-image-details.jsx';
import {CanvasImageCompare} from './canvas-image-compare.jsx';
import {MatrixRunDialog} from './canvas-matrix.jsx';
import { resizeAssetNode } from "../core/canvas-view.cjs";
import { DisplayControls, AngleDialog } from "./canvas-view-tools.jsx";
import { useImageImport, hasImageFiles } from './use-image-import.js';
import { copyAssetImage, extractClipboardImages, storeClipboardImages } from './image-clipboard.js';
import "@xyflow/react/dist/style.css";
import "./workflow.css";

export function assetUrl(asset) {
  return asset?.resource
    ? `tugou-media://resource/${asset.resource}`
    : asset?.dataUrl?.startsWith("/api/studio/resource/")
      ? `tugou-media://resource/${asset.dataUrl.split("/").at(-1)}`
      : asset?.dataUrl?.startsWith("data:image/")
        ? asset.dataUrl
        : undefined;
}
const nodeTypes = {
  group:GroupNode,
  module: ContentNode,
  recipe: ContentNode,
  asset: ContentNode,
  text: ContentNode,
  imageTool: CanvasToolNode,
  ...Object.fromEntries(workflowTypes.map(type=>[type,ContentNode])),
};
function CanvasEdge({id,target,sourceX,sourceY,targetX,targetY,sourcePosition,targetPosition,selected,data,style,markerEnd}){
  const {disconnectEdge,canDisconnectEdge,setHoveredEdge}=useContext(CanvasContext);
  const [edgePath,labelX,labelY]=getBezierPath({sourceX,sourceY,sourcePosition,targetX,targetY,targetPosition});
  const visible=(selected||data?.hovered)&&canDisconnectEdge(target);
  return <>
    <BaseEdge id={id} path={edgePath} style={style} markerEnd={markerEnd} interactionWidth={24}/>
    {visible&&<EdgeLabelRenderer>
      <button
        type="button"
        className="canvas-edge-disconnect nodrag nopan"
        style={{transform:`translate(-50%,-50%) translate(${labelX}px,${labelY}px)`}}
        aria-label="断开连接"
        title="断开连接"
        onMouseEnter={()=>setHoveredEdge(id)}
        onMouseLeave={()=>setHoveredEdge(cur=>cur===id?null:cur)}
        onPointerDown={e=>e.stopPropagation()}
        onClick={e=>{e.stopPropagation();setHoveredEdge(null);disconnectEdge(id);}}
      >×</button>
    </EdgeLabelRenderer>}
  </>;
}
const edgeTypes={default:CanvasEdge};
const consoleTypes=new Set(['recipe','imageTool',...workflowTypes]);

function CanvasSnapGuides({ guides }) {
  const { x: tx, y: ty, zoom } = useViewport();
  if (!guides.x.length && !guides.y.length) return null;
  return (
    <svg className="canvas-snap-guides" aria-hidden="true">
      {guides.x.map((gx, idx) => {
        const sx = gx * zoom + tx;
        return <line key={`x-${idx}`} x1={sx} y1="0" x2={sx} y2="100%" />;
      })}
      {guides.y.map((gy, idx) => {
        const sy = gy * zoom + ty;
        return <line key={`y-${idx}`} x1="0" y1={sy} x2="100%" y2={sy} />;
      })}
    </svg>
  );
}

function CanvasWorkspace({modelRequest,onModelOpened,
  projectId,
  document,
  change,
  openRecipe,
  generate,
  refreshTasks,
  tasks = [],
  disabled,
  editImages,
  addToLayers,
  addToPpt,
  addToCut,
  pinAsset,
  rateAsset,
  showDetails,
  openConnection,
  analyzeImage,
}) {
  const graph = document.tugouCanvas || emptyCanvas();
  const preferences=usePreferences(),background=graph.background??preferences.value.grid;
  const panKey=bindings(window.tugou.platform,preferences.value.shortcuts).pan;
  const panHeld=useKeyPress(panKey,{target:window,actInsideInputWithModifier:false});
  const [nodes, setNodes] = useState(graph.nodes);
  const [edges, setEdges] = useState(graph.edges);
  const [hoveredEdge, setHoveredEdge] = useState(null);
  const selectedIds=useMemo(()=>new Set(nodes.filter(n=>n.selected).map(n=>n.id)),[nodes]);
  const nodesById=useMemo(()=>new Map(nodes.map(n=>[n.id,n])),[nodes]);
  const displayedEdges=useMemo(()=>edges.map(edge=>{
    const target=nodesById.get(edge.target),isInput=consoleTypes.has(target?.type);
    const slot=(target?.type==='video'||target?.type==='config'&&target.data.mode==='video')&&target.data.videoMode==='frames'&&['first','last'].find(key=>target.data[key+'FrameId']===edge.source);
    const isConnected=isInput?selectedIds.has(edge.source)||selectedIds.has(edge.target):selectedIds.has(edge.target);
    const className=[isInput&&'is-input-wire',isConnected&&'is-connected',edge.id===hoveredEdge&&'is-hovered'].filter(Boolean).join(' ')||undefined;
    return {...edge,targetHandle:slot||null,type:'default',interactionWidth:24,className,data:{...edge.data,hovered:edge.id===hoveredEdge}};
  }),[edges,selectedIds,nodesById,hoveredEdge]);
  const [palette, setPalette] = useState("node"),
    [query, setQuery] = useState(""),
    [minimapOverride, setMinimap] = useState(null),
    [toolbarHost, setToolbarHost] = useState(null);
  const minimap=minimapOverride??preferences.value.canvasMinimap;
  const theme = useTheme(),
    [clipboard, setClipboard] = useState(null),
    mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  useEffect(
    () => setToolbarHost(window.document.getElementById("canvas-actions")),
    [],
  );
  const [message, setMessage] = useState("");
  const [inspectorHidden, setInspectorHidden] = useState(false);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 3200);
    return () => clearTimeout(timer);
  }, [message]);
  const saveImage=useCallback(async assetId=>{
    try{if(await window.tugou.exportAsset(projectId,current.current.document,assetId))setMessage('已保存图片');}
    catch(error){setMessage(error.message);}
  },[projectId]);
  const [createMenu,setCreateMenu] = useState(null);
  const contextMenu=useContextMenu();
  const [renameNodeId,setRenameNodeId]=useState(null);
  const [insertPoint,setInsertPoint] = useState(null);
  const selectAfterAdd = useRef(null);
  const pendingLink=useRef(null);
  useEffect(() => {
    const close = event => { if(event.key==='Escape'){setCreateMenu(null);setInsertPoint(null);pendingLink.current=null;} };
    window.addEventListener('keydown',close);
    return () => window.removeEventListener('keydown',close);
  },[]);
  const [replacement,setReplacement]=useState(null);
  const [comparison,setComparison]=useState(null);
  const [matrixNodeId,setMatrixNodeId]=useState(null);
  const [snapGuides,setSnapGuides]=useState({x:[],y:[]});
  const [paintSession,setPaintSession]=useState(null);
  const [angleSource,setAngleSource]=useState(null);
  const [sceneNode,setSceneNode]=useState(null);
  useEffect(()=>{if(modelRequest){setSceneNode(modelRequest.id);onModelOpened();}},[modelRequest]);
  const [mediaTool,setMediaTool]=useState(null);
  const [zoom, setZoom] = useState(graph.viewport.zoom);
  const [submittingIds,setSubmittingIds]=useState(new Set()),pendingSubmissions=useRef(new Set());
  const [connection,setConnection]=useState(null);
  const [nodeErrors,setNodeErrors]=useState({});
  const refreshConnection=useCallback(()=>window.tugou.connection().then(setConnection).catch(()=>{}),[]);
  useEffect(()=>{refreshConnection();window.addEventListener('focus',refreshConnection);window.addEventListener('tugou-connection-changed',refreshConnection);return()=>{window.removeEventListener('focus',refreshConnection);window.removeEventListener('tugou-connection-changed',refreshConnection);};},[refreshConnection]);
  const flow = useReactFlow();
  const flowStore=useStoreApi(),[flowReady,setFlowReady]=useState(false);
  useLayoutEffect(()=>{
    const measure=flowStore.getState().updateNodeInternals;
    let frame=0,pending=new Map();
    // Measure after ResizeObserver delivery so connecting the results cannot resize nodes inside the observer.
    flowStore.setState({updateNodeInternals(updates){
      for(const [id,update] of updates)pending.set(id,update);
      if(frame)return;
      frame=requestAnimationFrame(()=>{
        frame=0;const batch=pending;pending=new Map();
        for(const [id,update] of batch)if(!update.nodeElement.isConnected)batch.delete(id);
        if(batch.size)measure(batch);
      });
    }});
    setFlowReady(true);
    return()=>{cancelAnimationFrame(frame);flowStore.setState({updateNodeInternals:measure});};
  },[flowStore]);
  const uiMoving=useRef(false);
  const holder = useRef(null),
    current = useRef({ document, nodes, edges });
  current.current = { document, nodes, edges };
  useLayoutEffect(() => {
    const stage = holder.current;
    const main = stage?.closest("main");
    if (!stage || !main) return;
    const syncCenter = () => {
      const s = stage.getBoundingClientRect();
      const m = main.getBoundingClientRect();
      if (s.width > 0 && m.width > 0) {
        main.style.setProperty("--canvas-stage-center", `${Math.round(s.left - m.left + s.width / 2)}px`);
        main.style.setProperty("--canvas-stage-width", `${Math.max(160, Math.round(s.width) - 24)}px`);
      }
    };
    syncCenter();
    const observer = new ResizeObserver(syncCenter);
    observer.observe(stage);
    observer.observe(main);
    window.addEventListener("resize", syncCenter);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", syncCenter);
      main.style.removeProperty("--canvas-stage-center");
      main.style.removeProperty("--canvas-stage-width");
    };
  }, [flowReady]);
  const moveUi=async action=>{uiMoving.current=true;try{await action();await new Promise(r=>setTimeout(r,0));}finally{uiMoving.current=false;}};
  useUiView('canvas',{
    get:()=>({viewport:flow.getViewport(),nodes:current.current.nodes.filter(n=>n.selected).map(n=>n.id),edges:current.current.edges.filter(e=>e.selected).map(e=>e.id),palette,query,minimap}),
    restore:v=>moveUi(async()=>{setPalette(v.palette);setQuery(v.query);setMinimap(v.minimap);await flow.setViewport(v.viewport);await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));setNodes(ns=>ns.map(n=>({...n,selected:v.nodes.includes(n.id)})));setEdges(es=>es.map(e=>({...e,selected:v.edges.includes(e.id)})));}),
    navigate:a=>moveUi(async()=>{await flow.fitView({...(a.nodeId?{nodes:[{id:a.nodeId}]}:{}),padding:.25,minZoom:.05,maxZoom:1,duration:0});await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));if(a.nodeId)setNodes(ns=>ns.map(n=>({...n,selected:n.id===a.nodeId})));})
  });
  const fitCanvas=()=>{
    const visible=current.current.nodes.filter(n=>!n.parentId);
    if(!visible.length)return;
    const bounds=getNodesBounds(visible.map(n=>({...n,width:n.width||n.measured?.width||nodeWidth(n.type),height:n.height||n.measured?.height||400})));
    const viewport=holder.current.getBoundingClientRect();
    flow.setViewport(getViewportForBounds(bounds,viewport.width,viewport.height,.15,1,.2));
  };
  useEffect(() => {
    const addedId=selectAfterAdd.current;
    setNodes((previous) =>
      fitGroups(pinnedFrameNodes(graph,document.assets).map((node) => ({
        ...node,
        measured: node.width && node.height ? {width:node.width,height:node.height} : previous.find(entry=>entry.id===node.id)?.measured,
        selected:
          addedId ? node.id===addedId : previous.find((entry) => entry.id === node.id)?.selected || false,
      }))),
    );
    selectAfterAdd.current=null;
    setEdges((previous) =>
      graph.edges.map((edge) => ({
        ...edge,
        selected:
          previous.find((entry) => entry.id === edge.id)?.selected || false,
      })),
    );
  }, [document.tugouCanvas?.nodes,document.tugouCanvas?.edges]);
  const isMac=window.tugou.platform==='darwin';
  const wheelPan=preferences.value.canvasWheel!=='zoom';
  useEffect(()=>{
    const element=holder.current;
    if(!element||!flowReady)return;
    let syncTimer=0;
    const scheduleSync=()=>{
      clearTimeout(syncTimer);
      syncTimer=setTimeout(()=>{
        if(uiMoving.current||!mounted.current)return;
        const viewport=flow.getViewport(),source=current.current.document,canvas=source.tugouCanvas;
        if(canvas&&['x','y','zoom'].some(key=>canvas.viewport[key]!==viewport[key]))
          change({...source,tugouCanvas:{...canvas,viewport}},{viewOnly:true});
      },160);
    };
    const canScrollInner=(target,dx,dy)=>{
      let el=target instanceof Element?target:target?.parentElement;
      while(el&&el!==element){
        if(el.matches?.('.tool-popover,.ant-popover,.canvas-tools-bottom,.react-flow__minimap,.canvas-node-picker'))return true;
        const style=getComputedStyle(el);
        const scrollY=(style.overflowY==='auto'||style.overflowY==='scroll')&&el.scrollHeight>el.clientHeight+1;
        const scrollX=(style.overflowX==='auto'||style.overflowX==='scroll')&&el.scrollWidth>el.clientWidth+1;
        if(scrollY&&Math.abs(dy)>=Math.abs(dx)&&((dy<0&&el.scrollTop>0)||(dy>0&&el.scrollTop+el.clientHeight<el.scrollHeight-1)))return true;
        if(scrollX&&Math.abs(dx)>Math.abs(dy)&&((dx<0&&el.scrollLeft>0)||(dx>0&&el.scrollLeft+el.clientWidth<el.scrollWidth-1)))return true;
        el=el.parentElement;
      }
      return false;
    };
    const onWheel=event=>{
      const target=event.target instanceof Element?event.target:event.target?.parentElement;
      if(!target?.closest('.react-flow'))return;
      if(target.closest('.tool-popover,.ant-popover,.canvas-tools-bottom,.react-flow__minimap,.canvas-node-picker'))return;
      const scale=event.deltaMode===1?20:1;
      let dx=event.deltaX*scale,dy=event.deltaY*scale;
      if(event.ctrlKey||event.metaKey){
        event.preventDefault();event.stopPropagation();
        const rect=element.getBoundingClientRect(),x=event.clientX-rect.left,y=event.clientY-rect.top;
        const v=flow.getViewport();
        const pinch=event.ctrlKey&&isMac&&event.deltaMode===0&&Math.abs(dy)<50;
        const nextZoom=Math.max(0.15,Math.min(3,v.zoom*Math.exp(-dy*(pinch?0.008:0.002))));
        flow.setViewport({zoom:nextZoom,x:x-(x-v.x)*nextZoom/v.zoom,y:y-(y-v.y)*nextZoom/v.zoom});
        setZoom(nextZoom);scheduleSync();
        return;
      }
      if(canScrollInner(target,dx,dy)){
        event.stopPropagation();
        return;
      }
      if(wheelPan){
        event.preventDefault();event.stopPropagation();
        setCreateMenu(null);contextMenu.close();
        if(!isMac&&event.shiftKey&&!dx){dx=dy;dy=0;}
        const v=flow.getViewport();
        flow.setViewport({x:v.x-dx,y:v.y-dy,zoom:v.zoom});
        scheduleSync();
      }
    };
    element.addEventListener('wheel',onWheel,{passive:false,capture:true});
    return ()=>{clearTimeout(syncTimer);element.removeEventListener('wheel',onWheel,{capture:true});};
  },[flow,flowReady,wheelPan,isMac]);
  useEffect(() => {
    if (JSON.stringify(flow.getViewport()) !== JSON.stringify(graph.viewport))
      flow.setViewport(graph.viewport);
  }, [document.tugouCanvas?.viewport]);
  const commit = (nextNodes, nextEdges, {source=current.current.document,deferSave=false} = {}) => {
    const clean = fitGroups(nextNodes).map(
      ({ selected, dragging, measured, resizing, ...node }) => node,
    );
    change(
      {
        ...source,
        tugouCanvas: {
          ...(source.tugouCanvas || emptyCanvas()),
          nodes: pinnedFrameNodes({nodes:clean,edges:nextEdges},source.assets),
          edges: nextEdges.map(({ selected, ...edge }) => edge),
          viewport: flow.getViewport(),
        },
      },
      { deferSave },
    );
  };
  const commitRef = useRef(commit);commitRef.current=commit;
  const resize = useCallback((id,rect,options) => {
    try {
      const next = current.current.nodes.map(n=>n.id===id?resizeAssetNode(n,rect):n);
      commitRef.current(next,current.current.edges,options);setMessage('');
    } catch(e) {setMessage(e.message);}
  },[]);
  const previewResize = useCallback((id,rect) => setNodes(previous=>previous.map(n=>n.id===id?resizeAssetNode(n,rect):n)),[]);
  const insertionPosition = (type, point) => {
    const bounds = holder.current.getBoundingClientRect();
    const position =
      point || insertPoint ||
      flow.screenToFlowPosition({
        x: bounds.x + bounds.width / 2 - 100,
        y: bounds.y + 110,
      });
    if(!point&&!insertPoint){
      const width=nodeWidth(type),height=workflowTypes.includes(type)||type==='asset'?400:230;
      const occupied=current.current.nodes.filter(n=>!n.parentId).map(n=>({...n.position,width:n.width||n.measured?.width||nodeWidth(n.type),height:n.height||n.measured?.height||400})).sort((a,b)=>a.x-b.x);
      for(const r of occupied)if(position.x<r.x+r.width+40&&position.x+width+40>r.x&&position.y<r.y+r.height+40&&position.y+height+40>r.y)position.x=r.x+r.width+50;
      const screen=flow.flowToScreenPosition(position);
      if(screen.x+width*zoom>bounds.right||screen.y+height*zoom>bounds.bottom)requestAnimationFrame(()=>flow.setCenter(position.x+width/2,position.y+height/2,{zoom:Math.min(zoom,1),duration:200}));
    }
    return position;
  };
  const add = (type, id, point, source = current.current.document) => {
    if(disabled)return;
    const node = createNode(source, type, id, insertionPosition(type,point));
    if(pendingLink.current?.slot){
      const {id:target,slot}=pendingLink.current;
      const next=connectFrame({nodes:[...current.current.nodes,node],edges:current.current.edges},source.assets,node.id,target,slot);
      pendingLink.current=null;
      if(!next||inputLocked(target)){setMessage('请选择可用的图片素材');return;}
      selectAfterAdd.current=node.id;
      commit(next.nodes,[...next.edges,{id:crypto.randomUUID(),source:node.id,target}],{source});
      setInsertPoint(null);setMessage('');return;
    }
    let nextEdges=current.current.edges;
    if(pendingLink.current){const link=pendingLink.current,edge={id:crypto.randomUUID(),source:link.type==='source'?link.id:node.id,target:link.type==='source'?node.id:link.id};pendingLink.current=null;if(!canConnect({nodes:[...current.current.nodes,node],edges:nextEdges},edge.source,edge.target)){setMessage('此节点类型不能连接，请重新选择');return;}nextEdges=[...nextEdges,edge];}
    selectAfterAdd.current=node.id;
    commit([...current.current.nodes, node], nextEdges, {source});
    setInsertPoint(null);
    setMessage("");
  };
  const chooseNode = (type,point) => {
    setCreateMenu(null);setInsertPoint(null);
    if(disabled)return;
    if(workflowTypes.includes(type))return add(type,undefined,point);
    if(Object.hasOwn(toolNames,type))return add('imageTool',type,point);
    if(type==='text')return add('text',undefined,point);
    if(type==='emptyVideo'||type==='emptyAudio')return add(type,undefined,point);
    if(type==='emptyImage')return add('asset',undefined,point);
    const bounds=holder.current.getBoundingClientRect();
    setInsertPoint(point||flow.screenToFlowPosition({x:bounds.x+bounds.width/2-100,y:bounds.y+110}));
    setPalette(type);setQuery('');
  };
  const canCreateLinked=type=>{
    const link=pendingLink.current;if(!link)return true;
    const candidate=createNode(document,Object.hasOwn(toolNames,type)?'imageTool':type==='emptyImage'?'asset':type,Object.hasOwn(toolNames,type)?type:undefined,{x:0,y:0});
    return canConnect({nodes:[...nodes,candidate],edges},link.type==='source'?link.id:candidate.id,link.type==='source'?candidate.id:link.id);
  };
  const removeTargets = (nodeIds,edgeIds) => {
    const ids = new Set(nodeIds), links=new Set(edgeIds);
    nodes.filter(n=>ids.has(n.parentId)).forEach(n=>ids.add(n.id));
    commit(
      nodes.filter((node) => !ids.has(node.id)),
      edges.filter(
        (edge) =>
          !links.has(edge.id) && !ids.has(edge.source) && !ids.has(edge.target),
      ),
    );
  };
  const remove=()=>removeTargets(nodes.filter(n=>n.selected).map(n=>n.id),edges.filter(e=>e.selected).map(e=>e.id));
  const selected = nodes.filter((node) => node.selected);
  const layoutNodes=layoutSelection(nodes,selected.map(n=>n.id));
  const layoutSameParent=new Set(layoutNodes.map(n=>n.parentId||null)).size<=1;
  const canGroup=selected.length>=2&&selected.every(n=>n.type!=='group'&&!n.parentId);
  const node = selected.length === 1 ? selected[0] : null;
  const selectedMedia=document.assets.find(a=>a.id===(node?.data.assetId||node?.data.outputAssetId)&&['video','audio'].includes(a.kind));
  const audioNodeId=node?.type==='asset'&&(node.data.mediaKind==='audio'||selectedMedia?.kind==='audio')?node.id:null;
  useLayoutEffect(()=>{
    if(!audioNodeId||inspectorHidden)return;
    // Opening the inspector can cover the player's right-hand controls.
    const frame=requestAnimationFrame(()=>{
      const input=flow.getInternalNode(audioNodeId);
      if(!input||!holder.current)return;
      const viewport=flow.getViewport(),width=(input.measured.width||nodeWidth('asset'))*viewport.zoom;
      const right=viewport.x+input.internals.positionAbsolute.x*viewport.zoom+width;
      const overflow=right+16-holder.current.clientWidth;
      if(overflow>0&&width+32<=holder.current.clientWidth)flow.setViewport({...viewport,x:viewport.x-overflow});
    });
    return ()=>cancelAnimationFrame(frame);
  },[audioNodeId,inspectorHidden,flow]);
  const selectedImages=selected.filter(n=>document.assets.some(a=>a.id===(n.data.assetId||n.data.outputAssetId)&&(!a.kind||a.kind==='image')));
  const selectedImage=node&&selectedImages.length===1?document.assets.find(a=>a.id===(node.data.assetId||node.data.outputAssetId)):null;
  const editSelectedImages=operation=>editImages(selectedImages.map(n=>n.data.assetId||n.data.outputAssetId),operation,selectedImages.map(n=>n.id));
  const activeTask = tasks.find(
    (task) =>
      task.context?.nodeId === node?.id &&
      ["running", "queued"].includes(task.status),
  );
  const patchById=(id,data)=>{
    if(disabled)return;
    setNodeErrors(previous=>previous[id]?{...previous,[id]:''}:previous);
    const source=current.current.document,target=current.current.nodes.find(n=>n.id===id);
    if(!target)return;
    const next=target.type==='recipe'&&data.snapshot?{...source,recipes:source.recipes.map(r=>r.id===target.data.recipeId?{...r,output:data.snapshot.output}:r)}:source;
    commit(current.current.nodes.map(n=>n.id===id?{...n,data:{...n.data,...data}}:n),current.current.edges,{source:next});
  };
  const patchNode=data=>node&&patchById(node.id,data);
  const selectVideoFrame=async(id,slot,assetId)=>run(async()=>{
    if(inputLocked(id))return;
    const imported=assetId?[]:await window.tugou.importImage(true);
    if(!mounted.current||inputLocked(id))return;
    const graph=current.current,target=graph.nodes.find(n=>n.id===id);
    if(!target||target.data.videoMode!=='frames')return;
    const doc=graph.document,asset=assetId?doc.assets.find(a=>a.id===assetId):imported[0];
    if(!asset||(asset.kind&&asset.kind!=='image'))return;
    const source={...doc,assets:imported.length?[...doc.assets,asset]:doc.assets};
    const pair=connectedFrames(graph,doc.assets,target),other=slot==='first'?'last':'first';
    if(pair[slot]?.asset.id===asset.id)return;
    const old=pair[slot]?.nodeId,remaining=graph.edges.filter(e=>e.target!==id||e.source!==old);
    // A distinct source lets the same picture serve as both the first and last frame.
    const existing=graph.nodes.find(n=>n.type==='asset'&&n.data.assetId===asset.id&&n.id!==pair[other]?.nodeId&&canConnect({...graph,edges:remaining},n.id,id));
    const parent=graph.nodes.find(n=>n.id===target.parentId);
    const input=existing||createNode(source,'asset',asset.id,{x:target.position.x+(parent?.position.x||0)-360,y:target.position.y+(parent?.position.y||0)+(slot==='last'?250:0)});
    const next=graph.nodes.map(n=>n.id===id?{...n,data:{...n.data,[slot+'FrameId']:input.id,[other+'FrameId']:pair[other]?.nodeId||''}}:n);
    if(!existing)next.push(input);
    commit(next,[...remaining,{id:crypto.randomUUID(),source:input.id,target:id}],{source});
  });
  const inputLocked=id=>disabled||pendingSubmissions.current.has(id)||tasks.some(t=>t.context?.nodeId===id&&['queued','running'].includes(t.status));
  const moveInput=(id,sourceId,to)=>{
    if(inputLocked(id))return;
    const graph=current.current,target=graph.nodes.find(n=>n.id===id);
    if(!target)return;
    const order=inputsOf(graph,target).map(e=>e.source),from=order.indexOf(sourceId);
    if(from<0||to<0||to>=order.length||from===to)return;
    order.splice(to,0,order.splice(from,1)[0]);patchById(id,{inputOrder:order});
  };
  const removeInput=(id,sourceId)=>{
    if(inputLocked(id))return;
    const graph=current.current,target=graph.nodes.find(n=>n.id===id);
    if(!target||!graph.edges.some(e=>e.target===id&&e.source===sourceId))return;
    const data={...target.data,inputOrder:(target.data.inputOrder||[]).filter(value=>value!==sourceId),inputRoles:{...target.data.inputRoles},prompt:(target.data.prompt||'').split(`@[node:${sourceId}]`).join('')};
    delete data.inputRoles[sourceId];
    for(const key of ['firstFrameId','lastFrameId','promptNodeId'])if(data[key]===sourceId)data[key]='';
    setNodeErrors(previous=>({...previous,[id]:''}));
    commit(graph.nodes.map(n=>n.id===id?{...n,data}:n.id===target.data.promptNodeId?{...n,data:{...n.data,text:n.data.text.split(`@[node:${sourceId}]`).join('')}}:n),graph.edges.filter(e=>e.target!==id||e.source!==sourceId));
  };
  const items = (
    palette === "module"
      ? document.modules
      : palette === "recipe"
        ? document.recipes
        : palette === "asset"
          ? (pendingLink.current?.slot?document.assets.filter(a=>!a.kind||a.kind==='image'):document.assets)
          : nodes.map((n) => ({
              id: n.id,
              asset: document.assets.find(a=>a.id===(n.type==="asset"?n.data.assetId:n.data.outputAssetId)),
              name:n.data.displayName||(
                n.type === "module"
                  ? n.data.binding.snapshot.name
                  : n.type === "recipe"
                    ? n.data.snapshot.name
                    : n.type === "asset"
                      ? document.assets.find((a) => a.id === n.data.assetId)
                          ?.name || (n.data.assetId?"缺失素材":n.data.name||"图片")
                      : nodeName(n)),
            }))
  ).filter((item) => item.name?.includes(query));
  const copyNodes = targets => {
    const ids = new Set(targets.map(n=>n.id));
    nodes.filter(n=>ids.has(n.parentId)).forEach(n=>ids.add(n.id));
    return {
      nodes: structuredClone(nodes.filter(n=>ids.has(n.id)).map(n=>{if(!n.parentId||ids.has(n.parentId))return n;const parent=nodes.find(p=>p.id===n.parentId),{parentId,...child}=n;return {...child,position:{x:n.position.x+parent.position.x,y:n.position.y+parent.position.y}};})),
      edges: structuredClone(
        edges.filter((e) => ids.has(e.source) && ids.has(e.target)),
      ),
    };
  };
  const copy=()=>setClipboard(copyNodes(selected));
  const pasteNodes = (clipboard,point) => {
    if(!clipboard?.nodes.length)return;
    const roots=clipboard.nodes.filter(n=>!n.parentId);
    const dx=point?point.x-Math.min(...roots.map(n=>n.position.x)):40,dy=point?point.y-Math.min(...roots.map(n=>n.position.y)):40;
    const ids = new Map(
      clipboard.nodes.map((n) => [n.id, crypto.randomUUID()]),
    );
    commit(
      [
        ...nodes,
        ...clipboard.nodes.map((n) => ({
          ...n,
          ...(n.parentId?{parentId:ids.get(n.parentId)}:{}),
          data:{...n.data,...(n.data.promptNodeId?{promptNodeId:ids.get(n.data.promptNodeId)||n.data.promptNodeId}:{}),...(n.type==='text'&&n.data.text?{text:n.data.text.replace(/@\[node:([^\]]+)\]/g,(_,id)=>`@[node:${ids.get(id)||id}]`)}:{}),...(n.data.prompt?{prompt:n.data.prompt.replace(/@\[node:([^\]]+)\]/g,(_,id)=>`@[node:${ids.get(id)||id}]`)}:{}),...(n.data.inputOrder?{inputOrder:n.data.inputOrder.map(id=>ids.get(id)||id)}:{}),...(n.data.firstFrameId?{firstFrameId:ids.get(n.data.firstFrameId)||n.data.firstFrameId}:{}),...(n.data.lastFrameId?{lastFrameId:ids.get(n.data.lastFrameId)||n.data.lastFrameId}:{}),...(n.data.inputRoles?{inputRoles:Object.fromEntries(Object.entries(n.data.inputRoles).map(([id,role])=>[ids.get(id)||id,role]))}:{})},
          id: ids.get(n.id),
          selected: false,
          position: { x: n.position.x + (n.parentId?0:dx), y: n.position.y + (n.parentId?0:dy) },
        })),
      ],
      [
        ...edges,
        ...clipboard.edges.map((e) => ({
          ...e,
          id: crypto.randomUUID(),
          source: ids.get(e.source),
          target: ids.get(e.target),
        })),
      ],
    );
  };
  const paste=()=>pasteNodes(clipboard);
  const batchAssetGrid=(assets,baseX,baseY,maxCols=4)=>{
    const cols=Math.min(maxCols,Math.max(1,assets.length)),rowHeights=[];
    assets.forEach((a,i)=>{
      const h=a.kind==='audio'?170:a.width&&a.height?Math.max(140,Math.min(480,Math.round(276*a.height/a.width)))+110:420;
      const row=Math.floor(i/cols);rowHeights[row]=Math.max(rowHeights[row]||0,h);
    });
    const rowY=[baseY];
    for(let r=1;r<rowHeights.length;r++)rowY[r]=rowY[r-1]+rowHeights[r-1]+36;
    return assets.map((_,i)=>({x:Math.round(baseX+(i%cols)*336),y:Math.round(rowY[Math.floor(i/cols)])}));
  };
  const assetImport = useImageImport((assets,point) => {
    const {document:doc,nodes,edges}=current.current;
    const source={...doc,assets:[...doc.assets,...assets]};
    const {x,y}=insertionPosition('asset',point);
    const slots=batchAssetGrid(assets,x,y);
    const added=assets.map((a,i)=>createNode(source,'asset',a.id,slots[i]));
    commit([...nodes,...added],edges,{source});
    setMessage(`已导入 ${assets.length} 个素材`);
  },setMessage,disabled,files=>files?window.tugou.importDroppedMedia(files):window.tugou.importMedia());
  const run=async (fn,onError)=>{try{await fn();setMessage('');}catch(e){setMessage(e.message);onError?.(e);}};
  const createGroup=()=>{
    if(disabled||!canGroup)return;
    run(()=>{const next=groupNodes(nodes,selected.map(n=>n.id));selectAfterAdd.current=next[0].id;commit(next,edges);});
  };
  const dissolveGroup=()=>{
    if(disabled||node?.type!=='group')return;
    run(()=>commit(ungroupNodes(nodes,node.id),edges));
  };
  const arrange=mode=>{
    if(disabled)return;
    run(()=>{const next=arrangeNodes(nodes,selected.map(n=>n.id),mode,edges);if(next!==nodes)commit(next,edges);});
  };
  const addMediaAssets=(assets,point,targetId,updateOutput=true)=>{
    const source=current.current.document,graph=source.tugouCanvas||emptyCanvas();
    const target=graph.nodes.find(n=>n.id===targetId);
    const parent=graph.nodes.find(n=>n.id===target?.parentId);
    const next={...source,assets:[...source.assets,...assets]};
    const targetWidth=target?(target.width||target.measured?.width||nodeWidth(target.type)):0;
    const position=point||{x:(parent?.position.x||0)+(target?.position.x??80)+targetWidth+108,y:(parent?.position.y||0)+(target?.position.y??80)};
    const slots=batchAssetGrid(assets,position.x,position.y,3);
    const added=assets.map((a,i)=>createNode(next,'asset',a.id,slots[i]));
    change({...next,tugouCanvas:{...graph,nodes:[...graph.nodes.map(n=>n.id===targetId&&updateOutput?{...n,data:{...n.data,outputAssetId:assets[0]?.id,outputAssetIds:assets.map(a=>a.id)}}:n),...added]}});
  };
  const runNode=async id=>{
    if(disabled||pendingSubmissions.current.has(id)||tasks.some(t=>t.context?.nodeId===id&&['queued','running'].includes(t.status)))return;
    setNodeErrors(previous=>({...previous,[id]:''}));
    pendingSubmissions.current.add(id);setSubmittingIds(new Set(pendingSubmissions.current));
    try{await run(async()=>{const target=current.current.nodes.find(n=>n.id===id);if(target?.type==='imageTool')await window.tugou.startCanvasTool(projectId,current.current.document,id);else if(target?.type==='recipe')await generate(id);else await window.tugou.generateWorkflow(projectId,current.current.document,id);await refreshTasks();},e=>setNodeErrors(previous=>({...previous,[id]:e.message})));}
    finally{pendingSubmissions.current.delete(id);if(mounted.current)setSubmittingIds(new Set(pendingSubmissions.current));}
  };
  const cancelNode=id=>run(async()=>{const task=tasks.find(t=>t.context?.nodeId===id&&['queued','running'].includes(t.status));if(task){await window.tugou.cancelTask(task.id);await refreshTasks();}});
  const importingNodes=useRef(new Set());
  const importNodeAsset=async(id,files)=>{
    if(disabled||importingNodes.current.has(id))return;
    importingNodes.current.add(id);
    try{await run(async()=>{
      const {nodes,document:doc}=current.current;
      const input=nodes.find(node=>node.id===id);
      if(!input)return;
      const kind=input.data.mediaKind||doc.assets.find(a=>a.id===input.data.assetId)?.kind;
      const assets=kind?await (files?window.tugou.importDroppedMedia(files,kind):window.tugou.importMedia(kind))
        :await (files?window.tugou.importDroppedImages(files):window.tugou.importImage());
      if(!mounted.current||!assets.length)return;
      const source=current.current.document,target=current.current.nodes.find(n=>n.id===id);
      if(!target||input.data.assetId!==target.data.assetId)return;
      const next={...source,assets:[...source.assets,...assets]};
      const parent=current.current.nodes.find(n=>n.id===target.parentId);
      const extra=assets.slice(1),slots=batchAssetGrid(extra,target.position.x+(parent?.position.x||0)+336,target.position.y+(parent?.position.y||0),3);
      const added=extra.map((a,i)=>createNode(next,'asset',a.id,slots[i]));
      commit([...current.current.nodes.map(n=>n.id===id?{...n,data:{...n.data,assetId:assets[0].id}}:n),...added],current.current.edges,{source:next});
    });}finally{importingNodes.current.delete(id);}
  };
  const compiled = useMemo(() => {
    if (!['recipe','imageTool'].includes(node?.type)&&!workflowTypes.includes(node?.type)) return null;
    if(['director','model3d'].includes(node.type))return null;
    try {
      return {
        result: (node.type==='imageTool'?compileTool:node.type==='recipe'?compileNode:compileWorkflow)(
          { ...document, tugouCanvas: { ...graph, nodes, edges } },
          node.id,
        ),
      };
    } catch (error) {
      return { error: error.message };
    }
  }, [document, node?.id, node?.data, edges]);
  const sizedKey=nodes.filter(n=>n.width&&n.height).map(n=>n.id).join('|');
  const locateNode=useCallback(async id=>{
    if(!current.current.nodes.some(n=>n.id===id))return;
    setNodes(previous=>previous.map(n=>({...n,selected:n.id===id})));
    // Selecting a node opens the inspector and changes the available canvas width.
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    flow.fitView({nodes:[{id}],padding:.4,maxZoom:1,duration:200});
  },[flow]);
  const flyToNode=useCallback(async id=>{
    const target=current.current.nodes.find(n=>n.id===id);
    if(!target)return;
    const reduced=preferences.value.reduceMotion||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.getSelection?.()?.removeAllRanges?.();
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    flow.fitView({
      nodes:[{id}],
      padding:target.type==='group'?0.16:0.24,
      minZoom:0.25,
      maxZoom:target.type==='group'?1.15:1.25,
      duration:reduced?0:420,
    });
  },[flow,preferences.value.reduceMotion]);
  const disconnectEdge=useCallback(edgeId=>{
    const g=current.current,edge=g.edges.find(e=>e.id===edgeId);
    if(!edge||disabled||pendingSubmissions.current.has(edge.target)||tasks.some(t=>t.context?.nodeId===edge.target&&['queued','running'].includes(t.status)))return;
    commitRef.current(g.nodes,g.edges.filter(e=>e.id!==edgeId));
  },[disabled,tasks]);
  const canDisconnectEdge=useCallback(targetId=>!disabled&&!pendingSubmissions.current.has(targetId)&&!tasks.some(t=>t.context?.nodeId===targetId&&['queued','running'].includes(t.status)),[disabled,tasks]);
  const nodeContext=useMemo(()=>({document:document.tugouCanvas?document:{...document,tugouCanvas:graph},saveImage,paintImage:(nodeId,assetId)=>{if(disabled)return;const source=document.assets.find(a=>a.id===assetId),node=graph.nodes.find(n=>n.id===nodeId);if(source&&node)setPaintSession({nodeId,source,document,mask:node.data.localEdit?.assetId===assetId?document.assets.find(a=>a.id===node.data.localEdit.maskId):null});},resize,previewResize,disabled,tasks,patch:patchById,runNode,cancelNode,submittingIds,connection,refreshConnection,run,importNodeAsset,selectVideoFrame,openNodeScene:setSceneNode,showDetails,openConnection,openRecipe,nodeErrors,locateNode,moveInput,removeInput,disconnectEdge,canDisconnectEdge,setHoveredEdge,replaceImage:(nodeId,assetId)=>setReplacement({nodeId,assetId}),updateReference:id=>commit(current.current.nodes.map(n=>n.id===id?refreshNode(current.current.document,n):n),current.current.edges),sizedIds:new Set(sizedKey?sizedKey.split('|'):[])}),[document,disabled,tasks,submittingIds,connection,nodeErrors,sizedKey,resize,previewResize,showDetails,openConnection,openRecipe,projectId,locateNode,saveImage,disconnectEdge,canDisconnectEdge]);
  useEffect(() => {
    const onPaste = (event) => {
      if (disabled || event.target?.closest?.('input,textarea,select,[contenteditable]') || window.document.querySelector('[role="dialog"]')) return;
      const files = extractClipboardImages(event);
      if (files.length) {
        event.preventDefault();
        run(async () => {
          const assets = await storeClipboardImages(files);
          if (!mounted.current || !assets.length) return;
          const bounds = holder.current?.getBoundingClientRect();
          const origin = bounds ? flow.screenToFlowPosition({ x: bounds.x + bounds.width / 2 - 140, y: bounds.y + bounds.height / 2 - 110 }) : { x: 120, y: 120 };
          const source = current.current.document;
          const next = { ...source, assets: [...source.assets, ...assets] };
          const slots = batchAssetGrid(assets, origin.x, origin.y, 3);
          const added = assets.map((a, i) => createNode(next, 'asset', a.id, slots[i]));
          selectAfterAdd.current = added[0].id;
          commit([...current.current.nodes, ...added], current.current.edges, { source: next });
          setMessage(`已粘贴 ${assets.length} 张图片到画布`);
        });
        return;
      }
      if (clipboard?.nodes?.length) {
        event.preventDefault();
        paste();
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });
  const openContext=(event,type,id)=>{
    if(disabled||event.target.closest('input,textarea,select,[contenteditable="true"]'))return;
    pendingLink.current=null;setInsertPoint(null);
    if(type==='pane'){
      event.preventDefault();event.stopPropagation();contextMenu.close();
      const x=event.clientX,y=event.clientY;
      setCreateMenu({x,y,point:flow.screenToFlowPosition({x,y}),pane:true});
      return;
    }
    setCreateMenu(null);
    const ids=type==='node'&&selected.some(n=>n.id===id)?selected.map(n=>n.id):[id];
    contextMenu.open(event,{type,id,ids,assetId:event.target.closest('[data-preview-asset]')?.dataset.previewAsset});
  };
  const contextItems=()=>{
    const c=contextMenu.context;if(!c||disabled)return [];
    if(c.type==='edge'){
      const edge=edges.find(e=>e.id===c.id);if(!edge)return [];
      return [item('delete','断开连接',()=>removeTargets([],[edge.id]),{danger:true,disabled:inputLocked(edge.target)})];
    }
    const target=nodes.find(n=>n.id===c.id);if(!target)return [];
    const owned=new Set(c.ids),active=nodes.filter(n=>owned.has(n.id)),ids=active.map(n=>n.id);
    const blocked=nodes.some(n=>(owned.has(n.id)||owned.has(n.parentId))&&inputLocked(n.id));
    const multiple=active.length>1;
    const asset=document.assets.find(a=>a.id===(c.assetId||target.data.assetId||target.data.outputAssetId));
    const image=asset&&(!asset.kind||asset.kind==='image');
    const video=asset&&asset.kind==='video';
    const arrangeNodesForMenu=layoutSelection(nodes,ids),sameParent=new Set(arrangeNodesForMenu.map(n=>n.parentId||null)).size<=1;
    return [
      ...(!multiple?[item('locate','定位节点',()=>locateNode(target.id)),item('rename',target.type==='group'?'重命名分组…':'重命名节点…',()=>setRenameNodeId(target.id),{disabled:blocked})]:[]),
      item('copy',multiple?'复制所选节点':'复制节点',()=>setClipboard(copyNodes(active))),
      item('duplicate',multiple?'创建所选节点副本':'创建节点副本',()=>pasteNodes(copyNodes(active)),{disabled:blocked}),
      item('cut',multiple?'剪切所选节点':'剪切节点',()=>{setClipboard(copyNodes(active));removeTargets(ids,[]);},{disabled:blocked}),
      ...(multiple?[
        item('group','创建分组',()=>run(()=>{const next=groupNodes(nodes,ids);selectAfterAdd.current=next[0].id;commit(next,edges);}),{disabled:blocked||active.some(n=>n.type==='group'||n.parentId)}),
        {key:'arrange',label:'排版',disabled:blocked||!sameParent,children:[['flow','按连接整理',2],['left','左对齐',2],['top','顶部对齐',2],['horizontal','水平等间距',3],['vertical','垂直等间距',3],['grid','按行整理',2]].map(([key,label,min])=>item(key,label,()=>run(()=>{const next=arrangeNodes(nodes,ids,key,edges);if(next!==nodes)commit(next,edges);}),{disabled:arrangeNodesForMenu.length<min}))},
      ]:target.type==='group'?[item('ungroup','解散分组',()=>run(()=>commit(ungroupNodes(nodes,target.id),edges)),{disabled:blocked})]:[]),
      ...(!multiple&&image?[divider,
        item('view','查看原图',()=>showDetails(asset.id,target.id)),item('copy-img','复制图片',()=>run(async()=>{await copyAssetImage(asset);if(mounted.current)setMessage('已复制图片到剪贴板');})),item('save','保存图片…',()=>saveImage(asset.id)),
        ...(rateAsset?[{key:'rate',label:`星级评分${asset.rating?`（${asset.rating}星）`:''}`,children:[5,4,3,2,1,0].map(n=>item(`rate-${n}`,n?`${'★'.repeat(n)} ${n} 星`:'清除评分',()=>rateAsset(asset.id,n)))}]:[]),
        ...(pinAsset?[item('pin','钉住参考图',()=>pinAsset(asset.id))]:[]),
        ...(addToLayers?[item('layers','发送到图层',()=>addToLayers(asset),{disabled:blocked})]:[]),
        ...(addToPpt?[item('ppt','发送到 PPT',()=>addToPpt(asset),{disabled:blocked})]:[]),
        item('replace','替换图片…',()=>setReplacement({nodeId:target.id,assetId:asset.id}),{disabled:blocked||asset.id!==(target.data.assetId||target.data.outputAssetId)}),
        item('tools','处理图片…',()=>editImages([asset.id],'resize',[target.id]),{disabled:blocked}),
      ]:[]),
      ...(!multiple&&video&&addToCut?[divider,
        item('add-to-cut','加入剪辑',()=>addToCut(asset),{disabled:blocked}),
      ]:[]),
      ...(!multiple&&target.type==='text'&&target.data.text?[item('copy-text','复制文字',()=>run(()=>window.tugou.copyText(target.data.text)))]:[]),
      divider,
      item('delete',multiple?'删除所选节点':target.type==='group'?'删除分组及节点':'删除节点',()=>removeTargets(ids,[]),{danger:true,disabled:blocked}),
    ];
  };
  const renameTarget=renameNodeId?nodes.find(n=>n.id===renameNodeId):null;
  const linkedNode=renameTarget&&['asset','module','recipe'].includes(renameTarget.type);
  const renameDefault=renameTarget&&(renameTarget.data.displayName||renameTarget.data.binding?.snapshot.name||renameTarget.data.snapshot?.name||
    (renameTarget.type==='asset'&&document.assets.find(a=>a.id===renameTarget.data.assetId)?.name)||nodeName(renameTarget)||'');
  return (
    <CanvasContext.Provider value={nodeContext}>
      <div
        className={`canvas-workspace${panHeld?' space-pan':''}`}
        tabIndex={-1}
        onPointerDownCapture={event=>{if(event.target.closest('.react-flow')&&!event.target.closest('input,textarea,select,button,a,audio,[contenteditable]'))event.currentTarget.focus({preventScroll:true});}}
        onKeyDown={(event) => {
          if(shortcutBlocked(event)||disabled)return;
          const shortcut=commandFor(event,window.tugou.platform,preferences.value.shortcuts);
          if(shortcut==='pan'){event.preventDefault();return;}
          if(shortcut==='group'||shortcut==='ungroup'){event.preventDefault();if(!event.repeat){if(shortcut==='ungroup')dissolveGroup();else createGroup();}return;}
          if(shortcut==='delete'){event.preventDefault();remove();return;}
          if(event.key==='Tab'&&!event.shiftKey&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!disabled&&!createMenu&&
            (event.target===event.currentTarget||event.target.classList.contains('react-flow__node'))){
            event.preventDefault();
            const r=holder.current.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+Math.min(160,r.height/3);
            pendingLink.current=null;setInsertPoint(null);
            setCreateMenu({x,y,point:flow.screenToFlowPosition({x,y})});
            return;
          }
          if (
            (window.tugou.platform==='darwin'?event.metaKey&&!event.ctrlKey:event.ctrlKey&&!event.metaKey) && !event.shiftKey && !event.altKey &&
            !event.target.closest("input,textarea,select,[contenteditable]")
          ) {
            if (["c", "x"].includes(event.key.toLowerCase())) {
              event.preventDefault();
              copy();
              if (event.key.toLowerCase() === "x") remove();
            }
            if (event.key.toLowerCase() === "v" && !event.isTrusted) {
              event.preventDefault();
              paste();
            }
            if (event.key.toLowerCase() === "a") {
              event.preventDefault();
              setNodes(nodes.map((n) => ({ ...n, selected: true })));
            }
          }
        }}
      >
        {toolbarHost &&
          createPortal(
            <>
              {(selected.length>0||edges.some(edge=>edge.selected))&&<div className="canvas-selection-bar" role="toolbar" aria-label="选中节点操作">
                {selected.length>1&&<span className="canvas-selection-count">已选 {selected.length} 项</span>}
                {(node&&(['recipe','imageTool'].includes(node.type)||(workflowTypes.includes(node.type)&&!['director','model3d'].includes(node.type))))&&<Button
                  primary
                  icon="generate"
                  disabled={disabled||submittingIds.has(node.id)||Boolean(activeTask)||Boolean(compiled?.error)}
                  onClick={()=>runNode(node.id)}
                >
                  {activeTask?(activeTask.status==="queued"?"等待中":node.type==='imageTool'?'处理中':"生成中"):submittingIds.has(node.id)?"提交中":node.type==='imageTool'?'开始处理':node.type==='config'?'开始生成':node.type==='textgen'?'生成文本':node.type==='video'?'生成视频':"生成图片"}
                </Button>}
                {activeTask&&<Button disabled={activeTask.stage==='libtvRunning'} iconOnly icon="stop" onClick={()=>run(async()=>{await window.tugou.cancelTask(activeTask.id);await refreshTasks();})}>{node?.type==='imageTool'?'取消处理':'取消生成'}</Button>}
                {node&&['image','config'].includes(node.type)&&<Button iconOnly icon="matrix" disabled={disabled||Boolean(activeTask)} onClick={()=>setMatrixNodeId(node.id)}>矩阵跑图</Button>}
                {node?.type==='model3d'&&<Button iconOnly icon="layers" onClick={()=>setSceneNode(node.id)}>打开 3D 建模</Button>}
                {node?.type==='director'&&<Button iconOnly icon="camera" onClick={()=>setSceneNode(node.id)}>打开导演台</Button>}
                {selectedMedia&&<><Button iconOnly icon="tools" onClick={()=>setMediaTool({asset:selectedMedia,nodeId:node.id})}>媒体工具</Button><Button iconOnly icon="export" onClick={()=>run(()=>window.tugou.exportAsset(projectId,current.current.document,selectedMedia.id))}>导出媒体</Button></>}
                {node?.type==='panorama'&&node.data.outputAssetId&&<Button iconOnly icon="camera" onClick={()=>setSceneNode(node.id)}>环视全景</Button>}
                {node?.type==='asset'&&document.assets.find(a=>a.id===node.data.assetId)?.projection&&<Button iconOnly icon="camera" onClick={()=>setSceneNode(node.id)}>环视全景</Button>}
                {selectedImages.length>0&&<>
                  {selectedImages.length>1&&<Button icon="assets" onClick={()=>setComparison(selectedImages.map(n=>({nodeId:n.id,assetId:n.data.assetId||n.data.outputAssetId})))}>多图对比</Button>}
                  {selectedImage&&<Button iconOnly icon="replace" disabled={disabled} onClick={()=>setReplacement({nodeId:node.id,assetId:selectedImage.id})}>替换图片</Button>}
                  <Button iconOnly icon="crop" disabled={disabled} onClick={()=>editSelectedImages("crop")}>裁剪</Button>
                  <Button iconOnly icon="zoomIn" disabled={disabled} onClick={()=>editSelectedImages("resize")}>放大</Button>
                  {selectedImage&&<Button iconOnly icon="export" onClick={()=>saveImage(selectedImage.id)}>保存图片</Button>}
                  {addToLayers&&selectedImage&&<Button iconOnly icon="layers" disabled={disabled} onClick={()=>addToLayers(selectedImage)}>发送到图层</Button>}
                  {addToPpt&&selectedImage&&<Button iconOnly icon="ppt" disabled={disabled} onClick={()=>addToPpt(selectedImage)}>发送到 PPT</Button>}
                  {selectedImage&&<DisplayControls node={node} resize={resize} patch={patchNode} disabled={disabled}/>}
                  <ToolPopover label="图片工具" icon="tools">
                    <div className="image-tool-detail">
                      <Button disabled={disabled||!selectedImage||Boolean(activeTask)} onClick={()=>setAngleSource({nodeId:node.id,asset:selectedImage})}>AI 多角度</Button>
                      <Button disabled={disabled||!selectedImage} onClick={()=>showDetails(selectedImage.id,node.id)}>查看原图</Button>
                      {pinAsset&&<Button disabled={!selectedImage} onClick={()=>pinAsset(selectedImage.id)}>钉住参考图</Button>}
                      {rateAsset&&<Button disabled={!selectedImage} onClick={()=>rateAsset(selectedImage.id,(selectedImage?.rating||0)>=5?0:(selectedImage?.rating||0)+1)}>{selectedImage?.rating?`评分：${selectedImage.rating} 星（+1）`:'打星评分'}</Button>}
                      <Button disabled={disabled||!selectedImage} onClick={()=>run(async()=>{await copyAssetImage(selectedImage);if(mounted.current)setMessage('已复制图片到剪贴板');})}>复制图片</Button>
                      <Button disabled={disabled||!selectedImage} onClick={async()=>{
                        try{await copyAssetPrompt(await window.tugou.assetDetails(projectId,current.current.document,selectedImage.id,node.id));if(mounted.current)setMessage("提示词已复制");}
                        catch(e){if(mounted.current)setMessage(e.message);}
                      }}>复制提示词</Button>
                      <Button disabled={disabled||!selectedImage} onClick={()=>analyzeImage(selectedImage.id,node.id)}>图片反推</Button>
                      <Button disabled={disabled} onClick={()=>editSelectedImages("upscale")}>AI 超分辨率</Button>
                      <Button disabled={disabled} onClick={()=>editSelectedImages("cutout")}>主体抠图</Button>
                      <Button disabled={disabled} onClick={()=>editSelectedImages("split")}>切图</Button>
                      <Button disabled={disabled} onClick={()=>editSelectedImages("resize")}>全部图像工具</Button>
                    </div>
                  </ToolPopover>
                </>}
                {(canGroup||node?.type==='group')&&<ToolPopover label="分组" icon="layers">
                  <Button disabled={disabled||!canGroup} title={formatBinding(bindings(window.tugou.platform,preferences.value.shortcuts).group,window.tugou.platform)} onClick={createGroup}>创建分组</Button>
                  <Button disabled={disabled||node?.type!=='group'} title={formatBinding(bindings(window.tugou.platform,preferences.value.shortcuts).ungroup,window.tugou.platform)} onClick={dissolveGroup}>解散分组</Button>
                </ToolPopover>}
                {layoutNodes.length>=2&&<ToolPopover label="整理选中节点" icon="align" className="canvas-arrange-menu">
                  <small className="muted">{!layoutSameParent?'请选择同组节点，或选择整个组合':`整理 ${layoutNodes.length} 个节点 / 组合`}</small>
                  {[
                    ['flow','按连接整理',2],['left','左对齐',2],['top','顶部对齐',2],
                    ['horizontal','水平等间距',3],['vertical','垂直等间距',3],['grid','按行整理',2],
                  ].map(([mode,label,min])=><Button key={mode} disabled={disabled||!layoutSameParent||layoutNodes.length<min} onClick={()=>arrange(mode)}>{label}</Button>)}
                </ToolPopover>}
                {selected.length>0&&<Button iconOnly icon="copy" onClick={copy}>复制</Button>}
                {selected.length>0&&inspectorHidden&&<Button icon="adjust" onClick={()=>setInspectorHidden(false)}>属性</Button>}
                <Button iconOnly icon="delete" onClick={remove}>删除所选</Button>
              </div>}
              <div className="canvas-dock-bar">
                <Button iconOnly icon="text" onClick={() => add("text")}>
                  文字
                </Button>
                <CanvasNodeMenu close={()=>{setCreateMenu(null);pendingLink.current=null;}} choose={chooseNode} disabled={disabled}/>
                <Button iconOnly icon="import" loading={assetImport.importing} disabled={assetImport.importing||disabled} onClick={assetImport.open}>
                  {assetImport.importing?'导入中':'导入图片、视频或音频'}
                </Button>
                {clipboard&&<Button iconOnly icon="paste" onClick={paste}>粘贴</Button>}
                <span className="toolbar-divider" />
                <Button iconOnly icon="zoomOut" aria-label="缩小画布" onClick={() => flow.zoomOut()}>−</Button>
                <span className="canvas-dock-zoom">{Math.round(zoom * 100)}%</span>
                <Button iconOnly icon="zoomIn" aria-label="放大画布" onClick={() => flow.zoomIn()}>＋</Button>
                <Button iconOnly
                  icon="fit"
                  onClick={fitCanvas}
                >
                  适应画布
                </Button>
                <Button iconOnly icon="layout"
                  aria-pressed={minimap}
                  onClick={() => setMinimap(!minimap)}
                >
                  小地图
                </Button>
                <Select
                  aria-label="画布背景"
                  value={background}
                  onChange={(e) =>
                    change({
                      ...document,
                      tugouCanvas: { ...graph, background: e.target.value },
                    })
                  }
                >
                  <option value="dots">点阵</option>
                  <option value="lines">网格</option>
                  <option value="none">空白</option>
                </Select>
              </div>
            </>,
            toolbarHost,
          )}
        {message && (
          <div className="message" role="status">
            {message}
          </div>
        )}
        <div className="canvas-body">
          <aside className="canvas-palette">
            <div className="palette-tabs">
              {[
                ["node", "画布"],
                ["asset", "素材"],
                ["module", "模块"],
                ["recipe", "配方"],
              ].map(([value, label]) => (
                <Button
                  key={value}
                  aria-pressed={palette === value}
                  onClick={() => {pendingLink.current=null;setPalette(value);setInsertPoint(null);}}
                >
                  {label}
                </Button>
              ))}
            </div>
            <SearchField
              label="搜索画布内容"
              value={query}
              onChange={setQuery}
            />
            <p className="muted">
              {insertPoint ? '选择内容，添加到刚才的位置（Esc 取消）' : palette === "node"
                ? `画布元素 ${nodes.length}`
                : "拖入画布，或点击添加"}
            </p>
            {!items.length&&<EmptyState compact icon={query?'search':{node:'canvas',asset:'assets',module:'prompts',recipe:'prompts'}[palette]} title={query?'没有匹配内容':`暂无${{node:'画布元素',asset:'素材',module:'模块',recipe:'配方'}[palette]}`} description={query?'试试其他关键词。':{node:'添加节点，或直接拖入图片、视频或音频。',asset:'导入素材后，可以在这里添加到画布。',module:'在提示词工作台创建模块后即可使用。',recipe:'在提示词工作台创建配方后即可使用。'}[palette]}/>}
            {items.map((item) => (
              <PromptHoverPreview key={item.id} document={document} item={item} type={palette}>
              <Button
                className="palette-item"
                draggable={palette !== "node"}
                onDragStart={(event) =>
                  event.dataTransfer.setData(
                    "application/x-tugou",
                    JSON.stringify({ projectId, type: palette, id: item.id }),
                  )
                }
                onClick={() =>
                  palette === "node"
                    ? setNodes(
                        nodes.map((n) => ({
                          ...n,
                          selected: n.id === item.id,
                        })),
                      )
                    : add(palette, item.id)
                }
              >
                {palette === "asset" ? (
                  item.kind==='text'?<Icon name="text"/>:<MediaPreview thumbnail still asset={item} loading="lazy" decoding="async" className="palette-thumbnail"/>
                ) : (
                  <Icon
                    name={
                      palette === "node"
                        ? "canvas"
                        : palette === "module"
                          ? "prompts"
                          : "other"
                    }
                  />
                )}{" "}
                <span className="palette-item-caption"><span>{item.name}</span><AssetTime asset={palette==="asset"?item:item.asset}/></span>
              </Button>
              </PromptHoverPreview>
            ))}
          </aside>
          <div
            className="flow-surface"
            ref={holder}
            onDoubleClick={event=>{
              if(disabled||!event.target.closest('.react-flow__pane')||event.target.closest('.react-flow__node,.react-flow__edge'))return;
              event.preventDefault();
              pendingLink.current=null;
              setInsertPoint(null);
              setCreateMenu({x:event.clientX,y:event.clientY,point:flow.screenToFlowPosition({x:event.clientX,y:event.clientY})});
            }}
            onDragOver={(event) => {
              if(hasImageFiles(event)){assetImport.over(event);return;}
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
            }}
            onDrop={(event) => {
              if(hasImageFiles(event)){assetImport.drop(event,flow.screenToFlowPosition({x:event.clientX,y:event.clientY}));return;}
              event.preventDefault();
              try {
                const data = JSON.parse(
                  event.dataTransfer.getData("application/x-tugou"),
                );
                if(data.projectId!==projectId)throw Error('请从当前工程拖入');
                add(
                  data.type,
                  data.id,
                  flow.screenToFlowPosition({
                    x: event.clientX,
                    y: event.clientY,
                  }),
                );
              } catch {
                setMessage("无法添加，请从左侧模块、配方或素材库重新拖入。");
              }
            }}
          >
            {flowReady&&<ReactFlow
              onlyRenderVisibleElements
              zoomOnDoubleClick={false}
              snapToGrid={preferences.value.canvasSnap}
              snapGrid={[preferences.value.canvasGridSize,preferences.value.canvasGridSize]}
              zoomOnScroll={!wheelPan}
              panOnScroll={wheelPan}
              panOnScrollSpeed={1}
              onMoveStart={()=>{setCreateMenu(null);contextMenu.close();}}
              onPaneClick={()=>setCreateMenu(null)}
              onNodeClick={()=>setCreateMenu(null)}
              onPaneContextMenu={event=>openContext(event,'pane')}
              onNodeContextMenu={(event,n)=>openContext(event,'node',n.id)}
              onEdgeContextMenu={(event,edge)=>openContext(event,'edge',edge.id)}
              onEdgeMouseEnter={(_,edge)=>setHoveredEdge(edge.id)}
              onEdgeMouseLeave={(_,edge)=>setHoveredEdge(cur=>cur===edge.id?null:cur)}
              onSelectionContextMenu={(event,nodes)=>{if(nodes.length)openContext(event,'node',nodes[0].id);}}
              onNodeDoubleClick={(event,n)=>{
                const el=event.target instanceof Element?event.target:event.target?.parentElement;
                if(!el||el.closest('.node-media-preview,.node-result-preview,.node-text,.node-text-editor,.group-caption,.react-flow__handle,.react-flow__resize-control,input,textarea,select,button,a,img,video,audio,[contenteditable="true"],.ant-select,.ant-input,.ant-input-affix-wrapper'))return;
                if((['model3d','director'].includes(n.type)||(n.type==='panorama'&&n.data.outputAssetId))&&!el.closest('.node-caption,.desk-heading')){setSceneNode(n.id);return;}
                flyToNode(n.id);
              }}
              onConnectEnd={(event,state)=>{
                if(disabled||state.isValid||!state.fromNode||!event.target.closest('.react-flow__pane'))return;
                const p=event.changedTouches?.[0]||event;
                const slot=state.fromHandle?.type==='target'&&state.fromHandle.id;
                pendingLink.current={id:state.fromNode.id,type:state.fromHandle?.type||'source',slot};
                if(slot){setInsertPoint(flow.screenToFlowPosition({x:p.clientX,y:p.clientY}));setQuery('');setPalette('asset');return;}
                setCreateMenu({x:p.clientX,y:p.clientY,point:flow.screenToFlowPosition({x:p.clientX,y:p.clientY})});
              }}
              nodes={nodes}
              edges={displayedEdges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              defaultViewport={graph.viewport}
              minZoom={0.15}
              maxZoom={3}
              colorMode={theme.mode}
              deleteKeyCode={null}
              multiSelectionKeyCode="Shift"
              selectionKeyCode={null}
              selectionOnDrag
              panOnDrag={false}
              panActivationKeyCode={panKey}
              nodeDragThreshold={3}
              connectionDragThreshold={3}
              defaultEdgeOptions={{ type: "default", interactionWidth: 24 }}
              connectionLineType={ConnectionLineType.Bezier}
              connectionLineStyle={{stroke:'var(--accent)',strokeWidth:2,strokeDasharray:'8 6'}}
              connectionRadius={32}
              connectOnClick
              onNodesChange={(changes) =>
                setNodes((previous) => {
                  const next=applyNodeChanges(changes,previous);
                  // Reconcile late content measurements without changing document history.
                  return changes.some(c=>c.type==='dimensions')&&!next.some(n=>n.dragging||n.resizing)?fitGroups(next):next;
                })
              }
              onEdgesChange={(changes) =>
                setEdges((previous) => applyEdgeChanges(changes, previous))
              }
              onNodeDragStart={(event, _node, dragged) => {
                if (disabled || !event.altKey || !dragged?.length) return;
                const draggedIds = new Set(dragged.map((n) => n.id));
                const clones = dragged
                  .filter((n) => n.type !== "group" && (!n.parentId || !draggedIds.has(n.parentId)))
                  .map((n) => ({
                    ...structuredClone(n),
                    id: crypto.randomUUID(),
                    selected: false,
                    dragging: false,
                    position: { x: n.position.x, y: n.position.y },
                  }));
                if (clones.length) {
                  setNodes((prev) => [...prev, ...clones]);
                  setMessage(`已按 Alt 复制 ${clones.length} 个节点`);
                }
              }}
              onNodeDrag={(_event, draggedNode, moved) => {
                if (disabled || moved.length !== 1 || draggedNode.parentId) {
                  if (snapGuides.x.length || snapGuides.y.length) setSnapGuides({ x: [], y: [] });
                  return;
                }
                const threshold = 6;
                const w = draggedNode.width || draggedNode.measured?.width || nodeWidth(draggedNode.type);
                const h = draggedNode.height || draggedNode.measured?.height || 260;
                const nx = draggedNode.position.x, ny = draggedNode.position.y;
                const xTargets = [nx, nx + w / 2, nx + w];
                const yTargets = [ny, ny + h / 2, ny + h];
                let bestDx = null, snapX = null, bestDy = null, snapY = null;
                for (const other of current.current.nodes) {
                  if (other.id === draggedNode.id || other.parentId) continue;
                  const ow = other.width || other.measured?.width || nodeWidth(other.type);
                  const oh = other.height || other.measured?.height || 260;
                  const ox = other.position.x, oy = other.position.y;
                  for (const oVal of [ox, ox + ow / 2, ox + ow]) {
                    for (const tVal of xTargets) {
                      const diff = oVal - tVal;
                      if (Math.abs(diff) <= threshold && (bestDx === null || Math.abs(diff) < Math.abs(bestDx))) {
                        bestDx = diff;
                        snapX = oVal;
                      }
                    }
                  }
                  for (const oVal of [oy, oy + oh / 2, oy + oh]) {
                    for (const tVal of yTargets) {
                      const diff = oVal - tVal;
                      if (Math.abs(diff) <= threshold && (bestDy === null || Math.abs(diff) < Math.abs(bestDy))) {
                        bestDy = diff;
                        snapY = oVal;
                      }
                    }
                  }
                }
                if (bestDx !== null || bestDy !== null) {
                  const sx = nx + (bestDx || 0);
                  const sy = ny + (bestDy || 0);
                  setNodes((prev) => prev.map((n) => (n.id === draggedNode.id ? { ...n, position: { x: sx, y: sy } } : n)));
                  setSnapGuides({ x: snapX !== null ? [snapX] : [], y: snapY !== null ? [snapY] : [] });
                } else if (snapGuides.x.length || snapGuides.y.length) {
                  setSnapGuides({ x: [], y: [] });
                }
              }}
              onNodeDragStop={(_event, _node, moved) => {
                setSnapGuides({ x: [], y: [] });
                const positions = new Map(
                  moved.map((entry) => [entry.id, entry.position]),
                );
                commit(
                  current.current.nodes.map((entry) =>
                    positions.has(entry.id)
                      ? { ...entry, position: positions.get(entry.id) }
                      : entry,
                  ),
                  current.current.edges,
                  {deferSave:true},
                );
              }}
              onMoveEnd={(_event, viewport) => {
                setZoom(viewport.zoom);
                if(uiMoving.current)return;
                const source = current.current.document, canvas=source.tugouCanvas;
                if(canvas&&['x','y','zoom'].some(key=>canvas.viewport[key]!==viewport[key]))
                  change({...source,tugouCanvas:{...canvas,viewport}},{viewOnly:true});
              }}
              isValidConnection={({source,target,targetHandle})=>!inputLocked(target)&&(targetHandle
                ?!!connectFrame(current.current,document.assets,source,target,targetHandle)
                :canConnect(current.current,source,target))}
              onConnect={({source,target,targetHandle})=>{
                if(inputLocked(target))return;
                const graph=current.current,next=targetHandle?connectFrame(graph,graph.document.assets,source,target,targetHandle)
                  :canConnect(graph,source,target)?graph:null;
                if(next)commit(next.nodes,[...next.edges,{id:crypto.randomUUID(),source,target}]);
              }}
            >
              {background !== "none" && (
                <Background
                  variant={background === "lines" ? "lines" : "dots"}
                  gap={preferences.value.canvasGridSize}
                  size={1.25}
                />
              )}{" "}
              {minimap && (
                <MiniMap pannable zoomable nodeColor="var(--accent)" />
              )}
              <CanvasSnapGuides guides={snapGuides} />
            </ReactFlow>}
            {flowReady&&!nodes.length&&<div className="canvas-empty-guide" aria-hidden="true">
              <strong>无限画布</strong>
              <div className="canvas-empty-hints">
                <span><kbd>双击空白处</kbd> 添加节点</span>
                <span><kbd>拖入文件</kbd> 添加图片、视频或音频</span>
                <span><kbd>Tab</kbd> 快速搜索节点</span>
              </div>
            </div>}
            {createMenu&&<CanvasNodeMenu position={createMenu} close={()=>{setCreateMenu(null);pendingLink.current=null;}} choose={chooseNode} disabled={disabled} canChoose={pendingLink.current?canCreateLinked:undefined}
              actions={createMenu.pane?[
                {key:'paste',icon:'paste',label:'粘贴节点',disabled:!clipboard?.nodes.length,onClick:()=>pasteNodes(clipboard,createMenu.point)},
                {key:'fit',icon:'fit',label:'查看全部节点',disabled:!nodes.length,onClick:()=>flow.fitView({duration:200,maxZoom:1})},
              ]:undefined}/>}
            <ContextMenu context={contextMenu.context} close={contextMenu.close} items={contextItems()} className="canvas-context-menu"/>
            {renameTarget&&<FormDialog title="重命名节点" close={()=>setRenameNodeId(null)} width={420}>
              <form onSubmit={e=>{e.preventDefault();const name=String(new FormData(e.currentTarget).get('name')).trim();if(!name||inputLocked(renameTarget.id))return;patchById(renameTarget.id,linkedNode?{displayName:name}:{name});setRenameNodeId(null);}}>
                <label>名称 <Input autoFocus required name="name" aria-label="节点名称" maxLength={120} defaultValue={renameDefault}/></label>
                <div className="dialog-footer"><Button onClick={()=>setRenameNodeId(null)}>取消</Button><Button primary type="submit" disabled={inputLocked(renameTarget.id)}>保存名称</Button></div>
              </form>
            </FormDialog>}
          </div>
          <aside
            className={`canvas-inspector ${selected.length && !inspectorHidden ? "" : "collapsed"}`}
          >
            {node ? (
              <>
                <div className="panel-heading">
                  <h2>节点设置</h2>
                  <div className="panel-actions">
                    {nodeStatus(document, node) === "outdated" && (
                      <Button
                        onClick={() =>
                          commit(
                            nodes.map((entry) =>
                              entry.id === node.id
                                ? refreshNode(document, entry)
                                : entry,
                            ),
                            edges,
                          )
                        }
                      >
                        更新引用
                      </Button>
                    )}
                    <Button iconOnly icon="close" aria-label="收起节点设置" onClick={() => setInspectorHidden(true)}>收起</Button>
                  </div>
                </div>
                {node.type === "module" && (
                  <ReferenceEditor
                    key={node.id}
                    document={document}
                    binding={node.data.binding}
                    change={(binding) => patchNode({ binding })}
                  />
                )}
                {node.type === "text" && (
                  <>
                    <label>
                      名称
                      <Input
                        value={node.data.name}
                        onChange={(event) =>
                          patchNode({ name: event.target.value })
                        }
                      />
                    </label>
                    <label>
                      提示词
                      <TextArea
                        className="canvas-prompt-editor" aria-label="画布自由提示词"
                        value={node.data.text}
                        onChange={(event) =>
                          patchNode({ text: event.target.value })
                        }
                      />
                    </label>
                  </>
                )}
                {node.type==='group'&&<label>分组名称<Input aria-label="分组名称" disabled={disabled} value={node.data.name} onChange={e=>patchNode({name:e.target.value})}/></label>}
                {node.type==='imageTool'&&<CanvasToolSettings projectId={projectId} change={next=>change({...next,tugouCanvas:{...next.tugouCanvas,viewport:flow.getViewport()}})} key={`tool-${node.id}`} node={node} document={{...document,tugouCanvas:{...graph,nodes,edges}}} patch={patchNode} disabled={disabled} task={tasks.filter(t=>t.context?.nodeId===node.id).at(-1)}/>}
                {workflowTypes.includes(node.type)&&<WorkflowSettings node={node} compiled={compiled?.result} videoProtocol={connectionVideoProtocol(connection,compiled?.result?.model||node.data.model||connection?.videoModel)} sharedModel={node.type==='video'||node.type==='config'&&node.data.mode==='video'?connection?.videoModel:connection?.model} document={{...document,tugouCanvas:{...graph,nodes,edges}}} patch={patchNode} disabled={disabled} task={tasks.filter(t=>t.context?.nodeId===node.id).at(-1)} run={run} openScene={()=>setSceneNode(node.id)} openPanorama={()=>setSceneNode(node.id)}/>}
                {workflowTypes.includes(node.type)&&!['director','model3d'].includes(node.type)&&(compiled.error?<p role="alert">{compiled.error}</p>:<details><summary>合成提示词</summary><PromptPreview document={document} result={compiled.result}/></details>)}
                {node.type === "asset" && (audioNodeId?<>
                  <p style={{overflowWrap:'anywhere'}}>{selectedMedia?.name||'选择本地音频，在画布中试听。'}</p>
                  {selectedMedia&&<p className="muted">{[selectedMedia.duration&&formatClock(selectedMedia.duration),formatBytes(selectedMedia.bytes)].filter(Boolean).join(' · ')}</p>}
                  <Button icon={selectedMedia?'replace':'import'} disabled={disabled} onClick={()=>importNodeAsset(node.id)}>{selectedMedia?'更换音频文件':'选择音频文件'}</Button>
                </>:(
                  <label>
                    参考图职责
                    <Input
                      aria-label="画布参考图职责"
                      value={node.data.role}
                      onChange={(event) =>
                        patchNode({ role: event.target.value })
                      }
                    />
                  </label>
                ))}
                {node.type === "recipe" && (
                  <>
                    <label>生成提示词<TextArea className="canvas-prompt-editor" aria-label="画布生成提示词" value={node.data.snapshot.output||''} onChange={event=>{
                      const output=event.target.value,source=current.current.document;
                      commit(current.current.nodes.map(n=>n.id===node.id?{...n,data:{...n.data,snapshot:{...n.data.snapshot,output}}}:n),current.current.edges,{source:{...source,recipes:source.recipes.map(r=>r.id===node.data.recipeId?{...r,output}:r)}});
                    }}/></label>
                    <p className={`state-${nodeStatus(document, node)}`}>
                      {statusLabels[nodeStatus(document, node)]} ·
                      连入的模块和素材会参与合成
                    </p>
                    <Button onClick={() => openRecipe(node.data.recipeId)}>
                      在工作台编辑配方
                    </Button>
                    <p className="muted">
                      单次修改可连接模块或文字节点；配方中的冲突在工作台处理。
                    </p>
                    {compiled.error ? (
                      <p role="alert">{compiled.error}</p>
                    ) : (
                      <PromptPreview
                        document={document}
                        result={compiled.result}
                      />
                    )}
                  </>
                )}
                {selectedImage&&<CanvasImageDetails key={node.id} projectId={projectId} document={document} asset={selectedImage} nodeId={node.id} change={change} disabled={disabled}/>}
              </>
            ) : (
              <EmptyState compact icon="select" title={selected.length > 1 ? `已选择 ${selected.length} 个节点` : "未选择节点"} description={selected.length > 1 ? "可一起移动或删除。" : "选择节点以编辑内容、查看引用状态。"}/>
            )}
          </aside>
        </div>
      </div>
      {paintSession&&<CloudMaskEditor source={paintSession.source} mask={paintSession.mask} settings={{maskChannel:'alpha',invertMask:false}}
        description="涂画本次生图要修改的区域。保存后连接生图生成台，在生成台填写修改要求并开始生成；此处只保存区域，不调用模型。"
        close={()=>setPaintSession(null)} apply={async bytes=>{
          const snapshot=paintSession.document;
          if(current.current.document!==snapshot)throw Error('工程内容已变化，请重新打开局部区域');
          const mask=await window.tugou.storeRaster(bytes,`生图区域 · ${paintSession.source.name}`);
          if(!mounted.current||current.current.document!==snapshot)throw Error('工程内容已变化，请重新打开局部区域');
          const next={...snapshot,assets:[...snapshot.assets,mask],tugouCanvas:{...snapshot.tugouCanvas,nodes:snapshot.tugouCanvas.nodes.map(n=>n.id===paintSession.nodeId?{...n,data:{...n.data,localEdit:{assetId:paintSession.source.id,maskId:mask.id}}}:n)}};
          if(change(next)===false)throw Error('工程正在保存，请稍后应用区域');
        }}/>}
      {replacement&&<ReplaceImageDialog document={document} change={change} targetId={replacement.nodeId} assetId={replacement.assetId} close={()=>setReplacement(null)}/>}
      {comparison&&(()=>{
        const liveAssets=comparison.map(entry=>document.assets.find(a=>a.id===entry.assetId)).filter(Boolean);
        return liveAssets.length?<CanvasImageCompare
          assets={liveAssets}
          close={()=>setComparison(null)}
          onRate={rateAsset}
          onKeepOnly={keepAssetId=>{
            const removeIds=new Set(comparison.filter(c=>c.assetId!==keepAssetId).map(c=>c.nodeId));
            const nextDoc={...current.current.document,assets:current.current.document.assets.map(a=>a.id===keepAssetId?{...a,rating:5}:a)};
            commit(
              current.current.nodes.filter(n=>!removeIds.has(n.id)),
              current.current.edges.filter(e=>!removeIds.has(e.source)&&!removeIds.has(e.target)),
              {source:nextDoc},
            );
            setComparison(null);
            setMessage('已评为 5 星定稿并移走其余候选节点');
          }}
        />:null;
      })()}
      {matrixNodeId&&(()=>{
        const sourceNode=nodes.find(n=>n.id===matrixNodeId);
        if(!sourceNode)return null;
        return <MatrixRunDialog
          node={sourceNode}
          connection={connection}
          close={()=>setMatrixNodeId(null)}
          onRun={({combos,autoRun})=>{
            const incoming=current.current.edges.filter(e=>e.target===sourceNode.id);
            const cols=Math.min(3,combos.length);
            const baseX=sourceNode.position.x+(sourceNode.width||sourceNode.measured?.width||nodeWidth(sourceNode.type))+80;
            const baseY=sourceNode.position.y;
            const basePrompt=String(sourceNode.data.prompt||'').trim();
            const baseName=nodeName(sourceNode)||'生成';
            const createdNodes=[],createdEdges=[];
            combos.forEach(({variant,model},idx)=>{
              const id=crypto.randomUUID();
              const nextData={...structuredClone(sourceNode.data)};
              delete nextData.outputAssetId;
              delete nextData.outputAssetIds;
              nextData.prompt=[basePrompt,variant].filter(Boolean).join('，');
              if(model)nextData.model=model;
              const tag=[variant,model].filter(Boolean).join(' · ').slice(0,28)||`变体 ${idx+1}`;
              nextData.name=`${baseName} · ${tag}`;
              createdNodes.push({
                ...structuredClone(sourceNode),
                id,
                selected:true,
                parentId:undefined,
                position:{x:baseX+(idx%cols)*360,y:baseY+Math.floor(idx/cols)*320},
                data:nextData,
              });
              for(const edge of incoming){
                createdEdges.push({id:crypto.randomUUID(),source:edge.source,target:id});
              }
            });
            commit(
              [...current.current.nodes.map(n=>({...n,selected:false})),...createdNodes],
              [...current.current.edges,...createdEdges],
            );
            setMessage(`已展开 ${createdNodes.length} 个矩阵对比节点`);
            if(autoRun){
              setTimeout(()=>{createdNodes.forEach(n=>{void runNode(n.id);});},60);
            }
          }}
        />;
      })()}
      {angleSource&&<AngleDialog source={angleSource.asset} sourceUrl={assetUrl(angleSource.asset)} close={()=>setAngleSource(null)} submit={async params=>{
        await window.tugou.generateAngle(projectId,current.current.document,angleSource.nodeId,angleSource.asset.id,params);
        await refreshTasks();
        if(mounted.current)setMessage('多角度任务已提交，可在任务中取消');
      }}/>}
      {sceneNode&&(()=>{
        const n=nodes.find(n=>n.id===sceneNode);if(!n)return null;
        if(n.type==='model3d')return <ModelStudio key={n.id} node={n} close={()=>setSceneNode(null)}
          apply={design=>{
            const latest=current.current;
            if(latest.nodes.find(o=>o.id===n.id)?.data.design?.resource!==n.data.design?.resource)throw Error('模型已在其他位置更新，请重新打开');
            commit(updateModel(latest.nodes,n.id,design),latest.edges);
            setSceneNode(null);
          }}/>;
        const panorama=n.type!=='director',scene=n.data.scene||workflowNode('director',{x:0,y:0}).data.scene;
        const ids=panorama?[n.data.outputAssetId||n.data.assetId]:edges.filter(e=>e.target===n.id).map(e=>{const src=nodes.find(x=>x.id===e.source);return src?.data.outputAssetId||src?.data.assetId;});
        const backgrounds=ids.map(id=>document.assets.find(a=>a.id===id)).filter(a=>a&&(!a.kind||a.kind==='image'));
        return <SceneView key={n.id} scene={scene} panorama={panorama} backgrounds={backgrounds} close={()=>setSceneNode(null)} change={scene=>commit(current.current.nodes.map(x=>x.id===n.id?{...x,data:{...x.data,scene}}:x),current.current.edges)} capture={async images=>{const assets=[];for(const [i,bytes] of images.entries())assets.push(await window.tugou.storeRaster([...bytes],images.length===1?'场景截图':`场景截图 ${i+1}`));if(mounted.current)addMediaAssets(assets,undefined,n.id,!panorama);}} record={async(bytes,format)=>{const asset=await window.tugou.storeMedia([...bytes],'机位录制.'+format);if(mounted.current)addMediaAssets([asset],undefined,n.id);}}/>;
      })()}
      {mediaTool&&<MediaTools asset={mediaTool.asset} close={()=>setMediaTool(null)} receive={asset=>addMediaAssets([asset],undefined,mediaTool.nodeId,false)}/>}
    </CanvasContext.Provider>
  );
}

export function InfiniteCanvas(props) {
  return (
    <ReactFlowProvider>
      <CanvasWorkspace {...props} />
    </ReactFlowProvider>
  );
}
