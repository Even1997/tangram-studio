import React, { useEffect, useRef, useState } from "react";
import { Button, EmptyState, FormDialog, Icon, Input } from "./components.jsx";
import { workspaceNames } from "./home.jsx";
import "./studio.css";

const projectRequiredWorkspaces = new Set(["canvas", "layers", "prompts", "assets", "tools"]);
const returnLabels = { ...workspaceNames, home: "首页", settings: "设置" };
const returnText = (label) => (label === "PPT" ? "返回 PPT" : `返回${label}`);
const formatVersion = (version) => {
  const value = String(version || "").trim();
  if (!value) return "—";
  return /^v/i.test(value) ? value : `v${value}`;
};

const mcpEffectNames = { read: "读取", document: "编辑", view: "视图", file: "文件" };

function StudioMcp({ item }) {
  const [source, setSource] = useState(null);
  const trigger = useRef(null);
  const installed = item.mcp || [], available = item.availableMcp || [];
  const commands = item.registered ? installed : available;
  const status = item.registered ? "已接入" : "安装后可用";

  function open(event, target) {
    trigger.current = event.currentTarget;
    setSource(target);
  }
  useEffect(() => {
    if (source === null && trigger.current) {
      trigger.current.focus();
      trigger.current = null;
    }
  }, [source]);
  return <section className="studio-mcp" aria-label="MCP 接入情况">
    <div className="studio-mcp-entry">
      <span className="studio-mcp-icon"><Icon name="connect" /></span>
      <div className="studio-mcp-caption">
        <strong>MCP 接入</strong>
        <span>{commands.length ? `${status} ${commands.length} 个命令` : item.registered ? "当前版本未接入" : "未提供命令"}</span>
      </div>
      {commands.length > 0 && <button type="button" className="studio-mcp-browse" aria-haspopup="dialog" onClick={e => open(e,"current")}>查看命令<Icon name="expand" /></button>}
    </div>
    {item.updateAvailable && <div className="studio-mcp-update">
      <span>v{item.availableVersion} 可提供 {available.length} 个命令</span>
      {available.length > 0 && <button type="button" className="studio-mcp-browse" aria-haspopup="dialog" onClick={e => open(e,"update")}>查看新版<Icon name="expand" /></button>}
    </div>}
    {source && <McpCommandDialog name={item.name} version={source === "update" ? item.availableVersion : item.version}
      status={source === "update" ? "更新后可用" : status} commands={source === "update" ? available : commands} close={() => setSource(null)} />}
  </section>;
}

function McpCommandDialog({name, version, status, commands, close}) {
  const [query, setQuery] = useState("");
  const [effect, setEffect] = useState("");
  const list = useRef(null);
  const counts = new Map();
  for (const c of commands) counts.set(c.effect, (counts.get(c.effect) || 0) + 1);
  const term = query.trim().toLowerCase();
  const visible = commands.filter(c => (!effect || c.effect === effect) && (c.name + " " + c.description).toLowerCase().includes(term));
  useEffect(() => { if (list.current) list.current.scrollTop = 0; }, [query, effect]);
  return <FormDialog title="MCP 命令" close={close} width={600} className="studio-mcp-dialog">
    <div className="studio-mcp-context">{name} · {formatVersion(version)}<span>{status}</span></div>
    <Input className="studio-mcp-search" prefix={<Icon name="search" />} allowClear autoFocus aria-label="搜索命令名称或说明" placeholder="搜索命令名称或说明" value={query} onChange={e => setQuery(e.target.value)} />
    <div className="studio-mcp-filters" role="group" aria-label="命令类型">
      {[["", "全部"], ...Object.entries(mcpEffectNames).filter(([key]) => counts.has(key))].map(([key,label]) =>
        <button key={key} type="button" aria-pressed={effect === key} onClick={() => setEffect(key)}>{label}<span>{key ? counts.get(key) : commands.length}</span></button>)}
    </div>
    <div className="studio-mcp-results" ref={list} role="region" aria-label="命令列表" tabIndex={0}>
      {visible.length ? <ul>{visible.map(c => <li key={c.name}>
        <div><code>{c.name}</code><span>{mcpEffectNames[c.effect] || c.effect}</span></div>
        <p>{c.description}</p>
      </li>)}</ul> : <p className="studio-mcp-empty" role="status">没有匹配的命令</p>}
    </div>
  </FormDialog>;
}

