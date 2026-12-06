import React, { useEffect, useRef, useState } from 'react';
import { Button, IconButton } from './components.jsx';
import { NumberField } from './number-field.jsx';
import { ColorControl } from './color-control.jsx';
import { beautyGroups, presets, defaults, applyPreset, normalizeBeauty } from '../core/beauty.cjs';
import { originalUrl } from './composite.js';
import { detectedPersonCount, onBeautyAnalysis } from './beauty-engine.js';
import './layer-beauty.css';

function BeautySlider({ label, value, defaultValue = 0, min, max, step = 1, onChange, onPreview }) {
  const [draft, setDraft] = useState(null);
  const pending = useRef(null), cb = useRef(null);
  cb.current = { onChange, onPreview };
  const cancel = () => { pending.current = null; setDraft(null); cb.current.onPreview?.(null); };
  const commit = () => {
    const next = pending.current;
    if (next === null) return;
    pending.current = null;
    setDraft(null);
    cb.current.onChange(next);
  };
  useEffect(() => { pending.current = null; setDraft(null); }, [value]);
  useEffect(() => () => { if (pending.current !== null) cb.current.onPreview?.(null); }, []);

  return (
    <div className="layer-beauty-slider">
      <div className="layer-beauty-slider-head">
        <span title="双击恢复默认值" onDoubleClick={() => { if (value !== defaultValue) onChange(defaultValue); }}>{label}</span>
        <NumberField label={label} value={draft ?? value} min={min} max={max} step={step} onChange={onChange} />
      </div>
      <input
        aria-label={`${label}滑块`}
        type="range"
        min={min}
        max={max}
        step={step}
        value={draft ?? value}
        onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
        onLostPointerCapture={commit}
        onChange={e => {
          const next = Number(e.target.value);
          pending.current = next;
          setDraft(next);
          onPreview?.(next);
        }}
        onPointerUp={commit}
        onPointerCancel={cancel}
        onBlur={commit}
        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); cancel(); } }}
        onKeyUp={e => {
          if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) commit();
        }}
      />
    </div>
  );
}

