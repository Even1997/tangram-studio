import {Muxer,ArrayBufferTarget} from 'webm-muxer';
import {sceneFrame} from '../core/scene-animation.cjs';

export async function recordScene(scene,seconds,renderer,content,view,draw,cancelled,progress){
  const {width,height}=renderer.domElement,frames=Math.round(seconds*30);
  const config={codec:'vp09.00.10.08',width,height,framerate:30,bitrate:Math.min(24000000,Math.max(500000,width*height*5))};
  if(!window.VideoEncoder||!(await VideoEncoder.isConfigSupported(config)).supported)throw Error('当前设备不支持 VP9 视频编码');
  const target=new ArrayBufferTarget();
  const muxer=new Muxer({target,video:{codec:'V_VP9',width,height,frameRate:30}});
  let failed,count=0,total=0;
  const encoder=new VideoEncoder({output(chunk,meta){
    if(failed)return;
    total+=chunk.byteLength;
    if(total>256*1024*1024){failed=Error('录制文件超过 256 MiB');return;}
    try{muxer.addVideoChunk(chunk,meta);count++;}catch(error){failed=error;}
  },error:e=>{failed=e;}});
  try{
    encoder.configure(config);
    for(let i=0;i<=frames;i++){
      if(cancelled())throw new DOMException('已取消录制','AbortError');
      if(failed)throw failed;
      const p=i/frames,state=sceneFrame(scene,p*seconds,seconds);
      view.position.set(...state.camera.position);view.fov=state.camera.fov;view.updateProjectionMatrix();view.lookAt(...state.camera.target);
      for(const object of state.objects){
        const mesh=content.children.find(o=>o.userData.id===object.id);
        if(!mesh)continue;
        mesh.position.set(...object.position);mesh.rotation.set(...object.rotation);mesh.scale.set(...object.scale);
        mesh.traverse(part=>{if(part.userData.joint)part.rotation.x=object.pose?.[part.userData.joint]||0;});
      }
      draw();
      if(renderer.getContext().isContextLost())throw Error('3D 渲染上下文丢失');
      const frame=new VideoFrame(renderer.domElement,{timestamp:Math.round(p*seconds*1000000)});
      try{encoder.encode(frame,{keyFrame:i%60===0});}finally{frame.close();}
      if(encoder.encodeQueueSize>=5)await encoder.flush();
      if(i%4===0)await new Promise(resolve=>setTimeout(resolve,0));
      progress?.(p,'正在录制机位视频');
    }
    await encoder.flush();
    if(failed)throw failed;
    if(count!==frames+1)throw Error('视频帧不完整，请重新录制');
    muxer.finalize();
    return new Uint8Array(target.buffer);
  }finally{if(encoder.state!=='closed')encoder.close();}
}
