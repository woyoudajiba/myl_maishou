const crypto=require('node:crypto');
const {sourceLink}=require('./buyer-links');
const review=require('../review');
const candidatePolicy=require('../candidate-policy');

const imageCache=new Map();
const platformNames={wsy:'网商园',zwd:'17网',qcc:'青创网',e3hui:'衣衫汇'};
const imageLimit=60;
let activeDownloads=0,downloadQueue=[];
const gallerySlot=(index,url)=>`gallery:${index}:${crypto.createHash('sha256').update(url).digest('hex').slice(0,10)}`;

async function limited(action){
  if(activeDownloads>=4)await new Promise(resolve=>downloadQueue.push(resolve));
  activeDownloads++;
  try{return await action();}finally{activeDownloads--;downloadQueue.shift()?.();}
}
async function thumbnails(urls,downloadImagePreview){
  const unique=[...new Set((Array.isArray(urls)?urls:[]).filter(url=>typeof url==='string'))].slice(0,imageLimit);
  const images=await Promise.all(unique.map(async (url,imageIndex)=>{
    if(imageCache.has(url))return{...imageCache.get(url),imageIndex};
    try{
      const preview=await limited(()=>downloadImagePreview(url));
      const item={image:preview.dataUrl,width:preview.width,height:preview.height};imageCache.set(url,item);
      if(imageCache.size>512)imageCache.delete(imageCache.keys().next().value);
      return{...item,imageIndex};
    }catch{return null;}
  }));
  return{images:images.filter(Boolean),total:unique.length,failed:images.filter(image=>!image).length};
}
function supplierCandidateEvidence(task,index,bridge){
  const a=task?.automation||{},candidate=a.searchCandidates?.[index];if(!candidate)return null;
  const jobId=a.checkpoints?.supplierComparison?.jobId||a.comparisonJobId;
  const job=jobId&&bridge?.snapshot?.().jobs?.find(row=>row.id===jobId&&row.buyerTaskId===task.id);
  const rows=job?.items||a.supplierComparison?.items||a.checkpoints?.supplierComparison?.result?.items||[];
  const compared=rows.find(row=>row.platform===candidate.platform&&row.detailUrl===candidate.detailUrl);
  const result={...candidate,...(compared||{})};
  if(a.supplierDetailReview&&a.supplier?.platform===candidate.platform&&a.supplier?.detailUrl===candidate.detailUrl)result.visualComparison=a.supplierDetailReview;
  return result;
}
function candidateGallery(task,index,candidate,bridge){
  const slot=gallerySlot(index,candidate.detailUrl),saved=task.automation.checkpoints?.[slot],command=saved?.commandId&&bridge?.snapshot().browserCommands.find(row=>row.id===saved.commandId);
  const selected=sourceLink(task.automation.supplierDetails?.url||'');
  if(selected&&selected.sourceUrl===sourceLink(candidate.detailUrl)?.sourceUrl&&task.automation.supplierDetails?.images?.length)return{slot,state:'ready',images:task.automation.supplierDetails.images,total:task.automation.supplierDetails.images.length};
  if(saved?.result&&Array.isArray(saved.result.images))return{slot,state:'ready',images:saved.result.images,total:saved.result.images.length};
  if(!review.canCollectSupplierDetails(supplierCandidateEvidence(task,index,bridge)))return{slot,state:'blocked',error:'模型匹配分未达到92分，不采集详情；可查看主图或已有缓存',images:[],total:0};
  if(command&&['queued','claimed'].includes(command.status))return{slot,state:'waiting',images:[],total:0};
  if(command?.status==='failed')return{slot,state:'failed',error:command.error||'商品图集读取失败',images:[],total:0};
  if(saved?.error)return{slot,state:'failed',error:saved.error,images:[],total:0};
  return{slot,state:'idle',images:[],total:0};
}
async function queueBuyerCandidateGallery({workflow,bridge,task,index,retry=false}){
  if(!task?.automation||!Number.isInteger(index)||index<0||index>=task.automation.searchCandidates?.length)throw new Error('候选商品图集请求无效');
  const candidate=task.automation.searchCandidates[index],link=sourceLink(candidate.detailUrl);
  if(!link||link.sourceType!==candidate.platform||!['wsy','zwd','qcc','e3hui'].includes(candidate.platform))throw new Error('候选商品链接无效');
  const state=candidateGallery(task,index,candidate,bridge);
  if(state.state==='ready')return{state:'ready',total:state.total};
  review.assertSupplierCollection(supplierCandidateEvidence(task,index,bridge));
  if((task.automation.rejectedSupplierCandidates||[]).some(row=>row.platform===candidate.platform&&row.detailUrl===candidate.detailUrl))throw new Error('已排除候选，不再采集详情');
  if(state.state==='waiting')return{state:'waiting'};
  if(state.state==='failed'&&!retry)return{state:'failed',error:state.error};
  await workflow.patchAutomation(task.id,{checkpoints:{...(task.automation.checkpoints||{}),[state.slot]:{detailUrl:link.sourceUrl,status:'waiting'}}},'正在从供应商商品链接读取商品图片');
  let command;
  try{command=await bridge.enqueueBuyerBrowser({kind:'buyer-source',buyerTaskId:task.id,slot:state.slot,platform:candidate.platform,detailUrl:link.sourceUrl,supplierRevision:task.automation.supplierChangeRevision||0});}
  catch(error){
    const current=workflow.task(task.id),checkpoints={...(current.automation.checkpoints||{}),[state.slot]:{...(current.automation.checkpoints?.[state.slot]||{}),detailUrl:link.sourceUrl,error:String(error.message||'图集请求失败').slice(0,180)}};
    await workflow.patchAutomation(task.id,{checkpoints});throw error;
  }
  const current=workflow.task(task.id),checkpoints={...(current.automation.checkpoints||{}),[state.slot]:{...(current.automation.checkpoints?.[state.slot]||{}),detailUrl:link.sourceUrl,commandId:command.id,status:'waiting'}};
  await workflow.patchAutomation(task.id,{checkpoints});
  return{state:'waiting',commandId:command.id};
}

