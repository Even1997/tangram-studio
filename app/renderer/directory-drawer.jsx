import React, { useMemo, useState } from "react";
import { Button, Icon } from "./components.jsx";
import { directoryGroups } from "../core/project-directory.cjs";
import { entriesOf } from "../core/directory-management.cjs";
import { entryIconOf, entryTitle } from "./directory-reader.jsx";
import { dragMaterial } from "./material-drag.js";

const ROOT_ID = "root";
const TRASH_ID = "trash";

function compareNames(a, b) {
  return entryTitle(a).localeCompare(entryTitle(b), "zh-CN", { numeric: true, sensitivity: "base" });
}

export function DirectoryDrawer({
  record,
  activeEntryId,
  onOpen,
  onOpenFullDirectory,
  onClose,
}) {
  const doc = record?.document;
  const [expanded, setExpanded] = useState(() => new Set([ROOT_ID, "cat:canvas", "cat:layers", "cat:ppt"]));

  const entries = useMemo(() => {
    if (!doc) return [];
    const groups = directoryGroups(doc);
    return entriesOf(groups, doc.directory, record?.directoryTimes);
  }, [doc, record?.directoryTimes]);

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
        <strong title={doc?.name}>{doc?.name || "当前工程"}</strong>
        <div className="directory-drawer-actions">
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
        {nodes.map((node) => {
          const { entry } = node;
          const title = entryTitle(entry);
          const isAsset = !node.isFolder && ["image", "video", "audio", "text", "model"].includes(entry.type);
          const isActive = activeEntryId === entry.id;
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
              onDragStart={isAsset ? (event) => dragMaterial(event, record.id, entry.entityId) : undefined}
              onClick={() => {
                if (node.isFolder) {
                  if (node.expandable) toggle(node.id);
                } else {
                  onOpen?.(entry);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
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
    </aside>
  );
}
