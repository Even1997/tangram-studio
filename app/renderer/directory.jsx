import {CutTimelineList} from './cut-directory.jsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, EmptyState, FormDialog, Icon, Input } from "./components.jsx";
import { ContextMenu, menuAction, menuDivider, useContextMenu } from "./context-menu.jsx";
import { Select } from "./select.jsx";
import {
  DirectoryReader,
  hasOfficeSnapshot,
  EXPORTABLE_TYPES,
  MoveDialog,
  NameDialog,
  NewTextDialog,
  PropertiesDialog,
  SafeImage,
  entryIconOf,
  entryMeta,
  entryTitle,
  formatBytes,
  formatDate,
  isKnownBytes,
  parseTimestamp,
  thumbSrcOf,
  typeMetaOf,
} from "./directory-reader.jsx";
import {fileManagerLabel, folderName} from "../core/file-manager.cjs";
import {categoryForFolder, workCategories} from "../core/work-categories.cjs";
import "./directory.css";

const ROOT_ID = "root";
const TRASH_ID = "trash";
const DRAG_MIME = "application/x-tugou-directory-entry";
const VISUAL_TYPES = new Set(["image", "video", "canvas", "layers", "ppt"]);
const DIRECT_EDITOR_TYPES = new Set(["canvas", "layers", "model3d"]);

function hasOsFiles(dataTransfer) {
  return Boolean(dataTransfer?.types && Array.from(dataTransfer.types).includes("Files"));
}

function hasDirectoryDragMime(dataTransfer) {
  return Boolean(dataTransfer?.types && Array.from(dataTransfer.types).includes(DRAG_MIME));
}

function isFolder(entry) {
  return entry?.type === "folder";
}

function isSystemFolder(entry) {
  return Boolean(entry?.type === "folder" && entry?.system);
}

function compareNames(a, b) {
  return entryTitle(a).localeCompare(entryTitle(b), "zh-CN", { numeric: true, sensitivity: "base" });
}

function defaultViewMode(items) {
  if (!items.length) return "list";
  const files = items.filter((item) => !isFolder(item));
  if (!files.length) return "list";
  let visualCount = 0;
  for (const item of files) {
    if (thumbSrcOf(item) || item.type === "image" || item.type === "video") visualCount += 1;
  }
  return visualCount >= Math.ceil(files.length / 2) && visualCount >= Math.ceil(items.length / 2)
    ? "grid"
    : "list";
}

function excerptOf(entry) {
  const raw = (entry?.summary || entry?.text || "").trim();
  return raw.replace(/\s+/g, " ");
}

