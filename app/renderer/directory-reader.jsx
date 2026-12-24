import React, { useEffect, useMemo, useRef, useState } from "react";
import {createPortal} from "react-dom";
import { Pause, Play, Repeat, SkipBack, SkipForward, Volume2, VolumeX } from "lucide-react";
import { Button, FormDialog, Icon, Input, TextArea } from "./components.jsx";
import {DirectoryOfficeSnapshot} from "./directory-office-snapshot.jsx";

export const hasOfficeSnapshot=type=>['ppt','word','excel'].includes(type);

export const EXPORTABLE_TYPES = new Set(["image","video","audio","text","model","file","ppt","canvas","layers","model3d","word","excel"]);

export const TYPE_META = {
  file:{label:"文件",icon:"text",openLabel:"打开所在位置"},
  folder: { label: "文件夹", icon: "open", openLabel: "打开文件夹" },
  canvas: { label: "画布", icon: "canvas", openLabel: "打开画布" },
  layers: { label: "图层", icon: "layers", openLabel: "打开图层" },
  model3d: { label:"3D 建模",icon:"layers",openLabel:"打开 3D 建模" },
  word: { label:"Word 文档",icon:"word",openLabel:"编辑 Word 文档" },
  excel: { label:"Excel 工作簿",icon:"excel",openLabel:"编辑 Excel 工作簿" },
  ppt: { label: "PPT", icon: "ppt", openLabel: "打开 PPT" },
  image: { label: "图片", icon: "assets", openLabel: "打开素材" },
  video: { label: "视频", icon: "video", openLabel: "打开素材" },
  audio: { label: "音频", icon: "audio", openLabel: "打开素材" },
  text: { label: "文本", icon: "text", openLabel: "打开素材" },
};

const ICON_ALIASES = {
  image: "assets",
  directory: "open",
  folder: "open",
  trash: "delete",
  root: "brand",
};

const CATEGORY_ICONS = {
  "cat:canvas": "canvas",
  "cat:layers": "layers",
  "cat:ppt": "ppt",
  "cat:image": "assets",
  "cat:images": "assets",
  "cat:assets": "assets",
  "cat:video": "video",
  "cat:audio": "audio",
  "cat:text": "text",
  "cat:texts": "text",
};

const VIDEO_RATES = [0.5, 1, 1.5, 2];
const AUDIO_RATES = [0.75, 1, 1.25, 1.5, 2];
const WAVEFORM_BARS = 84;
const waveformCache = new Map();

export function resolveIcon(name, fallback = "other") {
  if (!name || typeof name !== "string") return fallback;
  return ICON_ALIASES[name] || name;
}

export function entryIconOf(entry) {
  if (!entry) return "other";
  if (entry.icon) return resolveIcon(entry.icon, "open");
  if (entry.type === "folder") {
    return CATEGORY_ICONS[entry.id] || (entry.system ? "brand" : "open");
  }
  return TYPE_META[entry.type]?.icon || resolveIcon(entry.type, "other");
}

export function typeMetaOf(entryOrType) {
  const type = typeof entryOrType === "string" ? entryOrType : entryOrType?.type;
  const base = TYPE_META[type] || {
    label: type || "文件",
    icon: resolveIcon(type, "other"),
    openLabel: "打开",
  };
  if(type==='image' && typeof entryOrType==='object'){
    return {...base,openLabel:entryOrType.entityId?'在素材库中查看':'加入素材库'};
  }
  if (typeof entryOrType === "object" && entryOrType?.type === "folder" && entryOrType?.system) {
    return { ...base, label: "自动分类", icon: entryIconOf(entryOrType) };
  }
  return base;
}

export function entryTitle(entry) {
  const name = typeof entry?.name === "string" ? entry.name.trim() : "";
  return name || "未命名";
}

export function entryMeta(entry) {
  return typeof entry?.meta === "string" ? entry.meta.trim() : "";
}

export function isKnownBytes(bytes) {
  return typeof bytes === "number" && Number.isFinite(bytes) && bytes >= 0;
}

