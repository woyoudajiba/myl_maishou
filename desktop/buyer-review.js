const review=require('../review');
const supplierPlatforms=new Set(['wsy','zwd','qcc','e3hui']);
const same=(a,b)=>a?.platform===b?.platform&&a?.detailUrl===b?.detailUrl&&a?.imageUrl===b?.imageUrl;

// The comparison job owns human reviews. Task fields are a rebuildable view.
class BuyerReviews{
  constructor({workflow,bridge,getCandidatePolicy=()=>require('../candidate-policy').unrestricted()}){this.workflow=workflow;this.bridge=bridge;this.getCandidatePolicy=getCandidatePolicy;}
  context(task,allJobs){
    const a=task?.automation,id=a?.checkpoints?.supplierComparison?.jobId||a?.comparisonJobId;
    if(!a)return null;
    const jobs=(allJobs||this.bridge.snapshot().jobs).filter(row=>row.buyerTaskId===task.id&&row.items?.length&&row.items.every(item=>supplierPlatforms.has(item.platform)));
    let job=jobs.find(row=>row.id===id);
    // Older tasks can lose the supplier checkpoint on returning from Taobao.
    // Recover only a batch containing the actual current candidate images.
    if(!job){const candidates=a.searchCandidates||[];job=jobs.map(job=>({job,overlap:job.items.filter(item=>candidates.some(source=>same(source,item))).length})).filter(row=>row.overlap>0).sort((l,r)=>r.overlap-l.overlap||String(r.job.updatedAt||r.job.createdAt||'').localeCompare(String(l.job.updatedAt||l.job.createdAt||'')))[0]?.job;}
    return job?{task,job}:null;
  }
  fromJob(jobId){
    const jobs=this.bridge.snapshot().jobs,task=this.workflow.state.tasks.find(task=>this.context(task,jobs)?.job.id===jobId);
    return task?this.context(task,jobs):null;
  }
  candidate(task,index){
    const context=this.context(task),source=task?.automation?.searchCandidates?.[index];
    if(!context||!source)throw new Error('当前商品没有可审核的供应商比对记录，请先完成模型识别');
    const jobIndex=context.job.items.findIndex(item=>same(item,source));
    if(jobIndex<0)throw new Error('供应商候选或商品图片已变化，请重新打开商品核对');
    return{...context,index,jobIndex,item:context.job.items[jobIndex]};
  }
  assertEditable(task){
    const a=task.automation,allowed=a.step==='supplier_compare'||a.step==='supplier_facts'&&a.supplierDetailReview&&a.supplierDetailReview.verdict!=='likely_same';
    if(!allowed||!['attention','waiting','running'].includes(a.state)||a.productAttempt||a.productSubmission||a.draftId)throw new Error('该商品已进入其他步骤，不能从比对记录回退修改供应商');
  }
  projection(task){
    const context=this.context(task);if(!context)return null;
    const a=task.automation,{job}=context;
    const items=job.items,searchCandidates=(a.searchCandidates||[]).map(source=>{
      const item=items.find(item=>same(item,source));if(!item){const stale={...source,imageSimilarityStatus:'unavailable',imageSimilarityError:'当前候选图片或模型证据已变化，请重新识别'};delete stale.humanReview;delete stale.visualComparison;return stale;}
      const output={...source,...item};if(!review.decision(item))delete output.humanReview;return output;
    });
    const rejected=items.filter(item=>review.decision(item)?.verdict==='different').map(item=>({key:item.platform+'|'+item.detailUrl,platform:item.platform,detailUrl:item.detailUrl,title:item.title||'',rejectedAt:review.decision(item).reviewedAt,signature:review.signature(item)}));
    const saved=a.checkpoints?.supplierComparison||{},checkpoints={...a.checkpoints,supplierComparison:{...(saved.jobId===job.id?saved:{}),jobId:job.id,...(job.queryId?{queryId:job.queryId}:{})}};
    return{checkpoints,comparisonJobId:job.id,searchCandidates,supplierComparison:{status:job.status,items},rejectedSupplierCandidates:rejected,supplierReviewSummary:review.summary(items,'manual'),supplierReviewVersion:1};
  }
  view(task){
    const patch=this.projection(task);return patch?{...task,automation:{...task.automation,...patch}}:task;
  }
  async sync(taskId){
    const task=this.workflow.task(taskId);if(!task)return;
    const patch=this.projection(task);if(!patch)return;
    if(Object.entries(patch).some(([key,value])=>JSON.stringify(task.automation[key])!==JSON.stringify(value)))await this.workflow.patchAutomation(taskId,patch);
  }
  async save(taskId,index,input,expectedSignature){
    const task=this.workflow.task(taskId);if(!task)throw new Error('商品任务不存在');
    this.assertEditable(task);const context=this.candidate(task,index);
    if(expectedSignature&&expectedSignature!==review.signature(context.item))throw new Error('模型结果或图片已变化，请重新打开审核');
    if(!review.comparison(context.item))throw new Error('该候选尚未完成模型比对，不能填写人工结论');
    if(input?.verdict==='likely_same'){
      const a=task.automation;
      if(a.supplierDetailReview&&a.supplier?.platform===context.item.platform&&a.supplier?.detailUrl===context.item.detailUrl){
        const detail={...context.item,visualComparison:a.supplierDetailReview};
        if(review.constructionDifferences(detail).length&&input.constructionChecked!==true)throw new Error('详情图提示针织或面料工艺差异，请核对后明确确认工艺一致');
      }
    }
    const blocked=require('../candidate-policy').reason(context.item,this.getCandidatePolicy(),task.automation.hangzhouChoices||{});if(blocked)throw new Error(blocked);
    const before=review.decision(context.item);
    if(input&&before&&input.verdict===before.verdict&&(input.note||'')===before.note&&!!input.constructionChecked===!!before.constructionChecked&&!Object.hasOwn(input,'score')){await this.sync(taskId);return context;}
    await this.bridge.reviewItem(context.job.id,context.jobIndex,input,review.signature(context.item));
    try{await this.sync(taskId);}catch(error){throw new Error('人工审核已保存，商品显示同步失败；请重新打开当前商品后继续：'+String(error.message||error));}
    return this.candidate(this.workflow.task(taskId),index);
  }
  async saveFromJob(jobId,jobIndex,input,signature){
    const context=this.fromJob(jobId),item=context?.job.items?.[jobIndex];
    if(!context||!item)throw new Error('没有关联的商品审核记录');
    if(signature!==review.signature(item))throw new Error('模型结果或图片已变化，请重新打开审核');
    const index=context.task.automation.searchCandidates.findIndex(source=>same(source,item));
    if(index<0)throw new Error('商品候选已变化，请回到商品流程核对');
    return this.save(context.task.id,index,input,signature);
  }
  async importLegacy(taskId){
    const task=this.workflow.task(taskId),context=this.context(task);if(!context||task.automation.supplierReviewVersion===1)return;
    const a=task.automation,old=a.supplierComparison?.items||a.checkpoints?.supplierComparison?.result?.items||[];
    if(!['queued','processing'].includes(context.job.status))for(const item of context.job.items){
      if(review.decision(item)||!review.comparison(item))continue;
      const previous=old.find(row=>same(row,item));
      // A URL match alone is insufficient for importing an older decision.
      if(!previous||review.signature(previous)!==review.signature(item))continue;
      const index=context.job.items.indexOf(item),excluded=(a.rejectedSupplierCandidates||[]).find(row=>row.platform===item.platform&&row.detailUrl===item.detailUrl);
      const selected=a.supplierSelection?.method==='manual'&&same(a.supplier,item);
      // Migration preserves an existing decision even when a new filter hides it.
      // IPC callers never receive this internal migration option.
      if(excluded)await this.bridge.reviewItem(context.job.id,index,{verdict:'different',note:'历史商品任务中人工排除'},review.signature(item),{allowHiddenForMigration:true});
      else if(selected&&review.canCollectSupplierDetails(item)&&(!review.constructionDifferences(item).length||a.supplierSelection.constructionChecked===true))await this.bridge.reviewItem(context.job.id,index,{verdict:'likely_same',note:'历史商品任务中人工确认',constructionChecked:a.supplierSelection.constructionChecked===true},review.signature(item),{allowHiddenForMigration:true});
    }
    await this.sync(taskId);
  }
}
module.exports={BuyerReviews};
