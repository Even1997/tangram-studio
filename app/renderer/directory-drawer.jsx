import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button, Icon } from "./components.jsx";
import { entryIconOf, entryTitle, hasOfficeSnapshot, typeMetaOf } from "./directory-reader.jsx";
import { ContextMenu, menuAction, useContextMenu } from "./context-menu.jsx";
import { fileManagerLabel, folderName } from "../core/file-manager.cjs";
import { dragMaterial } from "./material-drag.js";

const ROOT_ID = "root";
const TRASH_ID = "trash";

function compareNames(a, b) {
  return entryTitle(a).localeCompare(entryTitle(b), "zh-CN", { numeric: true, sensitivity: "base" });
}

export function DirectoryDrawer({
  record, entries = [], rootPath,
  activeEntryId,
  onOpen,
  onEdit,
  onOpenFolder,
  onReveal,
  onOpenFullDirectory,
  onClose,
}) {
  const doc = record?.document;
  const previewTimer=useRef(null);
  useEffect(()=>()=>clearTimeout(previewTimer.current),[record?.id]);
  const menu = useContextMenu();
  const platform = window.tugou.platform;
  const [expanded, setExpanded] = useState(() => new Set([ROOT_ID]));

  const byId = useMemo(() => new Map(entries.map((item) => [item.id, item])), [entries]);

  const childrenMap = useMemo(() => {
    const map = new Map([[ROOT_ID, []]]);
    for (const item of entries) {
      if (item.trashed || item.parentId === TRASH_ID) continue;
      const pid = item.parentId && (item.parentId === ROOT_ID || byId.has(item.parentId)) ? item.parentId : ROOT_ID;
      if (!map.has(pid)) map.set(pid, []);
      map.get(pid).push(item);
    }
    return map;
  }, [entries, byId]);

  const nodes = useMemo(() => {
    const out = [];
    const walk = (folderId, depth, visited) => {
      if (visited.has(folderId)) return;
      const nextVisited = new Set(visited);
      nextVisited.add(folderId);
      const children = childrenMap.get(folderId) || [];
      const folders = [
        ...children.filter((item) => item.type === "folder" && item.system),
        ...children.filter((item) => item.type === "folder" && !item.system).sort(compareNames),
      ];
      const files = children.filter((item) => item.type !== "folder").sort(compareNames);

      for (const folder of folders) {
        const subCount = (childrenMap.get(folder.id) || []).length;
        const isOpen = subCount > 0 && expanded.has(folder.id);
        out.push({
          id: folder.id,
          entry: folder,
          depth,
          isFolder: true,
          expandable: subCount > 0,
          expanded: isOpen,
          count: subCount,
        });
        if (isOpen) walk(folder.id, depth + 1, nextVisited);
      }
      for (const file of files) {
        out.push({
          id: file.id,
          entry: file,
          depth,
          isFolder: false,
          expandable: false,
          expanded: false,
          count: null,
        });
      }
    };
    walk(ROOT_ID, 0, new Set());
    return out;
  }, [childrenMap, expanded]);

  const toggle = (id) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!record) return null;

  return (
    <aside className="directory-drawer" aria-label="工程目录侧栏">
      <header className="directory-drawer-head">
        <strong title={rootPath || doc?.name}>{folderName(rootPath, platform) || doc?.name || "当前工程"}</strong>
        <div className="directory-drawer-actions">
          {rootPath && <Button iconOnly icon="external" aria-label={fileManagerLabel(platform, true, rootPath)}
            title={fileManagerLabel(platform, true, rootPath)} onClick={() => onReveal(ROOT_ID)} />}
          <Button
            iconOnly
            icon="directory"
            aria-label="打开完整目录"
            title="打开完整目录"
            onClick={onOpenFullDirectory}
          />
          <Button
            iconOnly
            icon="close"
            aria-label="收起目录侧栏"
            title="收起 (Ctrl+B)"
            onClick={onClose}
          />
        </div>
      </header>
      <div className="directory-drawer-tree" role="tree" aria-label="快捷目录">
        {!rootPath && <Button icon="open" onClick={onOpenFolder}>打开文件夹…</Button>}
        {nodes.map((node) => {
          const { entry } = node;
          const title = entryTitle(entry);
          const isAsset = !node.isFolder && entry.entityId && ["image", "video", "audio", "text", "model"].includes(entry.type);
          const isActive = activeEntryId === entry.id || activeEntryId === entry.type+":"+entry.entityId;
          return (
            <div
              key={node.id}
              role="treeitem"
              tabIndex={0}
              aria-selected={isActive}
              aria-expanded={node.expandable ? node.expanded : undefined}
              draggable={isAsset}
              style={{ paddingLeft: 8 + node.depth * 14 }}
              className={`directory-drawer-row${node.isFolder ? " is-folder" : " is-file"}${isActive ? " is-active" : ""}`}
              title={isAsset ? `${title}（可拖入画布或图层）` : title}
              onContextMenu={(event) => menu.open(event, {entry})}
              onDragStart={isAsset ? (event) => dragMaterial(event, record.id, entry.entityId) : undefined}
              onDoubleClick={()=>{if(hasOfficeSnapshot(entry.type)){clearTimeout(previewTimer.current);onEdit?.(entry);}}}
              onClick={event => {
                clearTimeout(previewTimer.current);
                if (node.isFolder) {
                  if (node.expandable) toggle(node.id);
                } else if(event.detail>0&&hasOfficeSnapshot(entry.type)){
                  previewTimer.current=setTimeout(()=>onOpen?.(entry),450);
                } else {
                  onOpen?.(entry);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                  menu.open(event, {entry});
                } else if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  if (node.isFolder) {
                    if (node.expandable) toggle(node.id);
                  } else {
                    onOpen?.(entry);
                  }
                }
              }}
            >
              {node.isFolder ? (
                <span className={`directory-drawer-arrow${node.expandable ? "" : " is-hidden"}`} aria-hidden="true">
                  <Icon name={node.expanded ? "collapse" : "expand"} />
                </span>
              ) : (
                <span className="directory-drawer-arrow is-hidden" aria-hidden="true" />
              )}
              <span className="directory-drawer-icon" aria-hidden="true">
                <Icon name={entryIconOf(entry)} />
              </span>
              <span className="directory-drawer-label">{title}</span>
              {node.count !== null ? <span className="directory-drawer-count">{node.count}</span> : null}
            </div>
          );
        })}
      </div>
      {menu.context && <ContextMenu context={menu.context} close={menu.close}
        items={[...(menu.context.entry.type==='image'?[menuAction("image-library",typeMetaOf(menu.context.entry).openLabel,()=>onEdit(menu.context.entry))]:[]),
          menuAction("system-location", fileManagerLabel(platform, menu.context.entry.type === "folder", menu.context.entry.name),
          () => onReveal(menu.context.entry.id))]} />}
    </aside>
  );
}
