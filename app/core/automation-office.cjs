const {specs,limits,createOffice,validateItem,parseCell,position} = require('./office.cjs');
function register({define,string,object,find,fail}) {
  const name = {type:'string',minLength:1,maxLength:80};
  for (const [kind,spec] of Object.entries(specs)) {
    const list = doc => doc[spec.key] || [];
    define(kind+'.list','列出当前工程的'+spec.label,{},[],'read',({state,project})=>({
      revision:state.revision,documents:list(project(state)).map(({id,name})=>({id,name})),
    }));
    define(kind+'.get','读取指定'+spec.label+'的内容',{id:string},['id'],'read',({state,project},args)=>({
      revision:state.revision,document:find(list(project(state)),args.id),
    }));
    define(kind+'.create','新建空白'+spec.label,{name},['name'],'document',(doc,args)=>{
      if (list(doc).length >= limits.documents) fail('RESOURCE_LIMIT','同类文档已达上限');
      const item=createOffice(kind,args.name);validateItem(kind,item);(doc[spec.key] ||= []).push(item);
      return {id:item.id};
    });
    define(kind+'.export','导出 .'+spec.ext+' 到 MCP 文件目录',{id:string,path:string},['id','path'],'file',async(ctx,args)=>{
      const item=find(list(ctx.project(ctx.state)),args.id);
      if (require('node:path').extname(args.path).toLowerCase()!=='.'+spec.ext) fail('INVALID_ARGUMENT','扩展名应为 .'+spec.ext);
      await ctx.filePath(args.path);
      const bytes=await require('./office-files.cjs').exportOffice(kind,item);
      await ctx.checkRevision();
      return {id:item.id,revision:ctx.state.revision,...await ctx.writeNew(args.path,bytes)};
    });
  }
  define('word.setText','替换整份 Word 正文，换行分段并使用正文样式',{id:string,text:{type:'string',maxLength:limits.text}},['id','text'],'document',(doc,args)=>{
    const item=find(doc.wordDocuments || [],args.id);
    item.body={type:'doc',content:args.text.replace(/\r\n?/g,'\n').split('\n').map(text=>text ? {type:'paragraph',content:[{type:'text',text}]} : {type:'paragraph'})};
    validateItem('word',item);return {id:item.id};
  });
  define('excel.setCells','更新指定工作表的部分单元格。等号开头为公式，空字符串清空内容',{id:string,sheet:name,
    cells:{type:'array',minItems:1,maxItems:2000,items:object({address:string,input:{type:'string',maxLength:32767}},['address','input'])}},['id','sheet','cells'],'document',(doc,args)=>{
    const book=find(doc.workbooks || [],args.id), sheet=book.sheets.find(s=>s.name===args.sheet);
    if (!sheet) fail('NOT_FOUND','未找到该工作表');
    for (const {address,input} of args.cells) {
      if (!position(address)) fail('INVALID_ARGUMENT','单元格地址超出范围');
      const data=require('./sheet-operations.cjs').formattedCell(sheet.cells[address],parseCell(input));
      if (data) sheet.cells[address]=data;
      else delete sheet.cells[address];
    }
    validateItem('excel',book);return {id:book.id,sheet:sheet.name};
  });
}
module.exports={register};