function StudioCover({ item }) {
  if (item.id === "ppt") {
    return (
      <div className="studio-cover is-ppt" aria-hidden="true">
        <svg viewBox="0 0 360 220" preserveAspectRatio="xMidYMid meet" className="studio-cover-svg" focusable="false">
          <rect x="0" y="0" width="360" height="220" className="sc-stage" />
          <g className="sc-window">
            <rect x="20" y="20" width="320" height="180" rx="10" className="sc-frame" />
            <line x1="20" y1="46" x2="340" y2="46" className="sc-divider" />
            <circle cx="35" cy="33" r="3" className="sc-dot" />
            <circle cx="46" cy="33" r="3" className="sc-dot" />
            <circle cx="57" cy="33" r="3" className="sc-dot" />
            <rect x="136" y="29" width="88" height="8" rx="4" className="sc-bar-muted" />
            <rect x="294" y="27" width="34" height="12" rx="4" className="sc-pill-accent" />

            <rect x="28" y="54" width="58" height="138" rx="6" className="sc-rail" />
            <rect x="34" y="61" width="46" height="30" rx="4" className="sc-thumb is-active" />
            <rect x="39" y="68" width="22" height="4" rx="2" className="sc-thumb-accent" />
            <rect x="39" y="76" width="30" height="3" rx="1.5" className="sc-bar-muted" />
            <rect x="34" y="98" width="46" height="30" rx="4" className="sc-thumb" />
            <rect x="39" y="106" width="26" height="3" rx="1.5" className="sc-bar-subtle" />
            <rect x="39" y="113" width="18" height="3" rx="1.5" className="sc-bar-subtle" />
            <rect x="34" y="135" width="46" height="30" rx="4" className="sc-thumb" />
            <rect x="39" y="143" width="20" height="3" rx="1.5" className="sc-bar-subtle" />
            <rect x="39" y="150" width="28" height="3" rx="1.5" className="sc-bar-subtle" />

            <rect x="98" y="58" width="230" height="130" rx="7" className="sc-slide" />
            <rect x="114" y="74" width="42" height="10" rx="5" className="sc-slide-tag" />
            <rect x="114" y="94" width="104" height="11" rx="3.5" className="sc-slide-title" />
            <rect x="114" y="112" width="82" height="6" rx="3" className="sc-bar-muted" />
            <rect x="114" y="123" width="66" height="6" rx="3" className="sc-bar-subtle" />

            <rect x="114" y="144" width="94" height="28" rx="5" className="sc-slide-note" />
            <rect x="122" y="152" width="46" height="4" rx="2" className="sc-bar-muted" />
            <rect x="122" y="160" width="68" height="4" rx="2" className="sc-bar-subtle" />

            <rect x="226" y="74" width="86" height="98" rx="6" className="sc-slide-visual" />
            <rect x="238" y="128" width="14" height="32" rx="3" className="sc-chart-soft" />
            <rect x="260" y="110" width="14" height="50" rx="3" className="sc-chart-mid" />
            <rect x="282" y="92" width="14" height="68" rx="3" className="sc-chart-accent" />
            <rect x="223" y="71" width="6" height="6" rx="1.5" className="sc-handle" />
            <rect x="309" y="71" width="6" height="6" rx="1.5" className="sc-handle" />
            <rect x="223" y="169" width="6" height="6" rx="1.5" className="sc-handle" />
            <rect x="309" y="169" width="6" height="6" rx="1.5" className="sc-handle" />
          </g>
        </svg>
      </div>
    );
  }

  return (
    <div className="studio-cover is-default" aria-hidden="true">
      <svg viewBox="0 0 360 220" preserveAspectRatio="xMidYMid meet" className="studio-cover-svg" focusable="false">
        <rect x="0" y="0" width="360" height="220" className="sc-stage" />
        <rect x="28" y="26" width="304" height="168" rx="10" className="sc-frame" />
        <rect x="48" y="48" width="112" height="56" rx="8" className="sc-slide-visual" />
        <rect x="172" y="48" width="140" height="56" rx="8" className="sc-rail" />
        <rect x="48" y="116" width="170" height="56" rx="8" className="sc-rail" />
        <rect x="230" y="116" width="82" height="56" rx="8" className="sc-pill-accent" />
      </svg>
    </div>
  );
}

