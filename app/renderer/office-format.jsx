import React,{useEffect,useMemo,useState} from 'react';
import {Bold,Italic,Underline,AlignLeft,AlignCenter,AlignRight,AlignJustify} from 'lucide-react';
import {FontPicker} from './font-picker.jsx';
import {NumberField} from './number-field.jsx';
import {ColorControl} from './color-control.jsx';
import {loadTextFont,textFontFamily} from './font-face.js';
import {textFontWeight} from '../core/font-weights.cjs';
import {fontStyles} from '../core/office-format.cjs';

export function OfficeTool({icon:Glyph,label,title=label,active,disabled,onClick}){
  return <button type="button" className="office-tool" title={title} aria-label={label} aria-pressed={active}
    disabled={disabled} onMouseDown={e=>e.preventDefault()} onClick={onClick}><Glyph size={16} strokeWidth={1.7}/></button>;
}
export function OfficeTypeTools({target,style,disabled,onStyle,onToggle,onAlign,withFill,propertyLayout=false}){
  const fields={...style,fontWeight:style.bold?Math.max(700,style.fontWeight||400):style.fontWeight||400,id:target,locked:disabled};
  return <>
    <div className="office-tool-group type-group" role="group" aria-label="字体与字号">
      <FontPicker compact layer={fields} onChange={onStyle}/>
      <NumberField label="字号" shortLabel={propertyLayout?"字号（磅）":"字号"} min={1} max={400} step={0.5} value={style.fontSize||12} disabled={disabled} onChange={fontSize=>onStyle({fontSize})}/>
    </div>
    <div className="office-tool-group" role="group" aria-label="字形与颜色">
      {propertyLayout&&<span className="office-property-label">字形</span>}
      {[[Bold,'bold','加粗'],[Italic,'italic','斜体'],[Underline,'underline','下划线']].map(([icon,key,label])=>
        <OfficeTool key={key} icon={icon} label={label} active={key==='bold'?!!style.bold||style.fontWeight>=600:!!style[key]} disabled={disabled} onClick={()=>onToggle(key)}/>)}
       <span className="office-color-field" title="文字颜色">字色<ColorControl aria-label="文字颜色" value={style.color||'#202631'} disabled={disabled} onChange={e=>onStyle({color:e.target.value})}/></span>
      {withFill&&<span className="office-color-field" title="单元格填充色">填充<ColorControl aria-label="单元格填充色" value={style.fill||'#FFFFFF'} disabled={disabled} onChange={e=>onStyle({fill:e.target.value})}/></span>}
    </div>
    <div className="office-tool-group" role="group" aria-label="对齐方式">
      {propertyLayout&&<span className="office-property-label">对齐</span>}
      {[[AlignLeft,'left','左对齐'],[AlignCenter,'center','居中对齐'],[AlignRight,'right','右对齐'],[AlignJustify,'justify','两端对齐']].slice(0,withFill?3:4).map(([icon,key,label])=>
        <OfficeTool key={key} icon={icon} label={label} active={(style.align||(!withFill?'left':''))===key} disabled={disabled} onClick={()=>onAlign(key)}/>)}
    </div>
  </>;
}
export function officeTextCSS(style={}){
  return {fontFamily:style.fontFamily||style.fontResource?textFontFamily(style):undefined,
    fontSize:style.fontSize?style.fontSize+'pt':undefined,fontWeight:style.bold?Math.max(700,style.fontWeight||400):style.fontWeight?textFontWeight(style):undefined,
    color:style.color||(style.fill?'contrast-color('+style.fill+')':undefined),fontStyle:style.italic?'italic':undefined,textDecoration:style.underline?'underline':undefined,
    textAlign:style.align,backgroundColor:style.fill};
}
export function useOfficeFonts(kind,item){
  const signature=useMemo(()=>JSON.stringify(fontStyles(kind,item)),[kind,item]);
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;setError('');
    Promise.all(JSON.parse(signature).map(loadTextFont)).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[signature]);
  return error;
}
