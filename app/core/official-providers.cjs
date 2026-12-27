// Desktop, canvas and MCP share the same supported subset of the official CLIs.
const ratios=['16:9','9:16','1:1','4:3','3:4'];
const image=(model,resolutions,maxRefs)=>({model,resolutions,ratios:['1:1','16:9','9:16','4:3','3:4'],maxRefs,count:1});
const video=(model,min,max,resolutions,maxRefs)=>({model,min,max,resolutions,ratios,maxRefs});
const HAPPY_WAN_MODEL='happywan-cli';
const providers=[
  {id:'libtv-cli',label:'LibTV',guide:'https://www.libtv.com/plugin',
    image:image('nebula-ultra',['2K','1K','4K'],2),video:video('star-video2',4,15,['720p','480p'],2)},
  {id:'dreamina-cli',label:'即梦',guide:'https://jimeng.jianying.com/tutorials/canvas-cli',
    image:image('seedream_5.5',['2K','1.5K','3K'],16),video:video('seedance_2.5',4,30,['720p','480p','1080p','4k'],16)},
  {id:'kling-cli',label:'可灵',guide:'https://github.com/klingai-tech/skills/blob/main/SKILL.md',
    image:image('kling-image-v3_0',['2k','1k','4k'],4),video:video('kling-video-v4_0',3,30,['720p','1080p'],4)},
  {id:HAPPY_WAN_MODEL,label:'HappyWan',guide:'https://www.happywan.cn/cli',
    video:{...video('happywan',3,45,['720p','480p','1080p'],16),ratios:[...ratios,'21:9']}}
];
const providerOf=id=>providers.find(p=>p.id===id);
module.exports={providers,providerOf,HAPPY_WAN_MODEL};
