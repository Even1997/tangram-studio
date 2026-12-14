import React, { useState, useRef, useEffect } from "react";
import { materialMime } from "./material-drag.js";
import { usePreferences } from "./preferences.jsx";
import { ProjectManager } from "./removal-dialog.jsx";
import {
  Button,
  Icon,
  IconButton,
  ToolPopover,
  FormDialog,
  Input,
  useTheme,
} from "./components.jsx";

export function StudioHeader({
  projects,
  record,
  workspace,
  setWorkspace,
  tabs = [],
  activeTabKey = "home",
  onActivateTab,
  onCloseTab,
  onCreateTab,
  drawerOpen = false,
  canToggleDrawer = false,
  onToggleDrawer, onOpenCut, onOpenModel, modelBusy, cutPending,
  busy,
  dirty,
  saveState,
  save,
  create,
  importProject,
  openFolder,
  openProject,
  connection,
  tasks,
  taskItems = [],
  undo,
  redo,
  canUndo,
  canRedo,
  historyPast = [],
  historyFuture = [],
  jumpHistory,
  openPalette,
  openBrandKit,
  rename,
  deleteProject,
  openGithub,
  help,
}) {
  const { t, update } = usePreferences();
  const dragTimer = useRef(null);
  const tabStripRef = useRef(null);
  useEffect(() => () => clearTimeout(dragTimer.current), []);

  const theme = useTheme();
  const [renaming, setRenaming] = useState(false);
  const [managing, setManaging] = useState(false);
  const [name, setName] = useState("");

  useEffect(() => {
    tabStripRef.current
      ?.querySelector('.studio-tab.is-active')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeTabKey, tabs.length]);

  const activeTaskCount = taskItems.filter((item) => ["queued", "running"].includes(item.status)).length;
  const attentionTaskCount = taskItems.filter((item) => ["failed", "interrupted", "review"].includes(item.status)).length;
  const hasUpdate =
    ["available", "ready"].includes(update?.status) && update.skippedVersion !== update.version;
  const showEditHistory = Boolean(
    record && !["home", "settings", "fonts", "model3d"].includes(workspace),
  );

  const handleDragHover = (event, allowed, onEnter) => {
    if (
      !record ||
      busy ||
      !allowed ||
      !(event.dataTransfer.types.includes(materialMime) || event.dataTransfer.types.includes("Files"))
    ) {
      return;
    }
    event.preventDefault();
    if (!dragTimer.current) {
      dragTimer.current = setTimeout(() => {
        onEnter();
        dragTimer.current = null;
      }, 400);
    }
  };
  const cancelDragHover = () => {
    clearTimeout(dragTimer.current);
    dragTimer.current = null;
  };

  return (
    <>
      {managing && (
        <ProjectManager
          projects={projects}
          currentId={record?.id}
          dirty={dirty}
          busy={busy}
          remove={deleteProject}
          close={() => setManaging(false)}
        />
      )}
      <header className="studio-header figma-header" data-platform={window.tugou.platform}>
        <div className="studio-tabs-region" inert={modelBusy} role="tablist" aria-label="工作区标签">
          <button
            type="button"
            role="tab"
            className={`studio-tab-pin is-home${activeTabKey === "home" ? " is-active" : ""}`}
            aria-label={t("home")}
            aria-selected={activeTabKey === "home"}
            title={t("home")}
            onClick={() => setWorkspace("home")}
          >
            <img className="brand-logo" src="brand/logo.png" alt="" draggable={false} />
          </button>

          {record ? (
            <div className={`studio-project-pill${activeTabKey === "directory" ? " is-active" : ""}`}>
              <button
                type="button"
                role="tab"
                className="studio-project-tab"
                aria-selected={activeTabKey === "directory"}
                title={`${record.document.name} · 工程目录`}
                onClick={() => setWorkspace("directory")}
              >
                <Icon name="directory" />
                <span>{record.document.name}</span>
              </button>
              <ToolPopover
                label="切换项目"
                showLabel
                icon="collapse"
                triggerClassName="studio-project-caret"
                className="project-actions-menu"
              >
                {projects.length > 0 && (
                  <div className="project-switcher-list" role="menu" aria-label="项目列表">
                    <div className="popover-section-label">切换项目</div>
                    {projects.map((p) => (
                      <Button
                        key={p.id}
                        icon={p.id === record.id ? "check" : "directory"}
                        disabled={busy || Boolean(p.error) || p.id === record.id}
                        onClick={() => openProject(p.id)}
                      >
                        {p.name}
                      </Button>
                    ))}
                  </div>
                )}
                <div className="popover-divider" role="separator" />
                <Button icon="open" disabled={busy} onClick={openFolder}>打开文件夹…</Button>
                <Button icon="add" disabled={busy} onClick={create}>
                  {t("create")}
                </Button>
                <Button icon="import" disabled={busy} onClick={importProject}>
                  {t("importProject")}
                </Button>
                <Button
                  icon="edit"
                  disabled={busy}
                  onClick={() => {
                    setName(record.document.name);
                    setRenaming(true);
                  }}
                >
                  {t("rename")}
                </Button>
                {openBrandKit && (
                  <Button icon="style" disabled={busy} onClick={openBrandKit}>
                    视觉规范 / 色板
                  </Button>
                )}
                <Button icon="open" aria-label="管理项目" disabled={busy} onClick={() => setManaging(true)}>
                  管理项目
                </Button>
              </ToolPopover>
            </div>
          ) : (
            <ToolPopover
              label="打开或新建工程"
              icon="directory"
              showLabel
              triggerClassName="studio-project-empty-trigger"
              className="project-actions-menu"
            >
              {projects.length > 0 && (
                <div className="project-switcher-list">
                  <div className="popover-section-label">最近工程</div>
                  {projects.slice(0, 10).map((p) => (
                    <Button
                      key={p.id}
                      icon="directory"
                      disabled={busy || Boolean(p.error)}
                      onClick={() => openProject(p.id)}
                    >
                      {p.name}
                    </Button>
                  ))}
                  <div className="popover-divider" role="separator" />
                </div>
              )}
              <Button icon="open" disabled={busy} onClick={openFolder}>打开文件夹…</Button>
              <Button icon="add" disabled={busy} onClick={create}>
                {t("create")}
              </Button>
              <Button icon="import" disabled={busy} onClick={importProject}>
                {t("importProject")}
              </Button>
            </ToolPopover>
          )}

          {record&&onOpenModel&&<Button className="studio-tool-link" aria-label="3D 编辑" icon="layers" disabled={busy} onClick={onOpenModel} title="新建 3D 建模">3D 编辑</Button>}
          {record&&onOpenCut&&<Button className="studio-tool-link" aria-label="剪辑" icon="cut" disabled={busy||cutPending} onClick={onOpenCut} title="查看当前项目的剪辑目录">剪辑</Button>}
          {tabs.length > 0 && <span className="studio-tab-sep" aria-hidden="true" />}

          <div className="studio-tab-strip" ref={tabStripRef}>
            {tabs.map((tab) => {
              const isActive = activeTabKey === tab.key;
              return (
                <div
                  key={tab.key}
                  className={`studio-tab${isActive ? " is-active" : ""}`}
                  onMouseDown={(event) => {
                    if (event.button === 1) {
                      event.preventDefault();
                      onCloseTab?.(tab.key);
                    }
                  }}
                  onDragOver={(event) =>
                    handleDragHover(
                      event,
                      ["canvas", "layers", "assets", "ppt", "word", "excel"].includes(tab.kind),
                      () => onActivateTab?.(tab),
                    )
                  }
                  onDragLeave={cancelDragHover}
                  onDrop={cancelDragHover}
                >
                  <button
                    type="button"
                    role="tab"
                    className="studio-tab-trigger"
                    aria-selected={isActive}
                    title={tab.label}
                    onKeyDown={event=>{
                      if(!['ArrowLeft','ArrowRight'].includes(event.key))return;
                      const tabs=[...event.currentTarget.closest('.studio-tabs-region').querySelectorAll('.studio-tab-trigger')];
                      const index=tabs.indexOf(event.currentTarget),step=event.key==='ArrowLeft'?-1:1;
                      const adjacent=tabs[(index+step+tabs.length)%tabs.length];
                      event.preventDefault();adjacent.focus();adjacent.click();
                    }}
                    onClick={() => onActivateTab?.(tab)}
                  >
                    <Icon name={tab.icon || tab.kind} />
                    <span>{tab.label}</span>
                  </button>
                  <button
                    type="button"
                    className="studio-tab-close"
                    aria-label={`关闭 ${tab.label}`}
                    title="关闭标签"
                    onClick={(event) => {
                      event.stopPropagation();
                      onCloseTab?.(tab.key);
                    }}
                  >
                    <Icon name="close" />
                  </button>
                </div>
              );
            })}
          </div>

          <ToolPopover
            label="新建或打开标签"
            icon="add"
            triggerClassName="studio-tab-add"
            className="studio-new-tab-menu"
          >
            {record ? (
              <>
                <div className="popover-section-label">新建作品</div>
                <Button icon="canvas" disabled={busy} onClick={() => onCreateTab?.("canvas")}>
                  新建画布
                </Button>
                <Button icon="layers" disabled={busy} onClick={() => onCreateTab?.("layers")}>
                  新建图层页
                </Button>
                <Button icon="layers" disabled={busy} onClick={onOpenModel}>新建 3D 建模</Button>
                <Button icon="ppt" disabled={busy} onClick={() => onCreateTab?.("ppt")}>
                  新建 PPT
                </Button>
                <Button icon="word" disabled={busy} onClick={() => onCreateTab?.("word")}>新建 Word 文档</Button>
                <Button icon="excel" disabled={busy} onClick={() => onCreateTab?.("excel")}>新建 Excel 工作簿</Button>
                <div className="popover-divider" role="separator" />
                <div className="popover-section-label">工程视图</div>
                <Button icon="prompts" disabled={busy} onClick={() => setWorkspace("prompts")}>
                  提示词工作台
                </Button>
                <Button icon="assets" disabled={busy} onClick={() => setWorkspace("assets")}>
                  素材库
                </Button>
                <Button icon="tools" disabled={busy} onClick={() => setWorkspace("tools")}>
                  图像工具
                </Button>
                <div className="popover-divider" role="separator" />
              </>
            ) : (
              <>
                <Button icon="add" disabled={busy} onClick={create}>
                  新建工程
                </Button>
                <div className="popover-divider" role="separator" />
              </>
            )}
            <div className="popover-section-label">创作工具</div>
            <Button icon="fonts" disabled={busy} onClick={() => setWorkspace("fonts")}>
              字体制作
            </Button>
            <Button icon="cut" disabled={busy||cutPending} onClick={onOpenCut}>剪辑</Button>
          </ToolPopover>
        </div>

        <div className="header-space" />

        <div className="toolbar-end">
          {canToggleDrawer && (
            <IconButton
              label={
                window.tugou.platform === "darwin"
                  ? "切换目录侧栏 (⌘B)"
                  : "切换目录侧栏 (Ctrl+B)"
              }
              icon="layout"
              aria-pressed={drawerOpen}
              onClick={onToggleDrawer}
            />
          )}
          {showEditHistory && (
            <>
              <IconButton label={t("undo")} icon="undo" disabled={!canUndo || busy} onClick={undo} />
              <IconButton label={t("redo")} icon="redo" disabled={!canRedo || busy} onClick={redo} />
              {jumpHistory && (
                <ToolPopover
                  label="历史记录"
                  icon="clock"
                  disabled={busy || (!historyPast.length && !historyFuture.length)}
                  className="history-popover-menu"
                >
                  <div className="history-list" role="menu" aria-label="编辑历史">
                    <div className="history-list-head">
                      <strong>编辑历史</strong>
                      <small>{historyPast.length} 步可撤销</small>
                    </div>
                    {historyFuture.length > 0 &&
                      historyFuture
                        .slice()
                        .reverse()
                        .map((item, idx) => {
                          const steps = historyFuture.length - idx;
                          return (
                            <button
                              key={`f-${idx}`}
                              type="button"
                              className="history-row is-future"
                              onClick={() => jumpHistory("redo", steps)}
                            >
                              <span>{item.label}</span>
                              <time>{item.time}</time>
                            </button>
                          );
                        })}
                    <div className="history-row is-current">
                      <span>当前状态</span>
                      <time>现在</time>
                    </div>
                    {historyPast
                      .slice(-20)
                      .reverse()
                      .map((item, idx) => {
                        const steps = idx + 1;
                        return (
                          <button
                            key={`p-${idx}`}
                            type="button"
                            className="history-row"
                            onClick={() => jumpHistory("undo", steps)}
                          >
                            <span>{item.label}</span>
                            <time>{item.time}</time>
                          </button>
                        );
                      })}
                  </div>
                </ToolPopover>
              )}
            </>
          )}
          {openPalette && (
            <IconButton
              label={window.tugou.platform === "darwin" ? "命令面板 (⌘K)" : "命令面板 (Ctrl+K)"}
              icon="search"
              onClick={openPalette}
            />
          )}
          <span className="header-save-state" role="status" data-save-state={saveState}>
            {workspace === "fonts"
              ? t("fontAuto")
              : t(
                  saveState === "saving"
                    ? "saving"
                    : saveState === "saveFailed"
                      ? "saveFailed"
                      : dirty
                        ? "unsavedLabel"
                        : "saved",
                )}
          </span>
          <Button
            className="header-save-btn"
            primary
            title={t("save")}
            aria-label={t("save")}
            disabled={!dirty || busy}
            icon={saveState === "saving" ? "loading" : "save"}
            aria-busy={saveState === "saving"}
            onClick={save}
          >
            {t("save")}
          </Button>
          <span className="header-tasks-wrap">
            <IconButton
              label={activeTaskCount ? `${t("tasks")} · ${activeTaskCount} 项进行中` : t("tasks")}
              icon="tasks"
              className="header-tasks-btn"
              onClick={tasks}
            />
            {activeTaskCount > 0 ? (
              <span className="header-task-badge is-floating" aria-label={`进行中任务 ${activeTaskCount} 项`}>
                {activeTaskCount}
              </span>
            ) : attentionTaskCount > 0 ? (
              <span className="header-task-dot is-floating" aria-label={`待关注任务 ${attentionTaskCount} 项`} />
            ) : null}
          </span>
          <IconButton label={t("models")} icon="model" onClick={connection} />
          {workspace === "layers" && <span id="composition-export" />}
          <ToolPopover
            label="系统菜单"
            icon="settings"
            triggerClassName={hasUpdate ? "has-update" : ""}
            className="studio-system-menu"
          >

            <Button icon="settings" onClick={() => setWorkspace("settings")}>
              {t("settings")}
            </Button>
            <Button icon={theme.mode === "dark" ? "sun" : "moon"} onClick={theme.toggle}>
              {theme.mode === "dark" ? "切换浅色主题" : "切换深色主题"}
            </Button>
            <div className="popover-divider" role="separator" />
            <Button icon="help" onClick={help}>
              帮助
            </Button>
            <Button icon="github" onClick={openGithub}>
              GitHub
            </Button>
          </ToolPopover>
        </div>

        {window.tugou.platform !== "darwin" && (
          <div className="window-controls">
            <IconButton label={t("minimize")} icon="minimize" onClick={() => window.tugou.window("minimize")} />
            <IconButton label={t("maximize")} icon="rectangle" onClick={() => window.tugou.window("maximize")} />
            <IconButton label={t("close")} icon="close" onClick={() => window.tugou.window("close")} />
          </div>
        )}
      </header>

      {renaming && (
        <FormDialog title="重命名工程" close={() => setRenaming(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) {
                rename(name.trim());
                setRenaming(false);
              }
            }}
          >
            <Input
              autoFocus
              aria-label="新工程名称"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <div className="dialog-footer">
              <Button onClick={() => setRenaming(false)}>取消</Button>
              <Button primary type="submit" disabled={!name.trim()}>
                保存名称
              </Button>
            </div>
          </form>
        </FormDialog>
      )}
    </>
  );
}

