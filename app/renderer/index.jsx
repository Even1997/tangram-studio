import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  syncAll,
  syncCounts,
  emptyCanvas,
  createNode,
  pinRecipe,
} from "../core/prompts.cjs";
import { PromptWorkbench } from "./prompt-workbench.jsx";
import { ConnectionDialog } from "./connection.jsx";
import { ImageTools } from "./image-tools.jsx";
import { AssetLibrary } from "./materials.jsx";
import { StudioHeader, StudioStatus } from "./shell.jsx";
import { ThemeProvider, Button, FormDialog, Icon, useTheme } from "./components.jsx";
import { CommandPalette, ShortcutsDialog } from "./command-palette.jsx";
import { PinReference } from "./pin-reference.jsx";
import { BrandKitProvider, BrandKitDialog, normalizeBrandKit, extractPaletteFromAsset } from "./brand-kit.jsx";
import { create as createDeck, element as pptElement } from "../core/presentations.cjs";
import { InfiniteCanvas } from "./canvas.jsx";
import { CompositeWorkspace as LayerEditor } from "./composite-workspace.jsx";
import { AnalysisDialog } from "./analysis.jsx";
import { analysisToCanvas } from "../core/analysis-draft.cjs";
import { MaterialDetails } from "./material-details.jsx";
import { CanvasImageViewer } from './canvas-image-viewer.jsx';
import { TaskPanel } from "./tasks.jsx";
import { HelpPanel } from './help.jsx';
import { applyResults } from "../core/results.cjs";
import { stageOutputs } from "../core/generation-output.cjs";
import "./ui.css";
import { createLayer, inherited } from "../core/layers.cjs";
import { replaceLayerAsset } from "../core/materials.cjs";
import {extractDeskPrompts} from '../core/desk-prompts.cjs';
import {useAutomation} from './automation.js';