export function formatBytes(bytes) {
  if (!isKnownBytes(bytes)) return "";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function parseTimestamp(value) {
  if (value === null || value === undefined || value === "") return NaN;
  const ms = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : NaN;
}

export function formatDate(value) {
  const ms = parseTimestamp(value);
  if (!Number.isFinite(ms)) return "—";
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatClock(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function thumbSrcOf(item) {
  if (!item || item.type === "folder") return "";
  if (item.thumbnail) return item.thumbnail;
  if (item.type === "image" && item.src) return item.src;
  if (Array.isArray(item.preview)) {
    const withSrc = item.preview.find((entry) => entry?.src);
    if (withSrc?.src) return withSrc.src;
  }
  if (["canvas", "layers", "ppt"].includes(item.type) && item.src) return item.src;
  return "";
}

async function copyPlainText(text) {
  if (!text) return false;
  if (typeof window !== "undefined" && window.tugou?.copyText) {
    await window.tugou.copyText(text);
    return true;
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  return false;
}

export function SafeImage({ src, alt = "", className = "", fallbackIcon = "assets", fallbackLabel = "" }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
  }, [src]);

  if (!src || broken) {
    return (
      <span className={`directory-thumb-fallback ${className}`} aria-hidden={!fallbackLabel}>
        <Icon name={fallbackIcon} />
        {fallbackLabel ? <small>{fallbackLabel}</small> : null}
      </span>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      className={className}
      loading="lazy"
      draggable={false}
      onError={() => setBroken(true)}
    />
  );
}

/* ── 1. Studio Image Viewer (full-bleed stage, crisp natural fit, zoom/pan, checkerboard, filmstrip) ── */
function ImageStage({ entry, siblings, siblingIndex, onStep, onSelectSibling }) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [checker, setChecker] = useState(false);
  const [broken, setBroken] = useState(false);
  const stageRef = useRef(null);
  const dragRef = useRef(null);
  const stripRef = useRef(null);

  const src = entry.src || entry.thumbnail || "";
  const title = entryTitle(entry);
  const hasMultiple = siblings.length > 1;

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setDragging(false);
    setBroken(false);
  }, [entry.id, src]);

  useEffect(() => {
    stripRef.current
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [entry.id]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    const onWheel = (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const factor = Math.exp(-event.deltaY * 0.0022);
      setZoom((prev) => {
        const next = Math.max(0.25, Math.min(8, prev * factor));
        if (next <= 1) setPan({ x: 0, y: 0 });
        return next;
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const stepZoom = (factor) => {
    setZoom((prev) => {
      const next = Math.max(0.25, Math.min(8, Number((prev * factor).toFixed(3))));
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  const resetZoom = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const onPointerDown = (event) => {
    if (zoom <= 1 || event.button !== 0 || event.target.closest("button")) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { x: event.clientX - pan.x, y: event.clientY - pan.y };
    setDragging(true);
  };

  const onPointerMove = (event) => {
    if (!dragRef.current) return;
    setPan({ x: event.clientX - dragRef.current.x, y: event.clientY - dragRef.current.y });
  };

  const onPointerUp = () => {
    dragRef.current = null;
    setDragging(false);
  };

  return (
    <div className="dv-image-shell">
      <div
        ref={stageRef}
        className={`dv-image-stage${checker ? " is-checker" : ""}${zoom > 1 ? " is-pannable" : ""}${dragging ? " is-dragging" : ""}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={(event) => {
          if (event.target.closest("button")) return;
          if (zoom === 1) setZoom(2);
          else resetZoom();
        }}
      >
        {src && !broken ? (
          <img
            src={src}
            alt={title}
            className="dv-image-canvas"
            draggable={false}
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            }}
            onError={() => setBroken(true)}
          />
        ) : (
          <span className="directory-thumb-fallback">
            <Icon name="assets" />
            <small>暂无图片预览</small>
          </span>
        )}

        {hasMultiple ? (
          <>
            <button
              type="button"
              className="dv-nav-arrow is-prev"
              aria-label="上一张图片"
              title="上一张 (←)"
              onClick={() => onStep(-1)}
            >
              <Icon name="expand" />
            </button>
            <button
              type="button"
              className="dv-nav-arrow is-next"
              aria-label="下一张图片"
              title="下一张 (→)"
              onClick={() => onStep(1)}
            >
              <Icon name="expand" />
            </button>
          </>
        ) : null}

        <div className="dv-zoom-pill" role="toolbar" aria-label="图片缩放">
          <Button iconOnly icon="zoomOut" aria-label="缩小" onClick={() => stepZoom(0.8)} />
          <button
            type="button"
            className="dv-zoom-pct"
            title="复位缩放"
            onClick={resetZoom}
          >
            {Math.round(zoom * 100)}%
          </button>
          <Button iconOnly icon="zoomIn" aria-label="放大" onClick={() => stepZoom(1.25)} />
          <span className="dv-pill-sep" aria-hidden="true" />
          <Button
            iconOnly
            icon="fit"
            aria-label="适应画面"
            title="复位适应"
            disabled={zoom === 1 && pan.x === 0 && pan.y === 0}
            onClick={resetZoom}
          />
          <Button
            iconOnly
            icon="matrix"
            aria-label="切换透明背景棋盘格"
            aria-pressed={checker}
            title="透明背景棋盘格"
            onClick={() => setChecker((v) => !v)}
          />
        </div>
      </div>

      {hasMultiple ? (
        <div className="dv-filmstrip" ref={stripRef} role="list" aria-label="当前文件夹图片">
          {siblings.map((item, idx) => {
            const active = item.id === entry.id;
            const thumb = item.thumbnail || item.src || "";
            return (
              <button
                key={item.id}
                type="button"
                role="listitem"
                aria-current={active ? "true" : undefined}
                className={`dv-filmstrip-item${active ? " is-active" : ""}`}
                title={`${idx + 1} / ${siblings.length} · ${entryTitle(item)}`}
                onClick={() => onSelectSibling?.(item)}
              >
                <SafeImage src={thumb} alt="" fallbackIcon="assets" />
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/* ── 2. Custom Cinema Video Player ── */
function VideoPlayer({ entry, siblings, onStep, onSelectSibling }) {
  const videoRef = useRef(null);
  const containerRef = useRef(null);
  const idleTimerRef = useRef(null);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(true);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [hoverRatio, setHoverRatio] = useState(null);
  const [errorText, setErrorText] = useState("");

  const src = entry.src || "";
  const hasMultiple = siblings.length > 1;

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setBuffered(0);
    setErrorText("");
    setControlsVisible(true);
  }, [entry.id, src]);

  useEffect(() => () => clearTimeout(idleTimerRef.current), []);

  const pokeControls = () => {
    setControlsVisible(true);
    clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) setControlsVisible(false);
    }, 2400);
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v || !src) return;
    if (v.paused) {
      v.play().catch(() => {});
      pokeControls();
    } else {
      v.pause();
      setControlsVisible(true);
    }
  };

  const seekTo = (time) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(duration) || duration <= 0) return;
    const clamped = Math.max(0, Math.min(duration, time));
    v.currentTime = clamped;
    setCurrentTime(clamped);
  };

  const stepFrame = (deltaFrames) => {
    const v = videoRef.current;
    if (!v || !duration) return;
    v.pause();
    seekTo(v.currentTime + deltaFrames / 30);
    setControlsVisible(true);
  };

  const cycleRate = () => {
    const next = VIDEO_RATES[(VIDEO_RATES.indexOf(rate) + 1) % VIDEO_RATES.length];
    setRate(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (videoRef.current) videoRef.current.muted = next;
  };

  const changeVolume = (next) => {
    setVolume(next);
    setMuted(next === 0);
    if (videoRef.current) {
      videoRef.current.volume = next;
      videoRef.current.muted = next === 0;
    }
  };

  const toggleFullscreen = () => {
    const host = containerRef.current;
    if (!host) return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      host.requestFullscreen?.().catch(() => {});
    }
  };

  const scrubFromPointer = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !duration) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    seekTo(ratio * duration);
  };

  const handleKeyDown = (event) => {
    if (event.target?.closest?.("input,textarea,select")) return;
    if (event.key === " ") {
      event.preventDefault();
      togglePlay();
    } else if (event.key === ",") {
      event.preventDefault();
      stepFrame(-1);
    } else if (event.key === ".") {
      event.preventDefault();
      stepFrame(1);
    } else if (event.key.toLowerCase() === "m") {
      event.preventDefault();
      toggleMute();
    } else if (event.key.toLowerCase() === "f") {
      event.preventDefault();
      toggleFullscreen();
    }
  };

  const pct = duration > 0 ? (currentTime / duration) * 100 : 0;
  const bufPct = duration > 0 ? (buffered / duration) * 100 : 0;

  return (
    <div className="dv-video-shell" tabIndex={-1} onKeyDown={handleKeyDown}>
      <div
        ref={containerRef}
        className={`dv-video-stage${controlsVisible || !playing ? " show-controls" : ""}`}
        onMouseMove={pokeControls}
        onMouseLeave={() => {
          if (playing) setControlsVisible(false);
        }}
      >
        {src ? (
          <>
            <video
              key={src}
              ref={videoRef}
              src={src}
              poster={entry.thumbnail || undefined}
              loop={loop}
              playsInline
              preload="metadata"
              className="dv-video-el"
              onClick={togglePlay}
              onDoubleClick={toggleFullscreen}
              onPlay={() => setPlaying(true)}
              onPause={() => {
                setPlaying(false);
                setControlsVisible(true);
              }}
              onLoadedMetadata={(e) => {
                setDuration(e.currentTarget.duration || 0);
                e.currentTarget.playbackRate = rate;
                e.currentTarget.volume = volume;
                e.currentTarget.muted = muted;
              }}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
              onProgress={(e) => {
                const b = e.currentTarget.buffered;
                if (b.length > 0) setBuffered(b.end(b.length - 1));
              }}
              onError={() => setErrorText("视频暂时无法播放")}
            />
            {errorText ? (
              <div className="dv-video-error" role="alert">
                <Icon name="video" />
                <span>{errorText}</span>
              </div>
            ) : !playing ? (
              <button
                type="button"
                className="dv-video-center-play"
                aria-label="播放视频"
                onClick={togglePlay}
              >
                <Play size={26} fill="currentColor" strokeWidth={1.6} />
              </button>
            ) : null}

            <div className="dv-video-controls" onClick={(e) => e.stopPropagation()}>
              <div
                className="dv-video-scrub"
                role="slider"
                tabIndex={0}
                aria-label="播放进度"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration)}
                aria-valuenow={Math.round(currentTime)}
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture?.(event.pointerId);
                  scrubFromPointer(event);
                }}
                onPointerMove={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  if (rect.width > 0) {
                    setHoverRatio(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)));
                  }
                  if (event.buttons === 1) scrubFromPointer(event);
                }}
                onPointerLeave={() => setHoverRatio(null)}
              >
                <div className="dv-video-track">
                  <div className="dv-video-buffered" style={{ width: `${bufPct}%` }} />
                  <div className="dv-video-fill" style={{ width: `${pct}%` }} />
                </div>
                <span className="dv-video-thumb" style={{ left: `${pct}%` }} />
                {hoverRatio !== null && duration > 0 ? (
                  <span className="dv-video-hover-time" style={{ left: `${hoverRatio * 100}%` }}>
                    {formatClock(hoverRatio * duration)}
                  </span>
                ) : null}
              </div>

              <div className="dv-video-bar">
                <div className="dv-video-group">
                  <button
                    type="button"
                    className="dv-vc-btn"
                    aria-label={playing ? "暂停" : "播放"}
                    title={playing ? "暂停 (Space)" : "播放 (Space)"}
                    onClick={togglePlay}
                  >
                    {playing ? <Pause size={15} fill="currentColor" strokeWidth={1.5} /> : <Play size={15} fill="currentColor" strokeWidth={1.5} />}
                  </button>
                  <button
                    type="button"
                    className="dv-vc-btn"
                    aria-label="上一帧"
                    title="上一帧 (,)"
                    onClick={() => stepFrame(-1)}
                  >
                    <SkipBack size={14} strokeWidth={1.6} />
                  </button>
                  <button
                    type="button"
                    className="dv-vc-btn"
                    aria-label="下一帧"
                    title="下一帧 (.)"
                    onClick={() => stepFrame(1)}
                  >
                    <SkipForward size={14} strokeWidth={1.6} />
                  </button>
                  <span className="dv-video-clock">
                    {formatClock(currentTime)} / {formatClock(duration)}
                  </span>
                </div>

                <div className="dv-video-group">
                  <button
                    type="button"
                    className="dv-vc-pill"
                    title="切换播放倍速"
                    onClick={cycleRate}
                  >
                    {rate}x
                  </button>
                  <button
                    type="button"
                    className={`dv-vc-btn${loop ? " is-active" : ""}`}
                    aria-label="循环播放"
                    aria-pressed={loop}
                    title={loop ? "循环播放：开" : "循环播放：关"}
                    onClick={() => setLoop((v) => !v)}
                  >
                    <Repeat size={14} strokeWidth={1.7} />
                  </button>
                  <button
                    type="button"
                    className="dv-vc-btn"
                    aria-label={muted ? "取消静音" : "静音"}
                    title="静音 (M)"
                    onClick={toggleMute}
                  >
                    {muted || volume === 0 ? <VolumeX size={15} strokeWidth={1.6} /> : <Volume2 size={15} strokeWidth={1.6} />}
                  </button>
                  <input
                    type="range"
                    className="dv-volume-slider"
                    aria-label="音量"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    onChange={(e) => changeVolume(Number(e.target.value))}
                  />
                  <button
                    type="button"
                    className="dv-vc-btn"
                    aria-label="全屏"
                    title="全屏 (F)"
                    onClick={toggleFullscreen}
                  >
                    <Icon name="maximize" />
                  </button>
                </div>
              </div>
            </div>
          </>
        ) : (
          <span className="directory-thumb-fallback">
            <Icon name="video" />
            <small>暂无视频源</small>
          </span>
        )}

        {hasMultiple ? (
          <>
            <button
              type="button"
              className="dv-nav-arrow is-prev is-dark"
              aria-label="上一个视频"
              title="上一个视频 (←)"
              onClick={() => onStep(-1)}
            >
              <Icon name="expand" />
            </button>
            <button
              type="button"
              className="dv-nav-arrow is-next is-dark"
              aria-label="下一个视频"
              title="下一个视频 (→)"
              onClick={() => onStep(1)}
            >
              <Icon name="expand" />
            </button>
          </>
        ) : null}
      </div>

      {hasMultiple ? (
        <div className="dv-media-strip" role="list" aria-label="当前文件夹视频">
          {siblings.map((item, idx) => {
            const active = item.id === entry.id;
            return (
              <button
                key={item.id}
                type="button"
                role="listitem"
                aria-current={active ? "true" : undefined}
                className={`dv-media-chip${active ? " is-active" : ""}`}
                onClick={() => onSelectSibling?.(item)}
              >
                <Icon name="video" />
                <span>
                  {idx + 1}. {entryTitle(item)}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/* ── 3. Waveform Audio Player + Folder Playlist ── */
function useAudioPeaks(src) {
  const [peaks, setPeaks] = useState(() => (src ? waveformCache.get(src) || null : null));

  useEffect(() => {
    if (!src) {
      setPeaks(null);
      return undefined;
    }
    if (waveformCache.has(src)) {
      setPeaks(waveformCache.get(src));
      return undefined;
    }
    setPeaks(null);
    const controller = new AbortController();
    let audioCtx = null;
    (async () => {
      try {
        const res = await fetch(src, { signal: controller.signal });
        if (!res.ok) return;
        const buf = await res.arrayBuffer();
        if (controller.signal.aborted || buf.byteLength > 40 * 1024 * 1024) return;
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        audioCtx = new Ctx();
        const decoded = await audioCtx.decodeAudioData(buf);
        if (controller.signal.aborted) return;
        const channel = decoded.getChannelData(0);
        const blockSize = Math.max(1, Math.floor(channel.length / WAVEFORM_BARS));
        const raw = [];
        let peakMax = 0.01;
        for (let i = 0; i < WAVEFORM_BARS; i += 1) {
          let sum = 0;
          const start = i * blockSize;
          const end = Math.min(channel.length, start + blockSize);
          const stride = Math.max(1, Math.floor((end - start) / 64));
          let count = 0;
          for (let j = start; j < end; j += stride) {
            const v = Math.abs(channel[j]);
            if (v > sum) sum = v;
            count += 1;
          }
          const val = count ? sum : 0;
          raw.push(val);
          if (val > peakMax) peakMax = val;
        }
        const normalized = raw.map((v) => Math.max(0.12, v / peakMax));
        waveformCache.set(src, normalized);
        setPeaks(normalized);
      } catch {
        // Fallback smoothly to linear progress scrubber
      } finally {
        audioCtx?.close?.().catch(() => {});
      }
    })();
    return () => {
      controller.abort();
      audioCtx?.close?.().catch(() => {});
    };
  }, [src]);

  return peaks;
}

function AudioPlayer({ entry, siblings, onStep, onSelectSibling }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);

  const src = entry.src || "";
  const title = entryTitle(entry);
  const meta = entryMeta(entry);
  const sizeText = formatBytes(entry.bytes);
  const peaks = useAudioPeaks(src);
  const hasMultiple = siblings.length > 1;

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
  }, [entry.id, src]);

  const togglePlay = () => {
    const a = audioRef.current;
    if (!a || !src) return;
    if (a.paused) a.play().catch(() => {});
    else a.pause();
  };

  const seekTo = (time) => {
    const a = audioRef.current;
    if (!a || !duration) return;
    const clamped = Math.max(0, Math.min(duration, time));
    a.currentTime = clamped;
    setCurrentTime(clamped);
  };

  const cycleRate = () => {
    const next = AUDIO_RATES[(AUDIO_RATES.indexOf(rate) + 1) % AUDIO_RATES.length];
    setRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (audioRef.current) audioRef.current.muted = next;
  };

  const changeVolume = (next) => {
    setVolume(next);
    setMuted(next === 0);
    if (audioRef.current) {
      audioRef.current.volume = next;
      audioRef.current.muted = next === 0;
    }
  };

  const scrubPointer = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !duration) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    seekTo(ratio * duration);
  };

  const progress = duration > 0 ? currentTime / duration : 0;

  return (
    <div
      className="dv-audio-shell"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.target?.closest?.("input,textarea,select")) return;
        if (event.key === " ") {
          event.preventDefault();
          togglePlay();
        }
      }}
    >
      <div className="dv-audio-card">
        <div className="dv-audio-top">
          <div className={`dv-audio-art${playing ? " is-playing" : ""}`} aria-hidden="true">
            {entry.thumbnail ? (
              <SafeImage src={entry.thumbnail} alt="" fallbackIcon="audio" />
            ) : (
              <Icon name="audio" />
            )}
          </div>
          <div className="dv-audio-meta">
            <h3 title={title}>{title}</h3>
            <span>{[meta, sizeText].filter(Boolean).join(" · ") || "音频文件"}</span>
          </div>
        </div>

        {src ? (
          <>
            <audio
              key={src}
              ref={audioRef}
              src={src}
              loop={loop}
              preload="metadata"
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => {
                setPlaying(false);
                if (!loop && hasMultiple) onStep(1);
              }}
              onLoadedMetadata={(e) => {
                setDuration(e.currentTarget.duration || 0);
                e.currentTarget.playbackRate = rate;
                e.currentTarget.volume = volume;
                e.currentTarget.muted = muted;
              }}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
            />

            <div
              className={`dv-waveform${peaks ? " has-peaks" : ""}`}
              role="slider"
              tabIndex={0}
              aria-label="音频进度"
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(currentTime)}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture?.(event.pointerId);
                scrubPointer(event);
              }}
              onPointerMove={(event) => {
                if (event.buttons === 1) scrubPointer(event);
              }}
            >
              {peaks ? (
                peaks.map((amp, i) => {
                  const filled = i / peaks.length <= progress;
                  return (
                    <span
                      key={i}
                      className={`dv-wave-bar${filled ? " is-filled" : ""}`}
                      style={{ height: `${Math.round(amp * 100)}%` }}
                    />
                  );
                })
              ) : (
                <div className="dv-audio-linear-track">
                  <div className="dv-audio-linear-fill" style={{ width: `${progress * 100}%` }} />
                </div>
              )}
            </div>

            <div className="dv-audio-times">
              <span>{formatClock(currentTime)}</span>
              <span>{formatClock(duration)}</span>
            </div>

            <div className="dv-audio-controls">
              <div className="dv-audio-transport">
                {hasMultiple ? (
                  <button
                    type="button"
                    className="dv-ac-btn"
                    aria-label="上一首"
                    title="上一首 (←)"
                    onClick={() => onStep(-1)}
                  >
                    <SkipBack size={16} strokeWidth={1.6} />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="dv-ac-text"
                  title="后退 5 秒"
                  onClick={() => seekTo(currentTime - 5)}
                >
                  -5s
                </button>
                <button
                  type="button"
                  className="dv-audio-play"
                  aria-label={playing ? "暂停" : "播放"}
                  title={playing ? "暂停 (Space)" : "播放 (Space)"}
                  onClick={togglePlay}
                >
                  {playing ? <Pause size={18} fill="currentColor" strokeWidth={1.5} /> : <Play size={18} fill="currentColor" strokeWidth={1.5} />}
                </button>
                <button
                  type="button"
                  className="dv-ac-text"
                  title="快进 5 秒"
                  onClick={() => seekTo(currentTime + 5)}
                >
                  +5s
                </button>
                {hasMultiple ? (
                  <button
                    type="button"
                    className="dv-ac-btn"
                    aria-label="下一首"
                    title="下一首 (→)"
                    onClick={() => onStep(1)}
                  >
                    <SkipForward size={16} strokeWidth={1.6} />
                  </button>
                ) : null}
              </div>

              <div className="dv-audio-extra">
                <button type="button" className="dv-ac-pill" title="切换倍速" onClick={cycleRate}>
                  {rate}x
                </button>
                <button
                  type="button"
                  className={`dv-ac-btn${loop ? " is-active" : ""}`}
                  aria-label="单曲循环"
                  aria-pressed={loop}
                  title={loop ? "单曲循环：开" : "单曲循环：关"}
                  onClick={() => setLoop((v) => !v)}
                >
                  <Repeat size={14} strokeWidth={1.7} />
                </button>
                <button
                  type="button"
                  className="dv-ac-btn"
                  aria-label={muted ? "取消静音" : "静音"}
                  onClick={toggleMute}
                >
                  {muted || volume === 0 ? <VolumeX size={15} strokeWidth={1.6} /> : <Volume2 size={15} strokeWidth={1.6} />}
                </button>
                <input
                  type="range"
                  className="dv-volume-slider is-audio"
                  aria-label="音量"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => changeVolume(Number(e.target.value))}
                />
              </div>
            </div>
          </>
        ) : (
          <p className="directory-preview-empty">暂无音频源</p>
        )}
      </div>

      {hasMultiple ? (
        <section className="dv-audio-playlist" aria-label="当前文件夹音频列表">
          <div className="dv-playlist-head">
            <span>同目录音频</span>
            <small>{siblings.length} 首</small>
          </div>
          <div className="dv-playlist-rows">
            {siblings.map((item, idx) => {
              const active = item.id === entry.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`dv-playlist-row${active ? " is-active" : ""}`}
                  aria-current={active ? "true" : undefined}
                  onClick={() => onSelectSibling?.(item)}
                >
                  <span className="dv-playlist-idx">{active && playing ? "▶" : idx + 1}</span>
                  <strong title={entryTitle(item)}>{entryTitle(item)}</strong>
                  <small>{formatBytes(item.bytes) || entryMeta(item)}</small>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}

/* ── Main DirectoryReader (Slim Header + Specialized Stage + Collapsible Info Drawer) ── */
export function DirectoryReader({
  entry, projectId, assets, toolbarHost,
  siblings = [],
  trashed,
  restoreTarget,
  busy,
  onOpen,
  onRestore,
  onExport,
  onEditText,
  onSelectSibling,
  onOpenMenu,
}) {
  const [slideIndex, setSlideIndex] = useState(0);
  const [diskText,setDiskText]=useState(null),editStamp=useRef(null);
  const [diskDetails,setDiskDetails]=useState(null);
  useEffect(()=>{
    if(!projectId||!entry?.entityId||!['image','video','audio','model','text'].includes(entry.type))return;
    let active=true;
    window.tugou.projectFolder('details',projectId,{id:entry.id}).then(info=>{if(active)setDiskDetails({...info,id:entry.id});}).catch(()=>{});
    return()=>{active=false;};
  },[projectId,entry?.id,entry?.entityId,entry?.stamp]);
  useEffect(()=>{
    if(entry?.type!=="text"||trashed||!projectId)return;
    let active=true;
    window.tugou.projectFolder("text",projectId,{id:entry.id}).then(result=>{if(active)setDiskText({...result,id:entry.id});},e=>{if(active)setDiskText({id:entry.id,stamp:entry.stamp,error:e.message});});
    return()=>{active=false;};
  },[projectId,entry?.id,entry?.stamp,trashed]);
  const [copied, setCopied] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [editingText, setEditingText] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [savingText, setSavingText] = useState(false);
  const [editError, setEditError] = useState("");
  const copyTimerRef = useRef(null);
  const readerRef = useRef(null);

  useEffect(() => {
    setSlideIndex(0);
    setCopied(false);
    setEditingText(false);
    setDraftText("");
    setSavingText(false);
    setEditError("");
    const active = document.activeElement;
    if (!active || active === document.body || !readerRef.current?.contains(active)) {
      if (!active?.closest?.('input,textarea,select,[role="dialog"]')) {
        const target = readerRef.current?.querySelector?.(".dv-video-shell, .dv-audio-shell") || readerRef.current;
        target?.focus?.({ preventScroll: true });
      }
    }
  }, [entry?.id]);

  useEffect(() => () => clearTimeout(copyTimerRef.current), []);

  if (!entry) return null;

  const detail=diskDetails?.id===entry.id?diskDetails:null;
  const meta = detail?.meta || entryMeta(entry);
  const title = entryTitle(entry);
  const typeMeta = typeMetaOf(entry);
  const entries = Array.isArray(entry.preview) ? entry.preview.filter(Boolean) : [];
  const uses = detail?.uses || (Array.isArray(entry.uses) ? entry.uses.filter(Boolean) : []);
  const summary = typeof entry.summary === "string" ? entry.summary.trim() : "";
  const loadedText=diskText?.id===entry.id&&diskText.stamp===entry.stamp?diskText:null;
  const fullText = loadedText?.text ?? entry.text ?? "";
  const isTextDoc = entry.type === "text";
  const isWorkDoc = ["ppt","canvas","layers","model3d","word","excel"].includes(entry.type);
  const canEditText = isTextDoc && !trashed && typeof loadedText?.text==="string" && Boolean(onEditText);
  const canExport = !trashed && EXPORTABLE_TYPES.has(entry.type) && Boolean(onExport);
  const sizeText = formatBytes(entry.bytes);
  const siblingIndex = siblings.findIndex((item) => item.id === entry.id);
  const hasMultiple = siblings.length > 1 && siblingIndex >= 0;

  const stepSibling = (delta) => {
    if (!hasMultiple || !onSelectSibling) return;
    const next = siblings[(siblingIndex + delta + siblings.length) % siblings.length];
    if (next && next.id !== entry.id) onSelectSibling(next);
  };

  const handleCopy = async () => {
    if (!fullText) return;
    try {
      const ok = await copyPlainText(fullText);
      if (!ok) return;
      setCopied(true);
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1600);
    } catch {}
  };

  const startEditText = () => {
    if (!canEditText || busy) return;
    editStamp.current=loadedText?.stamp;
    setDraftText(fullText);
    setEditError("");
    setEditingText(true);
  };

  const cancelEditText = () => {
    if (savingText) return;
    setEditingText(false);
    setEditError("");
  };

  const saveEditText = async () => {
    if (!canEditText || savingText || busy) return;
    setSavingText(true);
    setEditError("");
    try {
      await onEditText(entry.id, draftText, editStamp.current);
      setEditingText(false);
    } catch (err) {
      setEditError(err?.message || String(err) || "保存失败");
    } finally {
      setSavingText(false);
    }
  };

  const safeSlideIndex = Math.min(slideIndex, Math.max(0, entries.length - 1));
  const activeEntry = entries[safeSlideIndex] || null;
  const coverSrc = entry.thumbnail || (isWorkDoc ? entry.src : "");

  const header=(
      <header className="dv-topbar">
        {!toolbarHost && <div className="dv-topbar-left">
          <span className="directory-type-tag" data-type={entry.type}>
            <Icon name={typeMeta.icon} />
            <span>{typeMeta.label}</span>
          </span>
          <strong className="dv-topbar-title" title={title}>
            {title}
          </strong>
          {meta || sizeText ? (
            <span className="dv-topbar-meta">
              {[meta, sizeText].filter(Boolean).join(" · ")}
            </span>
          ) : null}
          {hasMultiple ? (
            <span className="dv-topbar-counter">
              {siblingIndex + 1} / {siblings.length}
            </span>
          ) : null}
        </div>}

        <div className="dv-topbar-actions">
          {isTextDoc && hasMultiple && !editingText ? (
            <div className="dv-text-nav">
              <Button
                iconOnly
                icon="expand"
                className="directory-pager-prev"
                aria-label="上一篇文本"
                onClick={() => stepSibling(-1)}
              />
              <Button
                iconOnly
                icon="expand"
                aria-label="下一篇文本"
                onClick={() => stepSibling(1)}
              />
            </div>
          ) : null}
          {loadedText?.error && <span role="alert">{loadedText.error}</span>}
          {(isWorkDoc || entry.type==='image') && !trashed ? (
            <Button
              primary
              icon="open"
              disabled={busy||!onOpen}
              title={typeMeta.openLabel}
              onClick={() => onOpen?.(entry)}
            >
              {hasOfficeSnapshot(entry.type)?'打开编辑器':typeMeta.openLabel}
            </Button>
          ) : null}
          {canEditText && !editingText ? (
            <Button type="default" icon="edit" disabled={busy} onClick={startEditText}>
              编辑文本
            </Button>
          ) : null}
          {fullText && !editingText ? (
            <Button type="default" icon={copied ? "check" : "copy"} onClick={handleCopy}>
              {copied ? "已复制" : "复制"}
            </Button>
          ) : null}
          {canExport ? (
            <Button type="default" icon="export" disabled={busy} onClick={() => onExport(entry)}>
              导出
            </Button>
          ) : null}
          {trashed && restoreTarget && onRestore ? (
            <Button
              type="default"
              icon="undo"
              disabled={busy}
              onClick={() => onRestore(restoreTarget.id)}
            >
              {restoreTarget.id === entry.id ? "还原" : `还原「${entryTitle(restoreTarget)}」`}
            </Button>
          ) : null}
          <Button
            iconOnly
            icon="info"
            aria-label="文件信息与引用"
            aria-pressed={infoOpen}
            title={uses.length ? `文件信息 · ${uses.length} 处引用` : "文件信息"}
            onClick={() => setInfoOpen((v) => !v)}
          />
          {onOpenMenu ? (
            <Button
              iconOnly
              icon="more"
              aria-label={`更多操作 ${title}`}
              onClick={(event) => onOpenMenu(event, { kind: "entry", id: entry.id, inReader: true })}
            />
          ) : null}
        </div>
      </header>
  );
  return (
    <article
      ref={readerRef}
      className={`directory-reader is-kind-${entry.type}`}
      aria-label={`预览 ${title}`}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (editingText || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.target?.closest?.("input,textarea,select,[contenteditable='true']")) return;
        if (hasMultiple && !isWorkDoc) {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            stepSibling(-1);
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            stepSibling(1);
          }
        }
      }}
      onContextMenu={(event) => onOpenMenu?.(event, { kind: "entry", id: entry.id, inReader: true })}
    >
      {toolbarHost ? createPortal(header,toolbarHost) : header}

      {trashed ? (
        <div className="directory-readonly-note is-trashed is-inline-strip" role="status">
          <Icon name="delete" />
          <span>
            {restoreTarget && restoreTarget.id !== entry.id
              ? `此条目位于已移入回收站的文件夹「${entryTitle(restoreTarget)}」中。`
              : "此条目位于目录回收站中，可随时还原到原位置。"}
          </span>
        </div>
      ) : null}

      <div className="dv-workspace">
        <div className="dv-main-stage">
          {entry.type === "image" ? (
            <ImageStage
              entry={entry}
              siblings={siblings}
              siblingIndex={siblingIndex}
              onStep={stepSibling}
              onSelectSibling={onSelectSibling}
            />
          ) : entry.type === "video" ? (
            <VideoPlayer
              entry={entry}
              siblings={siblings}
              onStep={stepSibling}
              onSelectSibling={onSelectSibling}
            />
          ) : entry.type === "audio" ? (
            <AudioPlayer
              entry={entry}
              siblings={siblings}
              onStep={stepSibling}
              onSelectSibling={onSelectSibling}
            />
          ) : isTextDoc ? (
            <div className="dv-text-shell">
              <div className="dv-text-column">
                {editingText ? (
                  <div
                    className="directory-text-editor"
                    onKeyDown={(event) => {
                      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
                        event.preventDefault();
                        saveEditText();
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        cancelEditText();
                      }
                    }}
                  >
                    <TextArea
                      autoFocus
                      aria-label="编辑文本正文"
                      value={draftText}
                      disabled={savingText}
                      rows={12}
                      onChange={(event) => {
                        setDraftText(event.target.value);
                        if (editError) setEditError("");
                      }}
                    />
                    {editError ? (
                      <p className="directory-dialog-error" role="alert">
                        {editError}
                      </p>
                    ) : null}
                    <div className="directory-text-editor-bar">
                      <span>{draftText.length} 字</span>
                      <div className="directory-text-editor-actions">
                        <Button disabled={savingText} onClick={cancelEditText}>
                          取消
                        </Button>
                        <Button primary loading={savingText} disabled={busy} onClick={saveEditText}>
                          保存文本
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="directory-text-paper" role="region" aria-label="文本内容">
                    {fullText ? <pre>{fullText}</pre> : <span className="directory-preview-empty">{trashed?'还原后可读取内容':!loadedText?'正在读取文本…':loadedText.error?'无法预览此文本':'空文本文件'}</span>}
                  </div>
                )}
              </div>
            </div>
          ) : hasOfficeSnapshot(entry.type)&&!trashed ? (
            <DirectoryOfficeSnapshot key={JSON.stringify([projectId,entry.id,entry.stamp])} projectId={projectId} entry={entry}
              assets={assets} onEdit={()=>{if(!busy)onOpen?.(entry);}}/>
          ) : isWorkDoc ? (
            <div className="dv-work-shell">
              <div className="dv-work-column">
                {entries.length > 0 ? (
                  <div className="directory-work-preview">
                    <div className="directory-pager">
                      <strong className="directory-pager-label" title={activeEntry?.label || ""}>
                        {activeEntry?.label || (entry.type === "ppt" ? `第 ${safeSlideIndex + 1} 页` : `内容 ${safeSlideIndex + 1}`)}
                      </strong>
                      {entries.length > 1 ? (
                        <div className="directory-pager-controls">
                          <Button
                            iconOnly
                            icon="expand"
                            className="directory-pager-prev"
                            aria-label="上一页"
                            disabled={safeSlideIndex <= 0}
                            onClick={() => setSlideIndex((idx) => Math.max(0, idx - 1))}
                          />
                          <span className="directory-pager-count" aria-live="polite">
                            {safeSlideIndex + 1} / {entries.length}
                          </span>
                          <Button
                            iconOnly
                            icon="expand"
                            aria-label="下一页"
                            disabled={safeSlideIndex >= entries.length - 1}
                            onClick={() => setSlideIndex((idx) => Math.min(entries.length - 1, idx + 1))}
                          />
                        </div>
                      ) : null}
                    </div>
                    {activeEntry?.src ? (
                      <div className="directory-media-stage is-slide">
                        <SafeImage src={activeEntry.src} alt={activeEntry.label || title} fallbackIcon={typeMeta.icon} />
                      </div>
                    ) : null}
                    {activeEntry?.text ? (
                      <div className="directory-text-block">{activeEntry.text}</div>
                    ) : !activeEntry?.src ? (
                      <p className="directory-preview-empty">该页暂无预览内容</p>
                    ) : null}
                    {entries.length > 1 ? (
                      <div className="directory-preview-strip" role="tablist" aria-label="页面列表">
                        {entries.map((item, idx) => {
                          const selected = idx === safeSlideIndex;
                          const entryLabel = item.label || `第 ${idx + 1} 页`;
                          return (
                            <button
                              key={item.id ?? idx}
                              type="button"
                              role="tab"
                              tabIndex={selected ? 0 : -1}
                              aria-selected={selected}
                              className={`directory-strip-item${selected ? " is-selected" : ""}`}
                              onClick={() => setSlideIndex(idx)}
                            >
                              <span className="directory-strip-index">{idx + 1}</span>
                              {item.src ? (
                                <span className="directory-strip-thumb">
                                  <SafeImage src={item.src} alt="" fallbackIcon={typeMeta.icon} />
                                </span>
                              ) : null}
                              <span className="directory-strip-copy">
                                <strong>{entryLabel}</strong>
                                {item.text ? <small>{item.text}</small> : null}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                ) : coverSrc ? (
                  <div className="directory-media-stage is-slide">
                    <SafeImage src={coverSrc} alt={title} fallbackIcon={typeMeta.icon} />
                  </div>
                ) : (
                  <p className="directory-preview-empty">暂无预览内容</p>
                )}
              </div>
            </div>
          ) : null}
        </div>

        {infoOpen ? (
          <aside className="dv-info-drawer" aria-label="文件详情与引用">
            <header className="dv-info-head">
              <strong>文件信息</strong>
              <Button iconOnly icon="close" aria-label="关闭信息面板" onClick={() => setInfoOpen(false)} />
            </header>
            <div className="dv-info-body">
              <dl className="dv-info-dl">
                <dt>名称</dt>
                <dd>{title}</dd>
                <dt>类型</dt>
                <dd>{typeMeta.label}</dd>
                {meta ? (
                  <>
                    <dt>规格</dt>
                    <dd>{meta}</dd>
                  </>
                ) : null}
                <dt>大小</dt>
                <dd>{sizeText || "—"}</dd>
                <dt>创建时间</dt>
                <dd>{formatDate(entry.createdAt)}</dd>
                <dt>修改时间</dt>
                <dd>{formatDate(entry.updatedAt)}</dd>
              </dl>

              {summary ? (
                <div className="dv-info-section">
                  <h4>摘要</h4>
                  <p className="directory-preview-summary">{summary}</p>
                </div>
              ) : null}

              <div className="dv-info-section">
                <div className="directory-section-head">
                  <h4>引用位置</h4>
                  <span>{uses.length}</span>
                </div>
                {uses.length > 0 ? (
                  <div className="dv-info-uses">
                    {uses.map((use, idx) => {
                      const useIcon = resolveIcon(use.target?.type, "open");
                      return (
                        <button
                          key={use.id ?? idx}
                          type="button"
                          className="directory-use-btn"
                          disabled={!onOpen || !use.target}
                          title={use.label || "前往引用处"}
                          onClick={() => onOpen?.(use.target)}
                        >
                          <Icon name={useIcon} />
                          <span>{use.label || "前往引用处"}</span>
                          <Icon name="expand" className="directory-use-arrow" />
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="directory-preview-empty">暂无作品引用此文件</p>
                )}
              </div>
            </div>
          </aside>
        ) : null}
      </div>
    </article>
  );
}

export function NameDialog({ title, label, placeholder, initialValue = "", confirmLabel = "确定", onSubmit, close }) {
  const [value, setValue] = useState(initialValue);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (event) => {
    event.preventDefault();
    const trimmed = value.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await onSubmit(trimmed);
      close();
    } catch (err) {
      setError(err?.message || String(err) || "操作失败");
      setSubmitting(false);
    }
  };

  return (
    <FormDialog title={title} close={() => !submitting && close()} width={420}>
      <form onSubmit={handleSubmit}>
        <label>
          {label}
          <Input
            autoFocus
            aria-label={label}
            placeholder={placeholder}
            value={value}
            disabled={submitting}
            onChange={(event) => {
              setValue(event.target.value);
              if (error) setError("");
            }}
          />
        </label>
        {error ? (
          <p className="directory-dialog-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dialog-footer">
          <Button disabled={submitting} onClick={close}>
            取消
          </Button>
          <Button primary type="submit" loading={submitting} disabled={!value.trim()}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

export function MoveDialog({ entry, folderOptions, onMove, close }) {
  const [targetId, setTargetId] = useState(() => {
    const firstValid = folderOptions.find((option) => !option.disabled);
    return firstValid ? firstValid.id : "";
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const validSelected = useMemo(
    () => folderOptions.some((option) => option.id === targetId && !option.disabled),
    [folderOptions, targetId],
  );

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!validSelected || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await onMove(targetId);
      close();
    } catch (err) {
      setError(err?.message || String(err) || "移动失败");
      setSubmitting(false);
    }
  };

  return (
    <FormDialog title={`移动「${entryTitle(entry)}」`} close={() => !submitting && close()} width={460}>
      <form onSubmit={handleSubmit}>
        <div className="directory-move-list" role="listbox" aria-label="选择目标文件夹">
          {folderOptions.map((option) => {
            const selected = option.id === targetId;
            return (
              <button
                key={option.id}
                type="button"
                role="option"
                aria-selected={selected}
                disabled={option.disabled || submitting}
                className={`directory-move-option${selected ? " is-selected" : ""}`}
                style={{ paddingLeft: 10 + option.depth * 18 }}
                onClick={() => {
                  setTargetId(option.id);
                  if (error) setError("");
                }}
              >
                <Icon name={option.icon} />
                <span className="directory-move-label">{option.label}</span>
                {option.hint ? <small className="directory-move-hint">{option.hint}</small> : null}
              </button>
            );
          })}
        </div>
        {error ? (
          <p className="directory-dialog-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dialog-footer">
          <Button disabled={submitting} onClick={close}>
            取消
          </Button>
          <Button primary type="submit" loading={submitting} disabled={!validSelected}>
            移动到此处
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}

export function PropertiesDialog({ info, close }) {
  if (!info) return null;
  const { name, typeLabel, location, createdAt, updatedAt, bytes, meta, childCount } = info;
  const knownSize = isKnownBytes(bytes);

  return (
    <FormDialog title="属性" close={close} width={440}>
      <dl className="directory-props-grid">
        <dt>名称</dt>
        <dd>{name}</dd>
        <dt>类型</dt>
        <dd>{typeLabel}</dd>
        <dt>位置</dt>
        <dd>{location}</dd>
        <dt>大小</dt>
        <dd>{knownSize ? formatBytes(bytes) : "—"}</dd>
        {typeof childCount === "number" ? (
          <>
            <dt>包含</dt>
            <dd>{childCount} 项</dd>
          </>
        ) : null}
        {meta ? (
          <>
            <dt>信息</dt>
            <dd>{meta}</dd>
          </>
        ) : null}
        <dt>创建时间</dt>
        <dd>{formatDate(createdAt)}</dd>
        <dt>修改时间</dt>
        <dd>{formatDate(updatedAt)}</dd>
      </dl>
      <div className="dialog-footer">
        <Button primary autoFocus onClick={close}>
          关闭
        </Button>
      </div>
    </FormDialog>
  );
}

export function NewTextDialog({ onSubmit, close }) {
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (event) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await onSubmit(trimmed, text);
      close();
    } catch (err) {
      setError(err?.message || String(err) || "新建文本失败");
      setSubmitting(false);
    }
  };

  return (
    <FormDialog title="新建文本" close={() => !submitting && close()} width={520}>
      <form onSubmit={handleSubmit}>
        <label>
          名称
          <Input
            autoFocus
            aria-label="文本名称"
            placeholder="输入文本名称"
            value={name}
            disabled={submitting}
            onChange={(event) => {
              setName(event.target.value);
              if (error) setError("");
            }}
          />
        </label>
        <label>
          正文
          <TextArea
            aria-label="文本正文"
            placeholder="输入文本内容"
            value={text}
            disabled={submitting}
            rows={6}
            onChange={(event) => {
              setText(event.target.value);
              if (error) setError("");
            }}
          />
        </label>
        {error ? (
          <p className="directory-dialog-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dialog-footer">
          <Button disabled={submitting} onClick={close}>
            取消
          </Button>
          <Button primary type="submit" loading={submitting} disabled={!name.trim()}>
            创建文本
          </Button>
        </div>
      </form>
    </FormDialog>
  );
}
