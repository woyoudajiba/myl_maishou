const crypto=require('node:crypto');
const sales=require('../taobao-sales');
const {downloadCandidate,downloadTaobaoImage,validateQuery}=require('./images');
const {invokeJson}=require('./models');
const {retryModelJson}=require('./model-retry');
const {runMappingModel}=require('./model-fallback');
const {mergeStructuredSupplierFacts,validateSupplierFacts,buildPayload,supplierWarehouse}=require('./buyer-evidence');
const {alignColors,colorKey,intersectSpecs,marketplaceColors,planColors,supplierColorOptions,recoverSupplierColorImages}=require('./sku-intersection');
const {reliable}=require('./buyer-engine');
const {sourceLink}=require('./buyer-import');
const {safeItem,safePlatformSearches}=require('./bridge-server');
const supplierSearch=require('./supplier-search');
const supplierChange=require('./supplier-change');
const taobaoGallery=require('./taobao-gallery');
const candidatePolicy=require('../candidate-policy');
const exceptions=require('./mapping-exceptions');
const { preferredMappingFields } = require('./buyer-memory');
const {normalizeDraftListItem,normalizeDraftDetail}=require('./buyer-draft-view');
const {supplierRows,rankSuppliers,supplierSearchTerms,supplierMappingSignature,supplierOptionPage,resolveSupplier,mappingControls,normalizeMapping,completeLining}=require('./buyer-mapping');
const review=require('../review');
const imageData=buffer=>`data:image/jpeg;base64,${buffer.toString('base64')}`;
const categoryKey=value=>String(value??'').normalize('NFKC').trim().toLocaleLowerCase();
function resolveMappingCategory(categories,value){
  const key=categoryKey(value);
  if(!key)return null;
  const matches=categories.filter(row=>[row.categoryName,row.categoryAb].some(name=>categoryKey(name)===key));
  return matches.length===1?matches[0]:null;
}
const enabledMappingCategories=catalog=>(Array.isArray(catalog.categories)?catalog.categories:[]).filter(row=>row?.status===1&&row.categoryName&&row.categoryAb);
function taskMappingCategory(task,categories){
  const choice=exceptions.currentCategoryChoice(task);
  if(choice)return categories.find(row=>row.categoryName===choice.categoryName&&row.categoryAb===choice.categoryAb);
  const a=task.automation;
  const names=[exceptions.currentCorrection(task)?.categoryName,a.mapped?.mapping?.productTypeName,a.mappingModelResults?.categoryName,a.mappingModelResults?.category?.productTypeName];
  return names.map(name=>resolveMappingCategory(categories,name)).find(Boolean);
}
const hasMappingControls=controls=>Array.isArray(controls)&&controls.some(row=>row&&(row.category||row.control));
const tagError=(message,tag)=>Object.assign(new Error(message),{tag});
const pageErrorTag=message=>/平台(?:需要|要求)登录|请先登录|请在浏览器登录|安全验证|验证码|拖动滑块|平台要求.*验证/.test(message)?'平台登录或验证':'页面采集失败';
function selectSupplierImageIndices(details,maximum=4){
  const images=Array.isArray(details?.images)?details.images:[],groups=details?.imageGroups||{};
  const toIndices=values=>[...new Set((Array.isArray(values)?values:[]).map(url=>images.indexOf(url)).filter(index=>index>=0))];
  const detailIndices=toIndices(groups.details);
  const candidates=detailIndices.length?detailIndices:toIndices(groups.main).concat(toIndices(groups.colors));
  if(candidates.length<=maximum)return candidates;
  if(maximum<=1)return[candidates[0]];
  return[...new Set(Array.from({length:maximum},(_,index)=>candidates[Math.round(index*(candidates.length-1)/(maximum-1))]))];
}
const publicSource=(result,imageLimit=60)=>{
  if(!result||typeof result!=='object'||Array.isArray(result))throw new Error('商品页面资料无效');
  const source=sourceLink(result.url);if(!source)throw new Error('商品页面未返回有效来源地址');
  const imageHosts=['wsy.com','17qcc.com','17zwd.com','e3hui.com','e3hui.cn','ximgs.net','alicdn.com','taobaocdn.com','tbcdn.cn','ecombdimg.com','byteimg.com','douyinpic.com'];
  const images=(Array.isArray(result.images)?result.images:[]).filter(value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&imageHosts.some(domain=>u.hostname===domain||u.hostname.endsWith('.'+domain));}catch{return false;}}).slice(0,imageLimit);
  const cleanImages=values=>(Array.isArray(values)?values:[]).filter(value=>images.includes(value)).slice(0,imageLimit);
  const imageGroups=result.imageGroups&&typeof result.imageGroups==='object'?Object.fromEntries(['main','colors','details'].map(key=>[key,cleanImages(result.imageGroups[key])])):{};
  const colorOptions=(Array.isArray(result.colorOptions)?result.colorOptions:[]).slice(0,80).filter(row=>row&&typeof row.name==='string'&&(result.colors||[]).includes(row.name)).map(row=>({name:row.name.slice(0,100),image:images.includes(row.image)?row.image:''}));
  const quality=result.quality&&typeof result.quality==='object'?{state:['complete','partial'].includes(result.quality.state)?result.quality.state:'partial',pageRole:['source','supplier'].includes(result.quality.pageRole)?result.quality.pageRole:'source',missingFields:(Array.isArray(result.quality.missingFields)?result.quality.missingFields:[]).slice(0,20).map(value=>String(value).slice(0,80)),imageCoverage:result.quality.imageCoverage&&typeof result.quality.imageCoverage==='object'?{detailNodes:Math.max(0,Math.min(500,Number(result.quality.imageCoverage.detailNodes)||0)),detailImages:Math.max(0,Math.min(500,Number(result.quality.imageCoverage.detailImages)||0)),placeholders:Math.max(0,Math.min(500,Number(result.quality.imageCoverage.placeholders)||0)),complete:result.quality.imageCoverage.complete===true}:null}:null;
  return{...source,url:source.sourceUrl,title:String(result.title||'').slice(0,1000),sku:String(result.sku||'').slice(0,200),shopName:String(result.shopName||'').slice(0,300),boothName:String(result.boothName||'').slice(0,300),address:String(result.address||'').slice(0,300),price:typeof result.price==='number'&&result.price>0?result.price:null,priceType:['supply','tiered'].includes(result.priceType)?result.priceType:'supply',priceTiers:(Array.isArray(result.priceTiers)?result.priceTiers:[]).slice(0,40).map(row=>({price:Number.isFinite(Number(row?.price))?Number(row.price):null,quantity:String(row?.quantity||'').slice(0,100)})).filter(row=>row.price>0),resaleFloor:typeof result.resaleFloor==='number'&&result.resaleFloor>0?result.resaleFloor:null,colors:(Array.isArray(result.colors)?result.colors:[]).slice(0,80).map(value=>String(value).slice(0,100)),colorOptions,selectedColors:(Array.isArray(result.selectedColors)?result.selectedColors:[]).slice(0,20).map(value=>String(value).slice(0,100)),sizes:(Array.isArray(result.sizes)?result.sizes:[]).slice(0,80).map(value=>String(value).slice(0,100)),quality,imageGroups,description:String(result.description||'').slice(0,6000),visibleText:String(result.visibleText||'').slice(0,40000),attributes:(Array.isArray(result.attributes)?result.attributes:[]).slice(0,80).map(value=>String(value).slice(0,500)),images,salesText:String(result.salesText||'').slice(0,200),collectedAt:new Date().toISOString()};
};
function createBuyerProviders({workflow,bridge,settings,model,mappingModel,sizeCropStore,memory,signal,onTaskUpdated=async()=>{},now=Date.now}){
  const colorAnalyses=new Map();
  const rememberedFields = (task, catalog, category, manualFields) => {
    if (!memory?.status().enabled) return {};
    const { source, supplierDetails, collection } = task.automation;
    return preferredMappingFields(memory.list().items, {
      categoryName: category.categoryName,
      dictionaries: catalog.dictionaries,
      productTitles: [task.sourceTitle, source?.title, supplierDetails?.title, collection?.title],
      manualFields
    });
  };
  const policy=()=>settings.value?.candidateFilters||candidatePolicy.unrestricted();
  const restriction=(item,task)=>candidatePolicy.restriction(item,policy(),task&&task.automation?.hangzhouChoices||{});
  const visible=(item,task)=>!restriction(item,task)?.reason;
  const assertVisible=(item,task)=>{const reason=restriction(item,task)?.reason;if(reason)throw new Error(reason+'。请在商品流程中处理发货地或调整设置');};
  const checkpoint=async(task,key,value,expectedRevision)=>{const previous=task.automation.checkpoints?.[key]||{};const merged=previous.commandId&&value.commandId&&previous.commandId!==value.commandId?value:{...previous,...value};return workflow.patchAutomation(task.id,{checkpoints:{...task.automation.checkpoints,[key]:merged}},'',expectedRevision);};
  const invokeModelJson=async(task,stage,request,configOverride)=>{
    const mappingProfile=configOverride?.primary?configOverride:null,selectedModel=mappingProfile?.primary||configOverride||model();
    const mappingStage=['mapping_fields','mapping_repair'].includes(stage);
    const states=task.automation.modelRetryState||{},previous=states[stage]||{autoRetryCount:0,manualRetryRounds:0},used=Math.max(0,Math.min(3,previous.autoRetryCount||0));
    if(mappingStage&&mappingProfile){
      let current={...(states[stage]||{})};
      const currentStates=()=>workflow.task?.(task.id)?.automation?.modelRetryState||task.automation.modelRetryState||states;
      const persist=async patch=>{current={...current,...patch};const next={...currentStates(),[stage]:current};task.automation.modelRetryState=next;await workflow.patchAutomation(task.id,{modelRetryState:next});};
      const result=await runMappingModel({primary:mappingProfile.primary,fallback:mappingProfile.fallback,previousRetries:current.primaryRetryCount||0,signal,
        run:async config=>{const output=await invokeJson(config,request,{signal});if(request.validate&&!request.validate(output))throw new Error('模型返回的字段结构不完整，请按指定商品表单字段返回');return output;},
        onPrimaryRetry:(count,info={})=>persist(info.reset?{primaryRetryCount:0,autoRetryCount:0,fallbackUsed:false,lastError:''}:{primaryRetryCount:count,autoRetryCount:count%3,lastError:info.error||'GPT 互拓资料填写暂不可用'}),
        onFallbackRetry:count=>persist({fallbackRetryCount:count,lastError:'DeepSeek Flash 备用模型暂不可用'})});
      await persist({fallbackUsed:result.provider==='fallback',fallbackModel:result.provider==='fallback'?(mappingProfile.fallback?.model||'deepseek-flash'):'',fallbackRetryCount:result.provider==='fallback'?0:current.fallbackRetryCount||0,lastError:''});
      if(result.provider==='fallback')await workflow.patchAutomation(task.id,{},`GPT 互拓资料填写模型累计失败6次，${stage==='mapping_repair'?'字段补正':'字段填写'}阶段已切换 DeepSeek Flash；商品同款和颜色图片识别仍使用 GPT`);
      return result.value;
    }
    try{return await retryModelJson(async()=>{const result=await invokeJson(selectedModel,request,{signal});if(request.validate&&!request.validate(result))throw new Error('模型返回的字段结构不完整，请按指定商品表单字段返回');return result;},{signal,autoRetries:3-used,onRetry:async count=>{
      const modelRetryState={...states,[stage]:{...previous,autoRetryCount:used+count,lastError:'模型响应暂不可用'}};
      await workflow.patchAutomation(task.id,{modelRetryState});
    }});}
    catch(error){const labels={mapping_category:'互拓供应商与类别匹配',mapping_colors:'颜色图片对比',mapping_fields:'互拓资料填写',mapping_repair:'互拓资料自动补正'};if(used+(error.retryCount||0)>=3)throw new Error(`${labels[stage]||stage}模型自动重试3次后仍失败：${String(error.message||error).slice(0,360)}；点击“继续原任务”可再自动重试3次`);throw error;}
  };
  async function browserStep(task,slot,input){
    const saved=task.automation.checkpoints?.[slot];
    if(saved?.error)throw tagError(saved.error,pageErrorTag(saved.error));
    if(saved?.result)return saved.result;
    const snapshot=bridge.snapshot();
    const current=snapshot.browserCommands.find(command=>command.id===saved?.commandId);
    if(current?.status==='failed')throw tagError(current.error||'浏览器采集失败','页面采集失败');
    const client=snapshot.browserClient;
    const gallery=[taobaoGallery.gallerySlot,taobaoGallery.colorRefreshSlot].includes(slot);
    const incompatible=['update_required','unverified'].includes(client?.state);
    if(!gallery&&incompatible){
      if(current)await bridge.failBuyerBrowserCommand(current.id,client.message);
      throw tagError(client.message,client.state==='update_required'?'插件需要更新':'插件版本待确认');
    }
    const galleryNeedsUpdate=gallery&&(incompatible||client?.state==='ready'&&!client.taobaoGallery);
    const galleryUpdateMessage='等待支持淘宝补采的插件接单，请更新插件文件并在浏览器重新加载。';
    const waiting=async command=>{
      const online=now()-Date.parse(bridge.snapshot().lastBrowserSeen)<90000;
      let reason,tag='';
      if(command.status==='claimed'){
        reason='浏览器插件已接单，正在打开商品页面或采集平台资料';
        const timeout=command.kind==='buyer-source'?120000:8*60000;
        // Use the original creation time as an overall bound: a re-claim cannot extend it forever.
        if(now()-Date.parse(command.claimedAt)>timeout||now()-Date.parse(command.createdAt)>10*60000)tag='页面采集超时';
      }else{
        reason=galleryNeedsUpdate?galleryUpdateMessage:online?'等待浏览器插件接单，前面的平台任务完成后自动继续':'等待浏览器插件连接：请在装有找商品插件的浏览器打开工作台并连接桌面端';
        if(!online&&now()-Date.parse(command.createdAt)>90000)tag='浏览器插件未连接';
        else if(now()-Date.parse(command.createdAt)>10*60000)tag=galleryNeedsUpdate?'插件需要更新':'浏览器队列等待超时';
      }
      if(tag){
        const error=tag==='插件需要更新'?galleryUpdateMessage:tag==='浏览器插件未连接'?'浏览器插件未连接或连接已中断，请打开插件工作台连接桌面端后继续原任务':tag==='页面采集超时'?'浏览器已接单但平台页面长时间未回执，请检查页面登录或验证后继续原任务':'浏览器长时间未接单，请检查插件工作台后继续原任务';
        const stopped=await bridge.failBuyerBrowserCommand(command.id,error);
        if(stopped)throw tagError(error,tag);
      }
      return{waiting:true,reason};
    };
    if(current&&['queued','claimed'].includes(current.status))return waiting(current);
    if(saved?.commandId&&current?.status==='accepted')throw tagError('浏览器回执未保存，请重试当前步骤','采集回执缺失');
    try{const command=await bridge.enqueueBuyerBrowser({buyerTaskId:task.id,slot,supplierRevision:task.automation.supplierChangeRevision||0,...input});await checkpoint(task,slot,{commandId:command.id});return waiting(command);}catch(error){if(/队列已满/.test(error.message))return{waiting:true,reason:'等待前面的浏览器采集任务完成，随后自动接单'};throw error;}
  }
  async function queueTaobaoColorRefresh(task){
    const detailUrl=task.automation.marketplace?.url;
    if(!taobaoGallery.galleryCommandMatches(task,{detailUrl,platform:'taobao',slot:taobaoGallery.colorRefreshSlot}))throw Error('当前商品不满足原淘宝颜色补读条件');
    const key=taobaoGallery.colorRefreshSlot,saved=task.automation.checkpoints?.[key];
    const current=bridge.snapshot().browserCommands.find(command=>command.id===saved?.commandId);
    if(saved?.result){
      const detail=await taobaoGallery.mergeColorRefresh(workflow,task,saved.result,{signal,download:downloadTaobaoImage});
      const refreshed=workflow.task(task.id);
      await workflow.patchAutomation(task.id,{checkpoints:{...refreshed.automation.checkpoints,[key]:null},colorAlignmentReview:null},'');
      const latest=workflow.task(task.id);
      if(marketplaceColors(latest.automation.collection).some(row=>row.image))await prepareColors(latest,{retry:true});
      return{state:'complete',addedColors:detail.addedColors};
    }
    if(saved?.commandId&&['queued','claimed'].includes(current?.status))return{state:'waiting'};
    if(saved&&(saved.error||!current||current.status==='failed'||current.status==='accepted'&&!saved.result)){
      if(current?.status==='queued'||current?.status==='claimed')await bridge.failBuyerBrowserCommand(current.id,'买手已重新请求淘宝颜色图，旧请求停止接收');
      await workflow.patchAutomation(task.id,{checkpoints:{...task.automation.checkpoints,[key]:null}},'');
    }
    const page=await browserStep(task,key,{kind:'buyer-source',platform:'taobao',detailUrl});
    if(page.waiting)return{state:'waiting'};
    return{state:'ready'};
  }
  function taobaoColorRefreshStatus(task){
    const key=taobaoGallery.colorRefreshSlot,saved=task.automation?.checkpoints?.[key];
    if(!saved?.commandId)return null;
    if(saved.result)return{state:'ready'};
    if(saved.error)return{state:'failed',error:saved.error};
    const command=(bridge.snapshot?.()?.browserCommands||[]).find(row=>row.id===saved.commandId);
    if(['queued','claimed'].includes(command?.status))return{state:'waiting'};
    return{state:'failed',error:command?.error||'淘宝颜色图采集回执中断，请重新补读。'};
  }
  async function compare(task,kind,items,slot){
    const eligible=item=>visible(item,task);
    const saved=task.automation.checkpoints?.[slot];
    // A cached model result predates later human reviews. Read the live batch
    // before using a saved result when recovering the Taobao selection step.
    if(saved?.jobId){
      let job=bridge.snapshot().jobs.find(entry=>entry.id===saved.jobId);
      if(!job||job.buyerTaskId!==task.id)throw tagError('比对记录已移除或与当前商品不一致，请重新核对候选','识别记录缺失');
      if(['queued','processing'].includes(job.status))return{waiting:true};
      if(kind==='supplier'&&bridge.appendBuyerComparison){
        const search=task.automation.checkpoints?.search?.result;
        job=await bridge.appendBuyerComparison(job.id,{buyerTaskId:task.id,items:items.filter(eligible),platformSearches:search?.platformSearches,searchIssues:(search?.records||[]).filter(row=>['partial','failed','manual_required'].includes(row.phase)).map(row=>({platform:row.key,phase:row.phase,message:row.message}))});
        if(['queued','processing'].includes(job.status))return{waiting:true};
      }
      const result={status:job.status,items:job.items.filter(eligible),filteredCount:items.filter(item=>!eligible(item)).length};
      await checkpoint(task,slot,{...saved,result});return result;
    }
    if(saved?.result)return{...saved.result,items:(saved.result.items||[]).filter(eligible),filteredCount:items.filter(item=>!eligible(item)).length};
    const filteredCount=items.filter(item=>!eligible(item)).length;
    items=items.filter(eligible);
    if(!items.length)return{status:'complete',items:[],filteredCount};
    if(!model())throw tagError('请先添加并选择视觉模型','模型未配置');
    const query=imageData(await workflow.image(task.id));await validateQuery(query);
    const queryId=saved?.queryId||crypto.randomUUID();await checkpoint(task,slot,{queryId});
    const searchResult=task.automation.checkpoints?.search?.result;
    const searchIssues=kind==='supplier'?(searchResult?.records||[]).filter(row=>['partial','failed','manual_required'].includes(row.phase)).map(row=>({platform:row.key,phase:row.phase,message:row.message})):[];
    const platformSearches=kind==='supplier'&&Array.isArray(searchResult?.platformSearches)?searchResult.platformSearches:[];
    try{const job=await bridge.enqueueBuyerComparison({buyerTaskId:task.id,kind,automatic:true,queryId,query,searchIssues,platformSearches,queryName:(task.articleNo||task.sourceTitle||`表格第${task.origin?.rowNumber||''}行`)+(kind==='supplier'?' · 供应商同款':' · 淘宝套图'),items});await checkpoint(task,slot,{queryId,jobId:job.id});}catch(error){if(/队列已有10/.test(error.message))return{waiting:true};throw error;}
    return{waiting:true};
  }
  async function evidenceImages(task,details={},{allowMissingSource=false}={}){
    const images=[];images.supplierIndices=[];
    try{images.push(imageData(await workflow.image(task.id)));}catch(error){if(!allowMissingSource)throw error;}
    const all=Array.isArray(details.images)?details.images:[];
    for(const index of selectSupplierImageIndices(details,4))try{images.push((await downloadCandidate(all[index],signal)).dataUrl);images.supplierIndices.push(index);}catch{}
    return images;
  }
  async function collectionStep(task,poll){
    const a=task.automation,input={url:a.marketplace?.url,articleNo:a.facts?.articleNo,supplierName:a.facts?.supplierName,externalId:a.collectionExternalId};
    const historical=supplierChange.historicalCollection(task);
    if(historical){input.externalId=historical.collectionExternalId;input.articleNo=historical.facts.articleNo;input.supplierName=historical.facts.supplierName;}
    const previous=a.collectionPolling||{},startedAt=previous.startedAt||new Date().toISOString();
    const checkpoint=async(externalId,patch)=>workflow.patchAutomation(task.id,{collectionExternalId:externalId,collectionPolling:{...task.automation.collectionPolling,startedAt,...patch}});
    try{
      const client=await settings.erp();
      if(historical&&!a.collectionExternalId)await checkpoint(input.externalId,{state:'waiting'});
      const result=poll||historical?await client.pollCollection(input,{signal}):await client.startCollection(input,{signal,checkpoint});
      if(signal?.aborted)return{waiting:true,reason:'采集查询已暂停，进度已保留'};
      if(result.state!=='ready')return{waiting:true,reason:result.reason,externalId:result.externalId,pollAfterMs:result.uncertain?60000:30000,pollState:result.uncertain?'unknown':'waiting',startedAt};
      // The main record may become available before the original image list.
      // A transient failure here must resume readback, never resubmit the link.
      const extras=await client.originalImages(result.externalId,signal);
      const urls=value=>Array.isArray(value)?value.filter(item=>typeof item==='string'):typeof value==='string'?value.split(',').filter(Boolean):[];
      const full=[extras?.mainPic,...urls(extras?.mainPic11),...urls(extras?.mainPic34),...urls(extras?.detailPic)];
      const output={...result.source,externalId:result.externalId,images:[...new Set([...result.source.images,...full].filter(Boolean))].slice(0,60),originalImages:extras};
      if(historical){
        output.rawPrefill={...output.rawPrefill};for(const key of ['article_no','articleNo','supplier_name','supplierName','supplier_ab','supplierAb','talk_cost','talkCost'])delete output.rawPrefill[key];
        output.supplyBinding={signature:supplierChange.bindingSignature(task),historyId:historical.id};
      }
      return output;
    }catch(error){
      if(signal?.aborted||error.code==='ERP_CANCELLED')throw error;
      const temporary=['ERP_TIMEOUT','ERP_NETWORK','ERP_UPSTREAM_TIMEOUT'].includes(error.code)||[408,425,429,500,502,503,504].includes(error.status)
        ||typeof error.code==='number'&&error.code>=500&&error.code<600;
      if (temporary) {
        const externalId = task.automation.collectionExternalId || '';
        const reason = externalId ? '互拓暂时无法返回采集资料，将在60秒后继续查询原记录' : '互拓暂时无法确认采集记录，可立即重试采集检查';
        return {waiting:true,reason,externalId,pollAfterMs:60000,pollState:'query_error',queryError:String(error.message||'互拓采集查询暂不可用').slice(0,240),startedAt};
      }
      if(error.code==='ERP_COLLECTION_FAILED')error.tag='互拓明确采集失败';
      else if(error.code==='ERP_COLLECTION_REJECTED')error.tag='互拓未接受采集';
      else if(error.code==='ERP_COLLECTION_MISMATCH')error.tag='采集记录冲突';
      else if(error.code==='ERP_CREDENTIALS_REJECTED'&&error.status===403)error.tag='互拓账号授权失败';
      throw error;
    }
  }
  const mappingModelConfig=()=>{const selected=mappingModel?.()||model();return selected?.primary?selected:{primary:selected,fallback:null};};
  async function mappingDirectory(task,query=''){
    const client=await settings.erp();let directory=[],completeDirectory=false,error='';
    try{directory=supplierRows(typeof settings.supplierDirectory==='function'?await settings.supplierDirectory(signal):typeof client.supplierDirectory==='function'?await client.supplierDirectory(signal):[]);completeDirectory=directory.length>0;}catch(e){if(signal?.aborted)throw e;error='完整目录暂不可用，当前使用已取得候选';}
    const found=[];
    if(query.trim()&&!completeDirectory){try{found.push(...supplierRows(await client.suppliers(query.trim(),signal)));}catch(e){if(signal?.aborted)throw e;error='目录搜索暂未成功，已保留本机候选，请重试';}}
    const cached=task.automation.mappingCandidates?.candidates||[];
    return{rows:supplierRows([...cached,...directory,...found]),completeDirectory,error};
  }
  async function prepareColors(task,{retry=false}={}){
    const a=task.automation,revision=a.supplierChangeRevision||0;
    const signature=exceptions.colorSignature(task),cached=task.automation.colorAlignmentReview;
    if(cached?.signature===signature&&!retry)return cached;
    const key=task.id+signature;if(colorAnalyses.has(key))return colorAnalyses.get(key);
    const pending=(async()=>{
      let plan,state='ready',error='',supplierOptions=supplierColorOptions(a.supplierDetails,a.facts?.colors);
      const cache=new Map(),download=async url=>{
        if(!cache.has(url))cache.set(url,(async()=>await taobaoGallery.galleryImage(workflow,task,url)||(await downloadCandidate(url,signal)).dataUrl)());
        return cache.get(url);
      };
      const invoke=request=>invokeModelJson(task,'mapping_colors',request,mappingModelConfig());
      try{supplierOptions=await recoverSupplierColorImages({details:a.supplierDetails,names:a.facts?.colors,download,invoke});plan=await alignColors({supplierNames:a.facts?.colors,collectionColors:marketplaceColors(a.collection),supplierOptions,download,invoke});}
      catch(e){if(signal?.aborted)throw e;state='error';error=String(e.message||e).slice(0,500);plan=planColors(a.facts?.colors,marketplaceColors(a.collection));}
      const current=workflow.task?.(task.id)||task;if(exceptions.colorSignature(current)!==signature)throw Error('商品颜色资料已变化，请重新读取颜色建议');
      const review={signature,plan,supplierOptions,state,error,at:new Date().toISOString()};await workflow.patchAutomation(task.id,{colorAlignmentReview:review},'',revision);return review;
    })();colorAnalyses.set(key,pending);try{return await pending;}finally{colorAnalyses.delete(key);}
  }
  function makeMappingForm(task,catalog,controls,category){
    const correction=exceptions.currentCorrection(task);
    const memoryFields=category?rememberedFields(task,catalog,category,correction?.fields):{};
    return exceptions.formContext(task,catalog,controls,category,memoryFields,exceptions.mappingDefaults(catalog,settings.value));
  }
  function mappingPrefillStatus(task,form){
    if(task.automation.mappingPrefillFailure===form.signature)return 'error';
    const saved=task.automation.mappingModelResults?.prefill;
    if(saved)return saved.signature===form.attributeSignature?saved.state:'idle';
    const values=exceptions.formPrefill(task,form.categoryName?{categoryName:form.categoryName}:null);
    const recognizable=[...form.basic.map(row=>values[row.name]),...form.dynamic.map(row=>values.extendedAttributes?.[row.name])];
    return recognizable.some(value=>Array.isArray(value)?value.length:!!value)?'ready':'idle';
  }
  async function fillMappingFields(task,{catalog,controls,category,supplier,colorAlignment,facts,supplierDetails,getImages,assess,force=false}){
    const form=makeMappingForm(task,catalog,controls,category);
    const correction=exceptions.currentCorrection(task);
    const rules=Object.fromEntries(Object.entries(mappingControls(controls,category.categoryName)).filter(([name])=>name!=='品牌'||facts.fork!==0));
    const manualOptions={preserveBlanks:correction?.emptyValuesAreEdits===true};
    const lockedFields=exceptions.mappingOverrides(correction?.fields,form.basic,manualOptions);
    const lockedAttributes=exceptions.mappingOverrides((!correction?.categoryName||correction.categoryName===category.categoryName)?correction?.attributes:{},form.dynamic,manualOptions);
    const assessFields=mapping=>({mapping,missing:exceptions.requiredIssues(form,{attributes:mapping.extendedAttributes,fields:mapping})
      .filter(issue=>issue.area==='attributes'||issue.area==='fields'&&!issue.name.startsWith('material_'))
      .map(issue=>issue.area==='attributes'?'类别必填：'+issue.name:'缺少 '+issue.name)});
    const build=values=>{
      const input={...values,...form.memoryFields,...lockedFields,
        extendedAttributes:{...values.extendedAttributes,...lockedAttributes},productTypeName:category.categoryName};
      const mapping=completeLining(normalizeMapping(input,catalog,rules),facts,supplierDetails,rules,lockedAttributes);
      return (assess||assessFields)(mapping);
    };
    const repairable=issues=>issues.filter(value=>/类别必填|专版品牌|缺少 (?:industry|season|technology|style|ageState|pallet|storeHouse)|尺码类型|尺码字典不匹配|图.*字段/.test(value));
    let result=build(form.values);
    if(!force&&(correction||mappingPrefillStatus(task,form)==='ready')&&!repairable(result.missing).length){
      return {result,autoFilled:false};
    }
    const enumValues=type=>[...new Set(catalog.dictionaries.filter(row=>row.dictType===type).map(row=>String(row.label).trim()).filter(Boolean))];
    const stringField=(values=[])=>({type:'string',...(values.length?{enum:[...new Set(['',...values])]}:{})});
    const attributeProperties=Object.fromEntries(Object.entries(rules).map(([key,rule])=>{
      const field=stringField((rule.option||[]).map(value=>typeof value==='string'?value:String(value.value??value.label??'')));
      return [key,['multi_select','material_select','checkbox'].includes(rule.type)?{type:'array',items:field}:field];
    }));
    const properties={productTypeName:{type:'string',enum:[category.categoryName]},storeHouse:stringField(enumValues('warehouse_infos')),
      pallet:stringField(enumValues('pallet_infos')),industry:stringField(enumValues('industry')),season:stringField(enumValues('season')),
      technology:stringField(enumValues('technology_infos')),style:stringField(enumValues('product_style')),
      ageState:{type:'array',items:stringField(enumValues('ages'))},sizeType:{type:'string',enum:['国际码','通用码','数值码']},
      extendedAttributes:{type:'object',properties:attributeProperties,required:Object.keys(attributeProperties),additionalProperties:false}};
    const jsonSchema={type:'object',properties,required:Object.keys(properties),additionalProperties:false};
    const validate=output=>output.extendedAttributes&&typeof output.extendedAttributes==='object'&&!Array.isArray(output.extendedAttributes)&&typeof output.sizeType==='string'&&typeof output.industry==='string';
    const instruction='根据已核实的供应商资料、图片、互拓字典和类别控件预填上架资料。只选当前给出的有效选项，尽量填写所属大类、季节、风格、推荐成交年龄、货盘、尺码类型及必填类别属性。推荐成交年龄是依据款式和人群给出的建议范围。尺码类型用国际码、通用码或数值码，仓库按已核实的发货地或有效档案填写。规格交集只作为现有证据，缺少颜色配对或色号时仍填写能独立判断的资料。成本、货号、颜色、尺码、材质及比例沿用已核实事实。特殊工艺、品牌、质检及其他凭证需要原文或图像支持，依据不足留空。图片字段只选 providedImageUrls。里料优先供应商原文，缺失时按买手规则取主成分最高的材质，里料含量填100%或包含100%的有效区间。';
    const relevantTypes=new Set(['warehouse_infos','pallet_infos','industry','season','technology_infos','product_style','ages','international_code','universal_code','numerical_code','material_composition','suit_pic_source']);
    const details=supplierDetails||{},a=task.automation;
    const data={responseShape:{productTypeName:category.categoryName,storeHouse:'从warehouse_infos选择',pallet:'从pallet_infos选择',industry:'从industry选择',
      season:'从season选择',technology:'没有特殊工艺为空字符串',style:'从product_style选择',ageState:['从ages选择'],sizeType:'国际码或通用码或数值码',extendedAttributes:'按controls填写'},
      category:{categoryName:category.categoryName,categoryAb:category.categoryAb},
      dictionaries:catalog.dictionaries.filter(row=>relevantTypes.has(row.dictType)).map(({dictType,label,value})=>({dictType,label,value})),controls:rules,erpSupplier:supplier,
      skuIntersection:{colorMatches:colorAlignment.matches,unmatched:colorAlignment.unmatched,supplierColors:colorAlignment.suppliers,taobaoColors:colorAlignment.marketplace},
      supplier:{title:details.title,shopName:details.shopName,boothName:details.boothName,attributes:details.attributes,visibleText:details.visibleText?.slice(0,1800)},
      facts,providedImageUrls:[...(a.source?.images||[]),...(a.collection?.images||[]),...(details.images||[]),facts.sizePic].filter(Boolean)};
    const save=async(state,patch={})=>workflow.patchAutomation(task.id,{mappingModelResults:{
      ...task.automation.mappingModelResults,...patch,prefill:{signature:form.attributeSignature,state}
    }},'',a.supplierChangeRevision||0);
    const config=mappingModelConfig();
    try{
      const images=await getImages();
      const output=await invokeModelJson(task,'mapping_fields',{instruction,data,images,jsonSchema,validate},config);
      const modelValues=value=>{
        const normalized=normalizeMapping(value,catalog,rules);
        const fields=exceptions.mappingOverrides(normalized,form.basic.filter(row=>!row.name.startsWith('material_')));
        return {...fields,productTypeName:category.categoryName,extendedAttributes:exceptions.mappingOverrides(normalized.extendedAttributes,form.dynamic)};
      };
      const fields=exceptions.mergePrefill(exceptions.formPrefill(task,category),modelValues(output));
      result=build(exceptions.mergePrefill(form.values,fields));
      await save('ready',{fields,repair:null});
      const invalidFields=repairable(result.missing);
      if(invalidFields.length){
        try{
          const repair=await invokeModelJson(task,'mapping_repair',{instruction:instruction+'只补正 invalidFields 所列字段，有依据的其他值沿用。',data:{...data,previous:result.mapping,invalidFields},images,jsonSchema,validate},config);
          const repairedValues=modelValues(repair);
          result=build(exceptions.mergePrefill(result.mapping,repairedValues));
          await save('ready',{repair:repairedValues});
        }catch(error){signal?.throwIfAborted();return {result,autoFilled:true,diagnostic:error.message};}
      }
      return {result,autoFilled:true};
    }catch(error){
      signal?.throwIfAborted();
      await save('error');
      return {result,autoFilled:false,diagnostic:error.message};
    }
  }
  return{
    async mappingExceptionForm(task,{refresh=false}={}) {
      let catalog={categories:[],dictionaries:[]};
      const optionNotes=[];
      try { catalog=await settings.catalogs(signal,{refresh}); }
      catch { signal?.throwIfAborted();optionNotes.push('暂未取得互拓类别和字典，请检查连接后刷新选项。'); }
      const categories=enabledMappingCategories(catalog);
      const choice=exceptions.currentCategoryChoice(task);
      const category=taskMappingCategory(task,categories);
      if(!optionNotes.length){
        if(catalog.categoriesReady===false)optionNotes.push('暂未取得互拓类别，请刷新选项。');
        else if(!categories.length)optionNotes.push('当前互拓目录没有可用类别，请核对账号权限后刷新。');
        if(catalog.dictionariesReady===false)optionNotes.push('暂未取得部分字段所需的互拓字典，请刷新选项。');
      }
      let controls=null;
      if(category){
        try { controls=await (await settings.erp()).controls(category.categoryName,signal); }
        catch { signal?.throwIfAborted(); }
        if(!hasMappingControls(controls)){
          controls=null;
          optionNotes.push('暂未取得此类别的属性，请刷新互拓选项。');
        }
      }
      const form=makeMappingForm(task,catalog,controls,category);
      const a=task.automation,optionsMessage=optionNotes.join(' ');
      const colorRefresh=taobaoColorRefreshStatus(task);
      const supplierPending=!a.supplierMapping&&!a.manualSupplierMapping;
      if(optionsMessage)form.missing.push(optionsMessage);
      if(supplierPending)form.missing.push('请选择当前商品的互拓供应商档案');
      const lastSubmission=a.productSubmissionHistory?.at(-1)?.submission;
      const reviewNotes=[...new Set([...(a.mapped?.missing||[]),...(a.missing||[])].filter(message=>
        /尺码字典不匹配|缺少尺码参考图|尺码裁切尚未上传|货号契约|完整资料|类别评分规则|缺少登录买手身份|套图缺少|重新核对人工待补项/.test(message)))];
      const prefill={available:!!category&&!!controls&&catalog.dictionaries.length>0,state:mappingPrefillStatus(task,form)};
      if(lastSubmission?.state==='rejected'&&lastSubmission.code===400)reviewNotes.unshift('互拓退回了本次商品资料，请检查已填内容后继续。');
      return {...form,categorySignature:exceptions.categorySignature(task),categoryOptions:categories.map(({categoryName,categoryAb})=>({name:categoryName,code:categoryAb})),
        browserColorRefresh:taobaoGallery.galleryCommandMatches(task,{detailUrl:a.marketplace?.url,platform:'taobao',slot:taobaoGallery.colorRefreshSlot})?colorRefresh||{state:'idle'}:null,
        categoryPrompt:category?'':choice?'原选择已不在当前互拓类别中，请重新选择。':'请选择与当前商品相符的互拓类别。',
        controlsReady:!!controls,optionsMessage,supplierPending,reviewNotes,prefill};
    },
    async prefillMapping(task,{signature,force=false}={}){
      if(signature!==exceptions.signature(task))return {started:false,message:'商品资料已变化，请刷新当前待办。'};
      const catalog=await settings.catalogs(signal);
      const category=taskMappingCategory(task,enabledMappingCategories(catalog));
      if(!category||!catalog.dictionaries.length)return {started:false,message:'取得有效类别和互拓字典后可用 AI 预填。'};
      const controls=await (await settings.erp()).controls(category.categoryName,signal);
      if(!hasMappingControls(controls))return {started:false,message:'暂未取得此类别的属性，请刷新互拓选项。'};
      const a=task.automation,form=makeMappingForm(task,catalog,controls,category);
      if(!force&&mappingPrefillStatus(task,form)!=='idle')return {started:false};
      if(signature!==form.signature)return {started:false,message:'商品资料已变化，请刷新当前待办。'};
      const supplierDetails=a.supplierDetails||{},facts=a.facts||{};
      const {autoFilled,diagnostic}=await fillMappingFields(task,{catalog,controls,category,supplier:a.supplierMapping||a.manualSupplierMapping,
        colorAlignment:exceptions.applyColors(form.colors,exceptions.currentCorrection(task)),facts,supplierDetails,
        getImages:()=>evidenceImages(task,supplierDetails,{allowMissingSource:true}),force});
      if(!autoFilled&&!diagnostic)await workflow.patchAutomation(task.id,{mappingModelResults:{
        ...task.automation.mappingModelResults,prefill:{signature:form.attributeSignature,state:'ready'}
      }},'',a.supplierChangeRevision||0);
      const missing=makeMappingForm(task,catalog,controls,category).missing;
      if(!a.supplierMapping&&!a.manualSupplierMapping)missing.push('请选择当前商品的互拓供应商档案');
      return {started:true,missing,message:diagnostic?'AI 预填尚未完成，已保留可用资料。可以重试或核对待办。':'已保存 AI 预填资料，请核对。'};
    },
    async selectMappingCategory(task,input,actor){
      const signature=exceptions.categorySignature(task);
      if(input?.signature!==signature) return {saved:false,message:'商品来源已变化，请重新读取当前待办。'};
      let catalog;
      try { catalog=await settings.catalogs(signal); }
      catch { signal?.throwIfAborted();return {saved:false,message:'暂未取得互拓类别，请检查连接后刷新选项。'}; }
      const category=resolveMappingCategory(enabledMappingCategories(catalog),input.category);
      if(!category)return {saved:false,message:'请从当前互拓类别中选择名称或唯一编码。'};
      if(signature!==exceptions.categorySignature(task))return {saved:false,message:'商品来源已变化，请重新读取当前待办。'};
      const a=task.automation,categoryName=category.categoryName,correction=exceptions.currentCorrection(task);
      const previousCategory=taskMappingCategory(task,enabledMappingCategories(catalog));
      const changed=categoryName!==previousCategory?.categoryName||category.categoryAb!==previousCategory?.categoryAb;
      const draft=a.formDrafts?.mapping;
      const {extendedAttributes,productTypeName,...general}=exceptions.formPrefill(task,previousCategory);
      await workflow.patchAutomation(task.id,{
        manualMappingCategory:{signature,categoryName,categoryAb:category.categoryAb,actor:String(actor||'人工').slice(0,120),at:new Date().toISOString()},
        ...(changed?{mapped:null,mappingPrefillFailure:null,mappingModelResults:{category:a.mappingModelResults?.category,categoryName,categoryResolved:true,fields:general,
          prefill:{signature:exceptions.attributeSignature(task,categoryName),state:'idle'}},
          ...(correction?{manualMappingCorrections:{...correction,categoryName,attributes:{}}}:{}),
          ...(draft?{formDrafts:{...a.formDrafts,mapping:{...draft,data:{...draft.data,categoryName,attributes:{}}}}}:{})}:{}),
        missing:(a.missing||[]).filter(message=>!/(?:有效|确认|匹配|选择|可用).*互拓类别|互拓.*(?:类别|类目)|类别必填/.test(message)),error:''
      },`已选择互拓类别：${categoryName}`,a.supplierChangeRevision||0);
      return {saved:true,categoryName};
    },
    async analyzeMappingColors(task,input={}){
      const expected=exceptions.signature(task);if(input.signature&&input.signature!==expected)throw Error('商品资料已变化，请重新打开待补项');
      const a=task.automation;
      let refreshMessage='';
      if(input.browserRefresh===true){
        const result=await queueTaobaoColorRefresh(task);
        const form=await this.mappingExceptionForm(workflow.task(task.id));
        const refreshMessage=result.state==='waiting'?'正在配对浏览器中读取原淘宝商品SKU颜色图。':result.state==='complete'?'已从淘宝SKU补入 '+result.addedColors+' 张颜色图，请核对配对。':'已安排从原商品读取颜色图片。';
        return {...form,colorRefreshState:result.state==='complete'?'complete':result.state==='waiting'?'waiting':'idle',refreshMessage};
      }
      if(input.browserRefreshCheck===true){
        const status=taobaoColorRefreshStatus(task);
        if(status?.state==='waiting')return {...await this.mappingExceptionForm(task),colorRefreshState:'waiting',refreshMessage:'正在配对浏览器中读取原淘宝商品SKU颜色图。'};
        if(status?.state==='failed')return {...await this.mappingExceptionForm(task),colorRefreshState:'failed',refreshMessage:status.error};
        const page=task.automation.checkpoints?.[taobaoGallery.colorRefreshSlot]?.result;
        if(!page)return {...await this.mappingExceptionForm(task),colorRefreshState:'idle'};
        const detail=await taobaoGallery.mergeColorRefresh(workflow,task,page,{signal,download:downloadTaobaoImage});
        const refreshed=workflow.task(task.id);
        await workflow.patchAutomation(task.id,{checkpoints:{...refreshed.automation.checkpoints,[taobaoGallery.colorRefreshSlot]:null},colorAlignmentReview:null},'');
        const latest=workflow.task(task.id);
        if(marketplaceColors(latest.automation.collection).some(row=>row.image))await prepareColors(latest,{retry:true});
        return {...await this.mappingExceptionForm(workflow.task(task.id)),colorRefreshState:'complete',refreshMessage:'已从淘宝SKU补入 '+detail.addedColors+' 张颜色图，请核对配对。'};
      }
      if(input.refresh===true){
        const id=String(a.collectionExternalId||a.collection?.externalId||'');
        const {normalizeCollection,externalIdFromUrl}=await import('./erp/contract.mjs');
        if(!id)throw Error('当前任务没有淘宝采集编号，无法查询原记录');
        if(externalIdFromUrl(a.marketplace?.url||task.sourceUrl)!==id||
          (a.collection?.externalId&&String(a.collection.externalId)!==id))throw Error('采集商品编号与当前淘宝链接不一致');
        const client=await settings.erp(),record=await client.getCollection(id,signal);
        if(record?.externalId&&String(record.externalId)!==id)throw Error('互拓返回了其他淘宝商品资料');
        const result=normalizeCollection(record);
        if(result.state!=='ready')throw Error('淘宝颜色补读未完成：'+result.reason);
        // This action updates only color data from the same collection record.
        const oldColors=marketplaceColors(a.collection),freshColors=result.source.colors;
        if(!freshColors.some(row=>row.image)){
          refreshMessage='已查询原采集记录，互拓没有返回可补入的淘宝颜色图片。';
          if(!oldColors.some(row=>row.image))return {...await this.mappingExceptionForm(task),refreshMessage};
        }else{
          const collection={...a.collection,colors:freshColors,externalId:id};
          const rawPrefill={...a.collection?.rawPrefill};
          for(const key of ['colors','color_pic','colorPic','color_remark','colorRemark','collection_colors','collectionColors','collection_product_data']){
            delete rawPrefill[key];
            if(Object.hasOwn(result.source.rawPrefill,key))rawPrefill[key]=result.source.rawPrefill[key];
          }
          collection.rawPrefill=rawPrefill;
          collection.originalPlatformData=result.source.originalPlatformData;
          const next={...task,automation:{...a,collection}},correction=exceptions.currentCorrection(task);
          const patch={collection};
          if(correction){
            const oldRows=planColors([],oldColors).marketplace,newRows=planColors([],marketplaceColors(collection)).marketplace;
            patch.manualMappingCorrections={...correction,signature:exceptions.signature(next),colorPairsConfirmed:exceptions.hasManualColors(correction),
              colorPairs:exceptions.retainColorPairs(correction,oldRows,newRows),
              ...(correction.verifiedMarketplaceSizes?{verifiedMarketplaceColorIds:exceptions.retainVerifiedColorIds(correction,oldRows,newRows)}:{})};
          }
          const count=freshColors.filter(row=>row.image).length;
          refreshMessage='已从原采集记录读到 '+count+' 张淘宝颜色图片。';
          await workflow.patchAutomation(task.id,patch,refreshMessage,a.supplierChangeRevision||0);
        }
      }
      if(marketplaceColors(task.automation.collection).some(row=>row.image)){
        await prepareColors(task,{retry:input.retry===true||task.automation.colorAlignmentReview?.state==='error'});
      }
      return {...await this.mappingExceptionForm(task),refreshMessage};
    },
    async saveMappingExceptions(task,input,actor){
      const form=await this.mappingExceptionForm(task),previous=exceptions.currentCorrection(task);
      if(input?.categoryName!==undefined&&input.categoryName!==form.categoryName&&Object.keys(input.attributes||{}).length){
        return {saved:false,message:'互拓类别或选项已变化，请刷新当前待办。',missing:form.missing};
      }
      let correction;
      try { correction=exceptions.validateInput(task,form,input,actor); }
      catch(error){ return {saved:false,message:error.message,missing:form.missing}; }
      const manualOptions={preserveBlanks:previous?.emptyValuesAreEdits===true};
      correction.fields={...exceptions.mappingOverrides(previous?.fields,form.basic,manualOptions),...correction.fields};
      const oldAttributes=!previous?.categoryName||previous.categoryName===form.categoryName||!form.categoryName?previous?.attributes:{};
      correction.attributes={...(form.controlsReady?exceptions.mappingOverrides(oldAttributes,form.dynamic,manualOptions):oldAttributes),...correction.attributes};
      correction.categoryName=form.categoryName||previous?.categoryName||'';
      correction.emptyValuesAreEdits=true;
      correction.colorPairsConfirmed=input.colorPairs!==undefined||exceptions.hasManualColors(previous);
      if(input.colorPairs===undefined)correction.colorPairs=previous?.colorPairs||[];
      const missing=exceptions.requiredIssues(form,{...correction,verifiedMarketplaceSizes:correction.verifiedMarketplaceSizes||[],
        colorPairs:correction.colorPairsConfirmed?correction.colorPairs:form.suggestedPairs}).map(issue=>issue.message);
      if(!form.categoryName)missing.unshift('请选择互拓商品类别');
      if(form.optionsMessage)missing.push(form.optionsMessage);
      if(form.supplierPending)missing.push('请选择当前商品的互拓供应商档案');
      await workflow.patchAutomation(task.id,{manualMappingCorrections:correction,formDrafts:require('./form-drafts').clear(task,'mapping'),missing,error:'',waitingReason:missing.length?'互拓资料已部分保存，待补齐剩余资料。':''},'已保存互拓待补资料',task.automation.supplierChangeRevision||0);
      return {saved:true,missing};
    },
    assertCandidateAllowed:assertVisible,
    candidateRestriction:(task,item)=>restriction(item,task),
    supplierRestriction:(task,facts)=>candidatePolicy.supplierRestriction(task,policy(),facts,task.automation?.hangzhouChoices||{}),
    async syncSupplierLocation(task,address){
      if(!address||!task.automation?.supplier)return;
      const selected=task.automation.supplier;
      if(bridge.updateBuyerCandidateAddress)await bridge.updateBuyerCandidateAddress(task.id,selected.platform,selected.detailUrl,address);
      await workflow.patchAutomation(task.id,{supplier:{...selected,address},searchCandidates:(task.automation.searchCandidates||[]).map(row=>row.platform===selected.platform&&row.detailUrl===selected.detailUrl?{...row,address}:row)},'',task.automation.supplierChangeRevision||0);
    },
    enabledSupplierPlatforms:()=>candidatePolicy.enabledPlatforms(supplierSearch.platforms,policy()),
    supplierChangeActivity(task){return{modelBusy:bridge.snapshot().jobs.some(job=>job.buyerTaskId===task.id&&['queued','processing'].includes(job.status))};},
    cancelSupplierChangeCommands:id=>bridge.cancelBuyerTaskCommands(id,'已返回供应商候选，原流程请求已停止'),
    async supplierMappingOptions(task,options={}){
      if(typeof options.query!=='undefined'&&(typeof options.query!=='string'||options.query.length>200))throw new Error('供应商搜索条件无效');
      const directory=await mappingDirectory(task,options.query||'');
      return{...supplierOptionPage(directory.rows,task,options),completeDirectory:directory.completeDirectory,message:directory.error};
    },
    async selectSupplierMapping(task,input){
      if(!input||typeof input.candidateId!=='string'||!/^s[a-f0-9]{12}$/.test(input.candidateId)||input.sourceSignature!==supplierMappingSignature(task))throw new Error('商品供应商资料已变化，请重新打开候选后选择');
      if(input.query!==undefined&&(typeof input.query!=='string'||input.query.length>200))throw new Error('供应商搜索条件无效');
      const {rows}=await mappingDirectory(task,input.query||''),candidate=rows.find(row=>row.candidateId===input.candidateId);
      if(!candidate)throw new Error('该供应商已不在当前互拓候选中，请刷新目录后重新选择');
      const client=await settings.erp(),enabled=supplierRows(await client.suppliers(candidate.supplierName,signal)).find(row=>row.candidateId===candidate.candidateId);
      if(!enabled)throw new Error('该供应商未在互拓已审核启用列表中，请先在互拓确认档案状态');
      return{...candidate,...enabled,storeHouse:candidate.storeHouse||enabled.storeHouse,method:'manual',sourceSignature:input.sourceSignature,sourceSupplierName:task.automation.facts?.supplierName||task.automation.supplierDetails?.shopName||'',evidence:'人工选择互拓供应商档案',at:new Date().toISOString()};
    },
    async prepareSupplierSearchRetry(task,platforms){
      if(platforms.some(key=>!candidatePolicy.enabledPlatforms([key],policy()).length))throw new Error('所选平台已在候选过滤设置中隐藏，请先开启后补搜');
      const a=task.automation,id=a.checkpoints?.supplierComparison?.jobId||a.comparisonJobId,job=bridge.snapshot().jobs.find(row=>row.id===id);
      if(job&&['queued','processing'].includes(job.status))throw new Error('请等待当前模型比对结束后补搜平台');
      const old=a.checkpoints?.search;
      if(old?.commandId)await bridge.failBuyerBrowserCommand(old.commandId,'已改为补搜所选平台，旧回执停止接收');
      const requestId=crypto.randomUUID();
      return{checkpoints:{...a.checkpoints,search:{platforms,requestId}},supplierSearchRetry:{platforms,requestId},searchCandidates:a.searchCandidates?.length?a.searchCandidates:old?.result?.items||[],platformResults:a.platformResults?.length?a.platformResults:old?.result?.records||[]};
    },
    async recover(task){
      const a=task.automation,checkpoints={...a.checkpoints};
      const retryGallery=taobaoGallery.isTaobaoGallery(a.collectionPolling)&&['collection','collection_wait'].includes(a.step);
      const slot=retryGallery&&!a.tags?.includes('淘宝图库下载待继续')
        ?taobaoGallery.gallerySlot:{source:'source',supplier_search:'search',supplier_details:'supplier'}[a.step];if(slot){
        if(checkpoints[slot]?.commandId)await bridge.failBuyerBrowserCommand(checkpoints[slot].commandId,'已重试原任务，旧采集命令停止接收回执');
        delete checkpoints[slot];
      }
      const comparison={supplier_compare:'supplierComparison',marketplace:'marketplaceComparison'}[a.step];
      if(comparison&&checkpoints[comparison]?.jobId){const saved={...checkpoints[comparison]};const job=bridge.snapshot().jobs.find(row=>row.id===saved.jobId);if(job&&['partial','failed'].includes(job.status)&&!(a.step==='marketplace'&&job.buyerTaskId===task.id&&job.items.some(item=>review.decision(item)?.verdict==='likely_same'&&(task.marketplaceCandidates||[]).some(source=>source.detailUrl===item.detailUrl&&source.imageUrl===item.imageUrl)))){const retried=await bridge.retry(job.id,false);checkpoints[comparison]={...saved,jobId:retried.id||job.id,result:undefined};}else if(!job)delete checkpoints[comparison];}
      if(a.step==='supplier_facts'){
        const modelRetryState={...(a.modelRetryState||{})};
        for(const key of ['supplier_facts','supplier_ocr','supplier_detail_review'])modelRetryState[key]={...(modelRetryState[key]||{}),autoRetryCount:0,manualRetryRounds:(modelRetryState[key]?.manualRetryRounds||0)+1};
        if(a.supplier?.platform==='wsy'&&(a.supplierDetails?.attributes||[]).some(value=>/^(?:材质成分|面料成分|成分及含量)\s*[:：].*(?:\.\.\.|…)\s*$/.test(String(value)))){
          delete checkpoints.supplier;
          return{checkpoints,modelRetryState,step:'supplier_details'};
        }
        return{checkpoints,modelRetryState,step:'supplier_facts'};
      }
      if(a.step==='marketplace'&&task.sourceType!=='taobao'&&!task.marketplaceCandidates?.length){
        const command=bridge.snapshot().browserCommands.filter(row=>row.buyerTaskId===task.id&&row.kind==='taobao-image-search').at(-1);
        if(task.marketplaceSearch?.status==='failed'||command?.status==='failed'){
          const bytes=await workflow.image(task.id),next=await bridge.enqueueTaobaoSearch({buyerTaskId:task.id,imageData:imageData(bytes),sourceType:task.sourceType,sourceUrl:task.sourceUrl,queryName:task.sourceTitle||'自动买手套图'});
          await workflow.queueTaobaoSearch(task.id,next.id);await bridge.resumeTaobaoSearch();
        }
      }
      if(a.step==='mapping'){
        const modelRetryState={...(a.modelRetryState||{})};
        for(const key of ['mapping_category','mapping_fields','mapping_repair','mapping_colors'])modelRetryState[key]={...(modelRetryState[key]||{}),autoRetryCount:0,manualRetryRounds:(modelRetryState[key]?.manualRetryRounds||0)+1};
        return{checkpoints,modelRetryState,step:'mapping'};
      }
      return{checkpoints};
    },
    async onBrowserResult(command,result,error){
      const task=workflow.task(command.buyerTaskId);if(!task?.automation?.enabled)throw new Error('自动买手任务未启用');
      const revision=command.supplierRevision||0;if(revision!==(task.automation.supplierChangeRevision||0))throw new Error('供应商已更换，旧流程回执已过期');
      const saved=task.automation.checkpoints?.[command.slot];if(saved?.commandId&&saved.commandId!==command.id)throw new Error('买手页面采集回执已过期');
      if(command.kind==='buyer-supplier-search'&&saved?.requestId&&command.searchRequestId!==saved.requestId)throw new Error('平台补搜回执已过期');
      const gallery=command.slot===taobaoGallery.gallerySlot,colorRefresh=command.slot===taobaoGallery.colorRefreshSlot;
      if((gallery||colorRefresh)&&!taobaoGallery.galleryCommandMatches(task,command))throw new Error('淘宝补采与当前商品不一致，拒绝旧回执');
      let clean=null;
      if(result&&command.kind==='buyer-source'){
        clean=publicSource(result,gallery||colorRefresh?taobaoGallery.galleryLimit:60);const expected=sourceLink(command.detailUrl);if(clean.sourceType!==expected.sourceType)throw new Error('商品页面平台不一致');
        if(clean.sourceType==='taobao'&&new URL(clean.url).searchParams.get('id')!==new URL(command.detailUrl).searchParams.get('id'))throw new Error('商品页面ID与当前任务不一致');
        if(['wsy','zwd','qcc','e3hui'].includes(clean.sourceType)){const actual=new URL(clean.url),requested=new URL(command.detailUrl);if(actual.pathname.replace(/\/$/,'')!==requested.pathname.replace(/\/$/,''))throw new Error('供应商详情跳转到其他页面，未采集到原商品');for(const key of ['id','goodsId','goods_id','productId'])if(requested.searchParams.has(key)&&requested.searchParams.get(key)!==actual.searchParams.get(key))throw new Error('供应商商品ID不一致');}
      if(!gallery&&!colorRefresh&&command.slot!=='source'&&clean.address){
          if(bridge.updateBuyerCandidateAddress)await bridge.updateBuyerCandidateAddress(task.id,command.platform,command.detailUrl,clean.address);
          const patch={searchCandidates:(task.automation.searchCandidates||[]).map(item=>item.platform===command.platform&&item.detailUrl===command.detailUrl?{...item,address:clean.address}:item)};
          if(task.automation.supplier?.platform===command.platform&&task.automation.supplier?.detailUrl===command.detailUrl)patch.supplier={...task.automation.supplier,address:clean.address};
          await workflow.patchAutomation(task.id,patch,'',revision);
        }
      }else if(result){
        if(!Array.isArray(result.items)||result.items.length>500)throw new Error('供应商候选数量无效');
        const selected=supplierSearch.selectedPlatforms(command.platforms),returned=result.items.map(safeItem).filter(item=>selected.includes(item.platform));
        if(saved?.platforms&&JSON.stringify([...selected].sort())!==JSON.stringify([...saved.platforms].sort()))throw new Error('平台补搜回执范围与所选网站不一致');
        const items=returned.filter(item=>{const link=sourceLink(item.detailUrl);return link&&['wsy','zwd','qcc','e3hui'].includes(link.sourceType)&&link.sourceType===item.platform&&item.imageUrl;});
        const rawRecords=Array.isArray(result.records)?result.records:[];
        let platformSearches=safePlatformSearches(selected.map(platform=>{
          const row=rawRecords.find(row=>row?.key===platform);
          return {platform,selected:true,phase:row?.phase||'unknown',receivedCount:Array.isArray(row?.items)?row.items.length:returned.filter(item=>item.platform===platform).length,
            acceptedCount:items.filter(item=>item.platform===platform).length,reportedTotal:row?.total??null,message:row?.message||'',
            searchGroups:(Array.isArray(row?.diagnostics?.searchGroups)?row.diagnostics.searchGroups:[]).map(group=>({type:group.type,phase:group.phase,receivedCount:group.received,reportedTotal:group.total})),diagnostics:row?.diagnostics||null};
        }));
        let records=platformSearches.map(row=>({key:row.platform,phase:row.phase,message:row.message,total:row.reportedTotal,receivedCount:row.receivedCount,acceptedCount:row.acceptedCount,searchGroups:row.searchGroups,diagnostics:row.diagnostics}));
        const merged=command.searchRequestId?supplierSearch.mergeCandidates(task.automation.searchCandidates||[],items):items;
        if(command.searchRequestId){
          const retained=new Set(merged.map(supplierSearch.candidateKey));
          records=records.map(row=>{const omitted=new Set(items.filter(item=>item.platform===row.key&&!retained.has(supplierSearch.candidateKey(item))).map(supplierSearch.candidateKey)).size;return{...row,acceptedCount:merged.filter(item=>item.platform===row.key).length,...(omitted?{message:(row.message+'；本机候选已达500条上限，另有'+omitted+'条未追加').slice(0,240)}:{})};});
          const prior=task.automation.platformResults||[];
          records=supplierSearch.platforms.map(key=>records.find(row=>row.key===key)||prior.find(row=>row.key===key)||{key,phase:'unknown',total:null,receivedCount:0,acceptedCount:0});
          platformSearches=safePlatformSearches(records.map(row=>({...row,platform:row.key,selected:true,reportedTotal:row.total})));
        }else{
          // Missing records remain unknown; a successful zero-result search is complete.
          const indexed=new Map(records.map(row=>[row.key,row]));
          records=supplierSearch.platforms.map(key=>indexed.get(key)||{key,phase:'unknown',total:null,receivedCount:0,acceptedCount:0});
          platformSearches=safePlatformSearches(records.map(row=>({...row,platform:row.key,selected:selected.includes(row.key),reportedTotal:row.total})));
        }
        clean={items:merged,records,platformSearches,searchedPlatforms:selected};
      }
      if(colorRefresh){
        if(error){await checkpoint(task,command.slot,{commandId:command.id,error:String(error).slice(0,200)},revision);return;}
        if(!clean||command.kind!=='buyer-source'||clean.quality?.state!=='complete'||!clean.colorOptions?.some(row=>row.image))throw new Error('淘宝颜色图回执没有完整的SKU图片');
        await checkpoint(task,command.slot,{commandId:command.id,result:clean,error:''},revision);
        return;
      }
      await checkpoint(task,command.slot,{commandId:command.id,result:clean,error:String(error||'').slice(0,200)},revision);
    },
    async source(task){
      if(task.sourceType==='image')return{title:task.sourceTitle,images:[],url:'',salesText:''};
      const result=await browserStep(task,'source',{kind:'buyer-source',platform:task.sourceType,detailUrl:task.sourceUrl});if(result.waiting)return result;
      let primaryImageUrl=result.primaryImageUrl||'';
      if(!task.imageFile){let selected=null;for(const url of result.images.slice(0,5)){try{selected=await downloadCandidate(url,signal);primaryImageUrl=selected.evidence.sourceUrl;break;}catch{}}if(!selected)throw tagError('未取得足够清晰的来源商品图','原图细节不足');await workflow.attachImage(task.id,selected.buffer);}
      if(!task.sourceTitle)await workflow.patchTask(task.id,{sourceTitle:result.title});return{...result,primaryImageUrl};
    },
    async searchSuppliers(task){const search=task.automation.checkpoints?.search,platforms=candidatePolicy.enabledPlatforms(supplierSearch.selectedPlatforms(search?.platforms),policy());if(!platforms.length)return{items:task.automation.searchCandidates||[],records:supplierSearch.platforms.map(key=>({key,phase:'not_selected',message:'设置已隐藏该平台',total:null})),platformSearches:[]};return browserStep(task,'search',{kind:'buyer-supplier-search',platforms,searchRequestId:search?.requestId||'',searchMode:task.automation.searchMode==='detail'?'detail':'top',imageData:imageData(await workflow.image(task.id))});},
    async compareSuppliers(task){return compare(task,'supplier',task.automation.searchCandidates,'supplierComparison');},
    supplierDetails(task){const selected=task.automation.supplier;assertVisible(selected,task);if(!review.canCollectSelectedSupplier(task))review.assertSupplierCollection(selected);return browserStep(task,'supplier',{kind:'buyer-source',platform:selected.platform,detailUrl:selected.detailUrl});},
    async reviewSupplierDetails(task){
      const a=task.automation,details=a.supplierDetails,source=await workflow.image(task.id);
      const revision='supplier-structure-v2',sourceRecord=a.source||{};
      const signature=crypto.createHash('sha256').update(source).update(JSON.stringify([a.supplier?.detailUrl,details.title,details.images,details.imageGroups,sourceRecord.images,task.sourceTitle])).digest('hex');
      if(a.supplierDetailReview?.signature===signature&&a.supplierDetailReview?.revision===revision)return a.supplierDetailReview;
      const images=[imageData(source)],roles=['原商品主图'];
      const extra=(sourceRecord.images||[]).find(url=>url!==sourceRecord.primaryImageUrl&&url!==sourceRecord.images?.[0]);
      if(extra)try{images.push((await downloadCandidate(extra,signal)).dataUrl);roles.push('原商品补充图');}catch{}
      const detailUrls=details?.imageGroups?.details||[],mainUrls=details?.imageGroups?.main||details?.images||[];
      const urls=[...new Set([mainUrls[0],mainUrls[1],detailUrls[Math.floor(detailUrls.length/2)],...detailUrls,...(details?.images||[])].filter(Boolean))];
      for(const url of urls){if(images.length>=5)break;try{images.push((await downloadCandidate(url,signal)).dataUrl);roles.push('供应商详情图');}catch{}}
      if(roles.filter(role=>role==='供应商详情图').length<2)return{signature,revision,verdict:'uncertain',score:null,matches:[],differences:[],uncertainties:['供货商可用商品图不足2张，无法对照关键结构'],imageCount:images.length};
      const output=await invokeModelJson(task,'supplier_detail_review',{instruction:'复核供应商详情图是否与原商品为同款。按商品品类比较关键结构。裤装优先裤型、腰头、门襟、口袋、拼接和裤脚；针织或以面料表面组织为关键的款式须另外独立核对织纹。细密方格纹与清楚的纵向罗纹或坑条是实质差异，应判different，其他结构相似不能抵消。颜色、光线、背景、尺码表和图片文字不作为款式差异。普通梭织裤在可见的关键结构充分一致时，无微距织纹图本身不构成疑点；关键部位遮挡且其他图片仍无法核实时才记入uncertainties。不得推断纤维、针数或隐藏工艺。至少两处独立的关键细节吻合且没有实际差异或关键疑点才判likely_same。相似但证据不足判similar，无法比较判uncertain。只返回{verdict:"likely_same|similar|different|uncertain",score:number|null,matches:string[],differences:string[],uncertainties:string[]}，分数为0到100，每个数组最多6条。',data:{imageRoles:roles,sourceTitle:task.sourceTitle,supplierTitle:details.title},images});
      const judgment=require('../vision-protocol').parseResults(JSON.stringify({results:[{...output,id:'supplier_detail'}]}),[{id:'supplier_detail'}])[0];
      return{...judgment,signature,revision,imageCount:images.length,imageRoles:roles,checkedAt:new Date().toISOString()};
    },
    async facts(task){
      const details=task.automation.supplierDetails;
      const images=await evidenceImages(task,details);
      const output=await invokeModelJson(task,'supplier_facts',{instruction:'提取供应商事实，返回 {articleNo,supplierName,cost,colors:string[],sizes:string[],materials:[{name,rate:number|null}],sizeImageIndex:number|null,fork:0|1|null,variant,warehouse,categoryName,priceConflict:boolean,evidence:{articleNo,supplierName,cost,colors,sizes,materials}}。evidence每项须为供应商原文连续引文；只有图片可清晰读到时可用{quote,imageIndex}，imageIndex对应supplier.images索引。输入第一张是选品原图，随后供应商图的原索引顺序见availableSupplierImageIndices。cost只能取明确供货价；阶梯价须连同数量档原文保留，不能将最低限价当作供货成本，规格或采购数量不明时将priceConflict设为true。成分优先读取当前商品的面料/成分属性，填充物和里料分别保留原文，不能混为面料比例。只给出名称未给比例时保留名称，rate为null，不得推定100%。尺码图索引对应supplier.images。fork仅在有公版/专版证据时确定；未知用null。不要把店铺推荐商品当当前商品。',data:{supplier:details,inputArticleNo:task.articleNo,availableSupplierImageIndices:images.supplierIndices},images});
      Object.assign(output,mergeStructuredSupplierFacts(output,details));
      output.verifiedOcrFields=[];
      const ocr=Object.entries(output.evidence||{}).filter(([,value])=>value&&typeof value==='object');
      if(ocr.length){const verification=await invokeModelJson(task,'supplier_ocr',{instruction:'独立复核供应商图片的OCR事实。第一张是选品原图，随后是供应商图片。只返回{verifiedFields:string[]}。逐个核对字段值、quote及imageIndex，数值/比例/颜色尺码有任何不清楚或不一致就不得列入verifiedFields，不使用常识猜测。',data:{facts:output,evidence:ocr,availableSupplierImageIndices:images.supplierIndices},images});output.verifiedOcrFields=Array.isArray(verification.verifiedFields)?verification.verifiedFields.filter(key=>images.supplierIndices.includes(output.evidence?.[key]?.imageIndex)):[];}
      const result=validateSupplierFacts(output,{...details,address:details.address||task.automation.supplier?.address}),crop=task.automation.sizeCrop;
      if(task.automation.facts?.sizePicCropId&&require('./size-crop').validCrop(task,crop)){
        result.sizePic=crop.uploadedUrl||'local-size-crop:'+crop.id;result.sizePicCropId=crop.id;result.missing=result.missing.filter(value=>value!=='供应商尺码图');
      }
      return result;
    },
    async marketplace(task){
      if(task.sourceType==='taobao')return{url:task.sourceUrl,title:task.automation.source.title,salesText:task.automation.source.salesText,confirmedSame:true};
      if(!task.marketplaceCandidates?.length){
        const commands=bridge.snapshot().browserCommands;const latest=commands.filter(command=>command.buyerTaskId===task.id&&command.kind==='taobao-image-search').at(-1);
        if(latest?.status==='failed')throw tagError(latest.error||'淘宝搜款失败','淘宝登录或验证');
        const pending=commands.some(command=>command.buyerTaskId===task.id&&command.kind==='taobao-image-search'&&['queued','claimed'].includes(command.status));
        if(!pending){const bytes=await workflow.image(task.id);const command=await bridge.enqueueTaobaoSearch({buyerTaskId:task.id,imageData:imageData(bytes),sourceType:task.sourceType,sourceUrl:task.sourceUrl,queryName:task.sourceTitle||'自动买手套图'});await workflow.queueTaobaoSearch(task.id,command.id);}
        return{waiting:true};
      }
      const result=await compare(task,'taobao',sales.sort(task.marketplaceCandidates),'marketplaceComparison');if(result.waiting)return result;
      const jobId=task.automation.checkpoints?.marketplaceComparison?.jobId,live=jobId&&bridge.snapshot().jobs.find(job=>job.id===jobId&&job.buyerTaskId===task.id);
      const originalFor=item=>{
        const link=sourceLink(item.detailUrl);if(item.platform!=='taobao'||link?.sourceType!=='taobao')return null;
        return task.marketplaceCandidates.find(source=>sourceLink(source.detailUrl)?.sourceUrl===link.sourceUrl&&source.imageUrl===item.imageUrl);
      };
      const confirmed=live?(result.items||[]).filter(item=>review.decision(item)?.verdict==='likely_same'&&originalFor(item)):[];
      const selected=task.marketplaceCandidate?.confirmedSame&&task.marketplaceCandidate.jobId===jobId
        ?confirmed.find(item=>item.detailUrl===task.marketplaceCandidate.url):null;
      // A single valid v4 human review can be recovered without another model
      // request. Multiple confirmations require an explicit source choice.
      const choice=selected||(confirmed.length===1?confirmed[0]:null);
      if(choice){
        const source=originalFor(choice);
        await workflow.setMarketplaceLink(task.id,{url:choice.detailUrl,title:choice.title,salesText:source.salesText,confirmedSame:true,jobId,candidateIndex:live.items.findIndex(item=>item.detailUrl===choice.detailUrl&&item.imageUrl===choice.imageUrl)});
        return task.marketplaceCandidate;
      }
      return{requiresHuman:true,status:result.status,items:result.items};
    },
    async draftList(options){const data=await(await settings.erp()).listDrafts(options,signal);return{...data,list:data.list.map(normalizeDraftListItem).filter(Boolean)};},
    async draftDetail(id){const client=await settings.erp(),draft=await client.getDraft(id,signal);if(!draft||String(draft.id)!==String(id))throw new Error('互拓草稿不存在或无法读取');const results=await Promise.allSettled([client.draftAttributes(id,signal),client.draftPictures(id,signal)]);const failed=results.flatMap((result,index)=>result.status==='rejected'?[index===0?'动态属性与尺码':'商品图片']:[]);if(failed.length)throw new Error(`草稿基本资料已读取，但${failed.join('、')}未完整取得，请重新查看资料后再确认`);return normalizeDraftDetail({draft,attributes:results[0].value,pictures:results[1].value});},
    async deleteDraftEntry(id){const client=await settings.erp(),draft=await client.getDraft(id,signal);if(!draft||String(draft.id)!==String(id))throw new Error('互拓草稿不存在或无法读取');if(draft.draftState!=='DRAFT')throw new Error('只有 DRAFT 草稿可以删除，已转待审核的记录不能从这里删除');await client.deleteDraft(id,signal);return{draftId:String(id),deleted:true};},
    async convertDraftEntry(id,expectedRevision){const client=await settings.erp(),draft=await client.getDraft(id,signal);if(!draft||String(draft.id)!==String(id))throw new Error('互拓草稿不存在或无法读取');if(draft.draftState==='CONVERTED'&&draft.convertedProductId){const product=await client.productDetail(String(draft.convertedProductId),signal);if(!product?.productNo)throw new Error('草稿已转换，但产品编码回读失败');return{draftId:String(id),productId:String(draft.convertedProductId),productNo:product.productNo,productState:product.productState};}if(draft.draftState!=='DRAFT')throw new Error('草稿状态不是可转换的 DRAFT，请刷新详情确认，避免重复建品');const revision=Number(draft.draftVersion??draft.revision);if(!Number.isInteger(revision)||revision<1)throw new Error('草稿缺少有效版本号，无法安全转换');if(!Number.isInteger(expectedRevision)||expectedRevision!==revision)throw new Error('草稿资料版本已变化，请重新查看资料后再确认转换');let productId=String(draft.convertedProductId||'');if(!productId)productId=String(await client.convertDraft(id,revision,signal));if(!/^\d+$/.test(productId))throw new Error('草稿转换回执缺少有效产品编号');const product=await client.productDetail(productId,signal);if(!product?.productNo||![0,1].includes(product.productState))throw new Error('草稿已转换但产品池回读未通过，请刷新确认');return{draftId:String(id),productId,productNo:product.productNo,productState:product.productState};},
    collect:task=>collectionStep(task,false),
    pollCollection:task=>collectionStep(task,true),
    ...(typeof bridge.enqueueBuyerBrowser==='function'?{
      async collectTaobaoGallery(task){
        const detailUrl=task.automation.marketplace?.url;
        if(!taobaoGallery.galleryCommandMatches(task,{detailUrl,platform:'taobao'}))throw new Error('请确认原淘宝套图链接后再补采');
        const page=await browserStep(task,taobaoGallery.gallerySlot,{kind:'buyer-source',platform:'taobao',detailUrl});
        if(page.waiting)return page;
        const gallery=await taobaoGallery.downloadGallery(workflow,task,page,{signal});
        gallery.supplyBinding={signature:supplierChange.bindingSignature(task)};
        return gallery;
      }
    }:{}),
    async map(task,{direct=false}={}){
      let client,catalog;
      try { client=await settings.erp();catalog=await settings.catalogs(signal); }
      catch { signal?.throwIfAborted();return {missing:['请检查互拓连接后刷新类别和字典'],payload:null}; }
      const categories=enabledMappingCategories(catalog);
      if(!categories.length){
        const mappingModelResults={...(task.automation.mappingModelResults||{}),category:null,categoryName:'',categoryResolved:false,categoryError:'互拓没有返回有效商品类别'};
        await workflow.patchAutomation(task.id,{mappingModelResults});
        return{missing:['互拓没有返回有效商品类别，请检查账号权限或连接后重试'],payload:null};
      }
      const categoryChoice=exceptions.currentCategoryChoice(task);
      const chosenCategory=taskMappingCategory(task,categories);
      if(categoryChoice&&!chosenCategory)return{missing:['原选互拓类别已不可用，请重新选择互拓商品类别'],payload:null};
      if(task.automation.facts?.sizePicCropId){
        if(!sizeCropStore)throw Error('尺码裁切服务不可用，未提交原始长图');
        await sizeCropStore.ensureUploaded(task,client,signal);
      }
      const {facts:savedFacts,supplierDetails,supplier:selectedSupplier}=task.automation;
      const facts={...savedFacts,warehouse:supplierWarehouse(savedFacts?.warehouse,supplierDetails?.address||selectedSupplier?.address)};
      const mappingConfig=mappingModelConfig();
      let images;
      const getImages=async()=>images??=await evidenceImages(task,supplierDetails,{allowMissingSource:true});
      const marketplaceOptions=marketplaceColors(task.automation.collection);
      const readControls=async category=>{
        try{return await client.controls(category.categoryName,signal);}
        catch{signal?.throwIfAborted();return null;}
      };
      const supplierPending=async (category,missing,evidence={})=>{
        if(category&&catalog.dictionaries.length){
          const controls=await readControls(category);
          if(hasMappingControls(controls)){
            const colorAlignment=planColors(facts.colors,marketplaceOptions);
            const {diagnostic}=await fillMappingFields(task,{catalog,controls,category,colorAlignment,facts,supplierDetails,getImages});
            if(diagnostic)evidence.modelDiagnostic=diagnostic;
          }
        }
        return {missing,payload:null,evidence};
      };
      const terms=supplierSearchTerms(task),lookups=[];
      let directory=[],directoryReady=false;
      try{directory=typeof settings.supplierDirectory==='function'?await settings.supplierDirectory(signal):typeof client.supplierDirectory==='function'?supplierRows(await client.supplierDirectory(signal)):[];directoryReady=directory.length>0;}catch(error){if(signal?.aborted)throw error;lookups.push({kind:'directory',ok:false});}
      const searchRows=[];
      // A complete cached directory already includes all candidates. Use
      // keyword requests only as a fallback, then validate the selected entry.
      if(!directoryReady)for(const term of terms){try{const rows=supplierRows(await client.suppliers(term,signal));searchRows.push(...rows);lookups.push({kind:'name',term,ok:true,count:rows.length});}catch(error){if(signal?.aborted)throw error;lookups.push({kind:'name',term,ok:false});}}
      let all=supplierRows([...directory,...searchRows]);const manual=task.automation.manualSupplierMapping;
      if(manual&&manual.sourceSignature!==supplierMappingSignature(task))return supplierPending(chosenCategory,['商品供应商资料已变化，请重新人工选择互拓供应商']);
      let manualRow=manual&&all.find(row=>row.candidateId===manual.candidateId);
      if(manual&&!manualRow){
        try { manualRow=supplierRows(await client.suppliers(manual.supplierName,signal)).find(row=>row.candidateId===manual.candidateId); }
        catch { signal?.throwIfAborted();return supplierPending(chosenCategory,['暂未取得互拓供应商档案，请刷新供应商目录']); }
        if(manualRow)all=supplierRows([...all,manualRow]);
      }
      if(manual&&!manualRow)return supplierPending(chosenCategory,['人工选择的供应商已不在当前互拓目录，请刷新后重新选择']);
      let candidates=rankSuppliers(all,task);
      if(manualRow)candidates=[manualRow,...candidates.filter(row=>row.candidateId!==manualRow.candidateId)].slice(0,80);
      const candidateState={catalogCount:all.length,completeDirectory:directoryReady,candidates,lookups,at:new Date().toISOString()};
      await workflow.patchAutomation(task.id,{mappingCandidates:candidateState});
      if(!candidates.length)return supplierPending(chosenCategory,['互拓未返回可用供应商档案，请检查供应商是否已审核启用'],{supplierCandidates:candidateState});
      let preliminary=task.automation.mappingModelResults?.category||{};
      if(!chosenCategory||(!manualRow&&!resolveSupplier(preliminary,candidates,task).supplier)){
        try{
          preliminary=await invokeModelJson(task,'mapping_category',{
            instruction:'从给定互拓目录匹配类别和供应商，返回{productTypeName:string,supplierCandidateId:string,supplierEvidence:string}。类别按服装可见结构与有无填充物判断。供应商依据须为本商品的实际店铺名称或档口原文，同一市场或服装同款不足以确认商家。原样返回真实候选编号，缺证据时留空。fixedErpSupplier或fixedCategory由买手选定时沿用。',
            data:{categories:(chosenCategory?[chosenCategory]:categories).map(({categoryName,categoryAb})=>({categoryName,categoryAb})),
              supplierCandidates:candidates,...(manualRow?{fixedErpSupplier:manualRow}:{}),...(chosenCategory?{fixedCategory:chosenCategory.categoryName}:{}),
              supplierCatalogCount:all.length,supplier:supplierDetails,facts,origin:{supplierName:task.automation.supplierChangeRevision?'':task.origin?.supplierName||'',externalCode:task.origin?.externalCode||''}},
            images:await getImages()
          },mappingConfig);
        }catch(error){
          signal?.throwIfAborted();
          const retainedCategory=chosenCategory||taskMappingCategory(task,categories);
          const missing=[...(!retainedCategory?['请选择互拓商品类别']:[]),...(!manualRow?['请核对并选择互拓供应商档案']:[])];
          return supplierPending(retainedCategory,missing.length?missing:['请核对互拓资料'],{modelDiagnostic:error.message});
        }
      }
      const manualCorrection=exceptions.currentCorrection(task);
      const category=chosenCategory||resolveMappingCategory(categories,manualCorrection?.categoryName||preliminary.productTypeName);
      const mappingModelResults={...(task.automation.mappingModelResults||{}),category:preliminary,categoryResolved:!!category,categoryName:category?.categoryName||'',at:new Date().toISOString()};
      await workflow.patchAutomation(task.id,{mappingModelResults});
      if(!category)return{missing:['请选择互拓商品类别'],payload:null,evidence:{supplierCandidates:candidateState,modelSelection:preliminary}};
      const selected=manualRow?{supplier:manualRow,method:'manual',evidence:manual.evidence}:resolveSupplier(preliminary,candidates,task);
      if(!selected.supplier)return supplierPending(category,[selected.reason],{supplierCandidates:candidateState,modelSelection:preliminary});
      // The complete directory also contains historical names. Confirm the
      // selected identity through the ERP's enabled/approved sample list.
      let enabled;
      try { enabled=supplierRows(await client.suppliers(selected.supplier.supplierName,signal)).find(row=>row.supplierName===selected.supplier.supplierName&&row.supplierAb===selected.supplier.supplierAb); }
      catch { signal?.throwIfAborted();return supplierPending(category,['暂未核实互拓供应商档案，请刷新后继续']); }
      if(!enabled)return supplierPending(category,['已找到对应互拓供应商，但档案未在已审核启用列表中，请在互拓确认状态'],{supplierCandidates:candidateState,selection:selected});
      const supplier={...selected.supplier,...enabled,storeHouse:selected.supplier.storeHouse||enabled.storeHouse};
      await workflow.patchAutomation(task.id,{supplierMapping:{...supplier,method:selected.method,evidence:selected.evidence,...(manualRow?{selectedBy:manual.selectedBy,sourceSignature:manual.sourceSignature}:{}),...(selected.modelReason?{modelReason:selected.modelReason}:{}),sourceSupplierName:facts.supplierName,at:new Date().toISOString()}});
      await memory?.sync();
      const controls=await readControls(category);
      if(!hasMappingControls(controls))return{missing:['暂未取得此类别的属性，请刷新互拓选项'],payload:null};
      const form=makeMappingForm(task,catalog,controls,category);
      const colorIssues=[];
      let correction=manualCorrection;
      if(correction?.colorPairs?.length){
        try { exceptions.validateInput(task,form,{signature:form.signature,colorPairs:correction.colorPairs,colorsConfirmed:true},correction.actor); }
        catch(error){ colorIssues.push(error.message);correction=null; }
      }
      const colorReview=exceptions.hasManualColors(correction)?{plan:planColors(facts.colors,marketplaceOptions)}
        :await prepareColors(task,{retry:task.automation.colorAlignmentReview?.state==='error'});
      if(colorReview.state==='error')colorIssues.push('请对照供应商与淘宝色图，确认颜色对应');
      const colorAlignment=exceptions.applyColors(colorReview.plan,correction,form.colors);
      const submittedColorNames=[...new Set(intersectSpecs({supplierColors:facts.colors,marketplaceColors:marketplaceOptions,colorAlignment}).colors.map(row=>row.outputName))];
      const colors=[];
      try{
        for(const name of submittedColorNames){
          const found=await client.colors(name,signal);
          if(Array.isArray(found))colors.push(...found);
          if(!colors.some(row=>colorKey(row.colorName)===colorKey(name))&&/色$/.test(name)){
            const aliases=await client.colors(name.slice(0,-1),signal);
            if(Array.isArray(aliases))colors.push(...aliases);
          }
        }
      }catch{signal?.throwIfAborted();colorIssues.push('暂未取得互拓色号，请刷新互拓选项后继续');}
      const {validateDraftPayload,validateProductPayload}=await import('./erp/contract.mjs');
      const collection=task.automation.collection;
      const verifiedSizes=require('./size-order').verifiedSizesForPairs(correction,colorAlignment.matches);
      const assess=mapping=>{
        const result=buildPayload({mapping,facts,source:task.automation.source,marketplace:task.automation.marketplace,
          collection:{...collection,colors:marketplaceOptions,sizes:verifiedSizes?.length?verifiedSizes:collection.sizes},catalog,controls,settings:settings.value,supplier,colors,
          supplierImages:supplierDetails?.images,colorAlignment,manualWarehouse:manualCorrection?.fields?.storeHouse,materialChoices:mapping});
        if(direct&&collection.origin==='taobao_browser')Object.assign(result.payload,{complete_state:0,stockCount:0});
        const payloadIssues=(direct?validateProductPayload:validateDraftPayload)(result.payload);
        const staleInputs=task.automation.manualMappingCorrections&&!manualCorrection?['供货资料或图片已变化，请重新核对人工待补项']:[];
        return {...result,...(staleInputs.length?{payload:null}:{}),mapping,missing:[...new Set([...staleInputs,...colorIssues,...result.missing,...payloadIssues])],
          evidence:{...result.evidence,liningDefaults:mapping.liningDefaults,
            ...(verifiedSizes?.length?{marketplaceSizeReview:{url:task.automation.marketplace.url,sizes:verifiedSizes,actor:manualCorrection.actor}}:{}),
            ...(form.memoryFields?{memoryFields:form.memoryFields}:{})}};
      };
      const {result,autoFilled,diagnostic}=await fillMappingFields(task,{catalog,controls,category,supplier,colorAlignment,facts,supplierDetails,getImages,assess});
      let payload=result.payload;
      if(direct&&collection.origin==='taobao_browser'&&!result.missing.length){
        await workflow.patchAutomation(task.id,{waitingReason:'正在上传从淘宝下载的商品图片',inFlight:{kind:'erp-images'}},'正在上传从淘宝下载的商品图片');
        payload=await taobaoGallery.uploadGallery(workflow,task,payload,client,signal);
      }
      return {...result,payload,evidence:{...result.evidence,erpSupplier:supplier,supplierSelection:{method:selected.method,evidence:selected.evidence},
        candidateCount:all.length,autoFilled,...(diagnostic||colorReview.error?{modelDiagnostic:diagnostic||colorReview.error}:{})}};
    },
    async prepare(payload){const {prepareDraftAttempt}=await import('./erp/contract.mjs');return prepareDraftAttempt(payload);},
    async prepareProduct(payload){const {prepareProductAttempt}=await import('./erp/contract.mjs');return prepareProductAttempt(payload);},
    async submitProduct(task){return(await settings.erp()).submitProduct(task.automation.productAttempt,{signal,priorSubmission:task.automation.productSubmission,checkpoint:productSubmission=>workflow.patchAutomation(task.id,{productSubmission})});},
    async verifyProduct(task){return(await settings.erp()).verifyProduct(task.automation.productAttempt,{signal});},
    async submit(task){return(await settings.erp()).submitDraft(task.automation.draftAttempt,{signal});},
    async verify(task){const draft=await(await settings.erp()).getDraft(task.automation.draftId,signal);if(!draft||String(draft.id)!==String(task.automation.draftId))throw new Error('互拓草稿回读未确认同一记录');return draft;},
    target:()=>settings.value.target,
    async convert(task){const client=await settings.erp(),a=task.automation;let id=a.result?.productId;const draft=await client.getDraft(a.draftId,signal);if(draft?.convertedProductId)id=String(draft.convertedProductId);if(!id)id=String(await client.convertDraft(a.draftId,a.draftVersion,signal));const product=await client.productDetail(id,signal);if(!product||!product.productNo||![0,1].includes(product.productState))throw tagError('转换后未取得有效产品编码和状态','互拓回执未知');return{productId:id,productNo:product.productNo,productState:product.productState};},
    async onTaskUpdated(task){return onTaskUpdated(task);}
  };
}
module.exports={createBuyerProviders,publicSource,selectSupplierImageIndices};
