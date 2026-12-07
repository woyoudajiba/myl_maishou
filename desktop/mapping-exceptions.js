const crypto=require('node:crypto'),{mappingControls,completeLining,normalizeMapping}=require('./buyer-mapping'),{planColors,marketplaceColors,supplierColorOptions}=require('./sku-intersection');
const {materialDictionaryLabel,supplierWarehouse}=require('./buyer-evidence');
const {sortSizes,intersectSizes,missingSizeIntersection,submissionSizes,sizeDictionaryTypes,verifiedSizesForPairs}=require('./size-order');
const colorSignature=(task,options)=>crypto.createHash('sha256').update(JSON.stringify([task.id,task.automation?.supplierChangeRevision||0,task.automation?.supplier?.detailUrl,task.automation?.marketplace?.url,task.automation?.facts?.colors,supplierColorOptions(task.automation?.supplierDetails,task.automation?.facts?.colors),task.automation?.supplierDetails?.images,task.automation?.supplierDetails?.imageGroups,marketplaceColors(task.automation?.collection,options)])).digest('hex');
// Uploading the already selected crop changes its transport URL, not its pixels.
const signature=(task,options)=>{const facts=task.automation?.facts,stableFacts=facts?.sizePicCropId?{...facts,sizePic:'crop:'+facts.sizePicCropId}:facts;return crypto.createHash('sha256').update(JSON.stringify([task.id,task.automation?.supplierChangeRevision||0,task.automation?.supplier?.detailUrl,stableFacts,task.automation?.collection?.colors,task.automation?.collection?.sizes,task.automation?.supplierDetails?.colorOptions,colorSignature(task,options)])).digest('hex');};
const categorySignature=task=>crypto.createHash('sha256').update(JSON.stringify([task.id,task.sourceUrl,task.sourceImageRevision,task.automation?.supplierChangeRevision||0,task.automation?.supplier?.detailUrl,task.automation?.marketplace?.url,task.automation?.collectionExternalId])).digest('hex');
const attributeSignature=(task,categoryName)=>crypto.createHash('sha256').update(JSON.stringify([task.id,task.automation.supplierChangeRevision||0,task.automation.supplier?.detailUrl,task.automation.facts,categoryName||''])).digest('hex');
function currentCategoryChoice(task){
 const choice=task.automation?.manualMappingCategory;
 return choice?.signature===categorySignature(task)?choice:null;
}
function currentCorrection(task){
 const correction=task.automation?.manualMappingCorrections;
 if(!correction)return null;
 const latestSignature=signature(task);
 if(correction.signature===latestSignature)return correction;
 const oldOptions={recoverRemarks:false};
 if(correction.signature!==signature(task,oldOptions))return null;
 const colors=task.automation?.collection;
 const previous=planColors([],marketplaceColors(colors,oldOptions)).marketplace;
 const current=planColors([],marketplaceColors(colors)).marketplace;
 return {...correction,signature:latestSignature,colorPairs:retainColorPairs(correction,previous,current),
  ...(correction.verifiedMarketplaceSizes?{verifiedMarketplaceColorIds:retainVerifiedColorIds(correction,previous,current)}:{}),
  ...(hasManualColors(correction)?{colorPairsConfirmed:true}:{})};
}
const hasManualColors=correction=>!!(correction?.colorPairsConfirmed||correction?.colorPairs?.length);
function retainMarketplaceColor(id,previous,current){
 const before=previous.find(row=>row.id===id),after=current.find(row=>row.id===id);
 return before?.image&&after?.image===before.image&&after.name===before.name;
}
function retainColorPairs(correction,previous,current){
 return (correction.colorPairs||[]).filter(({marketplaceId})=>retainMarketplaceColor(marketplaceId,previous,current));
}
function retainVerifiedColorIds(correction,previous,current){
 return (correction.verifiedMarketplaceColorIds||[]).filter(id=>retainMarketplaceColor(id,previous,current));
}
const fields={storeHouse:['供应仓库','warehouse_infos',false],company:['公司','company',false],pallet:['货盘','pallet_infos',true],industry:['所属大类','industry',true],season:['适用季节','season',true],technology:['工艺','technology_infos',false],style:['风格','product_style',true],ageState:['推荐成交年龄','ages',true],sizeType:['尺码类型',null,true]};
const sizeDictionaryNames=new Set(Object.values(sizeDictionaryTypes));
const filled=value=>value!=null&&value!==''&&(!Array.isArray(value)||value.length>0);
const multi=rule=>['multi_select','material_select','checkbox'].includes(rule.type);
const filledEntries=values=>Object.fromEntries(Object.entries(values||{}).filter(([,value])=>filled(value)));
function mergePrefill(previous={},next={}){
 const {extendedAttributes,...fields}=next;
 return {...previous,...filledEntries(fields),extendedAttributes:{...previous.extendedAttributes,...filledEntries(extendedAttributes)}};
}
function formPrefill(task,category){
 const a=task.automation;
 return [a.mapped?.mapping,a.mappingModelResults?.fields,a.mappingModelResults?.repair].filter(Boolean).reduce((values,saved)=>{
  const {extendedAttributes,...fields}=saved;
  const sameCategory=category&&(!saved.productTypeName||saved.productTypeName===category.categoryName);
  return mergePrefill(values,{...fields,...(sameCategory?{extendedAttributes}:{})});
 },{});
}
function mappingDefaults(catalog,settings){
 return {pallet:settings?.pallet,company:settings?.company||catalog.permissions?.user?.company||'厦门'};
}
function validChoice(rule,value){
 return typeof value==='string'&&!!value.trim()&&(rule.options?.length?rule.options.some(option=>option.value===value):!rule.optionsUnavailable);
}
function validOption(rule,value){
 return multi(rule)?Array.isArray(value)&&value.length>0&&value.every(item=>validChoice(rule,item)):validChoice(rule,value);
}
function requiredIssues(form,{attributes={},fields:basic={},colorPairs=[],verifiedMarketplaceSizes=form.sizeReview?.verifiedMarketplaceSizes||[]}={}){
 const attrs={...form.values?.extendedAttributes,...attributes},values={...form.values,...basic};
 const missing=(rules,submitted,area)=>rules.filter(rule=>rule.required&&!validOption(rule,submitted[rule.name])).map(rule=>({name:rule.name,label:rule.label||rule.name,area,message:rule.optionsUnavailable?`请刷新「${rule.label||rule.name}」的互拓选项`:'请填写'+(rule.label||rule.name)}));
 const {supplierSizes,collectedMarketplaceSizes}=form.sizeReview||{};
 const sizes=verifiedMarketplaceSizes.length?verifiedMarketplaceSizes:collectedMarketplaceSizes;
 const sizeIssue=missingSizeIntersection(intersectSizes(supplierSizes,sizes));
 return [...missing(form.dynamic,attrs,'attributes'),...missing(form.basic,values,'fields'),
  ...(!colorPairs.length?[{name:'colors',area:'colors',message:'请确认至少一组图片颜色对应'}]:[]),
  ...(sizeIssue?[{name:'sizes',area:'sizes',message:sizeIssue}]:[])];
}
function retainOptions(values,rules){
 const result={};
 for(const rule of rules){
  if(!Object.hasOwn(values||{},rule.name))continue;
  const value=values[rule.name];
  if(rule.optionsUnavailable||!filled(value)||validOption(rule,value))result[rule.name]=value;
 }
 return result;
}
function mappingOverrides(values,rules,{preserveBlanks=false}={}){
 const retained=retainOptions(values,rules);
 if(!preserveBlanks)for(const rule of rules)if(rule.required&&!filled(retained[rule.name]))delete retained[rule.name];
 return retained;
}
function formContext(task,catalog,controls,category,memoryFields={},defaults={}){
 const a=task.automation,rules=category&&controls?Object.fromEntries(Object.entries(mappingControls(controls,category.categoryName)).filter(([key])=>key!=='品牌'||a.facts?.fork!==0)):{};
 const correction=currentCorrection(task);
 const matchingModelFields=formPrefill(task,category);
 const manualAttributes=category&&(!correction?.categoryName||correction.categoryName===category.categoryName)?correction?.attributes:{};
 const dictionaries=catalog.dictionaries||[];
 const knownWarehouse=supplierWarehouse(a.facts?.warehouse,a.supplierDetails?.address||a.supplier?.address);
 const warehouse=knownWarehouse||a.supplierMapping?.storeHouse||a.manualSupplierMapping?.storeHouse;
 const knownImages=[...new Set([...(a.supplierDetails?.images||[]),...(a.collection?.images||[]),...(a.source?.images||[]),a.facts?.sizePic].filter(Boolean))];
 const dynamic=Object.entries(rules).map(([name,rule])=>{
  const type=rule.type||'text';
  const options=type==='image'?knownImages.map((value,index)=>({value,label:'已取得的商品图片 '+(index+1)})):(Array.isArray(rule.option)?rule.option:[]).filter(Boolean).map(o=>typeof o==='string'?{value:o,label:o}:{value:String(o.value??o.label??''),label:String(o.label??o.value??'')}).filter(row=>row.value);
  return{name,type,required:Number(rule.required??rule.require)===1||name==='品牌'&&a.facts?.fork===1,options,...(!options.length&&['image','select','multi_select','checkbox'].includes(type)?{optionsUnavailable:true}:{})};
 });
 const remaining=[...(a.missing||[]),...(a.mapped?.missing||[])];
 const basic=Object.entries(fields).map(([name,[label,dictType,required]])=>{
  const options=name==='sizeType'?Object.keys(sizeDictionaryTypes).map(value=>({label:value,value})):dictionaries.filter(row=>row.dictType===dictType&&row.label).map(row=>({label:String(row.label),value:String(row.label)}));
  required=required||name==='storeHouse'&&remaining.some(reason=>/缺少 storeHouse|^互拓仓库字典未找到/.test(reason))||name==='company'&&remaining.includes('缺少 company')
   ||name==='technology'&&a.collection?.origin==='taobao_browser';
  return{name,label,type:name==='ageState'?'multi_select':'select',required,options,...(!options.length?{optionsUnavailable:true}:{})};
 });
 const materialOptions=[...new Set(dictionaries.filter(row=>row.dictType==='material_composition'&&row.label).map(row=>String(row.label).trim()).filter(Boolean))].map(value=>({label:value,value}));
 const materials=(a.facts?.materials||[]).flatMap((material,index)=>{
  if(!material?.name)return [];
  const name='material_'+index;
  const label=materialDictionaryLabel(dictionaries,material.name);
  if(label&&!Object.hasOwn(correction?.fields||{},name))return [];
  return [{name,label:'材质「'+material.name+'」'+(Number.isFinite(material.rate)?' '+material.rate+'%':''),type:'select',
   required:!label,options:materialOptions,optionsUnavailable:!materialOptions.length}];
 });
 basic.unshift(...materials);
 const manualOptions={preserveBlanks:correction?.emptyValuesAreEdits===true};
 const manualFields=mappingOverrides(correction?.fields,basic,manualOptions);
 const lockedAttributes=mappingOverrides(manualAttributes,dynamic,manualOptions);
 let values=normalizeMapping({...defaults,...matchingModelFields,...(warehouse?{storeHouse:warehouse}:{}),...memoryFields,...manualFields},catalog,rules);
 values.extendedAttributes={...values.extendedAttributes,...lockedAttributes};
 values=completeLining(values,a.facts,a.supplierDetails,rules,lockedAttributes);
 for(const rule of basic){
  const value=values[rule.name];
  if(multi(rule)&&Array.isArray(value))values[rule.name]=value.filter(item=>validChoice(rule,item));
  else if(filled(value)&&!validOption(rule,value))values[rule.name]='';
 }
 for(const rule of dynamic){
  const value=values.extendedAttributes[rule.name];
  if(multi(rule)&&Array.isArray(value))values.extendedAttributes[rule.name]=value.filter(item=>validChoice(rule,item));
  else if(filled(value)&&!validOption(rule,value))values.extendedAttributes[rule.name]='';
 }
 const review=a.colorAlignmentReview?.signature===colorSignature(task)?a.colorAlignmentReview:null,base=planColors(a.facts?.colors,marketplaceColors(a.collection)),plan=review?.plan?structuredClone(review.plan):base;
 const supplierOptions=review?.supplierOptions||supplierColorOptions(a.supplierDetails,a.facts?.colors);
 plan.suppliers=plan.suppliers.map(row=>({...row,image:supplierOptions.find(option=>String(option.name??'').trim()===row.name)?.image||''}));
 plan.supplierGallery=a.supplierDetails?.images||[];
 const suggestedPairs=(review?.plan?.matches||[]).map(row=>({supplierId:row.supplierId,marketplaceId:row.marketplaceId,reason:row.reason}));
 const form={signature:signature(task),attributeSignature:attributeSignature(task,category?.categoryName),categoryName:category?.categoryName||'',categoryCode:category?.categoryAb||'',dynamic,basic,values,colors:plan,manualPairs:correction?.colorPairs||[],manualColors:hasManualColors(correction),suggestedPairs,colorAnalysis:{state:review?.state||'idle',error:review?.error||'',canAnalyze:plan.marketplace.some(row=>row.image)&&plan.suppliers.length>0&&(plan.suppliers.some(row=>row.image)||plan.supplierGallery.length>0)},liningDefaults:values.liningDefaults||[]};
 const colorSizeEvidence=a.collection?.colorSizeEvidence;
 const verifiedColor=plan.marketplace.find(row=>row.name===colorSizeEvidence?.colorName);
 form.sizeReview={
  supplierSizes:sortSizes(a.facts?.sizes),
  collectedMarketplaceSizes:intersectSizes([],a.collection?.sizes).marketplaceOnlySizes,
  ...(verifiedColor?{browserColorSizes:{marketplaceId:verifiedColor.id,colorName:verifiedColor.name,sizes:sortSizes(colorSizeEvidence.sizes)}}:{}),
  verifiedMarketplaceSizes:verifiedSizesForPairs(correction,form.manualColors?form.manualPairs:suggestedPairs),
  verifiedMarketplaceColorIds:correction?.verifiedMarketplaceColorIds||[],
  marketplaceUrl:a.marketplace?.url||'',
  supplierUrl:a.supplierDetails?.url||a.supplier?.detailUrl||'',
  dictionaries:dictionaries.filter(row=>sizeDictionaryNames.has(row.dictType))
   .map(({dictType,label,value})=>({dictType,label,value}))
 };
 const {supplierSizes,collectedMarketplaceSizes,verifiedMarketplaceSizes}=form.sizeReview;
 const sizePlan=intersectSizes(supplierSizes,verifiedMarketplaceSizes.length?verifiedMarketplaceSizes:collectedMarketplaceSizes);
 const {sizes:submittedSizes,supplementedSizes}=submissionSizes(sizePlan,values.sizeType,form.sizeReview.dictionaries);
 Object.assign(form.sizeReview,{submittedSizes,supplementedSizes});
 if(Object.keys(memoryFields).length)form.memoryFields=memoryFields;
 form.unmatchedColorNames=(a.mapped?.missing||[]).filter(message=>message.startsWith('颜色库未匹配：')).map(message=>message.slice('颜色库未匹配：'.length));
 form.missing=requiredIssues(form,{colorPairs:form.manualColors?form.manualPairs:suggestedPairs}).map(row=>row.message);
 if(!category)form.missing.unshift('请选择互拓商品类别');
 form.localDraft=require('./form-drafts').read(task,'mapping');return form;
}
function validateInput(task,form,input,actor,{requireComplete=false}={}){
 if(input?.signature!==form.signature)throw Error('商品供货资料已变化，请重新打开待补项');
 const validate=(provided,definitions)=>{
  const result={};
  for(const [name,value] of Object.entries(provided||{})){
   if(['__proto__','prototype','constructor'].includes(name))throw Error('字段无效');
   const rule=definitions.find(row=>row.name===name);
   if(!rule)throw Error('互拓不存在该字段：'+name);
   const multiple=multi(rule),items=multiple?value:[value];
   if(!Array.isArray(items)||items.length>60||items.some(item=>typeof item!=='string'||item.length>500))throw Error('字段格式无效：'+name);
   if(items.some(item=>item&&!validChoice(rule,item)))throw Error('请从当前互拓选项重新选择：'+name);
   result[name]=multiple?items.filter(Boolean):value;
  }
  return result;
 };
 const attributes=validate(input.attributes,form.dynamic),basic=validate(input.fields,form.basic),pairs=input.colorPairs===undefined?[]:input.colorPairs;
 const suppliedSizes=input.verifiedMarketplaceSizes;
 if(suppliedSizes!==undefined&&(!Array.isArray(suppliedSizes)||suppliedSizes.length>60||suppliedSizes.some(value=>typeof value!=='string'||!value.trim()||value.length>100||/[\r\n]/.test(value)))){
  throw Error('请填写原淘宝商品下单区已核对的尺码，每个尺码最多100个字符');
 }
 if(!Array.isArray(pairs)||pairs.length>80||input.colorPairs!==undefined&&input.colorsConfirmed!==true)throw Error('请先对照双方图片并确认颜色对应');
 const activePairs=input.colorPairs===undefined?(form.manualColors?form.manualPairs:form.suggestedPairs):pairs;
 const verifiedMarketplaceSizes=suppliedSizes===undefined?verifiedSizesForPairs(form.sizeReview,activePairs):sortSizes(suppliedSizes);
 const ids=new Set(),outputNames=new Map(),marketplaceNamed=new Set(),supplierImages=new Map(),imageOwners=new Map();
 for(const pair of pairs){
  const supplier=form.colors.suppliers.find(row=>row.id===pair?.supplierId),marketplace=form.colors.marketplace.find(row=>row.id===pair?.marketplaceId);
  const index=pair?.supplierImageIndex;
  const galleryImage=Number.isInteger(index)&&index>=0?form.colors.supplierGallery?.[index]:'';
  if(index!==undefined&&!galleryImage)throw Error('请从当前供应商的已采集图片选择颜色参考图');
  const image=index===undefined?supplier?.image:galleryImage;
  if(!supplier||!image||!marketplace?.image||ids.has(marketplace.id))throw Error('颜色对应缺少图片、重复或已过期，请重新核对');
  if(supplierImages.has(supplier.id)&&supplierImages.get(supplier.id)!==image)throw Error('同一个供应商颜色请选择同一张参考图');
  const owner=imageOwners.get(image);
  if(owner&&owner.supplierId!==supplier.id&&(galleryImage||owner.fromGallery))throw Error('这张参考图已用于其他供应商颜色，请核对后重新选择');
  supplierImages.set(supplier.id,image);
  imageOwners.set(image,{supplierId:supplier.id,fromGallery:!!galleryImage});
  ids.add(marketplace.id);
  if(!outputNames.has(supplier.id))outputNames.set(supplier.id,supplier.name);
  if(pair.nameSource==='marketplace'){
   if(marketplaceNamed.has(supplier.id))throw Error('每组颜色只能选一个最终色名');
   marketplaceNamed.add(supplier.id);
   outputNames.set(supplier.id,marketplace.name);
  }else if(pair.nameSource!==undefined)throw Error('请从当前供应商或淘宝颜色中选择最终色名');
 }
 if(new Set(outputNames.values()).size!==outputNames.size)throw Error('最终色名重复，请核对颜色对应');
 if(requireComplete){const issues=requiredIssues(form,{attributes,fields:basic,colorPairs:pairs,verifiedMarketplaceSizes});if(issues.length)throw Object.assign(Error(issues.map(row=>row.message).join('；')),{fields:issues});}
 const colorPairs=pairs.map(({supplierId,marketplaceId,nameSource,supplierImageIndex})=>({
  supplierId,marketplaceId,...(nameSource==='marketplace'?{nameSource}:{}),
  ...(supplierImageIndex===undefined?{}:{supplierImageIndex})
 }));
 return{signature:form.signature,categoryName:form.categoryName,attributes,fields:basic,colorPairs,
  ...(verifiedMarketplaceSizes.length?{verifiedMarketplaceSizes,
   verifiedMarketplaceColorIds:suppliedSizes===undefined?form.sizeReview.verifiedMarketplaceColorIds:[...new Set(activePairs.map(pair=>pair.marketplaceId))]}:{}),
  actor:String(actor||'人工').slice(0,120),at:new Date().toISOString()};
}
function applyColors(plan,correction,sourceColors=plan){
 if(!hasManualColors(correction))return plan;
 const pairs=correction.colorPairs||[],ids=new Set(pairs.map(pair=>pair.marketplaceId));
 const matches=pairs.map(pair=>{
  const supplier=sourceColors.suppliers.find(row=>row.id===pair.supplierId),marketplace=sourceColors.marketplace.find(row=>row.id===pair.marketplaceId);
  const supplierImage=pair.supplierImageIndex===undefined?supplier?.image:sourceColors.supplierGallery?.[pair.supplierImageIndex];
  const imageEvidence=[{side:'supplier',id:pair.supplierId,name:supplier?.name,url:supplierImage},
   {side:'taobao',id:pair.marketplaceId,name:marketplace?.name,url:marketplace?.image}].filter(row=>row.url);
  return {...pair,method:'manual_image',reason:'人工对照双方颜色图确认',confirmedBy:correction.actor,imageEvidence};
 });
 return {...plan,matches,unmatched:plan.unmatched.filter(row=>!ids.has(row.marketplaceId))};
}
module.exports={signature,colorSignature,categorySignature,attributeSignature,currentCategoryChoice,currentCorrection,retainColorPairs,retainVerifiedColorIds,retainOptions,mappingOverrides,hasManualColors,formContext,formPrefill,mergePrefill,mappingDefaults,requiredIssues,validateInput,applyColors};
