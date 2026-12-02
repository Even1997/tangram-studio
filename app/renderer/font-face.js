import {findBuiltinFont} from '../core/builtin-fonts.cjs';
import {builtinFace,legacyBold,requestedWeight} from '../core/font-weights.cjs';
const faces = new Map();
const fontBudget=64*1024*1024;
function trimFonts(keep){
  const now=Date.now();
  for(const [key,entry] of faces)if(entry.expires<=now)faces.delete(key);
  let bytes=[...faces.values()].reduce((n,entry)=>n+entry.bytes,0);
  for(const [key,entry] of faces){
    if(bytes<=fontBudget)break;
    if(key===keep||!entry.face)continue;
    document.fonts.delete(entry.face);faces.delete(key);bytes-=entry.bytes;
  }
}
export function textFontFamily(layer) {
  const resource=layer.fontResource?.resource;
  if(!resource){const builtin=layer.fontSource!=='system'&&findBuiltinFont(layer.fontFamily);return builtin?'Tugou_Builtin_'+builtin.id+(legacyBold(layer)?'_LegacyBold':''):layer.fontFamily||'Microsoft YaHei';}
  if(!/^[a-f0-9]{64}\.ttf$/.test(resource))throw Error('无效的字体资源');
  return 'Tugou_'+resource.slice(0,64);
}
export async function loadTextFont(layer) {
  const builtin=builtinFace(layer);
  const system=!layer.fontResource&&!builtin;
  if(system&&globalThis.window?.tugou?.platform!=='win32')return;
  const family=textFontFamily(layer);
  const weight=system?requestedWeight(layer):builtin?.weight||400;
  const italic=system&&!!(layer.italic??layer.fontStyle?.includes('italic'));
  const key=JSON.stringify([system,family,weight,italic]);
  if(system&&faces.get(key)?.expires<=Date.now())faces.delete(key);
  if(!faces.has(key)){
    const entry={bytes:system?0:builtin?.bytes||32*1024*1024,face:null};
    faces.set(key,entry);trimFonts(key);
    entry.promise=(async()=>{
      if(system){
        const data=await window.tugou.userFontData(family,weight,italic);
        if(!data){entry.expires=Date.now()+60000;return;}
        entry.bytes=data.bytes.byteLength;
        return new FontFace(family,data.bytes,{weight:String(data.weight),style:data.italic?'italic':'normal'}).load();
      }
      if(builtin)await window.tugou.fontCommand('font.download',{id:builtin.id});
      const url=builtin?`tugou-media://builtin-font/${builtin.id}?v=${builtin.sha256}`:`tugou-media://original/${layer.fontResource.resource}`;
      return new FontFace(family,`url("${url}")`,{weight:String(weight)}).load();
    })().then(face=>{if(face){entry.face=face;document.fonts.add(face);trimFonts(key);}return face;}).catch(error=>{faces.delete(key);throw error;});
  }
  const entry=faces.get(key);faces.delete(key);faces.set(key,entry);
  return entry.promise;
}