async function buyerTaskComparisonPreview({workflow,bridge,task,indexes,downloadCandidate,downloadImagePreview,kind='supplier',galleryIndexes,galleryLimit=60,candidateFilters=candidatePolicy.unrestricted()}){
  const marketplace=kind==='taobao',rows=marketplace?task?.marketplaceCandidates:task?.automation?.searchCandidates;
  if(!task?.automation||!Array.isArray(indexes)||indexes.length>4||indexes.some(index=>!Number.isInteger(index)||index<0||index>=(rows?.length||0)))throw new Error('供应商图片对照请求无效');
  if(galleryIndexes!==undefined&&(!Array.isArray(galleryIndexes)||galleryIndexes.length>4||galleryIndexes.some(index=>!indexes.includes(index))))throw new Error('候选详情图索引无效');
  const limit=Math.max(0,Math.min(60,Number.isInteger(galleryLimit)?galleryLimit:6));
  const source=imageData(await workflow.image(task.id));
  const sourceRecord=task.automation.source||task.automation.checkpoints?.source?.result||{};
  const primaryUrl=sourceRecord.primaryImageUrl||sourceRecord.images?.[0]||'';
  const sourceUrls=[...new Set([...(marketplace?task.automation.supplierDetails?.images||[]:[]),...(sourceRecord.images||[])])].filter(url=>url!==primaryUrl);
  const sourceThumbs=await thumbnails(sourceUrls,downloadImagePreview);
  const sourceGallery=[{image:source,width:null,height:null,imageIndex:0},...sourceThumbs.images.map(image=>({...image,imageIndex:image.imageIndex+1}))];
  const jobId=task.automation.checkpoints?.[marketplace?'marketplaceComparison':'supplierComparison']?.jobId||'';
  const job=bridge?.snapshot().jobs.find(row=>row.id===jobId&&row.buyerTaskId===task.id)||null;
  const comparisons=job?.items||task.automation.checkpoints?.[marketplace?'marketplaceComparison':'supplierComparison']?.result?.items||[];
  const candidates=await Promise.all(indexes.map(async index=>{
    const candidate=rows[index];const blocked=candidatePolicy.reason(candidate,candidateFilters,task.automation?.hangzhouChoices||{});if(blocked)return{index,image:'',error:blocked,galleryImages:[],galleryState:'blocked'};
    const link=sourceLink(candidate?.detailUrl);
    if(!link||link.sourceType!==(marketplace?'taobao':candidate.platform)||!(marketplace?['taobao']:['wsy','zwd','qcc','e3hui']).includes(marketplace?'taobao':candidate.platform))return{index,image:'',error:'供应商链接无效，未加载图片'};
    const compared=comparisons.find(item=>item.detailUrl===candidate.detailUrl&&item.platform===(marketplace?'taobao':candidate.platform))||null;
    try{
      let image='';
      if(job&&compared){const compareIndex=job.items.indexOf(compared);if(compareIndex>=0)try{image=await bridge.candidateImage(job.id,compareIndex);}catch{}}
      let metadata=null;
      if(!image){const downloaded=await downloadCandidate(candidate.imageUrl);image=downloaded.dataUrl;metadata={width:downloaded.evidence.width,height:downloaded.evidence.height};}
      const gallery=candidateGallery(task,index,candidate,bridge),expanded=galleryIndexes===undefined||galleryIndexes.includes(index),galleryThumbs=gallery.state==='ready'&&expanded?await thumbnails(gallery.images.slice(0,limit),downloadImagePreview):{images:[],total:gallery.total,failed:0};
      return{index,image,imageWidth:metadata?.width||compared?.imageEvidence?.width||null,imageHeight:metadata?.height||compared?.imageEvidence?.height||null,title:candidate.title||'',shopName:candidate.shopName||'',platform:candidate.platform,price:candidate.price??null,detailUrl:link.sourceUrl,comparison:compared?{verdict:compared.visualComparison?.verdict||'',score:compared.visualComparison?.score??null,matches:compared.visualComparison?.matches||[],differences:compared.visualComparison?.differences||[],uncertainties:compared.visualComparison?.uncertainties||[],status:compared.imageSimilarityStatus||''}:null,galleryState:gallery.state,galleryError:gallery.error||'',galleryImages:galleryThumbs.images,galleryCount:gallery.total,galleryFailed:galleryThumbs.failed};
    }catch(error){return{index,image:'',error:String(error.message||'图片读取失败').slice(0,180),galleryState:'idle',galleryImages:[],comparison:compared?{verdict:compared.visualComparison?.verdict||'',score:compared.visualComparison?.score??null,matches:compared.visualComparison?.matches||[],differences:compared.visualComparison?.differences||[],uncertainties:compared.visualComparison?.uncertainties||[],status:compared.imageSimilarityStatus||''}:null};}
  }));
  return{sourceImage:source,sourceGallery,sourceGalleryCount:sourceUrls.length+1,sourceGalleryFailed:sourceThumbs.failed,candidates};
}