export function LayerBeauty({ layer, asset, onChange, onPreview }) {
  const [tab, setTab] = useState('skin');
  const [targetIdx, setTargetIdx] = useState(-1);
  const [, setTick] = useState(0);

  useEffect(() => onBeautyAnalysis(() => setTick(n => n + 1)), []);

  if (asset?.gif?.frames > 1) {
    return (
      <section className="layer-beauty" aria-label="人像美颜">
        <div className="layer-beauty-header"><h3>人像美颜</h3></div>
        <p className="layer-beauty-note">多帧 GIF 请先导出静态帧后再启用人像美颜。</p>
      </section>
    );
  }

  const current = layer.beauty ? normalizeBeauty(layer.beauty) : { ...defaults(), enabled: false };
  const sourceKey = originalUrl(layer.bitmap || asset) || layer.assetId || layer.id;
  const personCount = detectedPersonCount(sourceKey);

  const update = patch => {
    const next = normalizeBeauty({ ...current, enabled: true, preset: patch.preset ?? 'none', ...patch }, current);
    onChange(next);
  };

  const previewPatch = patch => {
    if (!onPreview) return;
    if (patch === null) { onPreview(null); return; }
    onPreview(normalizeBeauty({ ...current, enabled: true, ...patch }, current));
  };

  const toggleEnabled = checked => {
    if (!layer.beauty && checked) {
      onChange(applyPreset('natural'));
      return;
    }
    onChange(normalizeBeauty({ ...current, enabled: checked }, current));
  };

  const resetAll = () => {
    onChange(null);
  };

  const ensureTargets = () => {
    const total = Math.min(4, Math.max(personCount, current.targets?.length || 0, 2));
    return Array.from({ length: total }, (_, i) => current.targets?.[i] || { enabled: true, intensity: 100 });
  };

  const activeTarget = targetIdx >= 0 && targetIdx < Math.max(personCount, current.targets?.length || 0)
    ? (current.targets?.[targetIdx] || { enabled: true, intensity: 100 })
    : null;

  const group = beautyGroups[tab] || beautyGroups.skin;

  return (
    <section className="layer-beauty" aria-label="人像美颜">
      <div className="layer-beauty-header">
        <h3>人像美颜</h3>
        <div className="layer-beauty-actions">
          <input
            type="checkbox"
            aria-label="启用人像美颜"
            checked={Boolean(current.enabled)}
            onChange={e => toggleEnabled(e.target.checked)}
          />
          <Button
            aria-label="按住对比原片"
            disabled={!current.enabled}
            onPointerDown={() => onPreview?.({ ...current, enabled: false })}
            onPointerUp={() => onPreview?.(null)}
            onPointerCancel={() => onPreview?.(null)}
            onPointerLeave={() => onPreview?.(null)}
            onKeyDown={e => {
              if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault();
                onPreview?.({ ...current, enabled: false });
              }
            }}
            onKeyUp={() => onPreview?.(null)}
            onBlur={() => onPreview?.(null)}
          >
            原片
          </Button>
          <IconButton label="重置人像美颜" icon="undo" disabled={!layer.beauty} onClick={resetAll} />
        </div>
      </div>

      <div className="layer-beauty-presets" role="group" aria-label="美颜预设">
        {Object.entries(presets).map(([key, spec]) => (
          <Button
            key={key}
            aria-pressed={current.enabled && current.preset === key}
            onClick={() => {
              onChange(key === 'none' ? { ...defaults(), enabled: false } : applyPreset(key, current));
            }}
          >
            {spec.label}
          </Button>
        ))}
      </div>

      <fieldset disabled={!current.enabled} className="layer-beauty-body">
        <BeautySlider
          label="美颜总强度"
          value={current.intensity ?? 100}
          defaultValue={100}
          min={0}
          max={150}
          onChange={intensity => update({ intensity, preset: current.preset })}
          onPreview={v => previewPatch(v === null ? null : { intensity: v, preset: current.preset })}
        />

        {personCount >= 2 && (
          <>
            <div className="layer-beauty-targets" role="group" aria-label="多人独立调节">
              <Button aria-pressed={targetIdx === -1} onClick={() => setTargetIdx(-1)}>全部 ({personCount})</Button>
              {Array.from({ length: personCount }, (_, i) => (
                <Button key={i} aria-pressed={targetIdx === i} onClick={() => setTargetIdx(i)}>{`人物 ${i + 1}`}</Button>
              ))}
            </div>
            {activeTarget && (
              <div className="layer-beauty-color-row">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={activeTarget.enabled}
                    onChange={e => {
                      const targets = ensureTargets();
                      targets[targetIdx] = { ...targets[targetIdx], enabled: e.target.checked };
                      update({ targets, preset: current.preset });
                    }}
                  />
                  启用人物 {targetIdx + 1}
                </label>
                <NumberField
                  label={`人物 ${targetIdx + 1} 强度 %`}
                  shortLabel="%"
                  value={activeTarget.intensity}
                  min={0}
                  max={150}
                  onChange={intensity => {
                    const targets = ensureTargets();
                    targets[targetIdx] = { ...targets[targetIdx], intensity };
                    update({ targets, preset: current.preset });
                  }}
                />
              </div>
            )}
          </>
        )}

        <div className="layer-beauty-tabs" role="tablist" aria-label="美颜分类">
          {Object.entries(beautyGroups).map(([key, g]) => (
            <Button key={key} role="tab" aria-selected={tab === key} aria-pressed={tab === key} onClick={() => setTab(key)}>
              {g.label}
            </Button>
          ))}
        </div>

        {Object.entries(group.fields).map(([key, [label, def, min, max, step]]) => (
          <BeautySlider
            key={key}
            label={label}
            value={current[key] ?? def}
            defaultValue={def}
            min={min}
            max={max}
            step={step}
            onChange={val => update({ [key]: val })}
            onPreview={val => previewPatch(val === null ? null : { [key]: val })}
          />
        ))}

        {tab === 'body' && (
          <>
            <label className="check">
              <input
                type="checkbox"
                aria-label="背景直线保护"
                checked={current.protectBackground !== false}
                onChange={e => update({ protectBackground: e.target.checked, preset: current.preset })}
              />
              背景直线保护（减轻门框与墙边弯曲）
            </label>
            <label className="check">
              <input
                type="checkbox"
                aria-label="无痕修补瘦身背景"
                checked={Boolean(current.inpaintBackground)}
                onChange={e => update({ inpaintBackground: e.target.checked, preset: current.preset })}
              />
              无痕修补瘦身背景（前景分离 + 内容感知补齐）
            </label>
          </>
        )}

        {tab === 'makeup' && (
          <>
            <div className="layer-beauty-color-row">
              <span>口红色号</span>
              <ColorControl
                aria-label="口红色号"
                value={current.lipstickColor || '#c95863'}
                onChange={e => update({ lipstickColor: e.target.value, preset: current.preset })}
              />
            </div>
            <div className="layer-beauty-color-row">
              <span>腮红色号</span>
              <ColorControl
                aria-label="腮红色号"
                value={current.blushColor || '#e07a7a'}
                onChange={e => update({ blushColor: e.target.value, preset: current.preset })}
              />
            </div>
          </>
        )}
      </fieldset>
    </section>
  );
}
