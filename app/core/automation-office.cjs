const {specs,limits,createOffice,validateItem,parseCell,position} = require('./office.cjs');
function register({define,string,object,find,fail}) {
  const name = {type:'string',minLength:1,maxLength:80};
  for (const [kind,spec] of Object.entries(specs)) {
    const list = doc => doc[spec.key] || [];
    define(kind+'.open','在编辑器打开指定的'+spec.label,{id:string},['id'],'view',async(ctx,{id})=>{
      find(list(ctx.project(ctx.state)),id);
      return ctx.compact(await ctx.ui('office.open',{kind,id},ctx.state.revision));
    });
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
    define(kind+'.import','从 MCP 文件目录导入 .'+spec.ext+' 为新的'+spec.label,{path:string},['path'],'file',async(ctx,args)=>{
      const doc=ctx.project(ctx.state);
      if(list(doc).length>=limits.documents)fail('RESOURCE_LIMIT','同类文档已达上限');
      const item=await require('./office-files.cjs').importOffice(kind,await ctx.filePath(args.path));
      return {...await ctx.commit(ctx.state,{...doc,[spec.key]:[...list(doc),item]}),id:item.id};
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
  define('word.setContent','写入 Word 富文本正文。body 与 word.get 返回的 document.body 同构，支持标题、段落、列表、表格及局部文字格式',{id:string,body:object({type:{const:'doc'},content:{type:'array',minItems:1,items:{type:'object'}}},['type','content'])},['id','body'],'document',(doc,{id,body})=>{
    const item=find(doc.wordDocuments||[],id);item.body=body;validateItem('word',item);return {id};
  });
  define('word.setText','替换整份 Word 正文，换行分段并使用正文样式',{id:string,text:{type:'string',maxLength:limits.text}},['id','text'],'document',(doc,args)=>{
    const item=find(doc.wordDocuments || [],args.id);
    item.body={type:'doc',content:args.text.replace(/\r\n?/g,'\n').split('\n').map(text=>text ? {type:'paragraph',content:[{type:'text',text}]} : {type:'paragraph'})};
    validateItem('word',item);return {id:item.id};
  });
  const operations=require('./sheet-operations.cjs');
  function editSheet(command,description,fields,edit){
    define('excel.'+command,description,{id:string,sheet:name,...fields},['id','sheet',...Object.keys(fields)],'document',(doc,args)=>{
      const book=find(doc.workbooks||[],args.id),index=book.sheets.findIndex(s=>s.name===args.sheet);
      if(index<0)fail('NOT_FOUND','未找到该工作表');
      edit(book,index,args);validateItem('excel',book);return {id:book.id};
    });
  }
  define('excel.addSheet','向 Excel 工作簿添加空白工作表',{id:string,name},['id','name'],'document',(doc,{id,name})=>{
    const book=find(doc.workbooks||[],id);book.sheets.push(require('./office.cjs').emptySheet(name));validateItem('excel',book);return {id,sheet:name};
  });
  editSheet('renameSheet','重命名 Excel 工作表并更新公式引用',{name},(book,index,args)=>Object.assign(book,operations.editWorkbook(book,{sheet:args.sheet,rename:args.name})));
  editSheet('removeSheet','删除指定工作表并更新引用，至少保留一张工作表',{},(book,index,args)=>Object.assign(book,operations.removeWorksheet(book,args.sheet)));
  editSheet('formatRange','设置 Excel 区域格式，包括字体、粗体、颜色、填充、对齐和数字格式',{range:string,style:{type:'object',minProperties:1}},(book,i,{range,style})=>{
    const {format,...textStyle}=style;
    if(format!==undefined&&typeof format!=='string')fail('INVALID_ARGUMENT','数字格式必须是字符串');
    require('./office-format.cjs').validateStyle(textStyle,true);
    book.sheets[i]=operations.formatRange(book.sheets[i],operations.readRange(range),style);
  });
  editSheet('mergeRange','合并或取消合并 Excel 区域，保留已有单元格内容',{range:string,merge:{type:'boolean'}},(book,i,{range,merge})=>{
    book.sheets[i]=operations.mergeRange(book.sheets[i],operations.readRange(range),!merge);
  });
  editSheet('editRowsColumns','插入或删除 Excel 行列并同步公式和合并区域',{axis:{enum:['row','col']},at:{type:'integer',minimum:1},count:{type:'integer',minimum:1},remove:{type:'boolean'}},(book,i,args)=>{
    const bound=args.axis==='row'?limits.rows:limits.columns;
    if(args.at+args.count-1>bound)fail('INVALID_ARGUMENT','行列操作超出范围');
    Object.assign(book,operations.editWorkbook(book,args));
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