function imageData(buffer){return`data:image/jpeg;base64,${buffer.toString('base64')}`;}
async function supplierImagePreviews({task,indexes,downloadImagePreview,full=false,downloadFull}){
  const images=task?.automation?.supplierDetails?.images;
  if(!Array.isArray(images)||!Array.isArray(indexes)||indexes.length>12||indexes.some(index=>!Number.isInteger(index)||index<0||index>=images.length))throw new Error('供应商图片选择请求无效');
  if(full&&(indexes.length!==1||!downloadFull))throw new Error('一次仅能放大一张供应商图片');
  return Promise.all(indexes.map(async index=>{const url=images[index];try{if(full){const preview=await limited(()=>downloadFull(url));return{index,image:preview.dataUrl,width:preview.evidence?.width,height:preview.evidence?.height};}let item=imageCache.get(url);if(!item){const preview=await limited(()=>downloadImagePreview(url));item={image:preview.dataUrl,width:preview.width,height:preview.height};imageCache.set(url,item);if(imageCache.size>512)imageCache.delete(imageCache.keys().next().value);}return{index,...item};}catch{return{index,error:'图片暂时无法加载，请重试或打开供应商页面核对'};}}));
}
async function fullComparisonImage({workflow,bridge,task,index,side,imageIndex,downloadCandidate,kind='supplier',candidateFilters=candidatePolicy.unrestricted()}){
  if(!['source','candidate'].includes(side)||!Number.isInteger(imageIndex)||imageIndex<0||imageIndex>=imageLimit)throw new Error('图片索引无效');
  if(side==='source'){
    if(imageIndex===0)return{image:imageData(await workflow.image(task.id))};
    const record=task.automation.source||task.automation.checkpoints?.source?.result||{},primary=record.primaryImageUrl||record.images?.[0]||'';
    const urls=[...new Set([...(kind==='taobao'?task.automation.supplierDetails?.images||[]:[]),...(record.images||[])])].filter(url=>url!==primary),url=urls[imageIndex-1];if(!url)throw new Error('来源图片已变化');
    const image=await downloadCandidate(url);return{image:image.dataUrl};
  }
  const candidate=task.automation.searchCandidates?.[index];if(!candidate)throw new Error('供应商候选不存在');
  const blocked=candidatePolicy.reason(candidate,candidateFilters,task.automation?.hangzhouChoices||{});if(blocked)throw new Error(blocked);
  const gallery=candidateGallery(task,index,candidate,bridge),url=[...new Set(gallery.images)][imageIndex];if(!url)throw new Error('请先读取候选详情图片');
  const image=await downloadCandidate(url);return{image:image.dataUrl};
}
module.exports={supplierImagePreviews,buyerTaskComparisonPreview,queueBuyerCandidateGallery,candidateGallery,supplierCandidateEvidence,gallerySlot,platformNames,fullComparisonImage};
