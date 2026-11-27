// Group matched SKUs by supplier color and keep the original marketplace names.
const list=value=>Array.isArray(value)?value:[];
const text=value=>String(value??'').trim();
const {intersectSizes}=require('./size-order');
const revision='sku-intersection-visual-v2';
function colorKey(value){return text(value).normalize('NFKC').toLowerCase().replace(/\s+/g,'').replace(/色(?=$|[([])/g,'');}
function marketplaceColors(collection={}, {recoverRemarks=true}={}){
  const parse=value=>{if(typeof value!=='string')return value;try{return JSON.parse(value);}catch{return null;}};
  const raw=parse(collection.rawPrefill)||{},original=parse(collection.originalPlatformData||raw.collection_product_data)||{},rows=[];
  const picture=row=>text(row?.image||row?.imageUrl||row?.image_url||row?.picUrl||row?.pic_url||row?.picture||row?.img).replace(/^\/\//,'https://');
  const add=values=>{
    for(const value of list(values)){
      const row=typeof value==='string'?{name:value}:value;
      if(!row||typeof row!=='object')continue;
      const image=picture(row),name=text(row.sourceName||row.source_name||row.colorName||row.color_name||row.name||row.valueName);
      // ERP may leave its normalized color name blank and put the SKU label
      // in the remark beside the image. Keep the whole label (e.g. 2622-浅蓝).
      const remark=text(row.remark);
      const label=name||(recoverRemarks&&image&&remark.length<=100?remark:'');
      if(label)rows.push({...row,name:text(row.name)||label,sourceName:label,image});
    }
  };
  add(collection.colors);add(raw.collection_colors);add(raw.collectionColors);
  const positions=value=>Array.isArray(value)?value:typeof value==='string'?value.split(recoverRemarks?/[,，]/:','):[];
  const names=positions(raw.colors),pics=positions(raw.color_pic||raw.colorPic),remarks=positions(raw.color_remark||raw.colorRemark);
  // Preserve empty slots so a remark can never slide onto another SKU image.
  const count=recoverRemarks?Math.max(names.length,pics.length):names.length;
  const pairedRemarks=remarks.length===pics.length&&(!names.length||names.length===pics.length);
  add(Array.from({length:Math.min(count,80)},(_,i)=>{
    const row=names[i];
    if(row&&typeof row==='object')return row;
    const fields={name:text(row),image:pics[i]||''};
    return recoverRemarks&&!fields.name&&pairedRemarks&&remarks[i]?{...fields,remark:remarks[i]}:fields;
  }));
  const roots=[original,original.data,original.result,raw];
  for(const root of roots){if(!root||typeof root!=='object')continue;for(const props of [root.skuBase?.props,root.sku_base?.props,root.skuProps,root.sku_props])for(const prop of list(props))if(/颜色|色彩|色系|花色|color/i.test(text(prop?.name||prop?.propName)))add(prop.values);}
  const merged=new Map();for(const row of rows){const key=text(row.sourceName).normalize('NFKC');const prior=merged.get(key);if(!prior)merged.set(key,{...row});else if(!prior.image&&row.image)merged.set(key,{...prior,image:row.image});}
  return[...merged.values()].slice(0,80);
}
function supplierColorOptions(details={},names=[]){
  return list(names).map(name=>{const options=list(details.colorOptions).filter(o=>colorKey(o.name)===colorKey(name)),images=[...new Set(options.map(o=>text(o.image)).filter(Boolean))];return{name,image:images.length===1?images[0]:''};});
}
async function recoverSupplierColorImages({details={},names=[],download,invoke}){
  const options=supplierColorOptions(details,names),missing=options.filter(o=>!o.image);if(!missing.length)return options;
  const gallery=[...new Set([...list(details.imageGroups?.colors),...list(details.imageGroups?.main),...list(details.imageGroups?.details),...list(details.images)])].filter(Boolean).slice(0,20),judgments=[];
  for(let start=0;start<gallery.length;start+=5){
    const entries=(await Promise.all(gallery.slice(start,start+5).map(async(url,index)=>{try{return{url,imageIndex:start+index,image:await download(url)};}catch{return null;}}))).filter(e=>e?.image);if(!entries.length)continue;
    const ids=missing.map(o=>'supplier_'+options.indexOf(o));
    const validate=result=>Array.isArray(result?.assignments)&&result.assignments.length===ids.length&&new Set(result.assignments.map(r=>r.supplierId)).size===ids.length&&result.assignments.every(r=>ids.includes(r.supplierId)&&(r.imageIndex===null||entries.some(e=>e.imageIndex===r.imageIndex))&&typeof r.confidence==='number'&&r.confidence>=0&&r.confidence<=1&&text(r.reason).length>=4);
    const properties={supplierId:{type:'string',enum:ids},imageIndex:{anyOf:[{type:'integer',enum:entries.map(e=>e.imageIndex)},{type:'null'}]},confidence:{type:'number'},reason:{type:'string'}};
    const result=await invoke({instruction:'为当前供应商的真实颜色选择可用的商品图片，返回{assignments:[{supplierId,imageIndex:number|null,confidence:number,reason:string}]}。仅在图片中能清晰定位一件主体服装且实际色相、深浅与供应商颜色相符时指定图片编号。可根据颜色名称定位，但必须看图；黑色/深蓝不混同，不把白背景当白色衣服，不把推荐商品或尺码表当颜色证据；一图多色无法定位、遮挡、低清或没有相应图片时imageIndex为null。逐项覆盖所有supplierId，reason描述可见衣身色彩，不编造图片。',data:{supplierColors:missing.map(o=>({id:'supplier_'+options.indexOf(o),name:o.name})),supplierImageEvidence:entries.map(e=>({imageIndex:e.imageIndex,url:e.url}))},images:entries.map(e=>e.image),jsonSchema:{type:'object',properties:{assignments:{type:'array',items:{type:'object',properties,required:Object.keys(properties),additionalProperties:false}}},required:['assignments'],additionalProperties:false},validate});
    if(validate(result))judgments.push(...result.assignments.map(r=>({...r,url:entries.find(e=>e.imageIndex===r.imageIndex)?.url||''})));
  }
  const recovered=options.map((o,i)=>{if(o.image)return o;const valid=judgments.filter(r=>r.supplierId==='supplier_'+i&&r.url&&r.confidence>=.9).sort((a,b)=>b.confidence-a.confidence),chosen=valid[0];return chosen?{...o,image:chosen.url,method:'image_identified',reason:chosen.reason}:o;});
  return recovered.map(o=>o.method==='image_identified'&&recovered.some(other=>other!==o&&other.image===o.image&&colorKey(other.name)!==colorKey(o.name))?{name:o.name,image:''}:o);
}
function planColors(supplierNames,collectionColors){
  const suppliers=[...new Set(list(supplierNames).map(text).filter(Boolean))].map((name,index)=>({id:'supplier_'+index,name}));
  const marketplace=list(collectionColors).filter(row=>row&&text(row.sourceName||row.name)).map((row,index)=>({id:'taobao_'+index,name:text(row.sourceName||row.name),erpName:text(row.name),image:text(row.image)}));
  const matches=[],unmatched=[];
  for(const row of marketplace){
    // Names identify SKUs but never determine colour equivalence or exclusions.
    unmatched.push({marketplaceId:row.id,candidateIds:suppliers.map(s=>s.id),state:'pending',reason:suppliers.length?'等待模型对比双方颜色图（名称仅作辅助）':'供应商颜色资料缺失'});
  }
  return{revision,suppliers,marketplace,matches,unmatched};
}
const colorInstruction='以实际图片为主核对同一款服装的颜色交集，返回{matches:[{marketplaceId,supplierId,verdict:"same"|"different"|"uncertain",confidence:number,reason:string}]}。图片顺序与imageEvidence一一对应；每张图已关联其实际SKU，颜色名称仅辅助定位。即使同名、仅差色字或常见别名，也必须比较图片，不得据名称判same；也不得仅因名称、深浅词或色系不同判different。先观察衣身主体的实际色相、深浅、饱和度、色块和花纹，再结合面料、针织组织、领型、加绒等款式规格判断。橘红/橙、宝蓝/蓝、深灰/黑可能因命名而相符，但必须给出图片证据。忽略背景、白平衡和轻微光线差异，无法区分实际色差和严重偏色时uncertain。不同加绒规格、领型、图案或针织结构不能因颜色相近而合并。图片包含多个颜色而目标SKU无法定位、局部或分辨率不足时uncertain。逐一覆盖输入的所有supplierId，reason描述可见证据；只用给定编号，不生成颜色。';
async function alignColors({supplierNames,collectionColors,supplierOptions=[],download,invoke}){
  const plan=planColors(supplierNames,collectionColors),cache=new Map();let calls=0;
  const image=async url=>{if(!cache.has(url))cache.set(url,Promise.resolve().then(()=>download(url)).catch(()=>null));return cache.get(url);};
  for(const pending of plan.unmatched){
    const row=plan.marketplace.find(r=>r.id===pending.marketplaceId);
    const candidates=plan.suppliers.filter(s=>pending.candidateIds.includes(s.id));
    if(!candidates.length)continue;
    const options=candidates.map(s=>({...s,image:supplierColorOptions({colorOptions:supplierOptions},[s.name])[0].image}));
    if(!row.image||options.some(s=>!s.image)){pending.reason='缺少标明颜色的对应图片，保留待核对（同名也不能直接认定）';continue;}
    // Every supplier colour must be compared, across batches if necessary.
    // Partial coverage must never turn a provisional winner into a unique match.
    const batches=Array.from({length:Math.ceil(options.length/4)},(_,index)=>options.slice(index*4,index*4+4));
    if(calls+batches.length>8){pending.reason='颜色图对比次数已达本轮上限，未完整核对的颜色保留待处理';continue;}
    const judgments=[],evidence=[];let complete=true;
    for(const batch of batches){
      const entries=[{side:'taobao',id:row.id,name:row.name,url:row.image},...batch.map(s=>({side:'supplier',id:s.id,name:s.name,url:s.image}))];
      const images=await Promise.all(entries.map(e=>image(e.url)));
      if(images.some(v=>!v)){pending.reason='对应颜色图片未完整取得，保留待核对';complete=false;break;}
      calls++;
      const validate=result=>Array.isArray(result?.matches)&&result.matches.length===batch.length&&new Set(result.matches.map(j=>j.supplierId)).size===batch.length&&result.matches.every(j=>j.marketplaceId===row.id&&batch.some(s=>s.id===j.supplierId)&&['same','different','uncertain'].includes(j.verdict)&&typeof j.confidence==='number'&&j.confidence>=0&&j.confidence<=1&&text(j.reason).length>=4);
      const properties={marketplaceId:{type:'string',enum:[row.id]},supplierId:{type:'string',enum:batch.map(s=>s.id)},verdict:{type:'string',enum:['same','different','uncertain']},confidence:{type:'number'},reason:{type:'string'}};
      const jsonSchema={type:'object',properties:{matches:{type:'array',items:{type:'object',properties,required:Object.keys(properties),additionalProperties:false}}},required:['matches'],additionalProperties:false};
      const result=await invoke({instruction:colorInstruction,data:{marketplace:[{id:row.id,name:row.name}],suppliers:batch.map(({id,name})=>({id,name})),imageEvidence:entries.map(({side,id,name},imageIndex)=>({side,id,name,imageIndex}))},images,jsonSchema,validate});
      if(!validate(result)){pending.reason='模型颜色对应结果不完整或编号无效，保留待核对';complete=false;break;}
      judgments.push(...result.matches);evidence.push(...entries.map(({side,id,name,url})=>({side,id,name,url})));
    }
    pending.judgments=judgments.map(j=>({...j,reason:text(j.reason).slice(0,400)}));
    if(!complete)continue;
    const accepted=judgments.filter(j=>j.verdict==='same'&&j.confidence>=0.9);
    if(accepted.length===1&&judgments.every(j=>j===accepted[0]||j.verdict==='different'&&j.confidence>=0.9)){
      const chosen=accepted[0];plan.matches.push({supplierId:chosen.supplierId,marketplaceId:row.id,method:'image',reason:text(chosen.reason).slice(0,400),imageEvidence:[...new Map(evidence.map(e=>[e.side+e.id,e])).values()]});pending.state='matched';
    }else if(judgments.every(j=>j.verdict==='different'&&j.confidence>=0.9)){pending.state='outside';pending.reason='模型对比图片后确认颜色或款式规格不相符';}
    else pending.reason='颜色图片尚不能唯一对应，保留待核对';
  }
  plan.unmatched=plan.unmatched.filter(r=>r.state!=='matched');return plan;
}

function intersectSpecs({supplierColors,marketplaceColors,supplierSizes,marketplaceSizes,colorAlignment}){
  const base=planColors(supplierColors,marketplaceColors);
  // Mapping results are scoped to the exact input names and pictures.
  const sameInput=colorAlignment?.revision===revision&&JSON.stringify(colorAlignment.suppliers)===JSON.stringify(base.suppliers)&&JSON.stringify(colorAlignment.marketplace)===JSON.stringify(base.marketplace);
  const plan=sameInput?colorAlignment:base;
  const pairs=plan.matches.filter(match=>['image','manual_image'].includes(match.method)).map(match=>({match,supplier:plan.suppliers.find(s=>s.id===match.supplierId),marketplace:plan.marketplace.find(s=>s.id===match.marketplaceId)})).filter(p=>p.supplier&&p.marketplace);
  const colors=base.suppliers.flatMap(supplier=>{
    const matching=pairs.filter(p=>p.supplier.id===supplier.id);if(!matching.length)return[];
    const named=matching.find(p=>p.match.method==='manual_image'&&p.match.nameSource==='marketplace'&&p.marketplace.image);
    const chosen=named||matching.find(p=>p.marketplace.image)||matching[0];
    return[{supplierName:supplier.name,outputName:named?.marketplace.name||supplier.name,marketplaceNames:[...new Set(matching.map(p=>p.marketplace.name))],image:chosen.marketplace.image,method:chosen.match.method,reason:chosen.match.reason,imageEvidence:chosen.match.imageEvidence||[]}];
  });
  return{revision,colors,pending:plan.unmatched.filter(r=>r.state==='pending').map(r=>({name:plan.marketplace.find(m=>m.id===r.marketplaceId)?.name||'',reason:r.reason})),outside:plan.unmatched.filter(r=>r.state==='outside').map(r=>plan.marketplace.find(m=>m.id===r.marketplaceId)?.name).filter(Boolean),supplierOnly:base.suppliers.filter(s=>!colors.some(c=>c.supplierName===s.name)).map(s=>s.name),...intersectSizes(supplierSizes,marketplaceSizes)};
}
module.exports={colorKey,planColors,alignColors,intersectSpecs,colorInstruction,marketplaceColors,supplierColorOptions,recoverSupplierColorImages};