export function StudioStatus({
  dirty,
  notice,
  record,
  tasks,
  openTasks,
  connection,
}) {
  const { t, update, requestUpdatePrompt } = usePreferences();
  const updateVisible =
    update?.supported &&
    update.version &&
    update.skippedVersion !== update.version &&
    ["available", "downloading", "ready", "error"].includes(update.status);
  const running = tasks.filter((t) => ["running", "queued"].includes(t.status)).length;
  const showBar = Boolean(updateVisible);
  return (
    <footer className={`statusbar${showBar ? " is-active" : ""}`}>
      <span role="status">
        {dirty ? "有未保存修改" : notice || (record ? "已保存" : "就绪")}
      </span>
      <div>
        {updateVisible && (
          <Button
            className="update-entry"
            icon={update.status === "downloading" ? "loading" : "download"}
            onClick={requestUpdatePrompt}
          >
            {t(
              update.status === "ready"
                ? "updateReadyTitle"
                : update.status === "downloading"
                  ? "downloading"
                  : update.status === "error"
                    ? "updateRetry"
                    : "updateFoundTitle",
            )}{" "}
            · v{update.version}
            {update.status === "downloading" ? ` · ${Math.floor(update.percent || 0)}%` : ""}
          </Button>
        )}
        <Button
          iconOnly
          aria-label="任务"
          title={running ? `任务 · ${running} 项进行中` : "任务"}
          icon={running ? "loading" : "tasks"}
          onClick={openTasks}
        >
          任务{running ? ` · ${running}` : ""}
        </Button>
        {running > 0 && (
          <span className="task-count" aria-label={`${running} 项任务进行中`}>
            {running}
          </span>
        )}
        <Button iconOnly icon="model" onClick={connection}>
          连接模型
        </Button>
      </div>
    </footer>
  );
}