export function StudioWorkspace({
  navigate,
  previousWorkspace,
  lastWorkspace,
  record,
  busy,
  studios = null,
  studioError = "",
  studioRetryAt = 0,
  onRetry,
  onStudioAction,
}) {
  const [view, setView] = useState("all");
  const [pendingMap, setPendingMap] = useState({});
  const [retrying, setRetrying] = useState(false);
  const [checkMessage, setCheckMessage] = useState('');
  const [actionError, setActionError] = useState(null);
  const mountedRef = useRef(true);
  const autoRetryAllowed = useRef(false);
  const [clock, setClock] = useState(Date.now);
  const cooling = studioRetryAt > Math.max(clock, Date.now());

  useEffect(() => {
    if (!studioRetryAt) return;
    let timer;
    const tick = () => {
      const remaining = studioRetryAt - Date.now();
      if (remaining > 0) timer = setTimeout(tick, Math.min(remaining, 2147483647));
      else setClock(Date.now());
    };
    tick();
    return () => clearTimeout(timer);
  }, [studioRetryAt]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isLoading = studios === null && !studioError;
  const studioList = Array.isArray(studios) ? studios : [];
  const registeredList = studioList.filter((item) => Boolean(item?.registered));
  const visibleStudios = view === "registered" ? registeredList : studioList;

  const isRemovedStudio = (workspaceId) =>
    studioList.some((item) => item?.id === workspaceId && !item.registered);

  const canReturnToPrevious = Boolean(
    previousWorkspace &&
    previousWorkspace !== "studio" &&
    previousWorkspace !== "home" &&
    !isRemovedStudio(previousWorkspace) &&
    (record || !projectRequiredWorkspaces.has(previousWorkspace)),
  );
  const backTarget = canReturnToPrevious ? previousWorkspace : "home";
  const backLabel = returnLabels[backTarget] || studioList.find((item) => item?.id === backTarget)?.name || "首页";
  const canResumeLast = Boolean(
    !canReturnToPrevious &&
    record &&
    lastWorkspace &&
    Object.hasOwn(workspaceNames, lastWorkspace) &&
    !isRemovedStudio(lastWorkspace),
  );

  const goBack = () => {
    if (!busy) navigate(backTarget);
  };
  const goHome = () => {
    if (!busy) navigate("home");
  };

  useEffect(() => {
    const onKeyDown = (event) => {
      if (busy) return;
      const isBackKey =
        (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key === "ArrowLeft") ||
        (window.tugou?.platform === "darwin" && event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key === "[");
      if (!isBackKey) return;
      if (document.activeElement?.closest("input,textarea,select,[contenteditable]")) return;
      if (document.querySelector('[role="dialog"],.ant-popover:not(.ant-popover-hidden),.ant-select-dropdown:not(.ant-select-dropdown-hidden)')) return;
      event.preventDefault();
      navigate(backTarget);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [backTarget, busy, navigate]);

  const handleRetry = async (automatic = false) => {
    if (busy || retrying || cooling || !onRetry) return;
    autoRetryAllowed.current = automatic !== true;
    setRetrying(true);
    setCheckMessage('');
    setActionError(null);
    try {
      const catalog = await onRetry();
      if (mountedRef.current && catalog) {
        setCheckMessage(catalog.some(item => item.updateAvailable) ? '有组件可更新' : '已检查，当前目录为最新');
      }
    } catch (error) {
      if (mountedRef.current) {
        const message = error instanceof Error ? error.message : typeof error === "string" && error ? error : "重新加载失败，请稍后重试";
        setActionError({ id: null, name: "工作室目录", message });
      }
    } finally {
      if (mountedRef.current) setRetrying(false);
    }
  };

  useEffect(() => {
    if (studioRetryAt && !cooling && !retrying && !busy && autoRetryAllowed.current && !Object.keys(pendingMap).length) {
      handleRetry(true);
    }
  }, [studioRetryAt, cooling, retrying, busy, pendingMap]);

  const handleAction = async (item, action) => {
    if (busy || !onStudioAction || pendingMap[item.id]) return;
    setCheckMessage('');
    const mode = action;
    setPendingMap((prev) => ({ ...prev, [item.id]: mode }));
    setActionError((prev) => (prev?.id === item.id || prev?.id === null ? null : prev));
    try {
      await onStudioAction(item.id, action);
    } catch (error) {
      if (mountedRef.current) {
        const fallback = "组件操作失败，请重试";
        const message = error instanceof Error ? error.message || fallback : typeof error === "string" && error ? error : fallback;
        setActionError({ id: item.id, name: item.name || item.id, message });
      }
    } finally {
      if (mountedRef.current) {
        setPendingMap((prev) => {
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
      }
    }
  };

  const onTabKeyDown = (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const tabs = [...event.currentTarget.querySelectorAll('[role="tab"]')];
    const index = tabs.indexOf(document.activeElement);
    if (index === -1) return;
    event.preventDefault();
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    tabs[nextIndex]?.focus();
    tabs[nextIndex]?.click();
  };

  const inlineActionErrorVisible = Boolean(
    actionError && actionError.id && visibleStudios.some((item) => item.id === actionError.id),
  );

  return (
    <div className="studio-workspace">
      <div className="studio-content">
        <header className="studio-heading">
          <div className="studio-heading-copy">
            <h1>工作室</h1>
            <p>按需下载和管理官方工作室。</p>
          </div>
          <div className="studio-heading-actions">
            <Button disabled={busy || retrying || cooling || Object.keys(pendingMap).length > 0} onClick={handleRetry}>{retrying ? "正在检查…" : "检查更新"}</Button>
            {canReturnToPrevious ? (
              <>
                <Button icon="back" disabled={busy} onClick={goBack} title={`${returnText(backLabel)} (Alt+←)`}>
                  {returnText(backLabel)}
                </Button>
                <Button icon="home" disabled={busy} onClick={goHome}>
                  返回首页
                </Button>
              </>
            ) : (
              <>
                <Button icon="home" disabled={busy} onClick={goHome}>
                  返回首页
                </Button>
                {canResumeLast && (
                  <Button icon={lastWorkspace} disabled={busy} onClick={() => navigate(lastWorkspace)}>
                    {returnText(workspaceNames[lastWorkspace])}
                  </Button>
                )}
              </>
            )}
          </div>
        </header>

        <div className="studio-toolbar">
          <div className="studio-tabs" role="tablist" aria-label="组件视图" onKeyDown={onTabKeyDown}>
            <button
              type="button"
              role="tab"
              aria-selected={view === "all"}
              tabIndex={view === "all" ? 0 : -1}
              onClick={() => setView("all")}
            >
              <span>全部</span>
              <em className="studio-tab-count">{studios === null ? "—" : studioList.length}</em>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === "registered"}
              tabIndex={view === "registered" ? 0 : -1}
              onClick={() => setView("registered")}
            >
              <span>已安装</span>
              <em className="studio-tab-count">{studios === null ? "—" : registeredList.length}</em>
            </button>
          </div>
          {Array.isArray(studios) && (
            <span className="studio-summary" aria-live="polite">
              {checkMessage || `共 ${studioList.length} 个组件 · 已安装 ${registeredList.length} 个`}
            </span>
          )}
        </div>

        {studioError && Array.isArray(studios) && (
          <div className="studio-banner is-error" role="alert">
            <Icon name="info" />
            <span>{studioError}{cooling && autoRetryAllowed.current ? ' 停留在此页会自动重试一次。' : ''}</span>
            {onRetry && (
              <Button icon={retrying ? "loading" : "refresh"} disabled={busy || retrying || cooling} aria-busy={retrying} onClick={handleRetry}>
                {cooling ? "等待重试" : retrying ? "正在重试…" : "重试"}
              </Button>
            )}
          </div>
        )}

        {actionError && !inlineActionErrorVisible && (
          <div className="studio-banner is-error" role="alert">
            <Icon name="info" />
            <span>
              {actionError.name ? `${actionError.name}：` : ""}
              {actionError.message}
            </span>
            <Button iconOnly icon="close" aria-label="关闭错误提示" onClick={() => setActionError(null)}>
              ×
            </Button>
          </div>
        )}

        {isLoading ? (
          <section className="studio-state-card studio-loading-card" role="status" aria-live="polite" aria-busy="true">
            <div className="studio-loading-head">
              <Icon name="loading" />
              <span>正在读取工作室组件目录…</span>
            </div>
            <div className="studio-skeleton" aria-hidden="true">
              <div className="studio-skeleton-cover" />
              <div className="studio-skeleton-body">
                <div className="studio-skeleton-line is-title" />
                <div className="studio-skeleton-line" />
                <div className="studio-skeleton-line is-short" />
              </div>
            </div>
          </section>
        ) : studioError && studios === null ? (
          <section className="studio-state-card" role="alert">
            <EmptyState
              icon="info"
              title="无法加载工作室目录"
              description={studioError}
            >
              <div className="studio-empty-actions">
                {onRetry && (
                  <Button primary icon={retrying ? "loading" : "refresh"} disabled={busy || retrying || cooling} aria-busy={retrying} onClick={handleRetry}>
                    {cooling ? "等待重试" : retrying ? "正在重试…" : "重试加载"}
                  </Button>
                )}
                <Button icon="home" disabled={busy} onClick={goHome}>
                  返回首页
                </Button>
              </div>
            </EmptyState>
          </section>
        ) : studioList.length === 0 ? (
          <section className="studio-state-card" aria-label="组件目录">
            <EmptyState
              icon="studio"
              title="暂无可用的官方可选组件"
              description="当前目录为空，后续发布的官方组件会显示在这里。现有内置工作区与当前工程内容不受影响。"
            >
              <div className="studio-empty-actions">
                {canReturnToPrevious ? (
                  <>
                    <Button primary icon="back" disabled={busy} onClick={goBack}>
                      {returnText(backLabel)}
                    </Button>
                    <Button icon="home" disabled={busy} onClick={goHome}>
                      返回首页
                    </Button>
                  </>
                ) : (
                  <>
                    <Button primary icon="home" disabled={busy} onClick={goHome}>
                      返回首页
                    </Button>
                    {canResumeLast && (
                      <Button icon={lastWorkspace} disabled={busy} onClick={() => navigate(lastWorkspace)}>
                        {returnText(workspaceNames[lastWorkspace])}
                      </Button>
                    )}
                  </>
                )}
              </div>
            </EmptyState>
          </section>
        ) : visibleStudios.length === 0 ? (
          <section className="studio-state-card" aria-label="已安装组件">
            <EmptyState
              icon="studio"
              title="尚未安装工作室组件"
              description="当前没有已安装的组件。切换到「全部」视图即可查看并安装官方可选组件。"
            >
              <div className="studio-empty-actions">
                <Button primary onClick={() => setView("all")}>
                  查看全部组件
                </Button>
                <Button icon="home" disabled={busy} onClick={goHome}>
                  返回首页
                </Button>
              </div>
            </EmptyState>
          </section>
        ) : (
          <section
            className={`studio-grid${visibleStudios.length === 1 ? " is-single" : ""}`}
            aria-label={view === "registered" ? "已安装的工作室组件" : "全部工作室组件"}
          >
            {visibleStudios.map((item) => {
              const pending = pendingMap[item.id];
              const isBusy = busy || retrying || Boolean(pending);
              const features = Array.isArray(item.features) ? item.features.filter(Boolean) : [];
              const itemError = actionError?.id === item.id ? actionError.message : "";
              const iconName = item.id === "cut" ? "video" : item.id === "ppt" ? "ppt" : "studio";

              return (
                <article
                  key={item.id}
                  data-studio-id={item.id}
                  data-registered={item.registered ? "true" : "false"}
                  aria-busy={Boolean(pending) || undefined}
                  className={`studio-card${item.registered ? " is-registered" : ""}`}
                >
                  <StudioCover item={item} />

                  <div className="studio-card-body">
                    <div className="studio-card-top">
                      <div className="studio-card-title-row">
                        <span className={`studio-app-icon${item.id === "ppt" ? " is-ppt" : ""}`} aria-hidden="true">
                          <Icon name={iconName} />
                        </span>
                        <div className="studio-card-title-copy">
                          <h2>{item.name || item.id}</h2>
                        </div>
                      </div>
                      <span className={`studio-status-badge${item.registered ? " is-added" : ""}`}>
                        {item.registered ? "已安装" : "未安装"}
                      </span>
                    </div>

                    {item.description && <p className="studio-card-desc">{item.description}</p>}

                    <dl className="studio-meta">
                      <div>
                        <dt>{item.registered ? "已安装版本" : "版本"}</dt>
                        <dd>{formatVersion(item.version)}</dd>
                      </div>
                      <div>
                        <dt>下载大小</dt><dd>{item.bytes >= 1048576 ? (item.bytes / 1048576).toFixed(1) + " MiB" : Math.ceil(item.bytes / 1024) + " KiB"}</dd>
                      </div>
                      <div>
                        <dt>发布者</dt>
                        <dd>{item.publisher || "—"}</dd>
                      </div>
                      <div>
                        <dt>来源</dt>
                        <dd>{item.source || "—"}</dd>
                      </div>
                    </dl>

                    <StudioMcp item={item} />
                    {features.length > 0 && (
                      <ul className="studio-features" aria-label="组件功能">
                        {features.map((feature) => (
                          <li key={feature}>
                            <Icon name="check" />
                            <span>{feature}</span>
                          </li>
                        ))}
                      </ul>
                    )}

                    {itemError && (
                      <div className="studio-card-error" role="alert">
                        <Icon name="info" />
                        <span>{itemError}</span>
                        <Button iconOnly icon="close" aria-label="关闭错误提示" onClick={() => setActionError(null)}>
                          ×
                        </Button>
                      </div>
                    )}

                    <footer className="studio-card-actions">
                      {item.registered ? (
                        <>
                          {item.updateAvailable && <Button disabled={isBusy || retrying} onClick={() => handleAction(item, "update")}>{pending === "update" ? "正在更新…" : "更新到 " + formatVersion(item.availableVersion)}</Button>}
                          <Button primary disabled={isBusy} onClick={() => item.id === "cut" ? handleAction(item, "open") : navigate(item.id)}>
                            打开
                          </Button>
                          <Button
                            className="studio-remove-btn"
                            icon={pending === "uninstall" ? "loading" : undefined}
                            disabled={isBusy || !onStudioAction}
                            aria-busy={pending === "uninstall"}
                            onClick={() => handleAction(item, "uninstall")}
                          >
                            {pending === "uninstall" ? "正在卸载…" : "卸载"}
                          </Button>
                        </>
                      ) : (
                        <Button
                          primary
                          icon={pending === "install" ? "loading" : "add"}
                          disabled={isBusy || !onStudioAction}
                          aria-busy={pending === "install"}
                          onClick={() => handleAction(item, "install")}
                        >
                          {pending === "install" ? "正在下载并安装…" : "下载安装"}
                        </Button>
                      )}
                    </footer>
                  </div>
                </article>
              );
            })}
          </section>
        )}
      </div>
    </div>
  );
}
