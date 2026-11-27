const crypto=require('node:crypto');
const steps=new Set(['supplier_details','supplier_facts','marketplace','duplicate_check','collection','collection_wait','mapping']);
const submissionExists=(a,{allowRejectedHistory=false}={})=>!!(a.productAttempt||a.productSubmission||a.draftAttempt||a.draftId||a.result?.productId||a.result?.productNo||
  a.productSubmissionHistory?.some(row=>!allowRejectedHistory||row.submission?.state!=='rejected'||row.submission?.code!==400));
const token=task=>crypto.createHash('sha256').update(JSON.stringify([task.id,task.sourceUrl,task.articleNo,task.automation?.step,task.automation?.supplierChangeRevision||0,task.automation?.supplier?.platform,task.automation?.supplier?.detailUrl,task.automation?.collectionExternalId])).digest('hex');
function resetSupplier(task,{id,actor,at}){
  const a=task.automation,recollected=[...(a.supplierRecollectionHistory||[])].reverse().find(row=>row.supplierDetails?.url===a.supplier?.detailUrl),history={id,at,actor,fromStep:a.step,articleNo:task.articleNo||'',supplier:a.supplier||null,supplierSelection:a.supplierSelection||null,supplierDetails:a.supplierDetails||recollected?.supplierDetails||null,supplierDetailReview:a.supplierDetailReview||null,facts:a.facts||recollected?.facts||null,marketplace:a.marketplace||task.marketplaceCandidate||null,collection:a.collection||null,collectionExternalId:a.collectionExternalId||'',collectionPolling:a.collectionPolling||null,mapped:a.mapped||null,supplierMapping:a.supplierMapping||null,manualSupplierMapping:a.manualSupplierMapping||null,marketplaceComparison:a.checkpoints?.marketplaceComparison||null};
  const keep=['searchMode','source','searchCandidates','searchCandidateCount','platformResults','supplierComparison','comparisonJobId','supplierCandidates','rejectedSupplierCandidates','supplierReviewSummary','supplierReviewVersion','hangzhouChoices'];
  const automation=Object.fromEntries(keep.filter(key=>Object.hasOwn(a,key)).map(key=>[key,structuredClone(a[key])]));
  const checkpoints=Object.fromEntries(Object.entries(a.checkpoints||{}).filter(([key])=>['source','search','supplierComparison'].includes(key)||key.startsWith('gallery:')));
  // Keep already fetched galleries. Pending requests belong to the old run.
  for(const [key,value]of Object.entries(checkpoints))if(key.startsWith('gallery:')&&!Array.isArray(value?.result?.images))delete checkpoints[key];
  const previous=a.supplierChangeTableReset?.previousArticleNo||task.articleNo||'';
  Object.assign(automation,{checkpoints,enabled:true,state:'attention',step:'supplier_compare',error:'已返回供应商候选，请重新选择供货商；原看图结论保留',waitingReason:'',tags:['待重新选择供应商'],inFlight:null,manualReviewNeeded:true,supplierChangePendingSelection:true,supplierChangeRevision:(a.supplierChangeRevision||0)+1,supplierChangeHistory:[...updatedHistory(task),structuredClone(history)],...(task.onlineTableRowId&&previous?{supplierChangeTableReset:{id,previousArticleNo:previous}}:{})});
  return{automation,articleNo:'',supplierName:'',supplierCandidate:null,marketplaceCandidate:null,marketplaceCandidates:[],marketplaceQueryId:'',marketplaceSearch:{status:'idle',commandId:'supplier-change-'+id,error:''},status:'ready_for_supplier_review'};
}
function updatedHistory(task){
 const a=task.automation,rows=a?.supplierChangeHistory;if(!rows?.length||!a.supplier)return rows||[];const last=rows.at(-1);
 if(last.toSupplier?.detailUrl&&last.toSupplier.detailUrl!==a.supplier.detailUrl)return rows;
 return rows.map((row,index)=>index===rows.length-1?{...row,toSupplier:{platform:a.supplier.platform,detailUrl:a.supplier.detailUrl,name:a.facts?.supplierName||a.supplierDetails?.shopName||a.supplier.shopName||'',articleNo:a.facts?.articleNo||a.supplierDetails?.sku||a.supplier.goodsId||task.articleNo||'',cost:a.facts?.cost??a.supplierDetails?.price??null},selectedAt:row.selectedAt||a.supplierSelection?.confirmedAt||new Date().toISOString()}:row);
}
function historyView(task){
 const rows=updatedHistory(task);return rows.map((row,index)=>{const known=(task.automation?.searchCandidates||[]).find(candidate=>candidate.detailUrl===row.supplier?.detailUrl),next=rows[index+1];return{...row,fromName:row.facts?.supplierName||row.supplierDetails?.shopName||row.supplier?.shopName||known?.shopName||'历史未记录',fromArticle:row.facts?.articleNo||row.supplierDetails?.sku||row.articleNo||row.supplier?.goodsId||'',toSupplier:row.toSupplier||(next?{name:next.facts?.supplierName||next.supplierDetails?.shopName||next.supplier?.shopName||'历史未记录',articleNo:next.facts?.articleNo||next.articleNo||'',detailUrl:next.supplier?.detailUrl}:null)};});
}
const bindingSignature=task=>crypto.createHash('sha256').update(JSON.stringify([task.automation?.supplierChangeRevision||0,task.automation?.supplier?.platform,task.automation?.supplier?.detailUrl,task.automation?.facts?.supplierName,task.automation?.facts?.articleNo])).digest('hex');
function historicalCollection(task){
  const a=task.automation||{};if(!a.supplierChangeRevision)return null;
  return[...(a.supplierChangeHistory||[])].reverse().find(row=>row.collectionExternalId&&row.marketplace?.url===a.marketplace?.url&&row.facts?.articleNo&&row.facts?.supplierName)||null;
}
module.exports={steps,submissionExists,token,resetSupplier,bindingSignature,historicalCollection,updatedHistory,historyView};