export function DirectoryWorkspace({
  record,
  entries = [],
  rootPath, focusEntry, onChooseFolder, onReveal, onRefresh,
  importProgress,
  cutProgress,
  cancelImport, onOpenCut, onCutVideo,
  onManage,
  onOpen,
  onCreateProject,
  busy = false,
}) {
  const [nav, setNav] = useState({ stack: [ROOT_ID], index: 0 });
  const [expanded, setExpanded] = useState(() => new Set([ROOT_ID]));
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState("name");
  const [sortDir, setSortDir] = useState("asc");
  const [viewMode, setViewMode] = useState(null);
  const [focusedTreeId, setFocusedTreeId] = useState(ROOT_ID);
  const [focusedItemId, setFocusedItemId] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [clipboard, setClipboard] = useState(null);
  const [draggedId, setDraggedId] = useState(null);
  const [dropTargetId, setDropTargetId] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null);
  const [dialog, setDialog] = useState(null);

  const menu = useContextMenu();
  const dragStateRef = useRef(null);
  const selectionAnchorRef = useRef(null);
  const treeRefs = useRef(new Map());
  const itemRefs = useRef(new Map());
  const listRef = useRef(null);
  const noticeTimerRef = useRef(null);

  const projectId = record?.id ?? null;
  const projectName = folderName(rootPath, window.tugou.platform) || record?.document?.name || record?.name || "当前工程";
  const openedFocus = useRef(null);
  const previewTimer=useRef(null);
  const isBusy = Boolean(busy || pending);
  const systemTrash = window.tugou.platform === "darwin" ? "废纸篓" : "系统回收站";

  useEffect(() => {
    setNav({ stack: [ROOT_ID], index: 0 });
    setExpanded(new Set([ROOT_ID]));
    setQuery("");
    setSortBy("name");
    setSortDir("asc");
    setFocusedTreeId(ROOT_ID);
    setFocusedItemId(null);
    setSelectedIds([]);
    setSelectionMode(false);
    selectionAnchorRef.current = null;
    setClipboard(null);
    dragStateRef.current = null;
    setDraggedId(null);
    setDropTargetId(null);
    setError("");
    setNotice(null);
    setDialog(null);
  }, [projectId]);

  useEffect(() => () => clearTimeout(noticeTimerRef.current), []);

  const showNotice = useCallback((text, restoreId = null) => {
    setNotice({ text, restoreId });
    clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(null), restoreId ? 6500 : 1800);
  }, []);

  const list = useMemo(
    () => (Array.isArray(entries) ? entries.filter((item) => item && typeof item.id === "string") : []),
    [entries],
  );

  const byId = useMemo(() => new Map(list.map((item) => [item.id, item])), [list]);

  const parentOf = useCallback(
    (entry) => {
      if (!entry) return ROOT_ID;
      if (entry.parentId === TRASH_ID) return TRASH_ID;
      if (entry.parentId === ROOT_ID) return ROOT_ID;
      if (entry.parentId && byId.has(entry.parentId)) return entry.parentId;
      return entry.trashed ? TRASH_ID : ROOT_ID;
    },
    [byId],
  );

  const isTrashed = useCallback(
    (entry) => {
      if (!entry) return false;
      const visited = new Set();
      let cur = entry;
      while (cur && !visited.has(cur.id)) {
        visited.add(cur.id);
        if (cur.trashed === true || cur.parentId === TRASH_ID) return true;
        if (!cur.parentId || cur.parentId === ROOT_ID) return false;
        cur = byId.get(cur.parentId);
      }
      return false;
    },
    [byId],
  );

  const directTrashAncestor = useCallback(
    (entry) => {
      if (!entry) return null;
      const visited = new Set();
      let cur = entry;
      while (cur && !visited.has(cur.id)) {
        visited.add(cur.id);
        if (cur.parentId === TRASH_ID) return cur;
        if (!cur.parentId || cur.parentId === ROOT_ID) return entry.trashed ? cur : null;
        const parent = byId.get(cur.parentId);
        if (!parent) return entry.trashed ? cur : null;
        cur = parent;
      }
      return null;
    },
    [byId],
  );

  const isDescendantOrSelf = useCallback(
    (candidateId, sourceId) => {
      if (!candidateId || !sourceId) return false;
      if (candidateId === sourceId) return true;
      const visited = new Set();
      let cur = byId.get(candidateId);
      while (cur && !visited.has(cur.id)) {
        visited.add(cur.id);
        const parentId = parentOf(cur);
        if (parentId === sourceId) return true;
        if (parentId === ROOT_ID || parentId === TRASH_ID) return false;
        cur = byId.get(parentId);
      }
      return false;
    },
    [byId, parentOf],
  );

  const childrenMap = useMemo(() => {
    const map = new Map();
    map.set(ROOT_ID, []);
    map.set(TRASH_ID, []);
    for (const item of list) {
      const parentId = parentOf(item);
      if (!map.has(parentId)) map.set(parentId, []);
      map.get(parentId).push(item);
    }
    return map;
  }, [list, parentOf]);

  const folderContentsLabel = entry => entry.trashed
    ? "还原后可查看内容"
    : `${(childrenMap.get(entry.id)?.length || 0)+(entry.timelines?.length || 0)} 项`;

  const rawCurrentId = nav.stack[nav.index] || ROOT_ID;
  const currentId =
    rawCurrentId === ROOT_ID || rawCurrentId === TRASH_ID || byId.has(rawCurrentId)
      ? rawCurrentId
      : ROOT_ID;
  const currentEntry = currentId === ROOT_ID || currentId === TRASH_ID ? null : byId.get(currentId) || null;
  const [toolbarHost,setToolbarHost]=useState(null);
  const viewingFile = Boolean(currentEntry && !isFolder(currentEntry));
  const currentFolderId = viewingFile ? parentOf(currentEntry) : currentId;
  const currentFolderEntry =
    currentFolderId === ROOT_ID || currentFolderId === TRASH_ID ? null : byId.get(currentFolderId) || null;
  const inTrashView = currentId === TRASH_ID || Boolean(currentEntry && isTrashed(currentEntry));

  // Keep ancestor folders expanded whenever user navigates into a nested folder/file.
  useEffect(() => {
    setSelectedIds([]);
    setSelectionMode(false);
    selectionAnchorRef.current = null;
  }, [currentFolderId]);

  useEffect(() => {
    if (currentFolderId === ROOT_ID || currentFolderId === TRASH_ID) return;
    const toExpand = [];
    const visited = new Set();
    let cur = byId.get(currentFolderId);
    while (cur && !visited.has(cur.id)) {
      visited.add(cur.id);
      const pid = parentOf(cur);
      if (pid === TRASH_ID) return;
      toExpand.push(pid);
      if (pid === ROOT_ID) break;
      cur = byId.get(pid);
    }
    if (!toExpand.length) return;
    setExpanded((prev) => {
      if (toExpand.every((id) => prev.has(id))) return prev;
      const next = new Set(prev);
      for (const id of toExpand) next.add(id);
      return next;
    });
  }, [currentFolderId, byId, parentOf]);

  const navigateTo = useCallback((targetId, { clearQuery = false } = {}) => {
    setError("");
    if (clearQuery) setQuery("");
    setNav((prev) => {
      const current = prev.stack[prev.index];
      if (current === targetId) return prev;
      const nextStack = prev.stack.slice(0, prev.index + 1);
      nextStack.push(targetId);
      return { stack: nextStack, index: nextStack.length - 1 };
    });
  }, []);

  const replaceCurrentId = useCallback((targetId) => {
    setError("");
    setNav((prev) => {
      if (prev.stack[prev.index] === targetId) return prev;
      const nextStack = [...prev.stack];
      nextStack[prev.index] = targetId;
      return { ...prev, stack: nextStack };
    });
  }, []);

  const canGoHistoryBack = useMemo(() => {
    for (let i = nav.index - 1; i >= 0; i -= 1) {
      const id = nav.stack[i];
      if (id === ROOT_ID || id === TRASH_ID || byId.has(id)) return true;
    }
    return false;
  }, [nav, byId]);

  const canGoHistoryForward = useMemo(() => {
    for (let i = nav.index + 1; i < nav.stack.length; i += 1) {
      const id = nav.stack[i];
      if (id === ROOT_ID || id === TRASH_ID || byId.has(id)) return true;
    }
    return false;
  }, [nav, byId]);

  const canGoBack = canGoHistoryBack || currentId !== ROOT_ID;

  const goBack = useCallback(() => {
    setError("");
    for (let i = nav.index - 1; i >= 0; i -= 1) {
      const id = nav.stack[i];
      if (id === ROOT_ID || id === TRASH_ID || byId.has(id)) {
        setNav((prev) => ({ ...prev, index: i }));
        return;
      }
    }
    if (currentId === TRASH_ID) {
      navigateTo(ROOT_ID, { clearQuery: true });
    } else if (currentEntry) {
      navigateTo(parentOf(currentEntry));
    }
  }, [nav, byId, currentId, currentEntry, navigateTo, parentOf]);

  useEffect(() => {
    if (focusEntry && focusEntry !== openedFocus.current && (focusEntry.id === ROOT_ID || byId.has(focusEntry.id))) {
      openedFocus.current = focusEntry;
      navigateTo(focusEntry.id, {clearQuery:true});
    }
  }, [focusEntry, byId, navigateTo]);

  const goForward = useCallback(() => {
    setError("");
    for (let i = nav.index + 1; i < nav.stack.length; i += 1) {
      const id = nav.stack[i];
      if (id === ROOT_ID || id === TRASH_ID || byId.has(id)) {
        setNav((prev) => ({ ...prev, index: i }));
        return;
      }
    }
  }, [nav, byId]);

  const goUp = useCallback(() => {
    if (currentId === ROOT_ID) return;
    if (currentId === TRASH_ID) {
      navigateTo(ROOT_ID, { clearQuery: true });
      return;
    }
    if (currentEntry) {
      navigateTo(parentOf(currentEntry));
    }
  }, [currentId, currentEntry, navigateTo, parentOf]);

  const breadcrumbs = useMemo(() => {
    if (currentId === ROOT_ID) return [{ id: ROOT_ID, label: projectName }];
    if (currentId === TRASH_ID) return [{ id: TRASH_ID, label: "回收站" }];
    const chain = [];
    const visited = new Set();
    let cur = currentEntry;
    while (cur && !visited.has(cur.id)) {
      visited.add(cur.id);
      chain.push({ id: cur.id, label: entryTitle(cur) });
      const pid = parentOf(cur);
      if (pid === ROOT_ID) {
        chain.push({ id: ROOT_ID, label: projectName });
        break;
      }
      if (pid === TRASH_ID) {
        chain.push({ id: TRASH_ID, label: "回收站" });
        break;
      }
      cur = byId.get(pid);
    }
    return chain.reverse();
  }, [currentId, currentEntry, projectName, parentOf, byId]);

  const locationPathOf = useCallback(
    (parentId) => {
      if (parentId === ROOT_ID) return rootPath || projectName;
      if (parentId === TRASH_ID) return "回收站";
      const parts = [];
      const visited = new Set();
      let cur = byId.get(parentId);
      while (cur && !visited.has(cur.id)) {
        visited.add(cur.id);
        parts.push(entryTitle(cur));
        const pid = parentOf(cur);
        if (pid === ROOT_ID) {
          parts.push(rootPath || projectName);
          break;
        }
        if (pid === TRASH_ID) {
          parts.push("回收站");
          break;
        }
        cur = byId.get(pid);
      }
      return parts.reverse().join(window.tugou.platform === "win32" ? "\\" : "/") || projectName;
    },
    [byId, parentOf, projectName, rootPath],
  );

  const shouldOpenInEditor = useCallback(
    (entry) =>
      Boolean(
        entry &&
          onOpen &&
          DIRECT_EDITOR_TYPES.has(entry.type) &&
          !isTrashed(entry),
      ),
    [onOpen, isTrashed],
  );

  const openEntry = useCallback(
    (entry) => {
      if (!entry) return;
      if (isFolder(entry)) {
        navigateTo(entry.id, { clearQuery: true });
        return;
      }
      if (shouldOpenInEditor(entry)) {
        onOpen(entry);
        return;
      }
      navigateTo(entry.id);
    },
    [navigateTo, shouldOpenInEditor, onOpen],
  );

  const treeNodes = useMemo(() => {
    const nodes = [];
    const totalFileCount = list.reduce((n,item)=>n+(isTrashed(item)?0:isFolder(item)?item.timelines?.length||0:1),0);
    const walk = (folderId, label, icon, level, entry, visited) => {
      if (visited.has(folderId)) return;
      const nextVisited = new Set(visited);
      nextVisited.add(folderId);
      const children = childrenMap.get(folderId) || [];
      const folders = children.filter(isFolder).sort(compareNames);
      const directCount = children.length + (entry?.timelines?.length || 0);
      const isExpanded = folders.length > 0 && expanded.has(folderId);
      nodes.push({
        id: folderId,
        label,
        icon,
        level,
        entry,
        parentId: entry ? parentOf(entry) : null,
        count: folderId === ROOT_ID ? totalFileCount : directCount,
        expandable: folders.length > 0,
        expanded: isExpanded,
        isTrash: false,
      });
      if (isExpanded) {
        for (const sub of folders) {
          walk(sub.id, entryTitle(sub), entryIconOf(sub), level + 1, sub, nextVisited);
        }

      }
    };

    walk(ROOT_ID, "全部文件", "brand", 1, null, new Set());
    nodes.push({
      id: TRASH_ID,
      label: "回收站",
      icon: "delete",
      level: 1,
      entry: null,
      parentId: null,
      count: (childrenMap.get(TRASH_ID) || []).length,
      expandable: false,
      expanded: false,
      isTrash: true,
    });
    return nodes;
  }, [list, isTrashed, childrenMap, expanded, parentOf]);

  const activeTreeFocusId = treeNodes.some((node) => node.id === focusedTreeId)
    ? focusedTreeId
    : ROOT_ID;

  const focusTreeNode = useCallback((id) => {
    setFocusedTreeId(id);
    requestAnimationFrame(() => {
      const el = treeRefs.current.get(id);
      el?.focus?.();
      el?.scrollIntoView?.({ block: "nearest" });
    });
  }, []);

  const toggleTreeExpand = useCallback((folderId) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  }, []);

  // Validate clipboard against live entries (supports single and multi-item clipboard).
  const activeClipboard = useMemo(() => {
    if (!clipboard || !Array.isArray(clipboard.ids) || !clipboard.ids.length) return null;
    const liveEntries = [];
    const seen = new Set();
    for (const id of clipboard.ids) {
      if (seen.has(id)) continue;
      const entry = byId.get(id);
      if (!entry || isSystemFolder(entry) || isTrashed(entry)) continue;
      seen.add(id);
      liveEntries.push(entry);
    }
    if (!liveEntries.length) return null;
    return {
      mode: clipboard.mode,
      ids: liveEntries.map((item) => item.id),
      entries: liveEntries,
      idSet: seen,
      label: liveEntries.length === 1 ? `「${entryTitle(liveEntries[0])}」` : `${liveEntries.length} 项`,
    };
  }, [clipboard, byId, isTrashed]);

  const canPasteInto = useCallback(
    (targetFolderId) => {
      if (!activeClipboard || !onManage || isBusy) return false;
      if (targetFolderId === TRASH_ID) return false;
      const targetEntry = targetFolderId === ROOT_ID ? null : byId.get(targetFolderId);
      if (targetEntry && (!isFolder(targetEntry) || isTrashed(targetEntry))) return false;
      for (const entry of activeClipboard.entries) {
        if (isFolder(entry) && isDescendantOrSelf(targetFolderId, entry.id)) {
          return false;
        }
      }
      if (
        activeClipboard.mode === "cut" &&
        activeClipboard.entries.every((entry) => parentOf(entry) === targetFolderId)
      ) {
        return false;
      }
      return true;
    },
    [activeClipboard, onManage, isBusy, byId, isTrashed, isDescendantOrSelf, parentOf],
  );

  // Recursive search helper within a folder subtree.
  const collectSubtree = useCallback(
    (folderId) => {
      const result = [];
      const visited = new Set([folderId]);
      const queue = [...(childrenMap.get(folderId) || [])];
      while (queue.length) {
        const item = queue.shift();
        if (!item || visited.has(item.id)) continue;
        visited.add(item.id);
        result.push(item);
        if (isFolder(item)) {
          const nested = childrenMap.get(item.id);
          if (nested?.length) queue.push(...nested);
        }
      }
      return result;
    },
    [childrenMap],
  );

  const term = query.trim().toLocaleLowerCase();

  const rawFolderItems = useMemo(() => {
    if (viewingFile) return [];
    if (!term) return childrenMap.get(currentFolderId) || [];
    return collectSubtree(currentFolderId).filter((item) =>
      entryTitle(item).toLocaleLowerCase().includes(term),
    );
  }, [viewingFile, term, childrenMap, currentFolderId, collectSubtree]);

  const globalMatchCount = useMemo(() => {
    if (!term || currentFolderId === ROOT_ID || inTrashView) return 0;
    return collectSubtree(ROOT_ID).filter((item) =>
      entryTitle(item).toLocaleLowerCase().includes(term),
    ).length;
  }, [term, currentFolderId, inTrashView, collectSubtree]);

  const sortedItems = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    return [...rawFolderItems].sort((a, b) => {
      const folderDiff = Number(isFolder(b)) - Number(isFolder(a));
      if (folderDiff !== 0) return folderDiff;

      if (sortBy === "type") {
        const typeDiff = typeMetaOf(a).label.localeCompare(typeMetaOf(b).label, "zh-CN");
        if (typeDiff !== 0) return typeDiff * dir;
        return compareNames(a, b);
      }
      if (sortBy === "updatedAt") {
        const ta = parseTimestamp(a.updatedAt);
        const tb = parseTimestamp(b.updatedAt);
        const aKnown = Number.isFinite(ta);
        const bKnown = Number.isFinite(tb);
        if (aKnown !== bKnown) return aKnown ? -1 : 1;
        if (aKnown && bKnown && ta !== tb) return (ta - tb) * dir;
        return compareNames(a, b);
      }
      return compareNames(a, b) * dir;
    });
  }, [rawFolderItems, sortBy, sortDir]);

  const readerSiblings = useMemo(() => {
    if (!viewingFile || !currentEntry) return [];
    const sameType = (childrenMap.get(currentFolderId) || []).filter(
      (item) => !isFolder(item) && item.type === currentEntry.type,
    );
    const dir = sortDir === "asc" ? 1 : -1;
    return [...sameType].sort((a, b) => {
      if (sortBy === "updatedAt") {
        const ta = parseTimestamp(a.updatedAt);
        const tb = parseTimestamp(b.updatedAt);
        const aKnown = Number.isFinite(ta);
        const bKnown = Number.isFinite(tb);
        if (aKnown !== bKnown) return aKnown ? -1 : 1;
        if (aKnown && bKnown && ta !== tb) return (ta - tb) * dir;
        return compareNames(a, b);
      }
      return compareNames(a, b) * dir;
    });
  }, [viewingFile, currentEntry, childrenMap, currentFolderId, sortBy, sortDir]);

  const effectiveViewMode = viewMode || defaultViewMode(sortedItems);
  const activeFocusedItemId = sortedItems.some((item) => item.id === focusedItemId)
    ? focusedItemId
    : sortedItems[0]?.id || null;

  const isSelectableInView = useCallback(
    (entry) => {
      if (!entry) return false;
      if (inTrashView) return entry.parentId === TRASH_ID;
      return !isSystemFolder(entry) && !isTrashed(entry);
    },
    [inTrashView, isTrashed],
  );

  const selectableItems = useMemo(
    () => sortedItems.filter((item) => isSelectableInView(item)),
    [sortedItems, isSelectableInView],
  );

  const selectedEntries = useMemo(() => {
    if (!selectedIds.length || viewingFile) return [];
    const wanted = new Set(selectedIds);
    return selectableItems.filter((item) => wanted.has(item.id));
  }, [selectedIds, viewingFile, selectableItems]);

  const selectedIdSet = useMemo(
    () => new Set(selectedEntries.map((item) => item.id)),
    [selectedEntries],
  );

  const showCheckboxes = selectionMode || selectedEntries.length > 0;

  const clearSelection = useCallback((exitMode = true) => {
    setSelectedIds([]);
    selectionAnchorRef.current = null;
    if (exitMode) setSelectionMode(false);
  }, []);

  const toggleSelectEntry = useCallback(
    (entry) => {
      if (!isSelectableInView(entry)) return;
      selectionAnchorRef.current = entry.id;
      setSelectedIds((prev) =>
        prev.includes(entry.id) ? prev.filter((id) => id !== entry.id) : [...prev, entry.id],
      );
    },
    [isSelectableInView],
  );

  const selectRangeTo = useCallback(
    (entry) => {
      const targetIndex = sortedItems.findIndex((item) => item.id === entry.id);
      if (targetIndex === -1) return;
      const anchorId = selectionAnchorRef.current || activeFocusedItemId || entry.id;
      const anchorIndex = sortedItems.findIndex((item) => item.id === anchorId);
      const start = anchorIndex === -1 ? targetIndex : Math.min(anchorIndex, targetIndex);
      const end = anchorIndex === -1 ? targetIndex : Math.max(anchorIndex, targetIndex);
      const rangeIds = sortedItems
        .slice(start, end + 1)
        .filter((item) => isSelectableInView(item))
        .map((item) => item.id);
      if (!selectionAnchorRef.current) selectionAnchorRef.current = anchorId;
      setSelectedIds(rangeIds);
    },
    [sortedItems, activeFocusedItemId, isSelectableInView],
  );

  const selectAllVisible = useCallback(() => {
    const ids = selectableItems.map((item) => item.id);
    setSelectedIds(ids);
    if (ids.length) selectionAnchorRef.current = ids[0];
  }, [selectableItems]);

  const focusBrowserItem = useCallback((id) => {
    setFocusedItemId(id);
    requestAnimationFrame(() => {
      const el = itemRefs.current.get(id);
      el?.focus?.();
      el?.scrollIntoView?.({ block: "nearest" });
    });
  }, []);

  // Centralized onManage runner with error reporting.
  const runManage = useCallback(
    async (action, payload, { silentError = false } = {}) => {
      if (!onManage) throw new Error("当前未接入目录管理能力");
      setPending(true);
      setError("");
      try {
        return await onManage(action, payload);
      } catch (err) {
        const message = err?.message || String(err) || "操作失败";
        if (!silentError) setError(message);
        throw err;
      } finally {
        setPending(false);
      }
    },
    [onManage],
  );

  const handlePaste = useCallback(
    async (targetFolderId) => {
      if (!canPasteInto(targetFolderId) || !activeClipboard) return;
      const action = activeClipboard.mode === "cut" ? "move" : "copy";
      const ids = activeClipboard.ids;
      try {
        if (ids.length === 1) {
          const resultId = await runManage(action, {
            id: ids[0],
            parentId: targetFolderId,
          });
          if (targetFolderId === currentFolderId && resultId) setFocusedItemId(resultId);
        } else {
          await runManage("batch", {
            action,
            ids,
            parentId: targetFolderId,
          });
        }
        if (activeClipboard.mode === "cut") setClipboard(null);
        showNotice(
          activeClipboard.mode === "cut"
            ? `已移动${activeClipboard.label}`
            : `已复制${activeClipboard.label}`,
        );
      } catch {}
    },
    [canPasteInto, activeClipboard, runManage, currentFolderId, showNotice],
  );

  const handleSetClipboard = useCallback(
    (mode, entriesToStore) => {
      const valid = entriesToStore.filter((entry) => entry && !isSystemFolder(entry) && !isTrashed(entry));
      if (!valid.length || isBusy || !onManage) return;
      const ids = valid.map((entry) => entry.id);
      setClipboard({ mode, ids });
      clearSelection(true);
      const label = valid.length === 1 ? `「${entryTitle(valid[0])}」` : `${valid.length} 项`;
      showNotice(`${mode === "cut" ? "已剪切" : "已复制"}${label}，进入目标文件夹后可粘贴`);
    },
    [isTrashed, isBusy, onManage, clearSelection, showNotice],
  );

  const handleTrash = useCallback(
    async (entry) => {
      if (!entry || isSystemFolder(entry) || isTrashed(entry) || isBusy || !onManage) return;
      const fallbackParent = parentOf(entry);
      const shouldLeaveCurrent =
        currentId === entry.id || (currentEntry && isDescendantOrSelf(currentEntry.id, entry.id));
      try {
        const restoreId = await runManage("trash", { id: entry.id });
        setClipboard((prev) => {
          if (!prev) return null;
          const rest = prev.ids.filter((id) => id !== entry.id);
          return rest.length ? { ...prev, ids: rest } : null;
        });
        if (shouldLeaveCurrent) navigateTo(fallbackParent);
        showNotice(`已将「${entryTitle(entry)}」移入回收站`, restoreId || entry.id);
      } catch {}
    },
    [
      isTrashed,
      isBusy,
      onManage,
      parentOf,
      currentId,
      currentEntry,
      isDescendantOrSelf,
      runManage,
      navigateTo,
      showNotice,
    ],
  );

  const handleBatchTrash = useCallback(
    async (targets) => {
      const valid = targets.filter((entry) => entry && !isSystemFolder(entry) && !isTrashed(entry));
      if (!valid.length || isBusy || !onManage) return;
      if (valid.length === 1) {
        clearSelection(true);
        await handleTrash(valid[0]);
        return;
      }
      const ids = valid.map((entry) => entry.id);
      const removedSet = new Set(ids);
      try {
        await runManage("batch", { action: "trash", ids });
        setClipboard((prev) => {
          if (!prev) return null;
          const rest = prev.ids.filter((id) => !removedSet.has(id));
          return rest.length ? { ...prev, ids: rest } : null;
        });
        clearSelection(true);
        showNotice(`已将 ${ids.length} 项移入回收站`);
      } catch {}
    },
    [isTrashed, isBusy, onManage, clearSelection, handleTrash, runManage, showNotice],
  );

  const handleRestore = useCallback(
    async (id) => {
      if (!id || isBusy || !onManage) return;
      const target = byId.get(id);
      try {
        await runManage("restore", { id });
        if (currentId === id || (currentEntry && isDescendantOrSelf(currentEntry.id, id))) {
          navigateTo(TRASH_ID);
        }
        showNotice(target ? `已还原「${entryTitle(target)}」` : "已还原");
      } catch {}
    },
    [isBusy, onManage, byId, runManage, currentId, currentEntry, isDescendantOrSelf, navigateTo, showNotice],
  );

  const handleBatchRestore = useCallback(
    async (targets) => {
      const valid = targets.filter((entry) => entry && entry.parentId === TRASH_ID);
      if (!valid.length || isBusy || !onManage) return;
      if (valid.length === 1) {
        clearSelection(true);
        await handleRestore(valid[0].id);
        return;
      }
      const ids = valid.map((entry) => entry.id);
      try {
        await runManage("batch", { action: "restore", ids });
        clearSelection(true);
        showNotice(`已还原 ${ids.length} 项`);
      } catch {}
    },
    [isBusy, onManage, clearSelection, handleRestore, runManage, showNotice],
  );

  const openMkdirDialog = useCallback((parentId) => {
    setError("");
    setDialog({ kind: "mkdir", parentId });
  }, []);

  const trashCount = childrenMap.get(TRASH_ID)?.length || 0;
  const openEmptyTrash = useCallback(() => {
    const ids = (childrenMap.get(TRASH_ID) || []).map(entry => entry.id);
    if (ids.length && !isBusy && rootPath) setDialog({ kind: "emptyTrash", ids });
  }, [childrenMap, isBusy, rootPath]);

  async function confirmEmptyTrash() {
    if (isBusy || dialog?.kind !== "emptyTrash") return;
    try {
      const result = await runManage("emptyTrash", { ids: dialog.ids });
      if (!result) return;
      clearSelection(true);
      if (result.failed.length) {
        const first = result.failed[0];
        setError(`已移入${systemTrash} ${result.moved} 项，${result.failed.length} 项未能移入。${first.name ? "「" + first.name + "」" : ""}${first.message}。可重试或还原。`);
      } else {
        showNotice(result.moved ? `已将 ${result.moved} 项移入${systemTrash}` : "所选项目已移出工程回收站");
      }
    } catch {
      // runManage displays the error in the directory.
    } finally {
      setDialog(null);
    }
  }

  const openCreateDialog = useCallback((parentId, type) => {
    setError("");
    setDialog({ kind: type === "text" ? "newText" : "newWork", parentId, type });
  }, []);

  const handleImport = useCallback(
    async (parentId) => {
      if (isBusy || !onManage || parentId === TRASH_ID) return;
      try {
        const firstId = await runManage("import", { parentId });
        if (!firstId) return;
        setExpanded((prev) => new Set(prev).add(parentId));
        if (parentId === currentFolderId) setFocusedItemId(firstId);
        showNotice("已导入文件");
      } catch {}
    },
    [isBusy, onManage, runManage, currentFolderId, showNotice],
  );

  const handleExport = useCallback(
    async (entry) => {
      if (!entry || !EXPORTABLE_TYPES.has(entry.type) || isBusy || !onManage) return;
      try {
        const result = await runManage("export", { id: entry.id });
        if (result !== null && result !== undefined && result !== false) {
          showNotice(`已导出「${entryTitle(entry)}」`);
        }
      } catch {}
    },
    [isBusy, onManage, runManage, showNotice],
  );

  const handleEditText = useCallback(
    async (id, text, stamp) => {
      await runManage("editText", { id, text, stamp }, { silentError: true });
      showNotice("已保存文本");
    },
    [runManage, showNotice],
  );

  // Internal-only drag-and-drop move helpers (never accepts OS files).
  const canDragEntry = useCallback(
    (entry) => Boolean(entry && onManage && !isBusy && !isSystemFolder(entry) && !isTrashed(entry)),
    [onManage, isBusy, isTrashed],
  );

  const canDropInto = useCallback(
    (sourceId, targetFolderId) => {
      if (!sourceId || !targetFolderId || !onManage || isBusy) return false;
      if (targetFolderId === TRASH_ID) return false;
      const source = byId.get(sourceId);
      if (!canDragEntry(source)) return false;
      if (targetFolderId !== ROOT_ID) {
        const target = byId.get(targetFolderId);
        if (!target || !isFolder(target) || isTrashed(target)) return false;
      }
      if (isFolder(source) && isDescendantOrSelf(targetFolderId, source.id)) return false;
      if (parentOf(source) === targetFolderId) return false;
      return true;
    },
    [onManage, isBusy, byId, canDragEntry, isTrashed, isDescendantOrSelf, parentOf],
  );

  const clearDragState = useCallback(() => {
    dragStateRef.current = null;
    setDraggedId(null);
    setDropTargetId(null);
  }, []);

  const readDraggedId = useCallback(
    (event) => {
      const dt = event.dataTransfer;
      if (!dt || hasOsFiles(dt)) return null;
      const fromMime = typeof dt.getData === "function" ? dt.getData(DRAG_MIME) : "";
      if (fromMime) return fromMime;
      if (dragStateRef.current && dragStateRef.current.projectId === projectId) {
        return dragStateRef.current.id;
      }
      return null;
    },
    [projectId],
  );

  const handleEntryDragStart = useCallback(
    (event, entry) => {
      if (!canDragEntry(entry)) {
        event.preventDefault();
        return;
      }
      dragStateRef.current = { id: entry.id, projectId };
      setDraggedId(entry.id);
      setDropTargetId(null);
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(DRAG_MIME, entry.id);
      }
    },
    [canDragEntry, projectId],
  );

  const performDropMove = useCallback(
    async (sourceId, targetFolderId) => {
      if (!canDropInto(sourceId, targetFolderId)) return;
      const source = byId.get(sourceId);
      try {
        const movedId = await runManage("move", { id: sourceId, parentId: targetFolderId });
        setExpanded((prev) => new Set(prev).add(targetFolderId));
        if (targetFolderId === currentFolderId && movedId) setFocusedItemId(movedId);
        showNotice(`已将「${entryTitle(source)}」移动到「${locationPathOf(targetFolderId)}」`);
      } catch {}
    },
    [canDropInto, byId, runManage, currentFolderId, showNotice, locationPathOf],
  );

  const handleFolderDragOver = useCallback(
    (event, targetFolderId, highlightKey) => {
      const dt = event.dataTransfer;
      if (!dt || hasOsFiles(dt)) return;
      const activeId =
        dragStateRef.current && dragStateRef.current.projectId === projectId ? dragStateRef.current.id : null;
      const allowed = activeId
        ? canDropInto(activeId, targetFolderId)
        : hasDirectoryDragMime(dt) &&
          targetFolderId !== TRASH_ID &&
          (targetFolderId === ROOT_ID || (isFolder(byId.get(targetFolderId)) && !isTrashed(byId.get(targetFolderId))));
      if (!allowed) return;
      event.preventDefault();
      event.stopPropagation();
      dt.dropEffect = "move";
      if (dropTargetId !== highlightKey) setDropTargetId(highlightKey);
    },
    [projectId, canDropInto, byId, isTrashed, dropTargetId],
  );

  const handleFolderDragLeave = useCallback((event, highlightKey) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    setDropTargetId((prev) => (prev === highlightKey ? null : prev));
  }, []);

  const handleFolderDrop = useCallback(
    (event, targetFolderId) => {
      const dt = event.dataTransfer;
      if (!dt || hasOsFiles(dt)) return;
      const sourceId = readDraggedId(event);
      clearDragState();
      if (!sourceId || !canDropInto(sourceId, targetFolderId)) return;
      event.preventDefault();
      event.stopPropagation();
      performDropMove(sourceId, targetFolderId);
    },
    [readDraggedId, clearDragState, canDropInto, performDropMove],
  );

  const openRenameDialog = useCallback((entry) => {
    if (!entry || isSystemFolder(entry) || isTrashed(entry)) return;
    setError("");
    setDialog({ kind: "rename", entry });
  }, [isTrashed]);

  const openMoveDialog = useCallback((entry) => {
    if (!entry || isSystemFolder(entry) || isTrashed(entry)) return;
    setError("");
    setDialog({ kind: "move", entry });
  }, [isTrashed]);

  const openPropertiesFor = useCallback(
    (target) => {
      if (target === ROOT_ID) {
        setDialog({
          kind: "properties",
          info: {
            name: projectName,
            typeLabel: "根目录",
            location: rootPath || projectName,
            childCount: (childrenMap.get(ROOT_ID) || []).length,
            createdAt: record?.createdAt ?? record?.document?.createdAt,
            updatedAt: record?.updatedAt ?? record?.document?.updatedAt,
          },
        });
        return;
      }
      if (target === TRASH_ID) {
        setDialog({
          kind: "properties",
          info: {
            name: "回收站",
            typeLabel: "目录回收站",
            location: "回收站",
            childCount: (childrenMap.get(TRASH_ID) || []).length,
          },
        });
        return;
      }
      if (!target) return;
      const pid = parentOf(target);
      setDialog({
        kind: "properties",
        info: {
          name: entryTitle(target),
          typeLabel: typeMetaOf(target).label,
          location: locationPathOf(pid),
          bytes: target.bytes,
          meta: entryMeta(target),
          childCount: isFolder(target) && !target.trashed ? (childrenMap.get(target.id) || []).length : undefined,
          createdAt: target.createdAt,
          updatedAt: target.updatedAt,
        },
      });
    },
    [projectName, rootPath, childrenMap, record, parentOf, locationPathOf],
  );

  // Move dialog target folder list (non-trashed folder hierarchy).
  const moveFolderOptions = useMemo(() => {
    if (dialog?.kind !== "move" || !dialog.entry) return [];
    const source = dialog.entry;
    const sourceParent = parentOf(source);
    const options = [];
    const walk = (folderId, label, icon, depth, visited) => {
      if (visited.has(folderId)) return;
      const nextVisited = new Set(visited);
      nextVisited.add(folderId);
      const isSelfOrChild = isFolder(source) && isDescendantOrSelf(folderId, source.id);
      const isSameParent = folderId === sourceParent;
      options.push({
        id: folderId,
        label,
        icon,
        depth,
        disabled: isSelfOrChild || isSameParent,
        hint: isSameParent ? "当前位置" : isSelfOrChild ? "不可移入自身" : "",
      });
      const children = childrenMap.get(folderId) || [];
      const subFolders = [
        ...children.filter(isSystemFolder),
        ...children.filter((item) => isFolder(item) && !item.system).sort(compareNames),
      ];
      for (const sub of subFolders) {
        walk(sub.id, entryTitle(sub), entryIconOf(sub), depth + 1, nextVisited);
      }
    };
    walk(ROOT_ID, projectName, "brand", 0, new Set());
    return options;
  }, [dialog, parentOf, isDescendantOrSelf, childrenMap, projectName]);

  // Build context menu items for any target (entry / blank / tree root / tree trash).
  const contextMenuItems = useMemo(() => {
    const ctx = menu.context;
    if (!ctx) return [];
    const systemItem = (id, folder, name) => menuAction(
      "system-location", fileManagerLabel(window.tugou.platform, folder, name), () => onReveal(id),
    );

    function createItems(parentId) {
      if(byId.get(parentId)?.cutWorkspace && onOpenCut)return [menuAction('new-timeline','新建时间线',()=>onOpenCut('new'),{disabled:isBusy})];
      const category = categoryForFolder(byId.get(parentId)?.relative);
      const types = category ? [category] : Object.keys(workCategories);
      return types.map(type => menuAction("create-" + type, "新建" + workCategories[type],
        () => openCreateDialog(parentId, type), {disabled: isBusy || !onManage}));
    }
    function createItem(parentId) {
      const items = createItems(parentId);
      return items.length === 1 ? items[0] : {key:"create-file", label:"新建文件", children:items};
    }
    if (ctx.kind === "create") return createItems(ctx.folderId);
    if (ctx.kind === "root") {
      return [
        menuAction("open-root", "打开根目录", () => navigateTo(ROOT_ID, { clearQuery: true })),
        systemItem(ROOT_ID, true, rootPath),
        menuAction("bind-root", "重新关联工程文件夹…", onChooseFolder, {disabled: isBusy}),
        menuAction("mkdir-root", "新建文件夹", () => openMkdirDialog(ROOT_ID), {
          disabled: isBusy || !onManage,
        }),
        createItem(ROOT_ID),
        menuAction("import-root", "导入文件", () => handleImport(ROOT_ID), {
          disabled: isBusy || !onManage,
        }),
        menuAction("paste-root", "粘贴到根目录", () => handlePaste(ROOT_ID), {
          disabled: !canPasteInto(ROOT_ID),
        }),
        menuDivider,
        menuAction("props-root", "属性", () => openPropertiesFor(ROOT_ID)),
      ];
    }

    if (ctx.kind === "trash") {
      return [
        menuAction("open-trash", "打开回收站", () => navigateTo(TRASH_ID, { clearQuery: true })),
        menuAction("empty-trash", "清空工程回收站…", openEmptyTrash, { disabled: !trashCount || isBusy }),
      ];
    }

    if (ctx.kind === "blank") {
      const targetFolderId = ctx.folderId || currentFolderId;
      const folderInTrash = targetFolderId === TRASH_ID || Boolean(byId.get(targetFolderId) && isTrashed(byId.get(targetFolderId)));
      const sortSubmenu = [
        menuAction("sort-name", `按名称排序${sortBy === "name" ? (sortDir === "asc" ? "（升序）" : "（降序）") : ""}`, () => {
          setSortDir(sortBy === "name" && sortDir === "asc" ? "desc" : "asc");
          setSortBy("name");
        }),
        menuAction("sort-type", `按类型排序${sortBy === "type" ? (sortDir === "asc" ? "（升序）" : "（降序）") : ""}`, () => {
          setSortDir(sortBy === "type" && sortDir === "asc" ? "desc" : "asc");
          setSortBy("type");
        }),
        menuAction("sort-updated", `按修改时间排序${sortBy === "updatedAt" ? (sortDir === "desc" ? "（降序）" : "（升序）") : ""}`, () => {
          setSortDir(sortBy === "updatedAt" && sortDir === "desc" ? "asc" : "desc");
          setSortBy("updatedAt");
        }),
      ];
      if (folderInTrash) {
        return [
          ...(targetFolderId === TRASH_ID ? [menuAction("empty-trash", "清空工程回收站…", openEmptyTrash, { disabled: !trashCount || isBusy }), menuDivider] : []),
          ...sortSubmenu,
          menuDivider,
          menuAction("props-blank", "属性", () =>
            openPropertiesFor(targetFolderId === TRASH_ID ? TRASH_ID : byId.get(targetFolderId)),
          ),
        ];
      }
      return [
        systemItem(targetFolderId, true, byId.get(targetFolderId)?.name || rootPath),
        menuAction("refresh-disk", "刷新磁盘目录", onRefresh, {disabled: isBusy}),
        menuAction("mkdir-blank", "新建文件夹", () => openMkdirDialog(targetFolderId), {
          disabled: isBusy || !onManage,
        }),
        createItem(targetFolderId),
        menuAction("import-blank", "导入文件", () => handleImport(targetFolderId), {
          disabled: isBusy || !onManage,
        }),
        menuAction(
          "paste-blank",
          activeClipboard ? `粘贴${activeClipboard.label}` : "粘贴",
          () => handlePaste(targetFolderId),
          { disabled: !canPasteInto(targetFolderId) },
        ),
        menuDivider,
        ...sortSubmenu,
        menuDivider,
        menuAction("props-blank", "属性", () =>
          openPropertiesFor(targetFolderId === ROOT_ID ? ROOT_ID : byId.get(targetFolderId)),
        ),
      ];
    }

    if (ctx.kind === "entry") {
      const entry = byId.get(ctx.id);
      if (!entry) return [];

      if (!ctx.inReader && !ctx.inTree && selectedEntries.length > 1 && selectedIdSet.has(entry.id)) {
        const count = selectedEntries.length;
        if (inTrashView) {
          return [
            menuAction("batch-restore", `还原所选 (${count} 项)`, () => handleBatchRestore(selectedEntries), {
              disabled: isBusy || !onManage,
            }),
            menuDivider,
            menuAction("batch-clear", "取消选择", () => clearSelection(true)),
          ];
        }
        return [
          menuAction("batch-copy", `复制所选 (${count} 项)`, () => handleSetClipboard("copy", selectedEntries), {
            disabled: isBusy || !onManage,
          }),
          menuAction("batch-cut", `剪切所选 (${count} 项)`, () => handleSetClipboard("cut", selectedEntries), {
            disabled: isBusy || !onManage,
          }),
          menuDivider,
          menuAction("batch-trash", `移入回收站 (${count} 项)`, () => handleBatchTrash(selectedEntries), {
            danger: true,
            disabled: isBusy || !onManage,
          }),
          menuDivider,
          menuAction("batch-clear", "取消选择", () => clearSelection(true)),
        ];
      }

      const folder = isFolder(entry);
      const sys = isSystemFolder(entry);
      const trashed = isTrashed(entry);
      const restoreAnchor = trashed ? directTrashAncestor(entry) : null;
      const typeMeta = typeMetaOf(entry);

      if (trashed) {
        const items = [];
        if (folder) {
          items.push(menuAction("open-folder", "打开文件夹", () => navigateTo(entry.id, { clearQuery: true })));
        } else {
          if (!ctx.inReader) {
            items.push(menuAction("read-file", "查看内容", () => navigateTo(entry.id)));
          }
        }
        if (restoreAnchor) {
          items.push(menuDivider);
          items.push(
            menuAction(
              "restore",
              restoreAnchor.id === entry.id ? "还原" : `还原所属文件夹「${entryTitle(restoreAnchor)}」`,
              () => handleRestore(restoreAnchor.id),
              { disabled: isBusy || !onManage },
            ),
          );
        }
        items.push(menuDivider);
        items.push(menuAction("props", "属性", () => openPropertiesFor(entry)));
        return items;
      }

      if (sys) {
        return [
          menuAction("open-folder", "打开文件夹", () => navigateTo(entry.id, { clearQuery: true })),
          menuAction("mkdir-sub", "新建子文件夹", () => openMkdirDialog(entry.id), {
            disabled: isBusy || !onManage,
          }),
          createItem(entry.id),
          menuAction("import-sub", "导入文件", () => handleImport(entry.id), {
            disabled: isBusy || !onManage,
          }),
          menuAction(
            "paste-in",
            activeClipboard ? `粘贴${activeClipboard.label}到此` : "粘贴到此文件夹",
            () => handlePaste(entry.id),
            { disabled: !canPasteInto(entry.id) },
          ),
          menuDivider,
          menuAction("props", "属性", () => openPropertiesFor(entry)),
        ];
      }

      const items = [];
      if (folder) {
        items.push(menuAction("open-folder", "打开文件夹", () => navigateTo(entry.id, { clearQuery: true })));
        items.push(systemItem(entry.id, true, entry.name));
        items.push(
          menuAction("mkdir-sub", "新建子文件夹", () => openMkdirDialog(entry.id), {
            disabled: isBusy || !onManage,
          }),
        );
        items.push(
          createItem(entry.id),
        );
        items.push(
          menuAction("import-sub", "导入文件", () => handleImport(entry.id), {
            disabled: isBusy || !onManage,
          }),
        );
        items.push(
          menuAction(
            "paste-in",
            activeClipboard ? `粘贴${activeClipboard.label}到此` : "粘贴到此文件夹",
            () => handlePaste(entry.id),
            { disabled: !canPasteInto(entry.id) },
          ),
        );
      } else {
        if (!ctx.inReader && !shouldOpenInEditor(entry)) {
          items.push(menuAction("read-file", "查看内容", () => navigateTo(entry.id)));
        }
        if(entry.type==="video"&&onCutVideo)items.push(menuAction("cut-video","加入剪辑",()=>onCutVideo(entry),{disabled:isBusy}));
        if (entry.type !== "file") {
          items.push(menuAction("open-editor", typeMeta.openLabel, () => onOpen?.(entry), { disabled: !onOpen }));
        }
        items.push(systemItem(entry.id, false, entry.name));
        if (EXPORTABLE_TYPES.has(entry.type)) {
          items.push(
            menuAction("export-file", "导出文件", () => handleExport(entry), {
              disabled: isBusy || !onManage,
            }),
          );
        }
      }

      items.push(menuDivider);
      items.push(
        menuAction("rename", "重命名", () => openRenameDialog(entry), {
          disabled: isBusy || !onManage,
        }),
      );
      items.push(
        menuAction("cut", "剪切", () => handleSetClipboard("cut", [entry]), {
          disabled: isBusy || !onManage,
        }),
      );
      items.push(
        menuAction("copy", "复制", () => handleSetClipboard("copy", [entry]), {
          disabled: isBusy || !onManage,
        }),
      );
      items.push(
        menuAction("move", "移动到…", () => openMoveDialog(entry), {
          disabled: isBusy || !onManage,
        }),
      );
      items.push(menuDivider);
      items.push(
        menuAction("trash", "移入回收站", () => handleTrash(entry), {
          danger: true,
          disabled: isBusy || !onManage,
        }),
      );
      items.push(menuDivider);
      items.push(menuAction("props", "属性", () => openPropertiesFor(entry)));
      return items;
    }

    return [];
  }, [
    menu.context, onCutVideo, onOpenCut,
    openEmptyTrash,
    trashCount,
    navigateTo,
    openMkdirDialog,
    openCreateDialog,
    handleImport,
    handleExport,
    isBusy,
    onManage,
    onReveal,
    onRefresh,
    onChooseFolder,
    rootPath,
    handlePaste,
    canPasteInto,
    openPropertiesFor,
    currentFolderId,
    byId,
    isTrashed,
    sortBy,
    sortDir,
    activeClipboard,
    directTrashAncestor,
    onOpen,
    shouldOpenInEditor,
    handleRestore,
    openRenameDialog,
    openMoveDialog,
    handleTrash,
    handleBatchTrash,
    handleBatchRestore,
    handleSetClipboard,
    selectedEntries,
    selectedIdSet,
    inTrashView,
    clearSelection,
    showNotice,
  ]);

  // Scoped workspace keyboard shortcuts (no global window listeners).
  const handleWorkspaceKeyDown = (event) => {
    if (dialog || menu.context) return;
    const target = event.target;
    if (target?.closest?.('input:not([type="checkbox"]),textarea,select,[contenteditable="true"],[role="dialog"]')) return;

    const mod = event.ctrlKey || event.metaKey;
    if (mod && !event.altKey && !event.shiftKey && !viewingFile) {
      const lower = event.key.toLowerCase();
      if (lower === "a") {
        event.preventDefault();
        selectAllVisible();
        return;
      }
      if (lower === "v" && canPasteInto(currentFolderId)) {
        event.preventDefault();
        handlePaste(currentFolderId);
        return;
      }
      if (lower === "c" && selectedEntries.length > 0 && !inTrashView && !window.getSelection?.()?.toString()) {
        event.preventDefault();
        handleSetClipboard("copy", selectedEntries);
        return;
      }
      if (lower === "x" && selectedEntries.length > 0 && !inTrashView) {
        event.preventDefault();
        handleSetClipboard("cut", selectedEntries);
        return;
      }
    }

    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      if (event.key === "ArrowLeft" && canGoBack) {
        event.preventDefault();
        goBack();
        return;
      }
      if (event.key === "ArrowRight" && canGoHistoryForward) {
        event.preventDefault();
        goForward();
        return;
      }
    }
    if (event.key === "Escape") {
      if (selectedEntries.length > 0 || selectionMode) {
        event.preventDefault();
        clearSelection(true);
        return;
      }
      if (viewingFile) {
        event.preventDefault();
        goBack();
        return;
      }
    }
    if (event.key === "Delete" && !viewingFile && selectedEntries.length > 0 && !inTrashView) {
      event.preventDefault();
      handleBatchTrash(selectedEntries);
      return;
    }
    if (event.key === "Backspace" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (currentId !== ROOT_ID) {
        event.preventDefault();
        goUp();
      }
    }
  };

  const handleTreeKeyDown = (event, node, index) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = treeNodes[Math.min(treeNodes.length - 1, index + 1)];
      if (next) focusTreeNode(next.id);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      const prev = treeNodes[Math.max(0, index - 1)];
      if (prev) focusTreeNode(prev.id);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      if (treeNodes[0]) focusTreeNode(treeNodes[0].id);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      const last = treeNodes[treeNodes.length - 1];
      if (last) focusTreeNode(last.id);
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      if (node.expandable && !node.expanded) {
        setExpanded((prev) => new Set(prev).add(node.id));
      } else if (node.expandable && node.expanded && treeNodes[index + 1]?.level > node.level) {
        focusTreeNode(treeNodes[index + 1].id);
      } else {
        navigateTo(node.id, { clearQuery: true });
        if (activeFocusedItemId) focusBrowserItem(activeFocusedItemId);
      }
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (node.expandable && node.expanded) {
        toggleTreeExpand(node.id);
      } else if (node.parentId) {
        focusTreeNode(node.parentId);
      }
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      navigateTo(node.id, { clearQuery: true });
      return;
    }
    if (event.key === "F2" && node.entry && !isSystemFolder(node.entry)) {
      event.preventDefault();
      openRenameDialog(node.entry);
      return;
    }
    if (event.key === "Delete" && node.entry && !isSystemFolder(node.entry)) {
      event.preventDefault();
      event.stopPropagation();
      handleTrash(node.entry);
      return;
    }
    if ((event.shiftKey && event.key === "F10") || event.key === "ContextMenu") {
      event.preventDefault();
      menu.open(
        event,
        node.id === ROOT_ID ? { kind: "root" } : node.isTrash ? { kind: "trash" } : { kind: "entry", id: node.id, inTree: true },
      );
    }
  };

  const getGridColumns = () => {
    if (effectiveViewMode !== "grid" || !listRef.current) return 1;
    const cols = getComputedStyle(listRef.current).gridTemplateColumns;
    if (!cols || cols === "none") return 1;
    return Math.max(1, cols.trim().split(/\s+/).filter(Boolean).length);
  };

  const handleBrowserItemClick = (event, entry) => {
    clearTimeout(previewTimer.current);
    setFocusedItemId(entry.id);
    if (event.shiftKey) {
      event.preventDefault();
      selectRangeTo(entry);
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      toggleSelectEntry(entry);
      return;
    }
    if (selectionMode && isSelectableInView(entry)) {
      toggleSelectEntry(entry);
      return;
    }
    if (selectedIds.length) clearSelection(false);
    selectionAnchorRef.current = entry.id;
    // Keep the card under the pointer until a possible second click reaches it.
    if(event.detail>0&&hasOfficeSnapshot(entry.type)&&!isTrashed(entry)){
      previewTimer.current=setTimeout(()=>openEntry(entry),450);
    }else openEntry(entry);
  };

  useEffect(()=>()=>clearTimeout(previewTimer.current),[projectId,currentId]);
  const editOnDoubleClick=(event,entry)=>{
    if(!entry||!hasOfficeSnapshot(entry.type)||isTrashed(entry)||isBusy||selectionMode||
       event.shiftKey||event.ctrlKey||event.metaKey||event.target.closest('button'))return;
    clearTimeout(previewTimer.current);
    onOpen?.(entry);
  };

  const handleBrowserItemKeyDown = (event, entry, index) => {
    const mod = event.ctrlKey || event.metaKey;
    const trashed = isTrashed(entry);
    const mutable = !isSystemFolder(entry) && !trashed && !isBusy && Boolean(onManage);
    const batchTargets = selectedEntries.length > 1 && selectedIdSet.has(entry.id) ? selectedEntries : null;

    if (mod && event.key.toLowerCase() === "x" && (batchTargets ? !inTrashView : mutable)) {
      event.preventDefault();
      event.stopPropagation();
      handleSetClipboard("cut", batchTargets || [entry]);
      return;
    }
    if (mod && event.key.toLowerCase() === "c" && (batchTargets ? !inTrashView : mutable)) {
      if (!window.getSelection?.()?.toString()) {
        event.preventDefault();
        event.stopPropagation();
        handleSetClipboard("copy", batchTargets || [entry]);
      }
      return;
    }
    if (mod && event.key.toLowerCase() === "v" && canPasteInto(currentFolderId)) {
      event.preventDefault();
      event.stopPropagation();
      handlePaste(currentFolderId);
      return;
    }
    if (event.key === " " && (selectionMode || selectedEntries.length > 0) && isSelectableInView(entry)) {
      event.preventDefault();
      event.stopPropagation();
      toggleSelectEntry(entry);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openEntry(entry);
      return;
    }
    if (event.key === "F2" && mutable && !batchTargets) {
      event.preventDefault();
      openRenameDialog(entry);
      return;
    }
    if (event.key === "Delete" && (batchTargets ? !inTrashView : mutable)) {
      event.preventDefault();
      event.stopPropagation();
      if (batchTargets) handleBatchTrash(batchTargets);
      else handleTrash(entry);
      return;
    }
    if ((event.shiftKey && event.key === "F10") || event.key === "ContextMenu") {
      event.preventDefault();
      menu.open(event, { kind: "entry", id: entry.id });
      return;
    }
    if (effectiveViewMode === "list") {
      if (event.key === "ArrowRight") {
        event.preventDefault();
        openEntry(entry);
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        if (currentFolderId !== ROOT_ID) goUp();
        else focusTreeNode(activeTreeFocusId);
        return;
      }
    }

    const cols = getGridColumns();
    let nextIndex = null;
    if (event.key === "ArrowDown") nextIndex = Math.min(sortedItems.length - 1, index + cols);
    else if (event.key === "ArrowUp") nextIndex = Math.max(0, index - cols);
    else if (event.key === "ArrowRight" && effectiveViewMode === "grid") {
      nextIndex = Math.min(sortedItems.length - 1, index + 1);
    } else if (event.key === "ArrowLeft" && effectiveViewMode === "grid") {
      if (index === 0 && currentFolderId !== ROOT_ID) {
        event.preventDefault();
        goUp();
        return;
      }
      nextIndex = Math.max(0, index - 1);
    } else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = sortedItems.length - 1;

    if (nextIndex !== null && nextIndex !== index) {
      event.preventDefault();
      focusBrowserItem(sortedItems[nextIndex].id);
    }
  };

  const toggleSortColumn = (field) => {
    if (sortBy === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(field);
      setSortDir(field === "updatedAt" ? "desc" : "asc");
    }
  };

  if (!record) {
    return (
      <section className="directory-workspace is-empty-project" aria-label="目录">
        <EmptyState
          icon="open"
          title="未选择工程"
          description="打开已有工程或新建工程后，即可在此按文件夹浏览与管理全部内容。"
        >
          {onCreateProject ? (
            <Button primary icon="add" disabled={isBusy} onClick={onCreateProject}>
              新建工程
            </Button>
          ) : null}
        </EmptyState>
      </section>
    );
  }

  const previewPpt = viewingFile && currentEntry.type === "ppt" && !inTrashView;
  const systemLocationLabel = fileManagerLabel(window.tugou.platform, !viewingFile, currentEntry?.name || rootPath);
  const restoreAnchorForReader = viewingFile && inTrashView ? directTrashAncestor(currentEntry) : null;
  async function createFile(name, text) {
    const id = await runManage("createFile", {parentId:dialog.parentId, type:dialog.type, name, text}, {silentError:true});
    if (!id) return;
    const parentId = dialog.parentId === ROOT_ID ? "disk:" + workCategories[dialog.type] : dialog.parentId;
    navigateTo(parentId, {clearQuery:true});
    setFocusedItemId(id);
    showNotice("已创建" + workCategories[dialog.type]);
  }

  const currentCategory = categoryForFolder(currentFolderEntry?.relative);
  const createLabel = currentCategory ? "新建" + workCategories[currentCategory] : "新建文件";
  const folderActionDisabled = isBusy || !onManage || inTrashView;

  return (
    <section className="directory-workspace" aria-label="目录" onKeyDown={handleWorkspaceKeyDown}>
      <aside className="directory-tree-pane" aria-label="目录树">
        <div className="directory-tree" role="tree" aria-label="目录树">
          {treeNodes.map((node, index) => {
            const isSelected = node.id === currentFolderId;
            const isTabStop = activeTreeFocusId === node.id;
            const isCut = activeClipboard?.mode === "cut" && activeClipboard.idSet.has(node.id);
            const draggable = canDragEntry(node.entry);
            const dropKey = `tree::${node.id}`;
            const isFolderTarget = !node.isTrash;
            const isDropOver = dropTargetId === dropKey;
            const isDragging = draggedId === node.id;
            const isEmptyFolder = !node.isTrash && node.id !== ROOT_ID && node.count === 0;

            return (
              <React.Fragment key={node.id}>
                {node.isTrash ? <div className="directory-tree-divider" role="separator" /> : null}
                <div
                  ref={(el) => {
                    if (el) treeRefs.current.set(node.id, el);
                    else treeRefs.current.delete(node.id);
                  }}
                  role="treeitem"
                  tabIndex={isTabStop ? 0 : -1}
                  draggable={draggable}
                  aria-level={node.level}
                  aria-selected={isSelected}
                  aria-expanded={node.expandable ? node.expanded : undefined}
                  style={{ paddingLeft: 6 + (node.level - 1) * 14 }}
                  className={`directory-tree-row${node.isTrash ? " is-trash" : ""}${isEmptyFolder ? " is-empty" : ""}${isSelected ? " is-selected" : ""}${isCut ? " is-cut" : ""}${isDragging ? " is-dragging" : ""}${isDropOver ? " is-drop-target" : ""}`}
                  onFocus={() => setFocusedTreeId(node.id)}
                  onKeyDown={(event) => handleTreeKeyDown(event, node, index)}
                  onClick={() => {
                    setFocusedTreeId(node.id);
                    navigateTo(node.id, { clearQuery: true });
                  }}
                  onDragStart={draggable ? (event) => handleEntryDragStart(event, node.entry) : undefined}
                  onDragEnd={draggable ? clearDragState : undefined}
                  onDragOver={isFolderTarget ? (event) => handleFolderDragOver(event, node.id, dropKey) : undefined}
                  onDragLeave={isFolderTarget ? (event) => handleFolderDragLeave(event, dropKey) : undefined}
                  onDrop={isFolderTarget ? (event) => handleFolderDrop(event, node.id) : undefined}
                  onContextMenu={(event) =>
                    menu.open(
                      event,
                      node.id === ROOT_ID
                        ? { kind: "root" }
                        : node.isTrash
                          ? { kind: "trash" }
                          : { kind: "entry", id: node.id, inTree: true },
                    )
                  }
                >
                  {!node.isTrash ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      className={`directory-tree-disclosure${node.expandable ? "" : " is-placeholder"}`}
                      aria-hidden={!node.expandable || undefined}
                      aria-label={node.expanded ? `折叠 ${node.label}` : `展开 ${node.label}`}
                      disabled={!node.expandable}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (node.expandable) toggleTreeExpand(node.id);
                      }}
                    >
                      <Icon name={node.expanded ? "collapse" : "expand"} />
                    </button>
                  ) : null}
                  <span className="directory-tree-icon" aria-hidden="true">
                    <Icon name={node.icon} />
                  </span>
                  <span className="directory-tree-label" title={node.label}>
                    {node.label}
                  </span>
                  {node.count !== null ? <span className="directory-tree-count">{node.count}</span> : null}
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </aside>

      <div className="directory-main">
        <header className={currentId === ROOT_ID ? "directory-toolbar is-root" : "directory-toolbar"}>
          {(currentId !== ROOT_ID || canGoBack) && <div className="directory-nav-left">
            <Button
              iconOnly
              icon="back"
              aria-label="返回"
              title="返回 (Alt+←)"
              disabled={!canGoBack}
              onClick={goBack}
            />
            {currentId !== ROOT_ID && <>
              <nav className="directory-breadcrumbs" aria-label="目录路径">
                <ol>
                  {breadcrumbs.map((crumb, index) => {
                    const isLast = index === breadcrumbs.length - 1;
                    return (
                      <li key={crumb.id}>
                        {index > 0 ? (
                          <span className="directory-crumb-sep" aria-hidden="true">
                            /
                          </span>
                        ) : null}
                        {isLast ? (
                          <span className="directory-crumb-current" aria-current="page" title={crumb.label}>
                            {previewPpt ? crumb.label.replace(/\.(?:tangram|tugou)-ppt$/i, "") : crumb.label}
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="directory-crumb-btn"
                            title={crumb.label}
                            onClick={() => navigateTo(crumb.id, { clearQuery: true })}
                          >
                            {crumb.label}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </nav>
              {currentFolderEntry?.cutWorkspace && onOpenCut && <>
                <Button primary icon="add" disabled={isBusy || !!cutProgress} onClick={()=>onOpenCut('new')}>新建时间线</Button>
                <Button icon="import" disabled={isBusy || !!cutProgress} onClick={()=>onOpenCut('import')}>导入剪辑工程</Button>
              </>}
              <Button iconOnly icon="refresh" aria-label="刷新磁盘目录" title="刷新磁盘目录" disabled={isBusy} onClick={onRefresh}/>
              {rootPath && !inTrashView && (
                <Button iconOnly icon="external" className="directory-system-location" aria-label={systemLocationLabel} title={systemLocationLabel} onClick={() => onReveal(currentId)}/>
              )}
            </>}
          </div>}

          {previewPpt && <div className="directory-preview-actions" ref={setToolbarHost}/>}
          {!viewingFile ? (
            <div className="directory-toolbar-controls">
              <Input
                className="directory-search"
                prefix={<Icon name="search" />}
                allowClear
                aria-label="按名称搜索"
                placeholder="按名称搜索"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && query) {
                    event.stopPropagation();
                    setQuery("");
                  }
                }}
              />
              <Select
                className="directory-sort-select"
                aria-label="排序方式"
                value={sortBy}
                onChange={(event) => setSortBy(event.target.value)}
              >
                <option value="name">名称</option>
                <option value="type">类型</option>
                <option value="updatedAt">修改时间</option>
              </Select>
              <Button
                iconOnly
                icon={sortDir === "asc" ? "up" : "down"}
                aria-label={sortDir === "asc" ? "当前升序，切换降序" : "当前降序，切换升序"}
                title={sortDir === "asc" ? "升序" : "降序"}
                onClick={() => setSortDir((prev) => (prev === "asc" ? "desc" : "asc"))}
              />
              {(!currentFolderEntry?.cutWorkspace || sortedItems.length > 0) && <>
              <div className="directory-view-switch" role="group" aria-label="视图方式">
                <Button
                  iconOnly
                  icon="align"
                  aria-label="列表视图"
                  aria-pressed={effectiveViewMode === "list"}
                  onClick={() => setViewMode("list")}
                />
                <Button
                  iconOnly
                  icon="matrix"
                  aria-label="缩略图视图"
                  aria-pressed={effectiveViewMode === "grid"}
                  onClick={() => setViewMode("grid")}
                />
              </div>
              <Button
                type="default"
                icon="selection"
                className="directory-multiselect-btn"
                aria-label={selectionMode ? "退出多选" : "多选"} title={selectionMode ? "退出多选" : "多选"}
                aria-pressed={selectionMode}
                disabled={selectableItems.length === 0 && !selectionMode}
                onClick={() => {
                  if (selectionMode) clearSelection(true);
                  else setSelectionMode(true);
                }}
              >
                {selectionMode ? "退出多选" : "多选"}
              </Button>
              </>}
              {!inTrashView && !currentFolderEntry?.cutWorkspace ? (
                <>
                  <Button
                    type="default"
                    icon="add"
                    className="directory-mkdir-btn"
                    aria-label="新建文件夹" title="新建文件夹"
                    disabled={folderActionDisabled}
                    onClick={() => openMkdirDialog(currentFolderId)}
                  >
                    新建文件夹
                  </Button>
                  <Button
                    type="default"
                    icon="add"
                    aria-label={createLabel} title={createLabel}
                    disabled={folderActionDisabled}
                    onClick={event => currentCategory ? openCreateDialog(currentFolderId, currentCategory)
                      : menu.open(event, {kind:"create", folderId:currentFolderId})}
                  >
                    {createLabel}
                  </Button>
                  <Button
                    type="default"
                    icon="import"
                    aria-label="导入文件" title="导入文件"
                    disabled={folderActionDisabled}
                    onClick={() => handleImport(currentFolderId)}
                  >
                    导入文件
                  </Button>
                </>
              ) : null}
              <Button
                iconOnly
                icon="more"
                aria-label="当前目录更多操作"
                onClick={(event) => menu.open(event, { kind: "blank", folderId: currentFolderId })}
              />
            </div>
          ) : null}
        </header>

        {selectedEntries.length > 0 && !viewingFile ? (
          <div className="directory-batch-bar" role="region" aria-label="批量操作">
            <span className="directory-batch-count">已选 {selectedEntries.length} 项</span>
            <div className="directory-batch-actions">
              {selectedEntries.length < selectableItems.length ? (
                <Button size="small" onClick={selectAllVisible}>
                  全选 ({selectableItems.length})
                </Button>
              ) : null}
              {inTrashView ? (
                <Button
                  primary
                  size="small"
                  icon="undo"
                  disabled={isBusy || !onManage}
                  onClick={() => handleBatchRestore(selectedEntries)}
                >
                  还原
                </Button>
              ) : (
                <>
                  <Button
                    size="small"
                    icon="copy"
                    disabled={isBusy || !onManage}
                    onClick={() => handleSetClipboard("copy", selectedEntries)}
                  >
                    复制
                  </Button>
                  <Button
                    size="small"
                    icon="replace"
                    disabled={isBusy || !onManage}
                    onClick={() => handleSetClipboard("cut", selectedEntries)}
                  >
                    剪切
                  </Button>
                  <Button
                    danger
                    size="small"
                    icon="delete"
                    disabled={isBusy || !onManage}
                    onClick={() => handleBatchTrash(selectedEntries)}
                  >
                    移入回收站
                  </Button>
                </>
              )}
              <Button size="small" onClick={() => clearSelection(true)}>
                取消
              </Button>
            </div>
          </div>
        ) : null}

        {activeClipboard && !viewingFile ? (
          <div className="directory-clipboard-bar" role="status">
            <Icon name={activeClipboard.mode === "cut" ? "replace" : "copy"} />
            <span>
              {activeClipboard.mode === "cut" ? "已剪切" : "已复制"}
              {activeClipboard.label}
            </span>
            <div className="directory-clipboard-actions">
              <Button
                primary
                size="small"
                disabled={!canPasteInto(currentFolderId)}
                onClick={() => handlePaste(currentFolderId)}
              >
                粘贴到此处
              </Button>
              <Button size="small" onClick={() => setClipboard(null)}>
                取消
              </Button>
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="directory-banner is-error" role="alert">
            <Icon name="info" />
            <span>{error}</span>
            <Button iconOnly icon="close" aria-label="关闭错误提示" onClick={() => setError("")} />
          </div>
        ) : null}

        {importProgress ? (
          <div className="directory-transfer" aria-label="文件导入进度">
            <div><strong>正在导入{importProgress.count>1 ? ` · ${importProgress.index}/${importProgress.count}` : ''}</strong>
              <span title={importProgress.name}>{importProgress.name}</span></div>
            <div><progress aria-label="导入进度" value={importProgress.bytes} max={importProgress.total || 1}/>
              <small>{Math.floor(importProgress.bytes*100/(importProgress.total || 1))}%</small>
              <Button size="small" onClick={cancelImport}>取消</Button></div>
          </div>
        ) : cutProgress ? (
          <div className="directory-transfer" role="status" aria-live="polite" aria-label="剪辑准备进度">
            <div><strong><Icon name="loading"/> 剪辑工作室</strong><span>{cutProgress.message}</span></div>
            <div><progress aria-label="剪辑准备进度" value={typeof cutProgress.percent === 'number' ? cutProgress.percent : undefined} max={100}/>
              {typeof cutProgress.percent === 'number' && <small>{Math.round(cutProgress.percent)}%</small>}</div>
          </div>
        ) : notice && !error ? (
          <div className="directory-toast" role="status" aria-live="polite" aria-atomic="true">
            <Icon name="checkCircle" />
            <span>{notice.text}</span>
            {notice.restoreId && byId.has(notice.restoreId) && isTrashed(byId.get(notice.restoreId)) ? (
              <Button size="small" disabled={isBusy} onClick={() => handleRestore(notice.restoreId)}>
                还原
              </Button>
            ) : null}

          </div>
        ) : null}

        {viewingFile ? (
          <DirectoryReader
            entry={currentEntry}
            projectId={projectId}
            toolbarHost={previewPpt ? toolbarHost : null}
            assets={record?.document?.assets||[]}
            siblings={readerSiblings}
            trashed={inTrashView}
            restoreTarget={restoreAnchorForReader}
            busy={isBusy || !onManage}
            onOpen={onOpen}
            onRestore={handleRestore}
            onExport={handleExport}
            onEditText={handleEditText}
            onSelectSibling={(item) => replaceCurrentId(item.id)}
            onOpenMenu={menu.open}
          />
        ) : (
          <div
            className={`directory-browser${dropTargetId === `blank::${currentFolderId}` ? " is-drop-zone" : ""}`}
            onDragOver={(event) => handleFolderDragOver(event, currentFolderId, `blank::${currentFolderId}`)}
            onDragLeave={(event) => handleFolderDragLeave(event, `blank::${currentFolderId}`)}
            onDrop={(event) => handleFolderDrop(event, currentFolderId)}
            onContextMenu={(event) => {
              if (!event.target.closest("[data-entry-id]")) {
                menu.open(event, { kind: "blank", folderId: currentFolderId });
              }
            }}
          >
            {inTrashView && currentFolderId === TRASH_ID ? (
              <div className="directory-trash-hint">
                <Icon name="info" />
                <span>可在这里还原文件。清空后，文件会移入{systemTrash}。</span>
                <Button size="small" disabled={!trashCount || isBusy} onClick={openEmptyTrash}>清空工程回收站…</Button>
              </div>
            ) : null}

            {currentFolderEntry?.cutWorkspace && <CutTimelineList timelines={currentFolderEntry.timelines || []}
              query={term} sortBy={sortBy} sortDir={sortDir} open={id=>onOpenCut('select',{timelineId:id})}/>}
            {sortedItems.length > 0 ? (
              effectiveViewMode === "list" ? (
                <div className="directory-table">
                  <div className="directory-table-head" role="row">
                    <button
                      type="button"
                      className={`directory-col-sort${sortBy === "name" ? " is-active" : ""}`}
                      aria-sort={sortBy === "name" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                      onClick={() => toggleSortColumn("name")}
                    >
                      <span>名称</span>
                      {sortBy === "name" ? <Icon name={sortDir === "asc" ? "up" : "down"} /> : null}
                    </button>
                    <button
                      type="button"
                      className={`directory-col-sort${sortBy === "type" ? " is-active" : ""}`}
                      aria-sort={sortBy === "type" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                      onClick={() => toggleSortColumn("type")}
                    >
                      <span>类型</span>
                      {sortBy === "type" ? <Icon name={sortDir === "asc" ? "up" : "down"} /> : null}
                    </button>
                    <button
                      type="button"
                      className={`directory-col-sort is-right${sortBy === "updatedAt" ? " is-active" : ""}`}
                      aria-sort={sortBy === "updatedAt" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                      onClick={() => toggleSortColumn("updatedAt")}
                    >
                      <span>修改时间</span>
                      {sortBy === "updatedAt" ? <Icon name={sortDir === "asc" ? "up" : "down"} /> : null}
                    </button>
                    <span className="directory-col-label is-right">大小</span>
                    <span className="directory-col-actions" aria-hidden="true" />
                  </div>

                  <div
                    ref={listRef}
                    role="listbox"
                    aria-multiselectable="true"
                    aria-label="目录内容列表"
                    className="directory-list"
                  >
                    {sortedItems.map((entry, index) => {
                      const title = entryTitle(entry);
                      const typeMeta = typeMetaOf(entry);
                      const iconName = entryIconOf(entry);
                      const thumbSrc = thumbSrcOf(entry);
                      const folder = isFolder(entry);
                      const isFocused = activeFocusedItemId === entry.id;
                      const selectable = isSelectableInView(entry);
                      const isSelected = selectedIdSet.has(entry.id);
                      const isCut = activeClipboard?.mode === "cut" && activeClipboard.idSet.has(entry.id);
                      const draggable = canDragEntry(entry);
                      const dropKey = `list::${entry.id}`;
                      const isFolderTarget = folder && !isTrashed(entry);
                      const isDropOver = dropTargetId === dropKey;
                      const isDragging = draggedId === entry.id;
                      const sizeText = isKnownBytes(entry.bytes) ? formatBytes(entry.bytes) : "";
                      const updatedText = formatDate(entry.updatedAt);
                      const searchPath = term && parentOf(entry) !== currentFolderId ? locationPathOf(parentOf(entry)) : "";

                      return (
                        <div
                          key={entry.id}
                          data-entry-id={entry.id}
                          ref={(el) => {
                            if (el) itemRefs.current.set(entry.id, el);
                            else itemRefs.current.delete(entry.id);
                          }}
                          role="option"
                          tabIndex={isFocused ? 0 : -1}
                          draggable={draggable}
                          aria-selected={isSelected}
                          className={`directory-row${folder ? " is-folder" : ""}${isFocused ? " is-focused" : ""}${isSelected ? " is-selected" : ""}${isCut ? " is-cut" : ""}${isDragging ? " is-dragging" : ""}${isDropOver ? " is-drop-target" : ""}`}
                          onFocus={() => setFocusedItemId(entry.id)}
                          onDoubleClick={event=>editOnDoubleClick(event,entry)}
                        onClick={(event) => handleBrowserItemClick(event, entry)}
                          onDragStart={draggable ? (event) => handleEntryDragStart(event, entry) : undefined}
                          onDragEnd={draggable ? clearDragState : undefined}
                          onDragOver={isFolderTarget ? (event) => handleFolderDragOver(event, entry.id, dropKey) : undefined}
                          onDragLeave={isFolderTarget ? (event) => handleFolderDragLeave(event, dropKey) : undefined}
                          onDrop={isFolderTarget ? (event) => handleFolderDrop(event, entry.id) : undefined}
                          onContextMenu={(event) => menu.open(event, { kind: "entry", id: entry.id })}
                          onKeyDown={(event) => handleBrowserItemKeyDown(event, entry, index)}
                        >
                          <div className="directory-cell-name">
                            {showCheckboxes ? (
                              selectable ? (
                                <input
                                  type="checkbox"
                                  className="directory-item-check"
                                  aria-label={`选择 ${title}`}
                                  checked={isSelected}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    if (event.shiftKey) {
                                      event.preventDefault();
                                      selectRangeTo(entry);
                                    }
                                  }}
                                  onChange={() => toggleSelectEntry(entry)}
                                />
                              ) : (
                                <span className="directory-item-check-spacer" aria-hidden="true" />
                              )
                            ) : null}
                            <span className={`directory-row-thumb${folder ? " is-folder" : ""}`} aria-hidden="true">
                              {thumbSrc && VISUAL_TYPES.has(entry.type) ? (
                                <SafeImage src={thumbSrc} alt="" fallbackIcon={iconName} />
                              ) : (
                                <Icon name={iconName} />
                              )}
                            </span>
                            <span className="directory-row-copy">
                              <strong title={title}>{title}</strong>
                              {searchPath ? (
                                <small title={searchPath}>{searchPath}</small>
                              ) : folder ? (
                                <small>{folderContentsLabel(entry)}</small>
                              ) : entryMeta(entry) ? (
                                <small>{entryMeta(entry)}</small>
                              ) : null}
                            </span>
                          </div>
                          <span className="directory-cell-type">{typeMeta.label}</span>
                          <span className="directory-cell-date">{updatedText}</span>
                          <span className="directory-cell-size">{sizeText}</span>
                          <div className="directory-cell-actions">
                            <Button
                              iconOnly
                              icon="more"
                              className="directory-row-more"
                              aria-label={`更多操作 ${title}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                menu.open(event, { kind: "entry", id: entry.id });
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div
                  ref={listRef}
                  role="listbox"
                  aria-multiselectable="true"
                  aria-label="目录内容缩略图"
                  className="directory-grid"
                >
                  {sortedItems.map((entry, index) => {
                    const title = entryTitle(entry);
                    const typeMeta = typeMetaOf(entry);
                    const iconName = entryIconOf(entry);
                    const thumbSrc = thumbSrcOf(entry);
                    const folder = isFolder(entry);
                    const isFocused = activeFocusedItemId === entry.id;
                    const selectable = isSelectableInView(entry);
                    const isSelected = selectedIdSet.has(entry.id);
                    const isCut = activeClipboard?.mode === "cut" && activeClipboard.idSet.has(entry.id);
                    const draggable = canDragEntry(entry);
                    const dropKey = `grid::${entry.id}`;
                    const isFolderTarget = folder && !isTrashed(entry);
                    const isDropOver = dropTargetId === dropKey;
                    const isDragging = draggedId === entry.id;
                    const snippet = excerptOf(entry);
                    const sizeText = isKnownBytes(entry.bytes) ? formatBytes(entry.bytes) : "";

                    return (
                      <div
                        key={entry.id}
                        data-entry-id={entry.id}
                        ref={(el) => {
                          if (el) itemRefs.current.set(entry.id, el);
                          else itemRefs.current.delete(entry.id);
                        }}
                        role="option"
                        tabIndex={isFocused ? 0 : -1}
                        draggable={draggable}
                        aria-selected={isSelected}
                        className={`directory-card${folder ? " is-folder" : ""}${isFocused ? " is-focused" : ""}${isSelected ? " is-selected" : ""}${isCut ? " is-cut" : ""}${isDragging ? " is-dragging" : ""}${isDropOver ? " is-drop-target" : ""}`}
                        onFocus={() => setFocusedItemId(entry.id)}
                        onDoubleClick={event=>editOnDoubleClick(event,entry)}
                        onClick={(event) => handleBrowserItemClick(event, entry)}
                        onDragStart={draggable ? (event) => handleEntryDragStart(event, entry) : undefined}
                        onDragEnd={draggable ? clearDragState : undefined}
                        onDragOver={isFolderTarget ? (event) => handleFolderDragOver(event, entry.id, dropKey) : undefined}
                        onDragLeave={isFolderTarget ? (event) => handleFolderDragLeave(event, dropKey) : undefined}
                        onDrop={isFolderTarget ? (event) => handleFolderDrop(event, entry.id) : undefined}
                        onContextMenu={(event) => menu.open(event, { kind: "entry", id: entry.id })}
                        onKeyDown={(event) => handleBrowserItemKeyDown(event, entry, index)}
                      >
                        <div className="directory-card-stage">
                          {showCheckboxes && selectable ? (
                            <input
                              type="checkbox"
                              className="directory-card-check"
                              aria-label={`选择 ${title}`}
                              checked={isSelected}
                              onClick={(event) => {
                                event.stopPropagation();
                                if (event.shiftKey) {
                                  event.preventDefault();
                                  selectRangeTo(entry);
                                }
                              }}
                              onChange={() => toggleSelectEntry(entry)}
                            />
                          ) : null}
                          {thumbSrc ? (
                            <SafeImage src={thumbSrc} alt="" fallbackIcon={iconName} />
                          ) : entry.type === "text" || entry.type === "prompt" || entry.type === "recipe" ? (
                            <div className="directory-card-excerpt">{snippet || "暂无文字内容"}</div>
                          ) : (
                            <span className="directory-thumb-fallback" aria-hidden="true">
                              <Icon name={iconName} />
                              <small>{folder ? folderContentsLabel(entry) : typeMeta.label}</small>
                            </span>
                          )}
                          <Button
                            iconOnly
                            icon="more"
                            className="directory-card-more"
                            aria-label={`更多操作 ${title}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              menu.open(event, { kind: "entry", id: entry.id });
                            }}
                          />
                        </div>
                        <div className="directory-card-foot">
                          <strong title={title}>{title}</strong>
                          <span>
                            {folder
                              ? typeMeta.label + " · " + folderContentsLabel(entry)
                              : [typeMeta.label, sizeText || entryMeta(entry)].filter(Boolean).join(" · ")}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : currentFolderEntry?.cutWorkspace ? null : (
              <div className="directory-empty-wrap">
                {term ? (
                  <EmptyState
                    compact
                    icon="search"
                    title={`没有匹配「${query.trim()}」的内容`}
                    description={
                      globalMatchCount > 0
                        ? `整个工程目录中共有 ${globalMatchCount} 项匹配结果。`
                        : "请尝试调整名称关键词。"
                    }
                  >
                    <div className="directory-empty-actions">
                      {globalMatchCount > 0 ? (
                        <Button primary onClick={() => navigateTo(ROOT_ID)}>
                          在全部目录中查看 ({globalMatchCount})
                        </Button>
                      ) : null}
                      <Button onClick={() => setQuery("")}>清空搜索</Button>
                    </div>
                  </EmptyState>
                ) : inTrashView ? (
                  <EmptyState
                    compact
                    icon="delete"
                    title={currentFolderId === TRASH_ID ? "回收站为空" : "还原后可查看文件夹内容"}
                    description={
                      currentFolderId === TRASH_ID
                        ? "从目录移入回收站的文件或文件夹会暂存在这里，随时可以还原。"
                        : undefined
                    }
                  >
                    {currentFolderId !== TRASH_ID && currentFolderEntry ? (
                      <Button disabled={isBusy} onClick={() => handleRestore(currentFolderEntry.id)}>还原文件夹</Button>
                    ) : null}
                  </EmptyState>
                ) : (
                  <EmptyState
                    compact
                    icon={currentFolderEntry ? entryIconOf(currentFolderEntry) : "open"}
                    title={currentFolderEntry ? `「${entryTitle(currentFolderEntry)}」为空` : "当前目录暂无内容"}
                    description="可通过上方工具栏或右键新建文件夹、新建文本、导入文件，或从其他工作区创建内容。"
                  />
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <ContextMenu
        context={menu.context}
        close={menu.close}
        className="directory-context-menu"
        items={contextMenuItems}
      />

      {dialog?.kind === "emptyTrash" ? (
        <FormDialog title="清空工程回收站？" width={420} close={() => !isBusy && setDialog(null)}>
          <p>将这 {dialog.ids.length} 项移入{systemTrash}。保留文件名和文件夹内容。</p>
          <div className="dialog-footer">
            <Button autoFocus disabled={isBusy} onClick={() => setDialog(null)}>取消</Button>
            <Button primary loading={pending} disabled={isBusy} onClick={confirmEmptyTrash}>移入{systemTrash}</Button>
          </div>
        </FormDialog>
      ) : null}

      {dialog?.kind === "mkdir" ? (
        <NameDialog
          title="新建文件夹"
          label="文件夹名称"
          placeholder="输入文件夹名称"
          confirmLabel="创建"
          close={() => setDialog(null)}
          onSubmit={async (name) => {
            const createdId = await runManage("mkdir", { parentId: dialog.parentId, name }, { silentError: true });
            setExpanded((prev) => new Set(prev).add(dialog.parentId));
            if (dialog.parentId === currentFolderId && createdId) setFocusedItemId(createdId);
            showNotice("已创建文件夹");
          }}
        />
      ) : null}

      {dialog?.kind === "newWork" && (
        <NameDialog title={"新建" + workCategories[dialog.type]} label="文件名称" placeholder="输入文件名称"
          confirmLabel="创建" close={() => setDialog(null)} onSubmit={createFile}/>
      )}
      {dialog?.kind === "newText" && (
        <NewTextDialog close={() => setDialog(null)} onSubmit={createFile}/>
      )}

      {dialog?.kind === "rename" && dialog.entry ? (
        <NameDialog
          title="重命名"
          label="新名称"
          placeholder="输入新名称"
          initialValue={entryTitle(dialog.entry)}
          confirmLabel="保存"
          close={() => setDialog(null)}
          onSubmit={async (name) => {
            await runManage("rename", { id: dialog.entry.id, name }, { silentError: true });
            showNotice(`已重命名为「${name}」`);
          }}
        />
      ) : null}

      {dialog?.kind === "move" && dialog.entry ? (
        <MoveDialog
          entry={dialog.entry}
          folderOptions={moveFolderOptions}
          close={() => setDialog(null)}
          onMove={async (targetParentId) => {
            await runManage("move", { id: dialog.entry.id, parentId: targetParentId }, { silentError: true });
            setExpanded((prev) => new Set(prev).add(targetParentId));
            showNotice(`已将「${entryTitle(dialog.entry)}」移动到「${locationPathOf(targetParentId)}」`);
          }}
        />
      ) : null}

      {dialog?.kind === "properties" ? (
        <PropertiesDialog info={dialog.info} close={() => setDialog(null)} />
      ) : null}
    </section>
  );
}
