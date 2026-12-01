import React, { useEffect, useMemo, useState } from 'react';
import { DirectoryWorkspace } from './directory.jsx';
import { directoryGroups } from '../core/project-directory.cjs';
import * as pages from '../core/pages.cjs';
import {entriesOf, manageDirectory} from '../core/directory-management.cjs';
import { loadPage, loadPages, suspendPages } from './page-storage.js';

export function ProjectDirectory({ record, readProject, applyDirectory, ...actions }) {
  const document = record?.document, projectId = record?.id;
  const [snapshot, setSnapshot] = useState(null);
  const [attempt, retry] = useState(0);
  const [importProgress,setImportProgress] = useState(null);
  const [importId,setImportId] = useState(null);
  useEffect(() => {
    if(!importId)return;
    return window.tugou.onDirectoryImportProgress(progress=>{
      if(progress.id===importId)setImportProgress(progress);
    });
  },[importId]);
  useEffect(() => {
    if (!document) return;
    let active = true;
    const deferred = pages.kinds.flatMap(kind =>
      pages.group(document, kind).items.filter(page => page.ref).map(page => ({ kind, id: page.id })));
    async function read() {
      let loaded = document;
      const failed = new Set();
      for (const { kind, id } of deferred) {
        if (!active) return;
        try { loaded = await loadPage(projectId, loaded, kind, id); }
        catch { failed.add(kind + ':' + id); }
      }
      if (active && deferred.length) setSnapshot({ source: document, loaded, failed });
    }
    read();
    return () => { active = false; };
  }, [document, projectId, attempt]);
  const current = snapshot?.source === document ? snapshot : null;
  const groups = useMemo(() => directoryGroups(current?.loaded || document, current?.failed), [current, document]);
  const entries = useMemo(() => entriesOf(groups, document?.directory, record?.directoryTimes), [groups, document?.directory, record?.directoryTimes]);
  async function onManage(action, payload) {
    if (!document || actions.busy) throw Error('请等待工程就绪');
    if (action === 'export') {
      const item = entries.find(entry => entry.id === payload.id);
      if (!item || !['image','video','audio','model','text'].includes(item.type)) throw Error('请选择可导出的素材文件');
      return await window.tugou.exportAsset(projectId,document,item.entityId) ? item.id : null;
    }
    if (action === 'import') {
      const requestId=crypto.randomUUID();
      setImportId(requestId);
      try {
        const assets = await window.tugou.importDirectoryFiles(requestId);
        if (!assets.length) return null;
        const latest=readProject();
        if(latest?.id!==projectId)throw Error('当前工程已切换，请在原工程中重新导入');
        const currentEntries=latest.document===document ? entries : entriesOf(directoryGroups(latest.document),latest.document.directory,latest.directoryTimes);
        const result=manageDirectory(latest.document,currentEntries,action,{...payload,assets});
        applyDirectory(latest.document,result.document);
        return result.id;
      } finally {setImportId(null);setImportProgress(null);}
    }
    let source = document;
    if (action === 'copy' || action === 'batch' && payload.action === 'copy') {
      source = current?.loaded || document;
      const descendants = new Map(), pending = action === 'batch' ? [...new Set(payload.ids)] : [payload.id], required = {canvas:[], layers:[]};
      for (const entry of entries) {
        if (!descendants.has(entry.parentId)) descendants.set(entry.parentId, []);
        descendants.get(entry.parentId).push(entry);
      }
      const byId = new Map(entries.map(entry => [entry.id,entry]));
      for (let n=0;n<pending.length;n++) {
        const entry=byId.get(pending[n]);
        if (entry?.type==='folder') for (const child of descendants.get(entry.id)||[]) pending.push(child.id);
        else if (entry && pages.kinds.includes(entry.type)) required[entry.type].push(entry.entityId);
      }
      for (const kind of pages.kinds) if (required[kind].length) source=await loadPages(projectId, source, kind,required[kind]);
    }
    const result = manageDirectory(source, entries, action, payload);
    applyDirectory(document, suspendPages(result.document));
    return result.id;
  }
  return <>
    {current?.failed.size > 0 && <div role="status">有 {current.failed.size} 个页面暂时无法读取。<button onClick={() => { setSnapshot(null); retry(n => n + 1); }}>重新读取</button></div>}
    <DirectoryWorkspace record={record} entries={entries} onManage={onManage} importProgress={importProgress} cancelImport={()=>window.tugou.cancelDirectoryImport(importId)} {...actions}/>
  </>;
}
