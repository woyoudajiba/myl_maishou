const exceptions=require('./mapping-exceptions');
const {mergeStructuredSupplierFacts,supplierWarehouse}=require('./buyer-evidence');
const list=v=>Array.isArray(v)?v:[],unique=values=>[...new Set(values.filter(Boolean))].slice(0,60);
function applyRefresh(task,fresh){
 const a=task.automation,old=a.supplierDetails||{},request=a.supplierRefresh;
 if(!request)return{supplierDetails:fresh};
 const images=unique([...list(old.images),...list(fresh.images)]),mode=request.mode;
 const oldColors=list(old.colorOptions),newColors=list(fresh.colorOptions);
 const colorOptions=mode==='images'?[
  ...oldColors.map(row=>({...row,image:row.image||newColors.find(item=>item.name===row.name)?.image||''})),
  ...newColors.filter(row=>a.facts?.colors?.includes(row.name)&&!oldColors.some(item=>item.name===row.name))
 ]:fresh.colorOptions;
 const details={...(mode==='images'?{...fresh,...old}:fresh),images,colorOptions,
   imageGroups:Object.fromEntries(['main','colors','details'].map(key=>[key,unique([...list(old.imageGroups?.[key]),...list(fresh.imageGroups?.[key])]).filter(url=>images.includes(url))]))};
 const changes=[];for(const [key,label]of [['sku','货号'],['price','页面供货价'],['shopName','店铺名称']])if(old[key]!=null&&fresh[key]!=null&&old[key]!==fresh[key])changes.push(`${label}：${old[key]} → ${fresh[key]}`);
 let facts=a.facts;
 if(mode==='all'&&facts){
  const extracted=mergeStructuredSupplierFacts(facts,details),manual=new Set(facts.evidence?.manual?.fields||[]);
  facts={...facts};
  for(const key of ['articleNo','supplierName','cost','colors','sizes','materials','materialInfo'])if(!manual.has(key)&&extracted[key]!==undefined)facts[key]=extracted[key];
  if(!manual.has('warehouse')&&fresh.address)facts.warehouse=supplierWarehouse(fresh.address);
  facts.evidence={...extracted.evidence,...(a.facts.evidence?.manual?{manual:a.facts.evidence.manual}:{})};
 }
 const next={...task,automation:{...a,supplierDetails:details,facts}},correction=exceptions.currentCorrection(task);
 const sameColors=JSON.stringify(a.facts?.colors)===JSON.stringify(facts?.colors);
 const sameSwatches=JSON.stringify(old.colorOptions)===JSON.stringify(details.colorOptions);
 const sameMaterials=JSON.stringify(a.facts?.materials)===JSON.stringify(facts?.materials);
 const retainMaterials=fields=>sameMaterials?fields:Object.fromEntries(Object.entries(fields||{}).filter(([key])=>!key.startsWith('material_')));
 const colorPairs=correction?.colorPairs?.filter(({supplierImageIndex})=>sameColors&&(supplierImageIndex===undefined
  ?sameSwatches:!!old.images?.[supplierImageIndex]&&old.images[supplierImageIndex]===images[supplierImageIndex]))||[];
 const drafts=require('./form-drafts'),formDrafts={...a.formDrafts};
 for(const kind of ['mapping','supply']){
  const saved=drafts.read(task,kind);
  if(!saved)continue;
  const data=kind==='mapping'?{...saved.data,fields:retainMaterials(saved.data.fields),
   ...(!sameColors||!sameSwatches?{edits:[],referenceImages:[],colorPairs:[]}:{})}:saved.data;
  formDrafts[kind]={...saved,binding:drafts.binding(next,kind),data};
 }
 return{supplierDetails:details,facts,formDrafts,supplierRefresh:null,supplierRefreshResult:{at:new Date().toISOString(),mode,addedImages:images.filter(url=>!list(old.images).includes(url)).length,changes},
  ...(correction?{manualMappingCorrections:{...correction,signature:exceptions.signature(next),fields:retainMaterials(correction.fields),
   colorPairs,colorPairsConfirmed:exceptions.hasManualColors(correction)}}:{})};
}
module.exports={applyRefresh};