import {FontWorkspace} from './font-workspace.jsx';
import {PreferencesProvider,usePreferences} from './preferences.jsx';
import {commandFor,shortcutBlocked} from '../core/shortcuts.cjs';
import {SettingsWorkspace} from './settings.jsx';
import {PresentationsWorkspace} from './presentations.jsx';
import {OfficeWorkspace} from './office-workspace.jsx';
import {specs as officeSpecs,createOffice,validateItem as validateOfficeItem,limits as officeLimits} from '../core/office.cjs';
import {HomeWorkspace,workspaceNames} from './home.jsx';
import {ProjectDirectory} from './project-directory.jsx';
import {DirectoryDrawer} from './directory-drawer.jsx';
import {CutTimelineDialog} from './cut-directory.jsx';
import {useProjectFolder} from './use-project-folder.js';
import {UpdatePrompt} from './update-prompt.jsx';
import {useDevPreview} from './dev-preview.jsx';
import * as pages from '../core/pages.cjs';
import {ModelStudio} from './model-studio.jsx';
import {presets as modelPresets} from '../core/modeling.cjs';
import {views} from './ui-view.js';
import {useAutosave} from './use-autosave.js';
import {loadPage,loadPages,rememberPages,suspendPages,undoPageFocus} from './page-storage.js';
const api = window.tugou;
const validWorkspaces = ["home", "directory", "layers", "canvas", "prompts", "assets", "tools", "fonts", "settings", "ppt", "word", "excel"];
function readStoredView() {
  try {
    const raw = sessionStorage.getItem("tugou-reload-view") || sessionStorage.getItem("tugou-session-view");
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}
let previewBootstrap={enabled:false,snapshot:null};
function prepareRecord(record){
  if(!record)return record;
  rememberPages(record.document,record.pageRefs);
  const document=extractDeskPrompts(record.document);
  return document===record.document?record:{...record,document,promptsExtracted:true};
}

const allPages=(id,doc,kind)=>loadPages(id,doc,kind,pages.list(doc,kind).map(p=>p.id));

function describeChange(previous, next) {
  if (!previous || !next) return "编辑工程";
  if (previous.name !== next.name) return "重命名工程";
  if (previous.brandKit !== next.brandKit) return "更新视觉规范";
  if (previous.tugouCanvas !== next.tugouCanvas) return "编辑无限画布";
  if (previous.layers !== next.layers) return "编辑图层与画板";
  if (previous.presentations !== next.presentations) return "编辑 PPT";
  if (previous.wordDocuments !== next.wordDocuments) return "编辑 Word 文档";
  if (previous.workbooks !== next.workbooks) return "编辑 Excel 工作簿";
  if (previous.assets !== next.assets) return "更新素材库";
  if (previous.modules !== next.modules || previous.recipes !== next.recipes) return "编辑提示词";
  return "编辑工程";
}
const nowTime = () => {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");
};

function App() {
  const preferences=usePreferences();
  const theme=useTheme();
  useEffect(()=>{
    const preventFileNavigation=event=>{if(event.dataTransfer?.types.includes('Files'))event.preventDefault();};
    window.addEventListener('dragover',preventFileNavigation);window.addEventListener('drop',preventFileNavigation);
    return()=>{window.removeEventListener('dragover',preventFileNavigation);window.removeEventListener('drop',preventFileNavigation);};
  },[]);
  const [projects, setProjects] = useState(previewBootstrap.snapshot?.projects||[]);
  const [projectsReady,setProjectsReady]=useState(!!previewBootstrap.snapshot);
  const initialViewRef = useRef(undefined);
  if (initialViewRef.current === undefined) initialViewRef.current = readStoredView();
  const sessionHydrated = useRef(Boolean(previewBootstrap.snapshot));
  const [hydrating, setHydrating] = useState(() => !previewBootstrap.snapshot && Boolean(initialViewRef.current?.id));
  const [record, setRecord] = useState(previewBootstrap.snapshot?.record||null);
  useEffect(()=>{document.title=record?.document.name?`${record.document.name} · 七巧·Tangram Studio`:'七巧·Tangram Studio';},[record?.document.name]);
  const [requestedWorkspace, setWorkspace] = useState(() => {
    if (validWorkspaces.includes(previewBootstrap.snapshot?.workspace)) return previewBootstrap.snapshot.workspace;
    const saved = initialViewRef.current?.workspace;
    return validWorkspaces.includes(saved) ? saved : "home";
  });
  const [lastWorkspace,setLastWorkspace]=useState(()=>{const value=localStorage.getItem('tugou-last-workspace');return Object.hasOwn(workspaceNames,value)?value:null;});
  const [cutDialog,setCutDialog]=useState(null);
  const cutOpening = useRef(false);
  const [cutPending,setCutPending] = useState(null);
  const cutPendingText = cutPending ? (typeof cutPending.percent === 'number' ? `${cutPending.message} ${Math.round(cutPending.percent)}%` : cutPending.message) : false;
  useEffect(()=>api.onCutPrepare?.(payload=>{
    if(!cutOpening.current)return;
    if(typeof payload==='string')setCutPending(prev=>({message:payload,percent:prev?.percent??null}));
    else if(payload&&typeof payload==='object')setCutPending({message:payload.message||'正在打开…',percent:typeof payload.percent==='number'?payload.percent:null});
  }),[]);
  const openCut = async () => {
    if(cutOpening.current||busyRef.current)return;
    cutOpening.current=true;
    setCutPending({message:'正在进入剪辑目录…',percent:null});
    const requested=present.current?.id;
    try {
      await autosave.queue.flush();
      if(requested!==present.current?.id)throw Error('当前项目已切换，请重新打开剪辑');
      if(!requested){
        await switchProject(async()=>{
          const recent=(await api.list())[0];
          return recent?api.open(recent.id):api.create('剪辑项目');
        },{stay:true});
      }
      if(!present.current)throw Error('请先打开七巧项目');
      await api.studioAction('cut','browse',present.current.id);
      setDirectoryFocus({id:'disk:剪辑'});
      setWorkspace('directory');
      await folder.list();
    } catch(e) {setError(e.message);}
    finally {cutOpening.current=false;setCutPending(null);}
  };
  const timelineAction=async (action,input={})=>{
    const id=present.current?.id;
    if(!id || cutOpening.current)return;
    if(action==='new'){setCutDialog({projectId:id,mode:'create'});return;}
    cutOpening.current=true;
    setCutPending({
      message: action==='create' ? '正在准备新建时间线…' : action==='import' ? '正在准备导入剪辑工程…' : '正在打开剪辑…',
      percent: 5,
    });
    try{
      await autosave.queue.flush();
      if(id!==present.current?.id)throw Error('当前项目已切换');
      const result=await api.studioAction('cut',action,id,input.assetId,input);
      if(present.current?.id===id){setCutDialog(null);await folder.list();}
      return result;
    }catch(error){setError(error.message);}
    finally{cutOpening.current=false;setCutPending(null);}
  };
  const workspace = requestedWorkspace;
  useEffect(()=>{if(Object.hasOwn(workspaceNames,workspace)){setLastWorkspace(workspace);localStorage.setItem('tugou-last-workspace',workspace);}},[workspace]);
  useEffect(() => {
    if (!sessionHydrated.current) return;
    try {
      sessionStorage.setItem("tugou-session-view", JSON.stringify({ id: record?.id || null, workspace }));
    } catch {}
  }, [record?.id, workspace]);

  const [recipeId, setRecipeId] = useState(previewBootstrap.snapshot?.recipeId||null);
  const [moduleId, setModuleId] = useState(previewBootstrap.snapshot?.moduleId||null);
  const [layerSelection,setLayerSelection]=useState(previewBootstrap.snapshot?.layerSelection||[]);
  const [dirty, setDirty] = useState(!!previewBootstrap.snapshot?.dirty);
  const dirtyRef = useRef(!!previewBootstrap.snapshot?.dirty);
  const [busy, setBusy] = useState(false);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [analysisSource,setAnalysisSource]=useState(null), [detailsSession,setDetailsSession]=useState(null);
  const [toolSession, setToolSession] = useState(null);
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tasks, setTasks] = useState([]),
    [tasksOpen, setTasksOpen] = useState(false);
  const tasksKeyRef = useRef("");
  const updateTasks = (list) => {
    const key = JSON.stringify(list);
    if (key !== tasksKeyRef.current) {
      tasksKeyRef.current = key;
      setTasks(list);
    }
  };
  const [tasksReady,setTasksReady]=useState(false);
  const [helpOpen,setHelpOpen]=useState(false);
  const [shortcutsOpen,setShortcutsOpen]=useState(false);
  const [paletteOpen,setPaletteOpen]=useState(false);
  const [brandKitOpen,setBrandKitOpen]=useState(false);
  const [pinnedAssetId,setPinnedAssetId]=useState(null);
  const [officeFocus,setOfficeFocus]=useState({});
  const [pptFocus,setPptFocus]=useState(null);
  const [viewedPptId,setViewedPptId]=useState(null);
  const [openTabs,setOpenTabs]=useState([]);
  const [drawerOpen,setDrawerOpen]=useState(false);
  const [directoryFocus,setDirectoryFocus]=useState(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3400);
    return () => clearTimeout(timer);
  }, [notice]);
  const seenResults = useRef(new Set(previewBootstrap.snapshot?.seenResults||[]));
  const history = useRef(previewBootstrap.snapshot?.history||{ past: [], future: [] });
  const historyMeta = useRef({ past: [], future: [] });
  const pageViews=useRef(previewBootstrap.snapshot?.pageViews||{});
  const navigation=useRef(0);
  const present = useRef(record),
    busyRef = useRef(busy);
  present.current = record;
  busyRef.current = busy;
  const run = async (operation) => {
    setError("");
    try {
      return await operation();
    } catch (failure) {
      setError(failure.message);
    }
  };
  const refresh = async () => {setProjects(await api.list());setProjectsReady(true);};
  useEffect(() => {
    run(refresh);
    if (previewBootstrap.snapshot) return;
    const stored = initialViewRef.current;
    sessionStorage.removeItem("tugou-reload-view");
    run(async () => {
      try {
        if (stored) {
          let next = null;
          if (stored.id) {
            try { next = prepareRecord(await api.open(stored.id)); } catch {}
          }
          if (!next) {
            const last = await api.settings("lastProject");
            next = prepareRecord(last);
          }
          if (next && !present.current) {
            present.current = next;
            setRecord(next);
            if (next.promptsExtracted) markDirty(true);
          }
          if (validWorkspaces.includes(stored.workspace)) setWorkspace(stored.workspace);
          return;
        }
        const [last, settings] = await Promise.all([api.settings("lastProject"), api.settings("get")]);
        const restored = prepareRecord(last);
        if (restored && !present.current) {
          present.current = restored;
          setRecord(restored);
          setWorkspace((current) => (current === "home" ? settings.preferences.startupWorkspace : current));
          if (restored.promptsExtracted) markDirty(true);
        }
      } finally {
        sessionHydrated.current = true;
        setHydrating(false);
        try {
          sessionStorage.setItem("tugou-session-view", JSON.stringify({ id: present.current?.id || null, workspace: validWorkspaces.includes(stored?.workspace) ? stored.workspace : workspace }));
        } catch {}
      }
    });
  }, []);
  const markDirty = (value, autoSave = true) => {
    const previous=dirtyRef.current;
    dirtyRef.current = value;
    setDirty(value);
    if(value)autosave.queue.changed(autoSave);else autosave.queue.reset();
    if(previous!==value)api.dirty(value).catch((failure) => setError(failure.message));
  };
  const change = (document, options = {}) => {
    if (busyRef.current) return false;
    if (!options.viewOnly) {
      const previous=present.current.document;
      const removed=pages.list(previous,'canvas').filter(p=>!pages.list(document,'canvas').some(n=>n.id===p.id));
      if(removed.some(p=>tasks.some(t=>t.context?.projectId===present.current.id&&['running','queued'].includes(t.status)&&pages.nodePage(previous,t.context?.nodeId)===p.id)))throw Error('此画布仍有运行任务，请先完成或取消任务');
      if (options.history !== false) {
        history.current.past.push(previous);
        history.current.past = history.current.past.slice(-60);
        history.current.future = [];
        historyMeta.current.past.push({ label: describeChange(previous, document), time: nowTime() });
        historyMeta.current.past = historyMeta.current.past.slice(-60);
        historyMeta.current.future = [];
      }
    }
    present.current = { ...present.current, document };
    setRecord(present.current);
    if (!options.viewOnly) {
      markDirty(true, !options.deferSave);
      setNotice("");
    }
    return true;
  };
  const loadCanvasFor=(id,document,items)=>{
    const ids=new Set(items.map(item=>pages.nodePage(document,item.nodeId??item.context?.nodeId)).filter(Boolean));
    return loadPages(id,document,'canvas',ids);
  };
  const syncOutputs=async list=>{
    const current=present.current;if(!current||busyRef.current)return;
    const own=list.filter(t=>t.context?.projectId===current.id&&t.context.kind==='workflow'&&(t.context.outputNodes||['queued','running'].includes(t.status))
      &&!(current.document.generationResultIds||[]).includes(t.id)&&!(current.document.generationOutputNodeIds||[]).includes(`result-${t.id}-0`));
    if(!own.length)return;
    const doc=await loadCanvasFor(current.id,current.document,own),next=stageOutputs(doc,own);
    if(next!==doc){
      const prior=history.current,stage=async snapshot=>suspendPages(stageOutputs(await loadCanvasFor(current.id,snapshot,own),own));
      const [past,future]=await Promise.all([Promise.all(prior.past.map(stage)),Promise.all(prior.future.map(stage))]);
      if(present.current?.document!==current.document||busyRef.current)return;
      history.current={past,future};
      change(suspendPages(next),{history:false});
    }
  };
  const refreshTasks = async () => {const list=await api.tasks();updateTasks(list);setTasksReady(true);await syncOutputs(list);};
  useEffect(() => {
    let stopped = false,
      polling = false, pending = false;
    const poll = async () => {
      if (stopped || busyRef.current) return;
      if (polling) { pending = true; return; }
      polling = true;
      try {
        const list = await api.tasks();
        if (stopped) return;
        updateTasks(list);
        setTasksReady(true);
        await syncOutputs(list);
        const id = present.current?.id;
        if (!id) return;
        const results = await api.results(id);
        if (stopped || busyRef.current || present.current?.id !== id) return;
        const fresh = results.filter(result=>!seenResults.current.has(`${id}:${result.id}`));
        const recorded=new Set(present.current.document.generationResultIds||[]);
        for(const result of results)if(recorded.has(result.id))seenResults.current.add(`${id}:${result.id}`);
        const unapplied=fresh.filter(result=>!recorded.has(result.id));
        if (unapplied.length) {
          const source=present.current.document, prior=history.current;
          const fill=doc=>loadCanvasFor(id,doc,unapplied.filter(result=>!(doc.generationResultIds||[]).includes(result.id)));
          const [body,past,future]=await Promise.all([fill(source),Promise.all(prior.past.map(fill)),Promise.all(prior.future.map(fill))]);
          if(stopped||busyRef.current||present.current?.document!==source)return;
          const applied = applyResults(body, {past,future}, unapplied);
          const next = suspendPages(applied.document);
          unapplied.forEach((result) =>
            seenResults.current.add(`${id}:${result.id}`),
          );
          if (applied.document!==body||applied.history.past.length!==past.length) {
            history.current = {past:applied.history.past.map(doc=>suspendPages(doc)),future:applied.history.future.map(doc=>suspendPages(doc))};
            change(next, { history: false });
            setNotice("处理结果已入素材库");
          }
        }
      } catch (failure) {
        if (!stopped) setError(failure.message);
      } finally {
        polling = false;
        if (pending && !stopped) { pending = false; void poll(); }
      }
    };
    const unsubscribe = api.onTasksChanged?.(poll);
    window.addEventListener('focus', poll);
    document.addEventListener('visibilitychange', poll);
    poll();
    const timer = setInterval(poll, 1200);
    return () => {
      stopped = true;
      clearInterval(timer);
      unsubscribe?.();
      window.removeEventListener('focus', poll);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [record?.id, busy]);
  const generate = async (nodeId) =>
    run(async () => {
      const current = present.current;
      await api.generate(current.id, current.document, nodeId);
      await refreshTasks();
      setNotice("任务已提交，可继续编辑");
    });
  const travel = async (direction) => {
    if (busy || !record) return;
    const from = direction === "undo" ? "past" : "future",
      to = direction === "undo" ? "future" : "past";
    const current=present.current, next = history.current[from].at(-1);
    if (!next) return;
    const focus=await undoPageFocus(current.document,next);
    const loaded=focus?await loadPage(current.id,next,focus.kind,focus.id):next;
    if(busyRef.current||present.current?.document!==current.document||history.current[from].at(-1)!==next)throw Error('页面已变化，请重试');
    history.current[from].pop();
    history.current[to].push(suspendPages(current.document));
    const movedMeta = historyMeta.current[from].pop() || { label: "编辑工程", time: nowTime() };
    historyMeta.current[to].push(movedMeta);
    present.current = { ...present.current, document: suspendPages(focus?pages.activate(loaded,focus.kind,focus.id):loaded) };
    if(focus){setWorkspace(focus.kind);setLayerSelection([]);}
    setRecord(present.current);
    markDirty(true);
  };
  const jumpHistory = async (direction, steps) => {
    for (let i = 0; i < steps; i++) {
      await travel(direction);
    }
  };
  const pageDocument=()=>{
    const {id,document:doc}=present.current;
    const view=pageViews.current[id+':'+pages.group(doc,'layers').activeId],previous=doc.compositionView;
    return view&&(!previous||view.x!==previous.x||view.y!==previous.y||view.zoom!==previous.zoom)?{...doc,compositionView:view}:doc;
  };
  const autosave=useAutosave({present,dirtyRef,busyRef,pageDocument,markDirty,setRecord,setProjects,setNotice});
  const folder=useProjectFolder({record,present,dirtyRef,busy,busyRef,queue:autosave.queue,setBusy,visible:workspace==='directory'||drawerOpen,report:setError,accept:opened=>{
    const next=prepareRecord(opened);present.current=next;setRecord(next);
    history.current={past:[],future:[]};historyMeta.current={past:[],future:[]};
    if(next.diskNotice)setNotice(next.diskNotice);
  }});
  useEffect(()=>{if(record?.diskNotice)setNotice(record.diskNotice);},[record?.diskNotice]);
  const checkPageSwitch=()=>{
    if(busyRef.current)throw Error('请等待当前操作完成');
    if(!present.current)throw Error('请先打开工程');
    for(const v of views.values()){const reason=v.blocked();if(reason)throw Error(reason);}
  };
  const activatePage=async(kind,id,show=true)=>{
    checkPageSwitch();
    const request=++navigation.current,project=present.current.id,prior=pages.group(present.current.document,kind);
    if(prior.activeId!==id){
      const item=prior.items.find(p=>p.id===id);
      if(!item)throw Error('页面不存在');
      const loaded=await loadPage(project,present.current.document,kind,id);
      if(request!==navigation.current||present.current?.id!==project)return;
      checkPageSwitch();
      let doc=pageDocument();
      if(item.ref){
        if(pages.group(doc,kind).items.find(p=>p.id===id)?.ref?.hash!==item.ref.hash)throw Error('页面已变化，请重试');
        doc=pages.storagePage(doc,kind,id,{content:pages.content(loaded,kind,id)});
      }
      doc=pages.activate(doc,kind,id);
      const updated=kind==='canvas'?extractDeskPrompts(doc):doc;
      present.current={...present.current,document:suspendPages(updated)};setRecord(present.current);setLayerSelection([]);
      markDirty(true);
    }
    if(show)setWorkspace(kind);
  };
  const openDirectoryItem = item => run(async () => {
    if (!record || busy) return;
    const { type, entityId, slideId } = item;
    if (pages.kinds.includes(type)) return activatePage(type, entityId);
    if (type === 'model3d') return openModel(entityId);
    if (type === 'ppt') {
      setViewedPptId(entityId);
      setPptFocus({deckId:entityId,slideId,nonce:Date.now()});
      setWorkspace('ppt');
    } else if (Object.hasOwn(officeSpecs,type)) {
      openOffice(type,entityId);
    } else if (type === 'prompt' || type === 'recipe') {
      if (type === 'prompt') setModuleId(entityId);
      else setRecipeId(entityId);
      setWorkspace('prompts');
    } else {
      setWorkspace('assets');
      setDetailsSession({assetId: entityId});
    }
  });
  const openDiskItem=(item,fromDrawer=false)=>run(async()=>{
    if(!item.relative && !item.id?.startsWith('disk:'))return openDirectoryItem(item);
    const editable=['model3d','canvas','layers','ppt','word','excel'].includes(item.type);
    if(fromDrawer&&(!editable||['ppt','word','excel'].includes(item.type))){setDirectoryFocus({id:item.id});setDrawerOpen(false);setWorkspace('directory');return;}
    if(item.type==='file')return folder.reveal(item.id);
    const opened=await folder.perform('open',{id:item.id});
    if(item.type==='image'&&opened?.item){
      if(!item.entityId){setNotice('已加入素材库');return;}
      setWorkspace('assets');
      setDetailsSession({assetId:opened.item.entityId,library:true});
      return;
    }
    if(opened?.item)await openDirectoryItem(opened.item);
  });
  const editPage=async(action,kind,id,name)=>{
    checkPageSwitch();
    const current=present.current,doc=pageDocument(),group=pages.group(doc,kind);
    const target=action==='duplicate'?id:action==='delete'&&group.activeId===id?group.items.find(p=>p.id!==id)?.id:null;
    const loaded=target?await loadPage(current.id,doc,kind,target):doc;
    if(present.current?.document!==current.document)throw Error('页面已变化，请重试');
    checkPageSwitch();
    const result=action==='create'?pages.create(loaded,kind,name):action==='duplicate'?pages.duplicate(loaded,kind,id):{document:action==='rename'?pages.rename(loaded,kind,id,name):pages.remove(loaded,kind,id)};
    if(change(suspendPages(result.document))===false)throw Error('请等待当前操作完成');setLayerSelection([]);return result.id;
  };
  const [modelRequest,setModelRequest]=useState(null);
  // Only the active tab owns a viewport. Other tabs retain their edit history in memory.
  const modelSessions=useRef(new Map()).current;
  const [modelId,setModelId]=useState(null);
  const [modelVersion,setModelVersion]=useState(0);
  const modelSession=workspace==='model3d'&&modelSessions.get(modelId);
  const modelFile=record?.document.models3d?.find(m=>m.id===modelId);
  const modelPending=modelSession&&(!modelFile||modelSession.dirty);
  const modelBlocked=()=>[...modelSessions.values()].some(s=>s.dirty||s.busy);
  useEffect(()=>{
    if(workspace==='model3d'&&!modelFile&&!modelSession?.draft){
      modelSessions.delete(modelId);
      setWorkspace(record?'directory':'home');
    }
  },[workspace,modelId,modelFile,modelSession,record?.id]);
  const openModel=id=>{
    const file=present.current?.document.models3d?.find(m=>m.id===id);
    if(!file&&!modelSessions.has(id)){
      setModelRequest({id});setWorkspace('canvas');return;
    }
    if(!modelSessions.has(id))modelSessions.set(id,{initial:{...modelPresets[0],name:file.name}});
    setModelId(id);setWorkspace('model3d');
  };
  const startModel=()=>{
    if(busyRef.current)return;
    const id=crypto.randomUUID();
    const names=new Set([...(present.current?.document.models3d||[]).map(m=>m.name),...[...modelSessions.values()].map(s=>s.initial.name)]);
    let i=1;while(names.has('3D 建模 '+i))i++;
    const name='3D 建模 '+i;
    modelSessions.set(id,{initial:{...modelPresets[0],name},draft:{id,name,data:{}}});
    openModel(id);
  };
  const saveModelFile=async design=>{
    if(busyRef.current||present.current?.id!==record?.id)throw Error('工程已切换或正在处理操作');
    if(!present.current){
      const next=prepareRecord(await api.create('3D 建模工程'));
      present.current=next;setRecord(next);
      await refresh();
    }
    const doc=present.current.document,files=doc.models3d||[],old=files.find(m=>m.id===modelId);
    if(old?.data.design?.resource!==modelFile?.data.design?.resource||(!old&&!modelSession.draft))throw Error('建模文件已变化，请重新打开');
    if(!old&&files.length>=100)throw Error('每个工程最多可保存 100 份建模文件');
    const name=old?.name||design.recipe.name.trim();
    const file={...old,id:modelId,name,data:{...old?.data,design}};
    if(!change({...doc,models3d:old?files.map(m=>m===old?file:m):[...files,file]}))throw Error('请等待当前操作完成');
    await autosave.queue.flush();
    delete modelSession.draft;
  };
  const addToCanvas = (type, id) => {
    const doc = present.current.document, graph = doc.tugouCanvas || emptyCanvas();
    const anchors = toolSession?.projectId === present.current.id
      ? graph.nodes.filter(n=>toolSession.nodeIds.includes(n.id)) : [];
    const ids = [...new Set(Array.isArray(id) ? id : [id])];
    const nodes = ids.map((sourceId,index)=>createNode(doc,type,sourceId,{
      x: anchors.length ? Math.max(...anchors.map(n=>n.position.x + (n.width || 270))) + 60 : 60 + (graph.nodes.length + index) * 35,
      y: anchors.length ? Math.min(...anchors.map(n=>n.position.y)) + index * 400 : 60 + (graph.nodes.length + index) * 35,
    }));
    if(change({...doc,tugouCanvas:{...graph,nodes:[...graph.nodes,...nodes]}}) === false)return;
    if(type==='model3d')setModelRequest({id:nodes[0].id});
    setToolSession(null);
    setWorkspace("canvas");
  };
  const openImageTools = (ids, operation="resize", nodeIds=[]) => {
    const assetIds=[...new Set(ids)].filter(id=>present.current.document.assets.some(a=>a.id===id));
    if(!assetIds.length || assetIds.length>64){setError("请选择 1–64 张有效素材");return;}
    setToolSession({projectId:present.current.id,assetIds,operation,nodeIds});
  };
  const analyzeImage=(assetId,nodeId)=>{setAnalysisSource({assetId,nodeId});setAnalysisOpen(true);};
  const sendAnalysisToCanvas=draftId=>{
    const doc=present.current.document,next=analysisToCanvas(doc,draftId,analysisSource?.nodeId);
    if(next!==doc&&change(next)===false)throw Error("工程正在保存，请稍后加入画布");
    setAnalysisOpen(false);setWorkspace("canvas");
  };
  const generateRecipe = async (recipeId) =>
    run(async () => {
      const current = present.current,
        doc = current.document,
        graph = doc.tugouCanvas || emptyCanvas();
      let node = graph.nodes.find(
        (n) => n.type === "recipe" && n.data.recipeId === recipeId,
      );
      const recipe = doc.recipes.find((r) => r.id === recipeId);
      node = node
        ? { ...node, data: { ...node.data, snapshot: pinRecipe(doc, recipe) } }
        : createNode(doc, "recipe", recipeId, {
            x: 60 + graph.nodes.length * 35,
            y: 60,
          });
      const next = {
        ...doc,
        tugouCanvas: {
          ...graph,
          nodes: [...graph.nodes.filter((n) => n.id !== node.id), node],
        },
      };
      change(next);
      await api.generate(current.id, next, node.id);
      await refreshTasks();
      setNotice("任务已提交，可继续编辑");
    });
  const addAssetLayer = (asset, sourceLayerId) => {
    const doc = present.current.document;
    const assets = Array.isArray(asset) ? asset : [asset];
    if(assets.some(a=>a.kind&&a.kind!=='image')){setNotice('图层编辑器仅接受图片，请先从视频提取画面');return;}
    const sourceLayer = sourceLayerId && doc.layers.find(l=>l.id===sourceLayerId&&l.kind==='image');
    if (sourceLayerId && (!sourceLayer || assets.some(a=>a.toolResult?.sourceId!==sourceLayer.assetId))) {setNotice('来源图层已变化，请重新选择');return;}
    const pending = sourceLayer ? assets.filter(a=>!doc.layers.some(l=>l.assetId===a.id&&l.semanticSourceLayerId===sourceLayer.id)) : assets;
    if (!pending.length) {setWorkspace('layers');return;}
    if(change({
      ...doc,
      layers: [
        ...doc.layers,
        ...pending.map(asset=>createLayer("image", {
          name: asset.name,
          assetId: asset.id,
          x: 0,
          y: 0,
          width: asset.width,
          height: asset.height,
          ...(sourceLayer ? {
            ...Object.fromEntries(['parentId','x','y','width','height','scaleX','scaleY','rotation','skewX','flipX','flipY','warp'].filter(k=>sourceLayer[k]!==undefined).map(k=>[k,structuredClone(sourceLayer[k])])),
            semanticSourceLayerId: sourceLayer.id,
          } : {}),
        })),
      ],
    })===false)return;
    setLayerSelection(present.current.document.layers.slice(-pending.length).map(l=>l.id));
    setWorkspace("layers");
  };
  const addAssetToPpt = (asset) => {
    const doc = present.current?.document;
    if (!doc || !asset) return;
    if (asset.kind && asset.kind !== "image") {
      setNotice("PPT 仅支持插入图片素材");
      return;
    }
    if (!Number.isFinite(asset.width) || !Number.isFinite(asset.height) || asset.width <= 0 || asset.height <= 0) {
      setError("图片尺寸无效");
      return;
    }
    const decks = doc.presentations || [];
    const targetDeck = decks[0] || createDeck("演示文稿", "16:9", "#1765d1");
    const targetSlide = targetDeck.slides[0];
    if (targetSlide.elements.length >= 200) {
      setError("目标 PPT 页面元素已达上限（200 个）");
      return;
    }
    const k = Math.min(600 / asset.width, 400 / asset.height);
    const imgEl = pptElement("image", {
      assetId: asset.id,
      x: 140,
      y: 160,
      w: Math.max(8, Math.round(asset.width * k)),
      h: Math.max(8, Math.round(asset.height * k)),
    });
    const updatedDeck = {
      ...targetDeck,
      slides: targetDeck.slides.map((s, idx) =>
        idx === 0 ? { ...s, elements: [...s.elements, imgEl] } : s,
      ),
    };
    const nextDecks = decks.length
      ? decks.map((d) => (d.id === updatedDeck.id ? updatedDeck : d))
      : [updatedDeck];
    if (change({ ...doc, presentations: nextDecks }) === false) return;
    setViewedPptId(updatedDeck.id);
    setPptFocus({ deckId: updatedDeck.id, slideId: targetSlide.id, elementId: imgEl.id, nonce: Date.now() });
    setWorkspace("ppt");
    setNotice(`已发送「${asset.name}」到 PPT`);
  };
  const addingToCutRef = useRef(false);
  const addAssetToCut = async (asset) => {
    const projectId = present.current?.id;
    if (!projectId || !asset?.id || asset.kind !== "video") return;
    if (addingToCutRef.current) {
      setNotice("正在加入剪辑，请稍候…");
      return;
    }
    addingToCutRef.current = true;
    await run(async () => {
      setNotice(`正在将「${asset.name || "视频"}」加入剪辑…`);
      try {
        await autosave.queue.flush();
        if (!window.tugou?.studioAction) {
          throw new Error("请重新启动七巧以载入工作室服务");
        }
        const {timelines}=await api.studioAction('cut','list',projectId);
        if(present.current?.id!==projectId)throw Error('当前项目已切换');
        if(timelines.length>1){
          setNotice('');
          setCutDialog({mode:'append',projectId,assetId:asset.id,timelines});
          return;
        }
        await api.studioAction('cut','append',projectId,asset.id,{timelineId:timelines[0]?.id});
        setNotice(`已将「${asset.name || "视频"}」加入剪辑时间线`);
      } catch (failure) {
        setNotice("");
        throw failure;
      } finally {
        addingToCutRef.current = false;
      }
    });
  };
  const rateAsset = (assetId, rating) => {
    const doc = present.current?.document;
    if (!doc) return;
    const ids = Array.isArray(assetId) ? assetId : [assetId];
    const targetSet = new Set(ids);
    const nextRating = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
    change({
      ...doc,
      assets: doc.assets.map((a) => {
        if (!targetSet.has(a.id)) return a;
        const copy = { ...a };
        if (nextRating > 0) copy.rating = nextRating;
        else delete copy.rating;
        return copy;
      }),
    });
  };
  const addBrandColor = (hex) => {
    const doc = present.current?.document;
    if (!doc) return;
    const normalized = String(hex || "").trim().toUpperCase();
    if (!/^#[0-9A-F]{6}$/.test(normalized)) return;
    const kit = normalizeBrandKit(doc.brandKit);
    if (kit.colors.some((c) => c.hex === normalized)) {
      setNotice(`工程色板已包含 ${normalized}`);
      return;
    }
    change({
      ...doc,
      brandKit: {
        ...kit,
        colors: [...kit.colors, { hex: normalized, name: `色 ${kit.colors.length + 1}` }].slice(0, 24),
      },
    });
    setNotice(`已添加 ${normalized} 到工程色板`);
  };
  const extractBrandFromAsset = (asset) =>
    run(async () => {
      const doc = present.current?.document;
      if (!doc || !asset) return;
      const extracted = await extractPaletteFromAsset(asset, 6);
      const kit = normalizeBrandKit(present.current.document.brandKit);
      const merged = [
        ...kit.colors,
        ...extracted.filter((e) => !kit.colors.some((c) => c.hex === e.hex)),
      ].slice(0, 24);
      change({ ...present.current.document, brandKit: { ...kit, colors: merged } });
      setNotice(`已从「${asset.name}」提取 ${extracted.length} 个主题色到工程色板`);
    });
  const sync = record
    ? syncCounts(record.document)
    : { outdated: 0, conflicts: 0, missing: 0 };
  const replacementTarget=layerSelection.length===1&&record?.document.layers.find(l=>l.id===layerSelection[0]&&l.kind==='image');
  const replaceLayer=assetId=>{
    const doc=present.current.document,layer=doc.layers.find(l=>l.id===layerSelection[0]);
    if(layerSelection.length!==1||!layer)throw Error('请先选择一个图片图层');
    const next=replaceLayerAsset(doc,layer.id,layer.assetId,doc.assets.find(a=>a.id===assetId));
    if(next!==doc&&change(next)===false)throw Error('工程正在保存，请稍后替换');
    setWorkspace('layers');
  };
  const save = () => modelSession ? modelSession.save?.() : autosave.queue.flush().catch(()=>{});
  const prepareToLeave=async()=>{
    if(busyRef.current)throw Error('请等待当前操作完成');
    window.document.activeElement?.blur();
    await new Promise(resolve=>setTimeout(resolve,0));
    if(modelBlocked())throw Error('请先保存或关闭未保存的 3D 建模页签');
    if(busyRef.current)throw Error('请等待当前操作完成');
    for(const view of views.values()){const reason=view.blocked();if(reason)throw Error(reason);}
    const local=window.document.querySelector('[data-dev-update-blocked]:not(.layer-editor)');
    if(local)throw Error(local.dataset.devUpdateBlocked||'请先完成当前编辑');
    busyRef.current=true;setBusy(true);
  };
  const release=()=>{busyRef.current=false;setBusy(false);};
  const closeLock=useRef(false);
  const closeHandlers=useRef(null);
  closeHandlers.current={prepare:async()=>{
    await prepareToLeave();
    closeLock.current=true;
    window.document.body.inert=true;
    await autosave.queue.flush();
    await api.dirty(false);
  },resume:()=>{if(closeLock.current){closeLock.current=false;window.document.body.inert=false;release();}}};
  useEffect(()=>api.onBeforeClose?.(()=>closeHandlers.current.prepare(),()=>closeHandlers.current.resume()),[]);
  const hotReload = async () => {
    if(previewBootstrap.enabled){setNotice('开发预览会在安全时机自动更新，无需手动刷新');return;}
    if (busyRef.current) return;
    await run(async () => {
      await prepareToLeave();
      try{
        await autosave.queue.flush();
        await api.dirty(false);
        sessionStorage.setItem('tugou-reload-view',JSON.stringify({id:present.current?.id,workspace}));
        await api.window('reload');
      }finally{release();}
    });
  };
  useEffect(() => api.onReload?.(hotReload));
  useEffect(() => api.onCommand?.((command) => {
    const target = document.activeElement;
    const gridHistory=target?.matches('.sheet-capture')&&(command==='undo'||command==='redo');
    if (!gridHistory&&target?.closest("input,textarea,[contenteditable]")) {
      run(() => api.editCommand(command));
      return;
    }
    if(target?.closest('[role="dialog"]')||document.querySelector('[role="dialog"]'))return;
    if (command === "undo" || command === "redo") {
      if(workspace==='fonts')return;
      if(modelSession)modelSession.travel(command==='undo');else void run(()=>travel(command));
      return;
    }
    const key = { copy: "c", cut: "x", paste: "v", selectAll: "a" }[command];
    const surface = workspace === "canvas" ? document.querySelector(".canvas-workspace") : target;
    if (key && surface) surface.dispatchEvent(new KeyboardEvent("keydown", {key, code:'Key'+key.toUpperCase(), metaKey: api.platform==='darwin', ctrlKey:api.platform!=='darwin', bubbles: true, cancelable: true}));
  }));
  useEffect(() => {
    const handler = (event) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        if (!window.document.querySelector('[role="dialog"]') || paletteOpen) {
          event.preventDefault();
          setPaletteOpen((open) => !open);
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'b') {
        if (!event.defaultPrevented && !event.target.closest?.('input,textarea,[contenteditable]') && record && !["home", "directory", "settings", "fonts"].includes(workspace) && !window.document.querySelector('[role="dialog"]')) {
          event.preventDefault();
          setDrawerOpen((open) => !open);
        }
        return;
      }
      if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey && !shortcutBlocked(event)) {
        event.preventDefault();
        setShortcutsOpen((open) => !open);
        return;
      }
      if(shortcutBlocked(event)||busy)return;
      const command=commandFor(event,api.platform,preferences.value.shortcuts);
      if (command === 'save') {
        event.preventDefault();
        if(workspace==='fonts')return;
        save();
      }
      if (
        command==='undo'||command==='redo'
      ) {
        event.preventDefault();
        if(workspace==='fonts')return;
        if(modelSession)modelSession.travel(command==='undo');else void run(()=>travel(command));
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });
  const switchProject = (operation, options = {}) => {
    if (busyRef.current) return;
    return run(async () => {
      await prepareToLeave();
      try{
        await autosave.queue.flush();
        const next = prepareRecord(await operation());
        if (next) setDirectoryFocus(options.keepCurrent ? {id:"root"} : null);
        if (next && options.keepCurrent && next.id === present.current?.id && next.revision === present.current.revision && !next.recovered) {
          present.current = next;
          setRecord(next);
          setDrawerOpen(false);
          setWorkspace("directory");
          return;
        }
        if (next) {
          history.current = { past: [], future: [] };
          historyMeta.current = { past: [], future: [] };
          setPinnedAssetId(null);
          setBrandKitOpen(false);
          present.current = next;
          seenResults.current = new Set();
          setRecord(next);
          modelSessions.clear();
          setOpenTabs((prev) => prev.filter((tab) => ["fonts", "settings"].includes(tab.kind)));
          setDrawerOpen(false);
          setModuleId(null);
          if (!options.stay) setWorkspace("directory");
          setLayerSelection([]);
          setRecipeId(null);
          setToolSession(null);
          setDetailsSession(null);
          setAnalysisOpen(false);
          setAnalysisSource(null);
          markDirty(next.recovered === true||next.promptsExtracted === true);
          setNotice("");
          await refresh();
        }
      }finally{release();}
    });
  };
  const openFolder = () => switchProject(async () => {
    const id = await api.projectFolder('openDirectory', present.current?.id);
    return id ? api.open(id) : null;
  }, {keepCurrent:true});
  const deleteProject=async project=>{
    if(present.current?.id===project.id&&modelBlocked())throw Error('请先保存或关闭建模草稿');
    if(busyRef.current)throw Error('请等待当前操作完成');
    busyRef.current=true;setBusy(true);
    try{
      await autosave.queue.flush();
      await api.deleteProject(project.id,present.current?.id===project.id?present.current.revision:project.revision);
      if(present.current?.id===project.id){
        modelSessions.clear();
        present.current=null;setRecord(null);history.current={past:[],future:[]};historyMeta.current={past:[],future:[]};setPinnedAssetId(null);setBrandKitOpen(false);seenResults.current=new Set();
        setOpenTabs((prev)=>prev.filter((tab)=>["fonts","settings"].includes(tab.kind)));setDrawerOpen(false);
        setModuleId(null);setRecipeId(null);setLayerSelection([]);setToolSession(null);setDetailsSession(null);setAnalysisOpen(false);setAnalysisSource(null);markDirty(false);
        if(!["home","fonts","settings"].includes(workspace))setWorkspace("home");
      }
      await refresh();setNotice('项目已删除');
    }finally{busyRef.current=false;setBusy(false);}
  };
  useAutomation({modelSessions,openModel,present,history,seenResults,busyRef,dirtyRef,workspace,layerSelection,change,travel,markDirty,refresh,folder,openOffice,
    flushSave:()=>autosave.queue.flush(),
    setRecord,setBusy,setWorkspace,setLayerSelection,moduleId,recipeId,setModuleId,setRecipeId,activatePage,pageDocument,prepareRecord,
    resetPanels:()=>{modelSessions.clear();setOpenTabs(prev=>prev.filter(tab=>tab.kind!=='model3d'));if(workspace==='model3d')setWorkspace('directory');setModuleId(null);setRecipeId(null);setToolSession(null);setDetailsSession(null);setAnalysisOpen(false);setAnalysisSource(null);}});
  const preview=useDevPreview({enabled:previewBootstrap.enabled,initial:previewBootstrap.snapshot,
    freeze:value=>{busyRef.current=value;setBusy(value);},
    getSnapshot:()=>({record:present.current,projects,workspace,recipeId,moduleId,layerSelection,dirty:dirtyRef.current,history:history.current,pageViews:pageViews.current,seenResults:[...seenResults.current]}),
    blockReason:()=>modelBlocked()?'请先保存或关闭建模草稿':busyRef.current||autosave.queue.saving?'等待当前操作完成':['fonts','tools'].includes(workspace)?'请先完成当前编辑，再切换工作区应用更新':tasks.some(t=>['running','queued'].includes(t.status))?'等待任务完成':''});
  const brandKitValue = {
    brandKit: normalizeBrandKit(record?.document?.brandKit),
    addColor: record && !busy ? addBrandColor : null,
    openBrandKit: record && !busy ? () => setBrandKitOpen(true) : null,
  };
  const pinnedAsset = pinnedAssetId ? record?.document?.assets?.find((a) => a.id === pinnedAssetId) : null;

  const activeCanvasId = record ? pages.group(record.document, "canvas").activeId : null;
  const activeLayerId = record ? pages.group(record.document, "layers").activeId : null;
  const activePptId = useMemo(() => {
    const decks = record?.document?.presentations || [];
    if (!decks.length) return null;
    return decks.some(d=>d.id===viewedPptId) ? viewedPptId : null;
  }, [record?.document?.presentations, viewedPptId]);

  const officeSpec = officeSpecs[workspace];
  const officeItems = officeSpec ? (record?.document[officeSpec.key] || []) : [];
  const officeItem = officeItems.find(item => item.id === officeFocus[workspace]) || officeItems[0];
  function openOffice(kind,id){
    setOfficeFocus(prev=>({...prev,[kind]:id}));setWorkspace(kind);
  }
  function addOffice(kind,item) {
    const key = officeSpecs[kind].key, doc = present.current.document, list = doc[key] || [];
    if (list.length >= officeLimits.documents) throw Error('每类文档最多可保存 100 份');
    validateOfficeItem(kind,item);
    if (!change({...doc,[key]:[...list,item]})) return;
    openOffice(kind,item.id);
  }
  function updateOffice(kind,item,options) {
    try {
      const key = officeSpecs[kind].key, doc = present.current?.document;
      if (!doc?.[key]?.some(old => old.id === item.id)) return false;
      validateOfficeItem(kind,item);
      return change({...doc,[key]:doc[key].map(old => old.id === item.id ? item : old)},options);
    } catch (error) { setError(error.message); return false; }
  }
  function importOffice(kind) {
    const project = present.current?.id;
    return run(async () => {
      const item = await api.importOffice(kind);
      if (!item) return;
      if (!project || project !== present.current?.id) throw Error('当前工程已切换，请在目标工程重新导入');
      addOffice(kind,item);
    });
  }
  const activeTabKey = useMemo(() => {
    if (modelSession) return 'model3d:'+modelId;
    if (officeItem) return workspace+":"+officeItem.id;
    if (workspace === "home" || workspace === "directory") return workspace;
    if (workspace === "canvas" && activeCanvasId) return `canvas:${activeCanvasId}`;
    if (workspace === "layers" && activeLayerId) return `layers:${activeLayerId}`;
    if (workspace === "ppt") return activePptId ? `ppt:${activePptId}` : "ppt";
    return workspace;
  }, [workspace, activeCanvasId, activeLayerId, activePptId, officeItem?.id, modelId]);

  useEffect(() => {
    if (workspace === "home" || workspace === "directory" || workspace==='model3d'&&!modelSession) return;
    if (["canvas", "layers", "prompts", "assets", "tools"].includes(workspace) && !record) return;
    const entry =
      modelSession ? {key:'model3d:'+modelId,kind:'model3d',entityId:modelId} :
      officeItem ? {key:workspace+":"+officeItem.id,kind:workspace,entityId:officeItem.id} :
      workspace === "canvas" && activeCanvasId
        ? { key: `canvas:${activeCanvasId}`, kind: "canvas", entityId: activeCanvasId }
        : workspace === "layers" && activeLayerId
          ? { key: `layers:${activeLayerId}`, kind: "layers", entityId: activeLayerId }
          : workspace === "ppt"
            ? { key: activePptId ? `ppt:${activePptId}` : "ppt", kind: "ppt", entityId: activePptId }
            : { key: workspace, kind: workspace };
    setOpenTabs(prev => {
      const tabs=officeItem || (workspace==='ppt'&&activePptId) ? prev.filter(t=>t.key!==workspace) : prev;
      return tabs.some(t=>t.key===entry.key) ? tabs : [...tabs,entry];
    });
  }, [workspace, record?.id, activeCanvasId, activeLayerId, activePptId, officeItem?.id, modelId]);

  const staticTabLabels = {
    prompts: "提示词",
    assets: "素材库",
    tools: "图像工具",
    fonts: "字体",
    settings: "设置",
    ppt: "PPT", word:"Word 文档", excel:"Excel 工作簿",
  };

  const resolvedTabs = useMemo(() => {
    const doc = record?.document;
    const canvasPages = doc ? new Map(pages.group(doc, "canvas").items.map((p) => [p.id, p])) : new Map();
    const layerPages = doc ? new Map(pages.group(doc, "layers").items.map((p) => [p.id, p])) : new Map();
    const decks = doc ? new Map((doc.presentations || []).map((d) => [d.id, d])) : new Map();
    return openTabs
      .map((tab) => {
        if(tab.kind==='model3d'){
          const session=modelSessions.get(tab.entityId);
          const item=doc?.models3d?.find(m=>m.id===tab.entityId)||session?.draft;
          return item?{...tab,label:item.name+(session?.dirty||session?.draft?' *':''),icon:'layers'}:null;
        }
        if (Object.hasOwn(officeSpecs,tab.kind) && tab.entityId) {
          const item = doc?.[officeSpecs[tab.kind].key]?.find(d => d.id === tab.entityId);
          return item ? {...tab,label:item.name,icon:tab.kind} : null;
        }
        if (tab.kind === "canvas") {
          const page = canvasPages.get(tab.entityId);
          if (!page) return null;
          return { ...tab, label: page.name || "画布", icon: "canvas" };
        }
        if (tab.kind === "layers") {
          const page = layerPages.get(tab.entityId);
          if (!page) return null;
          return { ...tab, label: page.name || "图层页", icon: "layers" };
        }
        if (tab.kind === "ppt") {
          if (tab.entityId) {
            const deck = decks.get(tab.entityId);
            if (!deck) return null;
            return { ...tab, label: deck.name || "演示文稿", icon: "ppt" };
          }
          return { ...tab, label: "PPT", icon: "ppt" };
        }
        if (["prompts", "assets", "tools"].includes(tab.kind) && !doc) return null;
        return { ...tab, label: staticTabLabels[tab.kind] || tab.kind, icon: tab.kind };
      })
      .filter(Boolean);
  }, [openTabs, record?.document, modelVersion]);

  const activateTab = (tab) => {
    if (!tab || busy) return;
    if(tab.kind==='model3d')return openModel(tab.entityId);
    if (tab.kind === "canvas" || tab.kind === "layers") {
      run(() => activatePage(tab.kind, tab.entityId));
      return;
    }
    if (tab.kind === "ppt") {
      setViewedPptId(tab.entityId||null);
      setPptFocus({ deckId: tab.entityId || null, nonce: Date.now() });
      setWorkspace("ppt");
      return;
    }
    if (Object.hasOwn(officeSpecs,tab.kind)) setOfficeFocus(prev => ({...prev,[tab.kind]:tab.entityId}));
    setWorkspace(tab.kind);
  };

  const closeTab = (key,discard=false) => {
    const tab=resolvedTabs.find(t=>t.key===key);
    if(tab?.kind==='model3d'){
      const session=modelSessions.get(tab.entityId);
      if(session?.busy)return;
      if(session?.dirty&&!discard){
        if(activeTabKey!==key){session.askClose=true;activateTab(tab);}
        else session.confirmClose();
        return;
      }
      modelSessions.delete(tab.entityId);
    }
    const index = resolvedTabs.findIndex((tab) => tab.key === key);
    const remaining = resolvedTabs.filter((tab) => tab.key !== key);
    setOpenTabs((prev) => prev.filter((tab) => tab.key !== key));
    if (activeTabKey !== key) return;
    const neighbor = remaining[Math.min(index, remaining.length - 1)];
    if (neighbor) {
      activateTab(neighbor);
    } else {
      setWorkspace(record ? "directory" : "home");
    }
  };

  const createDocumentTab = (kind) => {
    if (busy || !record) return;
    if (Object.hasOwn(officeSpecs,kind)) {
      const spec = officeSpecs[kind], count = present.current.document[spec.key]?.length || 0;
      run(() => addOffice(kind,createOffice(kind,spec.label+' '+(count+1))));
      return;
    }
    if (kind === "canvas" || kind === "layers") {
      run(async () => {
        const count = pages.group(present.current.document, kind).items.length;
        const label = pages.label(kind);
        const newId = await editPage("create", kind, null, `${label} ${count + 1}`);
        if (newId) await activatePage(kind, newId);
      });
      return;
    }
    if (kind === "ppt") {
      const doc = present.current.document;
      const decks = doc.presentations || [];
      const nextDeck = createDeck(`演示文稿 ${decks.length + 1}`, "16:9", "#1765d1");
      if (change({ ...doc, presentations: [...decks, nextDeck] }) === false) return;
      setViewedPptId(nextDeck.id);
      setPptFocus({ deckId: nextDeck.id, slideId: nextDeck.slides[0]?.id, nonce: Date.now() });
      setWorkspace("ppt");
    }
  };

  const canToggleDrawer = Boolean(
    record && !["home", "directory", "settings", "fonts"].includes(workspace),
  );
  const activeDrawerEntryId = officeItem || modelSession ? activeTabKey :
    workspace === "canvas" && activeCanvasId
      ? `canvas:${activeCanvasId}`
      : workspace === "layers" && activeLayerId
        ? `layers:${activeLayerId}`
        : workspace === "ppt" && activePptId
          ? `ppt:${activePptId}`
          : null;

  return (
    <BrandKitProvider value={brandKitValue}>
    <div className={"app-shell workspace-" + workspace}>
      <StudioHeader onOpenModel={startModel} modelBusy={!!modelSession?.busy}
        onOpenCut={openCut} cutPending={cutPendingText}
        help={()=>setHelpOpen(true)}
        openGithub={() => run(() => api.settings('sourcePage'))}
        deleteProject={deleteProject}
        rename={(name) => change({ ...present.current.document, name })}
        projects={projects}
        record={record}
        workspace={workspace}
        setWorkspace={setWorkspace}
        tabs={resolvedTabs}
        activeTabKey={activeTabKey}
        onActivateTab={activateTab}
        onCloseTab={closeTab}
        onCreateTab={createDocumentTab}
        drawerOpen={drawerOpen}
        canToggleDrawer={canToggleDrawer}
        onToggleDrawer={() => setDrawerOpen((open) => !open)}
        busy={busy}
        dirty={modelSession?modelPending:dirty}
        saveState={autosave.state}
        save={save}
        create={() => switchProject(() => api.create("未命名创作"))}
        openFolder={openFolder}
        importProject={() => switchProject(() => api.import())}
        openProject={(id) => switchProject(() => api.open(id))}
        connection={() => setConnectionOpen(true)}
        tasks={() => setTasksOpen(true)}
        taskItems={tasks}
        undo={() => run(()=>travel("undo"))}
        redo={() => run(()=>travel("redo"))}
        canUndo={Boolean(history.current.past.length)}
        canRedo={Boolean(history.current.future.length)}
        historyPast={historyMeta.current.past}
        historyFuture={historyMeta.current.future}
        jumpHistory={(dir, steps) => run(() => jumpHistory(dir, steps))}
        openPalette={() => setPaletteOpen(true)}
        openBrandKit={() => setBrandKitOpen(true)}
      />
      {preview}
      {error && (
        <div className="message error" role="alert">
          {error}
          <Button iconOnly icon="close" onClick={() => setError('')} aria-label="关闭错误">
            ×
          </Button>
        </div>
      )}
      {autosave.error&&<div className="message error save-recovery" role="alert">
        <div><strong>尚未保存到磁盘</strong><span>{autosave.error}</span><span>当前编辑仍在此窗口中。请处理错误后重试，并确认顶部显示“已保存”。</span></div>
        <Button icon="refresh" disabled={busy||autosave.state==='saving'} onClick={save}>重试保存</Button>
      </div>}
      {record?.recovered && (
        <div className="message">
          当前从上次备份恢复，请检查后保存。损坏的当前文件尚未被覆盖。
        </div>
      )}
      {record?.origin?.canvasStatus === "external-data-pending" && (
        <div className="message">
          旧版画布关联已保留。可从顶部「⋯」迁移画布内容。
        </div>
      )}
      {record?.document.migrationWarnings?.length > 0 && (
        <div className="message">
          {record.document.migrationWarnings.join("；")}
        </div>
      )}
      <main>
        {cutDialog && cutDialog.projectId===record?.id && <CutTimelineDialog dialog={cutDialog} busy={!!cutPending} progress={cutPending}
          close={()=>{if(!cutPending)setCutDialog(null);}} submit={timelineAction}/>}
        {record && toolSession?.projectId === record.id && <FormDialog title="图片处理" className="image-processing-dialog" width={1120} close={()=>setToolSession(null)}>
          <div style={{height:"min(68vh, 720px)",minHeight:360}}>
            <ImageTools key={toolSession.assetIds.join(",")+toolSession.operation} projectId={record.id} document={record.document} change={change}
              initialSourceIds={toolSession.assetIds} initialOperation={toolSession.operation}
              tasks={tasks.filter(t=>t.context?.projectId===record.id&&['local-tool','cloud-tool','semantic-analysis'].includes(t.context?.kind))} refreshTasks={refreshTasks}
              addToCanvas={addToCanvas} addToLayers={(...args)=>{if(!busyRef.current){addAssetLayer(...args);setToolSession(null);}}} />
          </div>
        </FormDialog>}
        <div className="workspace-stage">
          {drawerOpen && canToggleDrawer && (
            <DirectoryDrawer
              record={record}
              entries={folder.entries} rootPath={folder.root} activeEntryId={activeDrawerEntryId}
              onOpen={item=>openDiskItem(item,true)} onEdit={item=>openDiskItem(item)} onReveal={folder.reveal} onOpenFolder={openFolder}
              onOpenFullDirectory={() => {
                setDrawerOpen(false);
                setWorkspace("directory");
              }}
              onClose={() => setDrawerOpen(false)}
            />
          )}
          <div className="workspace-stage-main">
        {modelSession && (modelFile||modelSession.draft) ?
          <ModelStudio key={modelId} node={modelFile||modelSession.draft} session={modelSession}
            onStatus={()=>setModelVersion(v=>v+1)} close={()=>closeTab(activeTabKey,true)} apply={saveModelFile}/> :
          workspace === 'directory' ? <ProjectDirectory onOpenCut={timelineAction} cutProgress={cutDialog ? null : cutPending} onCutVideo={entry=>addAssetToCut({id:entry.id,kind:'video',name:entry.name})} key={record?.id || 'empty'} record={record} busy={busy} folder={folder} focusEntry={directoryFocus} onError={setError} onOpen={openDiskItem} onOpenFolder={openFolder} onCreateProject={()=>switchProject(()=>api.create('未命名创作'),{stay:true})}/> : workspace === 'ppt' ? <PresentationsWorkspace onDeckChange={setViewedPptId} key={record?.id||'empty'} record={record} change={change} disabled={busy} save={save} undo={()=>run(()=>travel('undo'))} redo={()=>run(()=>travel('redo'))} canUndo={Boolean(history.current.past.length)} canRedo={Boolean(history.current.future.length)} focusTarget={pptFocus} createProject={()=>switchProject(()=>api.create('演示文稿工程'),{stay:true})}/> : officeSpec ? <OfficeWorkspace key={workspace+':'+(officeItem?.id || 'empty')} kind={workspace} item={officeItem} hasProject={!!record} disabled={busy} onCreate={()=>createDocumentTab(workspace)} onImport={()=>importOffice(workspace)} onChange={(item,options)=>updateOffice(workspace,item,options)} onExport={()=>run(async()=>{if(await api.exportOffice(workspace,officeItem))setNotice('已导出 '+officeItem.name);})} createProject={()=>switchProject(()=>api.create('未命名创作'),{stay:true})}/> : workspace === 'home' ? <HomeWorkspace onOpenModel={startModel} cutPending={cutPendingText} onOpenCut={openCut} onSwitchProject={id=>switchProject(()=>api.open(id),{stay:true})} openFolder={openFolder} lastWorkspace={lastWorkspace} projects={projects} projectsReady={projectsReady} record={record} dirty={dirty} tasks={tasks} tasksReady={tasksReady} busy={busy} create={()=>switchProject(()=>api.create('未命名创作'))} open={id=>switchProject(()=>api.open(id))} renameProject={(name)=>change({ ...present.current.document, name })} deleteProject={deleteProject} navigate={setWorkspace} showTasks={()=>setTasksOpen(true)}/> : workspace === 'settings' ? <SettingsWorkspace openModels={()=>setConnectionOpen(true)} modelsOpen={connectionOpen} /> : workspace === "fonts" ? <FontWorkspace /> : record ? (
          <>
            <div className="document-heading">
              <input
                aria-label="工程名称"
                value={record.document.name}
                disabled={busy}
                onChange={(event) =>
                  change({ ...record.document, name: event.target.value })
                }
              />
              <span>
                {record.document.width} × {record.document.height} px
              </span>
            </div>
            {(workspace!=='prompts'||sync.outdated||sync.conflicts||sync.missing)?<div
              className={
                workspace === "layers" ? "workflow-toolbar composition-toolbar-placeholder" : workspace === "prompts"
                  ? "workflow-toolbar prompt-toolbar"
                  : "workflow-toolbar"
              }
            >
              <Button
                iconOnly icon="sync" aria-label={`更新引用${sync.outdated ? ` (${sync.outdated})` : ""}`}
                className="sync-action"
                disabled={busy || !sync.outdated}
                onClick={() => run(async () => {
                  const current=present.current,loaded=await allPages(current.id,current.document,'canvas');
                  if(present.current?.document!==current.document)throw Error('页面已变化，请重试');
                  change(suspendPages(syncAll(loaded)));
                  setNotice("已更新可同步引用；本地冲突保留");
                })}
              >
                更新引用{sync.outdated ? " (" + sync.outdated + ")" : ""}
              </Button>
              {sync.conflicts > 0 && (
                <span className="state-conflict">
                  {sync.conflicts} 项冲突待选择
                </span>
              )}
              {sync.missing > 0 && (
                <span className="state-missing">
                  {sync.missing} 项来源已删除
                </span>
              )}
              <div id="canvas-actions" />
            </div>:null}
            <fieldset disabled={busy} className="workspace-content">
              {workspace === "prompts" ? (
                <PromptWorkbench
                  key={record.id}
                  activeId={moduleId}
                  onSelect={setModuleId}
                  recipeId={recipeId}
                  onRecipeSelect={setRecipeId}
                  generateRecipe={generateRecipe}
                  openConnection={()=>setConnectionOpen(true)}
                  analyzeImage={analyzeImage}
                  busy={busy}
                  document={record.document}
                  change={change}
                  addToCanvas={addToCanvas}
                />
              ) : workspace === "canvas" ? (
                <InfiniteCanvas modelRequest={modelRequest} onModelOpened={()=>setModelRequest(null)}
                  key={record.id+':'+pages.group(record.document,'canvas').activeId}
                  projectId={record.id}
                  openConnection={()=>setConnectionOpen(true)}
                  showDetails={(assetId,nodeId)=>setDetailsSession({assetId,nodeId})}
                  analyzeImage={analyzeImage}
                  generate={generate}
                  refreshTasks={refreshTasks}
                  tasks={tasks.filter(
                    (t) => t.context?.projectId === record.id,
                  )}
                  disabled={busy}
                  editImages={openImageTools}
                  addToLayers={addAssetLayer}
                  addToPpt={addAssetToPpt}
                  addToCut={addAssetToCut}
                  pinAsset={setPinnedAssetId}
                  rateAsset={rateAsset}
                  document={record.document}
                  change={change}
                  openRecipe={(id) => {
                    setRecipeId(id);
                    setWorkspace("prompts");
                  }}
                />
              ) : workspace === "layers" ? (
                <LayerEditor
                  key={record.id+':'+pages.group(record.document,'layers').activeId}
                  initialPageView={pageViews.current[record.id+':'+pages.group(record.document,'layers').activeId]||record.document.compositionView}
                  onPageView={view=>{pageViews.current[record.id+':'+pages.group(record.document,'layers').activeId]=view;}}
                  projectId={record.id}
                  editHistory={{...history.current,undo:()=>run(()=>travel('undo')),redo:()=>run(()=>travel('redo'))}}
                  selected={layerSelection}
                  setSelected={setLayerSelection}
                  document={record.document}
                  change={change}
                  disabled={busy}
                />
              ) : workspace === "tools" ? (
                <ImageTools
                  key={record.id}
                  projectId={record.id}
                  tasks={tasks.filter(t => t.context?.projectId === record.id && ['local-tool', 'cloud-tool', 'semantic-analysis'].includes(t.context?.kind))}
                  refreshTasks={refreshTasks}
                  document={record.document}
                  change={change}
                  addToLayers={addAssetLayer}
                  addToCanvas={addToCanvas}
                />
              ) : (
                <AssetLibrary
                  key={record.id}
                  disabled={busy}
                  projectId={record.id}
                  analyzeImage={analyzeImage}
                  replaceLayer={replaceLayer}
                  replacementTarget={replacementTarget?{...replacementTarget,locked:inherited(record.document.layers,replacementTarget,'locked')}:null}
                  document={record.document}
                  change={change}
                  editImages={openImageTools}
                  addToCanvas={addToCanvas}
                  addToLayers={addAssetLayer}
                  addToPpt={addAssetToPpt}
                  pinAsset={setPinnedAssetId}
                  rateAsset={rateAsset}
                  extractPalette={extractBrandFromAsset}
                />
              )}
            </fieldset>
          </>
        ) : hydrating ? null : (
          <div className="empty welcome">
            <span className="eyebrow">七巧 / 创作空间</span>
            <h1>把想法，拆成可以组合的素材。</h1>
            <p>从提示词模块开始，保存每一次创作。</p>
            <div className="welcome-actions">
              <Button
                className="primary"
                disabled={busy}
                onClick={() => switchProject(() => api.create("未命名创作"))}
              >
                新建工程
              </Button>
              <Button
                disabled={busy}
                onClick={() => switchProject(() => api.import())}
              >
                导入旧工程
              </Button>
            </div>
            <span className="muted">只读导入 · 原工程保持不变</span>
          </div>
        )}
          </div>
        </div>
      </main>
      <StudioStatus
        dirty={dirty}
        notice={notice}
        record={record}
        tasks={tasks}
        openTasks={() => setTasksOpen(true)}
        connection={() => setConnectionOpen(true)}
      />
      {detailsSession&&record&&(()=>{const asset=record.document.assets.find(a=>a.id===detailsSession.assetId);return !detailsSession.library&&asset&&(!asset.kind||asset.kind==='image')?<CanvasImageViewer key={asset.id} asset={asset} assets={record.document.assets.filter(a=>!a.kind||a.kind==='image')} onRate={rateAsset} onPin={setPinnedAssetId} onSave={a=>run(async()=>{if(await api.exportAsset(record.id,present.current.document,a.id))setNotice('已保存图片');})} close={()=>setDetailsSession(null)}/>:<MaterialDetails {...detailsSession} projectId={record.id} document={record.document} change={change} close={()=>setDetailsSession(null)} editImages={openImageTools} analyzeImage={analyzeImage} addToLayers={addAssetLayer} addToCanvas={addToCanvas} rateAsset={rateAsset}/>;})()}
      {analysisOpen && record && <AnalysisDialog key={record.id+":"+(analysisSource?.assetId||"")} initialAssetId={analysisSource?.assetId} sendToCanvas={sendAnalysisToCanvas} projectId={record.id} document={record.document} change={change} tasks={tasks} refreshTasks={refreshTasks} close={() => setAnalysisOpen(false)} onSelect={setModuleId} />}
      {tasksOpen && (
        <TaskPanel
          tasks={tasks}
          refresh={refreshTasks}
          close={() => setTasksOpen(false)}
          openProject={(id) => {
            setTasksOpen(false);
            switchProject(() => api.open(id));
          }}
        />
      )}
      <HelpPanel open={helpOpen} close={()=>setHelpOpen(false)} showTasks={()=>setTasksOpen(true)}/>
      {connectionOpen && (
        <ConnectionDialog close={() => setConnectionOpen(false)} />
      )}
      {shortcutsOpen && <ShortcutsDialog close={() => setShortcutsOpen(false)} />}
      {brandKitOpen && record && (
        <BrandKitDialog
          document={record.document}
          change={change}
          onNotice={setNotice}
          close={() => setBrandKitOpen(false)}
        />
      )}
      {paletteOpen && (
        <CommandPalette onOpenCut={openCut}
          close={() => setPaletteOpen(false)}
          workspace={workspace}
            setWorkspace={setWorkspace}
          projects={projects}
          record={record}
          openProject={(id) => switchProject(() => api.open(id))}
          createProject={() => switchProject(() => api.create("未命名创作"))}
          save={save}
          dirty={dirty}
          openConnection={() => setConnectionOpen(true)}
          openTasks={() => setTasksOpen(true)}
          openBrandKit={() => setBrandKitOpen(true)}
          openShortcuts={() => setShortcutsOpen(true)}
          toggleTheme={theme.toggle}
          showDetails={(assetId) => setDetailsSession({ assetId })}
          addToCanvas={addToCanvas}
          addToLayers={addAssetLayer}
          addToPpt={addAssetToPpt}
          pinAsset={setPinnedAssetId}
          openRecipe={(id) => {
            setRecipeId(id);
            setWorkspace("prompts");
          }}
        />
      )}
      {pinnedAsset && (
        <PinReference
          asset={pinnedAsset}
          close={() => setPinnedAssetId(null)}
          onPickColor={(hex) => setNotice(`已吸取并复制颜色 ${hex}`)}
          onAddBrandColor={addBrandColor}
        />
      )}
      {notice && (
        <div className="studio-toast" role="status" aria-live="polite">
          <Icon name="checkCircle" />
          <span>{notice}</span>
          <button type="button" className="studio-toast-close" aria-label="关闭提示" onClick={() => setNotice("")}>
            <Icon name="close" />
          </button>
        </div>
      )}
    </div>
    </BrandKitProvider>
  );
}

async function mount(){
  previewBootstrap=await api.devPreview('restore');
  createRoot(document.getElementById("root")).render(
  <PreferencesProvider><ThemeProvider>
    <App />
    <UpdatePrompt />
  </ThemeProvider></PreferencesProvider>,
);
}
mount().catch(()=>{document.getElementById('root').textContent='编辑现场暂时无法恢复，请保留窗口并修复开发代码后重试。';});
