const crypto=require('node:crypto');
const reliable=item=>item?.visualComparison?.verdict==='likely_same'&&Number.isFinite(item.visualComparison.score)&&item.visualComparison.score>=92&&!item.visualComparison.differences?.length&&!item.visualComparison.uncertainties?.length&&(!require('../review').decision(item)||require('../review').decision(item).verdict==='likely_same');
const terminal=new Set(['completed','attention','stopped']);
const supplierSearch=require('./supplier-search');
const supplierChange=require('./supplier-change');
const taobaoGallery=require('./taobao-gallery');
const candidatePolicy=require('../candidate-policy');
const collectionSteps=new Set(['collection','collection_wait']);
const crawlerFailure=error=>['ERP_COLLECTION_FAILED','ERP_COLLECTION_REJECTED'].includes(error.code);
const hangzhouPendingTag='待确认杭州发货';
function supplierDetailToken(task){
  const a=task?.automation,details=a?.supplierDetails,review=a?.supplierDetailReview;
  if(!a?.supplier||!details||!review)return '';
  return crypto.createHash('sha256').update(JSON.stringify([task.id,task.sourceUrl,task.sourceImageRevision,
    a.source?.images,a.supplierChangeRevision,a.supplier.platform,a.supplier.detailUrl,details.url,details.images,
    review.signature,review.revision,review.verdict,review.matches,review.differences,review.uncertainties])).digest('hex');
}
function supplierDetailsConfirmed(task){
  const token=supplierDetailToken(task);
  return !!token&&task.automation.supplierDetailReview?.humanConfirmation?.token===token;
}
function pendingSupplierDetailReview(task){
  const review=task?.automation?.supplierDetailReview;
  return !!review&&(review.verdict!=='likely_same'||!!review.differences?.length||!!review.uncertainties?.length)&&!supplierDetailsConfirmed(task);
}
function hasCompletedCollection(task,facts=task.automation?.facts){
  const a=task.automation||{},collection=a.collection;
  if(collection?.origin==='taobao_browser')return collection.sourceUrl===require('./buyer-links').sourceLink(a.marketplace?.url)?.sourceUrl
    &&collection.supplyBinding?.signature===supplierChange.bindingSignature({...task,automation:{...a,facts}})&&!!collection.images?.length;
  try{
    const url=new URL(a.marketplace?.url),id=url.searchParams.get('id'),article=collection?.rawPrefill?.article_no||collection?.rawPrefill?.articleNo;
    const rebound=collection?.supplyBinding?.signature===supplierChange.bindingSignature(task)&&(a.supplierChangeHistory||[]).some(row=>row.id===collection?.supplyBinding?.historyId&&String(row.collectionExternalId)===id&&row.marketplace?.url===a.marketplace.url);
    return ['item.taobao.com','detail.tmall.com'].includes(url.hostname)&&url.pathname==='/item.htm'&&!!id&&String(collection?.externalId)===id&&String(a.collectionExternalId)===id&&!!collection?.title&&collection?.images?.length>0&&(rebound||!!article&&article===facts?.articleNo);
  }catch{return false;}
}
const bypassErpDuplicates=automation=>({erpDuplicatePolicy:'manual_after_pending',duplicateReview:automation.duplicateReview?{...automation.duplicateReview,previousStatus:automation.duplicateReview.previousStatus||automation.duplicateReview.status,status:'skipped',skippedAt:new Date().toISOString()}:null});
const confirmedSupplierArticleNo=task=>{
  const a=task?.automation;if(!['wsy','zwd','qcc','e3hui'].includes(a?.supplier?.platform))return '';
  const link=require('./buyer-links').sourceLink(a.supplier.detailUrl),detailsLink=require('./buyer-links').sourceLink(a.supplierDetails?.url);
  const sameDetails=!a.supplierDetails?.url||!!link&&detailsLink?.sourceUrl===link.sourceUrl;
  const value=(sameDetails?a.supplierDetails?.sku:'')||(sameDetails&&!(a.facts?.missing||[]).includes('供应商有效货号')?a.facts?.articleNo:'')||a.supplier.goodsId||'';
  const code=String(value).trim();return code&&code.length<=120&&!/[\r\n]/.test(code)?code:'';
};
class BuyerEngine {
  constructor({workflow,providers,signal,reviews,concurrency=3}){this.workflow=workflow;this.providers=providers;this.reviews=reviews;this.signal=signal;this.concurrency=concurrency;this.busy=new Set();this.singleTasks=new Set();this.draftConversions=new Set();this.lastTried=new Map();this.timer=null;this.closed=false;}
  snapshot(){const tasks=this.workflow.state.tasks.filter(task=>task.automation);return{paused:this.workflow.state.automationPaused,singleTaskIds:[...this.singleTasks],running:this.busy.size,queued:tasks.filter(task=>task.automation.enabled&&!terminal.has(task.automation.state)).length,attention:tasks.filter(task=>task.automation.state==='attention').length,completed:tasks.filter(task=>task.automation.state==='completed').length};}
  async init(){for(const task of this.workflow.state.tasks){const a=task.automation;
    if(a?.step==='collection'&&a.collectionExternalId&&a.state==='attention'&&/采集等待超时/.test(a.error||'')){
      await this.scheduleCollection(task,{externalId:a.collectionExternalId,reason:'原采集任务等待较久，已恢复定时查询原记录',pollAfterMs:30000,pollState:'waiting',checked:false},'旧采集超时任务已恢复定时查询');
    }else if(a?.inFlight){await this.attention(task,'上次请求结果未知','上次模型或互拓请求中断，请核对原结果后重试');}else if(a?.state==='running')await this.workflow.patchAutomation(task.id,{state:'queued'});
  }this.timer=setInterval(()=>this.kick(),1000);this.timer.unref?.();this.kick();}
  async start(ids,options={}){
    if(!Array.isArray(ids)||!ids.length||ids.length>500)throw new Error('请选择要自动处理的商品');
    const single=options?.scope==='single';
    if(single&&ids.length!==1)throw new Error('请选择一个商品继续');
    const searchMode=options?.searchMode==='detail'?'detail':'top';
    const platforms=options?.platforms && supplierSearch.selectedPlatforms(options.platforms);
    await this.workflow.mutate(async()=>{
      const tasks=[...new Set(ids)].map(id=>{
        const task=this.workflow.task(id);
        if(!task)throw new Error('商品任务不存在');
        return task;
      });
      const now=new Date().toISOString();
      for(const task of tasks){
        if(['completed','attention'].includes(task.automation?.state))continue;
        task.automation={...task.automation,searchMode,enabled:true,state:'queued',step:task.automation?.step||'source',tags:task.automation?.tags||[],error:'',updatedAt:now};
        if(platforms){
          const checkpoints=task.automation.checkpoints||{};
          task.automation.checkpoints={...checkpoints,search:{...checkpoints.search,platforms}};
        }
        task.events.push({at:now,message:`已加入自动买手队列（${searchMode==='detail'?'详细':'Top'}搜索）`});
        task.updatedAt=now;
      }
      if(!single)this.workflow.state.automationPaused=false;
    });
    for(const id of ids){
      const task=this.workflow.task(id);
      if(task)await this.providers.onTaskUpdated?.(task);
    }
    if(single)await this.continueTask(ids[0]);
    else this.kick();
    return this.snapshot();
  }
  async pause(){this.singleTasks.clear();await this.workflow.setAutoPaused(true);return this.snapshot();}
  async resume(){this.singleTasks.clear();await this.workflow.setAutoPaused(false);this.kick();return this.snapshot();}
  async continueTask(id){if(this.closed||this.signal?.aborted)throw Error('会话已结束，请重新打开任务');if(!this.workflow.task(id))throw Error('商品任务不存在');if(this.workflow.state.automationPaused)this.singleTasks.add(id);this.kick();return{taskId:id,scope:'single',queuePaused:this.workflow.state.automationPaused};}
  async checkSupplierFilter(task,{facts=task.automation?.facts}={}){
    const a=task.automation,p=this.providers;
    if(!a?.supplier||!supplierChange.steps.has(a.step)||supplierChange.submissionExists(a))return false;
    const restriction=p.supplierRestriction?.(task,facts);
    if(!restriction?.reason)return false;
    const pending=restriction.hangzhou==='pending';
    if(!pending&&restriction.location)await p.syncSupplierLocation?.(task,restriction.location);
    const message=pending?'当前供货商从杭州发货（'+restriction.location+'），请选择保留或隐藏。':restriction.reason+'。请返回原候选重新选择供应商。';
    await this.attention(task,pending?hangzhouPendingTag:'当前供货商已被过滤',message,{facts,supplierRestriction:{...restriction,at:new Date().toISOString()}});
    return true;
  }
  pendingHangzhou(task){
    return (task.automation.searchCandidates||[]).filter(item=>this.providers.candidateRestriction?.(task,item)?.hangzhou==='pending');
  }
  async decideHangzhou(id,{candidateKey,location,choice,selected=false,warehouse}={},actor=''){
    const task=this.workflow.task(id),a=task?.automation;
    if(!a||this.busy.has(id)||a.inFlight||supplierChange.submissionExists(a)||!['attention','stopped','waiting'].includes(a.state))throw new Error('当前商品仍在处理或已有互拓回执，请重新打开商品后核对');
    if(!['keep','hide'].includes(choice))throw new Error('请选择保留或隐藏候选');
    if(selected?!supplierChange.steps.has(a.step):a.step!=='supplier_compare')throw new Error('当前商品步骤已变化，请重新打开后选择');
    if(warehouse!==undefined&&(!selected||typeof warehouse!=='string'||warehouse.length>500))throw new Error('供应仓库格式无效');
    const item=selected?a.supplier:(a.searchCandidates||[]).find(row=>candidatePolicy.locationKey(row)===candidateKey);
    if(!item)throw new Error('供应商候选已变化，请重新打开后核对');
    await this.providers.validateTask?.(task);
    const restriction=selected
      ?this.providers.supplierRestriction?.(task,warehouse===undefined?a.facts:{...a.facts,warehouse:warehouse.trim()})
      :this.providers.candidateRestriction?.(task,item);
    if(task.automation!==a||this.busy.has(id)||!restriction?.hangzhou||restriction.candidateKey!==candidateKey||restriction.location!==location)throw new Error('发货地或商品步骤已变化，请重新打开后核对');
    const hangzhouChoices={...a.hangzhouChoices,[candidateKey]:choice};
    const verb=choice==='hide'?'隐藏':'保留',name=item.shopName||item.title||'供应商候选';
    const resumeCollected=selected&&choice==='keep'&&a.step==='supplier_details'&&a.state==='attention'
      &&a.tags?.includes(hangzhouPendingTag)&&a.checkpoints?.supplier?.result&&!a.supplierDetails;
    const patch={hangzhouChoices};
    if(selected){
      patch.supplierRestriction=choice==='hide'?{...restriction,hangzhou:'hide',reason:'已隐藏杭州发货候选'}:null;
      if(choice==='hide')patch.state='attention';
      if(choice==='hide'||a.tags?.some(tag=>[hangzhouPendingTag,'当前供货商已被过滤'].includes(tag))){
        patch.tags=choice==='hide'?['当前供货商已被过滤']:[];
        patch.error=choice==='hide'?'已隐藏当前杭州发货候选，请返回候选选择其他供应商。':(a.missing||a.facts?.missing||[]).join('；');
      }
    }
    if(resumeCollected)Object.assign(patch,{state:'queued',enabled:true,error:'',waitingReason:''});
    await this.workflow.mutate(async()=>{
      if(this.workflow.task(id)?.automation!==a||this.busy.has(id))throw new Error('商品步骤已变化，请重新打开后核对');
      const at=new Date().toISOString();
      task.automation={...a,...patch,updatedAt:at};
      task.updatedAt=at;
      task.events.push({at,message:`${actor||'人工'}已${verb}杭州发货候选 ${name}（${location}）`.slice(0,300)});
    });
    if(selected&&choice==='hide'){
      await this.providers.syncSupplierLocation?.(task,location);
      const change=this.supplierChangeInfo(id);
      if(change.allowed)return{...await this.returnToSupplierChoice(id,change.token,actor),choice,returned:true};
      await this.attention(task,'当前供货商已被过滤',patch.error);
      return{choice,reason:change.reason};
    }
    const canContinue=!selected&&a.state!=='stopped'&&(choice==='keep'||a.tags?.includes(hangzhouPendingTag));
    if(canContinue&&!this.pendingHangzhou(task).length){
      await this.workflow.patchAutomation(id,{state:'queued',enabled:true,tags:[],error:'',waitingReason:''});
      await this.continueTask(id);
    }
    if(resumeCollected)await this.continueTask(id);
    return{choice,continued:!!resumeCollected};
  }
  async recollectSupplier(id,{mode='all'}={}){
    if(!['images','all'].includes(mode))throw Error('请选择补读图片或重新读取全部资料');
    const task=this.workflow.task(id),a=task?.automation;
    if(!a?.supplier||!['attention','stopped'].includes(a.state)||!supplierChange.steps.has(a.step)||supplierChange.submissionExists(a)||this.busy.has(id)||a.inFlight)throw new Error('当前商品不可重新采集，请等待请求结束或先核对互拓原记录');
    await this.providers.validateTask?.(task);if(await this.checkSupplierFilter(task))return{supplierBlocked:true};
    const recovered=await this.providers.recover({...task,automation:{...a,step:'supplier_details'}})||{};
    const history=[...(a.supplierRecollectionHistory||[]),{at:new Date().toISOString(),supplierDetails:a.supplierDetails||null,facts:a.facts||null}].slice(-3);
    await this.workflow.patchAutomation(id,{...recovered,supplierRecollectionHistory:history,supplierRefresh:{mode,returnStep:a.step,at:new Date().toISOString()},step:'supplier_details',state:'queued',enabled:true,error:'',tags:[],inFlight:null},'已排队重新读取供应商；原资料、人工填写与尺码裁切在取得新结果前保留');
    await this.providers.onTaskUpdated?.(task);await this.continueTask(id);return{queued:true,mode};
  }
  async queryCollection(id){
    const task=this.workflow.task(id),a=task?.automation;
    if(!a||!collectionSteps.has(a.step)||!a.collectionExternalId)throw new Error('当前商品没有可查询的原采集记录');
    const usingGallery=taobaoGallery.isTaobaoGallery(a.collectionPolling);
    const pausedHere=this.workflow.state.automationPaused&&!this.singleTasks.has(id);
    if(usingGallery&&a.state!=='attention'&&!pausedHere)throw new Error('当前商品正在从淘宝补采图库，请等待本次补采完成');
    if(this.closed||this.signal?.aborted)throw new Error('当前会话已结束，请重新打开商品任务');
    if(this.busy.has(id))throw new Error('该商品正在查询或处理，请等待本次完成');
    this.busy.add(id);
    try{
      await this.providers.validateTask?.(task);
      await this.backfillSupplierArticleNo(task);
      const value=await this.providers.pollCollection(task);
      if(this.closed||this.signal?.aborted)throw new Error('采集查询已取消，原任务进度保留');
      if(!value||value.waiting){
        if(!usingGallery)await this.scheduleCollection(task,value||{},'已手动查询原互拓采集记录');
        return{state:'waiting',reason:usingGallery?value?.reason:task.automation.waitingReason,paused:this.workflow.state.automationPaused};
      }
      await this.next(task,'mapping',{collection:value,collectionPolling:{...a.collectionPolling,source:'erp',state:'ready',nextCheckAt:null,lastCheckedAt:new Date().toISOString(),checkCount:(a.collectionPolling?.checkCount||0)+1,lastError:''}},'手动查询已取得互拓资料，继续整理上架资料');
      return{state:'ready',paused:this.workflow.state.automationPaused};
    }catch(error){
      if(!this.closed&&!this.signal?.aborted&&!usingGallery){
        if(crawlerFailure(error)&&await this.startTaobaoGallery(task,error.message))return{state:'waiting',reason:task.automation.waitingReason,paused:this.workflow.state.automationPaused};
        await this.attention(task,error.tag||'采集查询失败',error.message||'采集查询失败',{collectionPolling:{...task.automation.collectionPolling,state:'failed',nextCheckAt:null,lastError:String(error.message||error).slice(0,240)}});
      }
      throw error;
    }finally{this.busy.delete(id);this.kick();}
  }
  async retry(id){
    const task=this.workflow.task(id),a=task?.automation;
    if (a?.step === 'collection' && !a.collectionExternalId && a.collectionPolling?.state === 'query_error'
      && ['queued', 'waiting'].includes(a.state)) {
      if (this.busy.has(id) || a.inFlight) throw new Error('当前商品仍在查询，请稍候');
      this.busy.add(id);
      try {
        await this.providers.validateTask?.(task);
        if (await this.checkSupplierFilter(task)) throw new Error(task.automation.error);
        await this.workflow.patchAutomation(id, {
          state: 'queued', enabled: true, error: '', waitingReason: '', tags: [],
          collectionPolling: { ...a.collectionPolling, nextCheckAt: null }
        }, '立即重试原商品采集检查');
      } finally {
        this.busy.delete(id);
      }
      return this.continueTask(id);
    }
    if(a&&['queued','waiting'].includes(a.state)&&!this.busy.has(id)&&!a.inFlight){await this.providers.validateTask?.(task);return this.continueTask(id);}
    if(!a||!['attention','stopped'].includes(a.state))throw new Error('仅待处理或停止任务可重试');
    if(this.busy.has(id))throw new Error('当前任务仍在执行，请等待完成后继续');
    if(a.supplierChangeTableReset){await this.providers.onTaskUpdated?.(task);if(task.automation.supplierChangeTableReset)throw new Error('原表格货号尚未完成重置，请先更新或恢复在线表格服务后继续');}
    if(a.step==='supplier_search')return this.retrySupplierSearch(id,(a.supplierSearchRetry?.platforms||supplierSearch.incompletePlatforms(task)).filter(key=>(this.providers.enabledSupplierPlatforms?.()||supplierSearch.platforms).includes(key)));
    if(a.step==='draft_review')throw new Error('资料已保存在互拓草稿箱，请先在草稿箱检查后再转入待审核');
    await this.providers.validateTask?.(task);
    if(await this.checkSupplierFilter(task))throw new Error(task.automation.error);
    if(a.productAttempt&&a.productSubmission?.state==='rejected'&&a.productSubmission.code===400){
      if(task.automation!==a||this.busy.has(id))throw new Error('商品状态已变化，请刷新详情');
      return this.reopenRejectedMapping(task,a.productSubmission);
    }
    if(a.productAttempt&&a.productSubmission){
      const notSent = a.productSubmission.state === 'not_sent';
      await this.workflow.mutate(async () => {
        if (task.automation !== a || this.busy.has(id)) throw new Error('当前商品状态已变化，请刷新后查看进度');
        const at = new Date().toISOString();
        task.automation = { ...a, step: notSent ? 'submit' : 'verify', enabled: true, state: 'queued',
          error: '', waitingReason: '', tags: [], inFlight: null, updatedAt: at };
        task.updatedAt = at;
        task.events.push({ at, message: notSent ? '重试保存原商品到待审核' : '继续查询原待审核商品回执' });
      });
      await this.providers.onTaskUpdated?.(task);await this.continueTask(id);return;
    }
    if(collectionSteps.has(a.step)&&hasCompletedCollection(task)){
      await this.workflow.patchAutomation(id,{step:'mapping',enabled:true,state:'queued',error:'',tags:[],inFlight:null,waitingReason:'',missing:[]},'沿用同一商品已完成的采集资料，继续整理互拓字段');
      await this.providers.onTaskUpdated?.(task);await this.continueTask(id);return;
    }
    if(collectionSteps.has(a.step)){
      if(taobaoGallery.isTaobaoGallery(a.collectionPolling)){
        const patch=await this.providers.recover?.(task)||{};
        await this.workflow.patchAutomation(id,{...patch,state:'queued',enabled:true,error:'',tags:[],waitingReason:'等待浏览器重新读取原淘宝商品图库',
          collectionPolling:{...a.collectionPolling,state:'browser_waiting',nextCheckAt:null,lastError:''}},'继续从原淘宝商品补采图库');
        await this.providers.onTaskUpdated?.(task);return this.continueTask(id);
      }
      if(a.tags?.some(tag=>['互拓明确采集失败','互拓未接受采集'].includes(tag))&&await this.startTaobaoGallery(task,a.error)){
        return this.continueTask(id);
      }
    }
    if(collectionSteps.has(a.step)&&a.collectionExternalId){
      await this.workflow.patchAutomation(id,{step:'collection_wait',enabled:true,state:'waiting',error:'',tags:[],inFlight:null,waitingReason:'已恢复查询原采集记录',collectionPolling:{...a.collectionPolling,state:'waiting',nextCheckAt:new Date().toISOString(),lastError:''}},'继续查询原互拓采集记录，不重复提交');
      await this.providers.onTaskUpdated?.(task);await this.continueTask(id);return;
    }
    if(a.step==='duplicate_check'){
      if(a.draftAttempt||a.draftId||a.result?.productId)throw new Error('该任务已有互拓提交记录，请先核对原回执');
      const step=a.marketplace?.url?'collection':'marketplace';
      await this.workflow.patchAutomation(id,{...bypassErpDuplicates(a),step,enabled:true,state:'queued',error:'',waitingReason:'',tags:[],inFlight:null},'已取消互拓自动查重，继续原任务进入待审核；重复商品由人工在互拓处理');
      await this.providers.onTaskUpdated?.(task);await this.continueTask(id);return;
    }
    if(a.tags?.some(tag=>['多供应商同款','重复来源','表内重复'].includes(tag)))throw new Error('请先在详情选择供应商或处理重复关系');
    const patch=await this.providers.recover?.(task)||{};
    await this.workflow.patchAutomation(id,{...patch,enabled:true,state:'queued',error:'',tags:[],inFlight:null},'从原任务检查点继续');await this.continueTask(id);
  }
  async retrySupplierSearch(id,platforms){
    this.supplierRetryRequests??=new Set();if(this.supplierRetryRequests.has(id))throw new Error('该商品已在提交补搜，请稍候');
    this.supplierRetryRequests.add(id);
    try{
      if(!Array.isArray(platforms))throw new Error('请明确选择要补搜的未完成平台');
      const task=this.workflow.task(id),a=task?.automation,selected=supplierSearch.selectedPlatforms(platforms);
      if(!a||!['supplier_search','supplier_compare'].includes(a.step)||!['attention','stopped'].includes(a.state)||a.productAttempt||a.productSubmission||a.draftId)throw new Error('当前商品不在可补搜供应商的步骤');
      if(this.busy.has(id))throw new Error('当前商品仍在执行，请等待完成后补搜');
      const allowed=supplierSearch.incompletePlatforms(task);
      if(selected.some(key=>!allowed.includes(key)))throw new Error('已完成的平台无需重搜，请只选择未完成的网站');
      await this.providers.validateTask?.(task);
      await this.reviews?.sync(id);
      const patch=await this.providers.prepareSupplierSearchRetry(task,selected);
      await this.workflow.patchAutomation(id,{...patch,step:'supplier_search',enabled:true,state:'queued',error:'',waitingReason:'',tags:[],inFlight:null},'只补搜所选平台：'+selected.join('、')+'；保留已有候选和人工结论');
      await this.providers.onTaskUpdated?.(task);await this.continueTask(id);return{platforms:selected};
    }finally{this.supplierRetryRequests.delete(id);}
  }
  async resolveSupplier(id,index,{manualConfirmed=false,constructionChecked=false,detailReviewToken,actor=''}={}){
    await this.reviews?.sync(id);
    const task=this.workflow.task(id),a=task?.automation;
    if(!a||!Number.isInteger(index))throw new Error('供应商候选选择无效');
    if(a.supplierChangeTableReset)throw new Error('供应商已回退，但原表格货号尚未重置；请先点击继续原任务重试同步');
    const reliableRows=a.supplierCandidates||[];let supplier=manualConfirmed?a.searchCandidates?.[index]:reliableRows[index],sourceIndex=manualConfirmed?index:null;
    if(manualConfirmed){
      if(!supplier?.imageUrl)throw new Error('该候选缺少可核对的商品图片');
      if((a.rejectedSupplierCandidates||[]).some(row=>row.platform===supplier.platform&&row.detailUrl===supplier.detailUrl))throw new Error('此候选已被人工排除，请先恢复候选再确认');
      const compared=(a.supplierComparison?.items||a.checkpoints?.supplierComparison?.result?.items||[]).find(row=>row.platform===supplier.platform&&row.detailUrl===supplier.detailUrl);
      supplier={...supplier,...(compared||{})};
      if(a.supplierDetailReview&&a.supplier?.platform===supplier.platform&&a.supplier?.detailUrl===supplier.detailUrl)supplier.visualComparison=a.supplierDetailReview;
      if(require('../review').constructionDifferences(supplier).length&&constructionChecked!==true)throw new Error('模型已提示针织或面料工艺差异，请打开详情图核对后，再明确确认工艺一致');
      const source=require('./buyer-import').sourceLink(supplier.detailUrl);
      if(!source||source.sourceType!==supplier.platform||!['wsy','zwd','qcc','e3hui'].includes(source.sourceType))throw new Error('请选择有效的供应商商品链接');
    }
    if(!supplier||(!manualConfirmed&&!reliable(supplier)))throw new Error('请对照图片后，明确选择“人工确认同款”');
    this.providers.assertCandidateAllowed?.(supplier,task);
    if(manualConfirmed&&a.step==='supplier_facts'&&pendingSupplierDetailReview(task)&&a.supplier?.platform===supplier.platform&&a.supplier?.detailUrl===supplier.detailUrl){
      return this.confirmSupplierDetails(id,{token:detailReviewToken,confirmed:true,constructionChecked},actor);
    }
    if(!manualConfirmed)require('../review').assertSupplierCollection(supplier);
    if(a.step==='supplier_details'&&a.supplierSelection?.detailUrl===supplier.detailUrl)return{alreadyContinued:true};
    if(this.reviews){this.reviews.assertEditable(task);const sourceIndex=manualConfirmed?index:(a.searchCandidates||[]).findIndex(row=>row.platform===supplier.platform&&row.detailUrl===supplier.detailUrl),human=require('../review').decision(this.reviews.candidate(task,sourceIndex).item);if(human?.verdict!=='likely_same')await this.reviews.save(id,sourceIndex,{verdict:'likely_same',note:'人工核对供应商同款',constructionChecked});}
    if(manualConfirmed){
      supplier=this.reviews?this.reviews.candidate(task,sourceIndex).item:require('../review').apply(supplier,{verdict:'likely_same',note:'人工核对供应商同款',constructionChecked});
    }
    const selection=manualConfirmed?{method:'manual',confirmedAt:new Date().toISOString(),sourceIndex,detailUrl:supplier.detailUrl,verdict:'likely_same',evidenceSignature:require('../review').signature(supplier),constructionChecked:constructionChecked===true,...(actor?{confirmedBy:String(actor).slice(0,120)}:{})}:{method:'model',detailUrl:supplier.detailUrl};
    const checkpoints={...(a.checkpoints||{})};delete checkpoints.supplier;
    await this.workflow.patchAutomation(id,{supplier,supplierSelection:selection,supplierChangePendingSelection:false,supplierDetailReview:null,supplierDetails:null,supplierFactsPendingReview:false,checkpoints,step:'supplier_details',state:'queued',enabled:true,tags:[],error:'',waitingReason:''},manualConfirmed?'已由人工对照图片确认供应商同款，继续采集资料':'已选择可靠同款供应商，后续自动继续');
    if(task.automation.supplierChangeHistory?.length)await this.workflow.patchAutomation(id,{supplierChangeHistory:supplierChange.updatedHistory(task)});
    await this.backfillSupplierArticleNo(task);
    await this.providers.onTaskUpdated?.(task);
    await this.continueTask(id);
  }
  async confirmSupplierDetails(id,{token,confirmed,constructionChecked}={},actor=''){
    const task=this.workflow.task(id),a=task?.automation;
    const assertCurrent=()=>{
      if(!a||task.automation!==a||a.step!=='supplier_facts'||a.state!=='attention'||a.inFlight||this.busy.has(id)||supplierChange.submissionExists(a)||!pendingSupplierDetailReview(task)||!token||supplierDetailToken(task)!==token){
        throw new Error('供应商详情复核已变化，请重新打开当前商品');
      }
    };
    assertCurrent();
    if(confirmed!==true||(a.supplierDetailReview.differences?.length&&constructionChecked!==true))throw new Error('请对照原图和供货商详情图，确认同款并核实列出的差异');
    await this.providers.validateTask?.(task);
    assertCurrent();
    if(await this.checkSupplierFilter(task))throw new Error(task.automation.error);
    const humanConfirmation={token,confirmedAt:new Date().toISOString(),confirmedBy:String(actor).slice(0,120),constructionChecked:constructionChecked===true};
    await this.workflow.patchAutomation(id,{supplierDetailReview:{...a.supplierDetailReview,humanConfirmation},state:'queued',enabled:true,
      error:'',waitingReason:'',tags:[],manualReviewNeeded:false},'已人工核对当前供货商详情图，继续整理供货资料');
    await this.providers.onTaskUpdated?.(task);
    await this.continueTask(id);
    return {continued:true,step:'supplier_facts'};
  }
  assertSupplierMappingEditable(id,{fieldsOnly=false}={}){
    const task=this.workflow.task(id),a=task?.automation;
    if(!a||a.step!=='mapping')throw new Error('当前商品步骤已变化，请重新打开商品后再处理互拓供应商');
    if(supplierChange.submissionExists(a,{allowRejectedHistory:fieldsOnly}))throw new Error('请先核对原互拓提交记录，再处理这件商品。');
    if(this.busy.has(id)||a.inFlight||a.state!=='attention')throw new Error('当前商品正在整理互拓资料，请等待本轮完成后再填写');
    const restriction=this.providers.supplierRestriction?.(task);
    if(restriction?.reason)throw new Error(restriction.reason);
    return task;
  }
  async queueMappingPrefill(id,input={}){
    const task=this.assertSupplierMappingEditable(id,{fieldsOnly:true});
    const signature=require('./mapping-exceptions').signature(task);
    if(input.signature!==signature)return {started:false,message:'商品资料已变化，请刷新当前待办。'};
    if(!this.providers.prefillMapping)return {started:false,message:'当前版本不支持单独预填互拓资料。'};
    this.busy.add(id);
    try{
      await this.providers.validateTask?.(task);
      await this.workflow.patchAutomation(id,{mappingPrefillRequest:{signature,force:input.force===true},state:'queued',enabled:true,
        mappingPrefillFailure:null,inFlight:null,error:'',waitingReason:'等待 AI 预填互拓资料。'},'已安排 AI 预填当前商品的互拓资料');
    }finally{this.busy.delete(id);}
    await this.continueTask(id);
    return {started:true};
  }
  supplierChangeInfo(id,{ignoreBusy=false}={}){
    const task=this.workflow.task(id),a=task?.automation;if(!a?.supplier)return{visible:false,allowed:false,reason:'尚未选择供货商'};
    const info={visible:true,allowed:false,token:supplierChange.token(task),supplierName:a.facts?.supplierName||a.supplierDetails?.shopName||a.supplier.shopName||'当前供应商',supplierUrl:a.supplier.detailUrl,candidateCount:a.searchCandidates?.length||0,hasCollected:!!a.collectionExternalId};
    if(supplierChange.submissionExists(a)||!supplierChange.steps.has(a.step))return{...info,reason:'商品已进入互拓提交或已有回执，请先在互拓核对原商品；不能直接回退新增'};
    if(this.closed||this.signal?.aborted||!ignoreBusy&&this.busy.has(id)||a.inFlight||!['attention','stopped','queued','waiting'].includes(a.state))return{...info,reason:'当前请求尚在执行或结果待核对，请等待本次处理结束后更换'};
    const activity=this.providers.supplierChangeActivity?.(task)||{};
    if(activity.modelBusy)return{...info,reason:'当前商品仍有模型比对在排队或执行，请等待完成后更换'};
    if(!info.candidateCount||!this.reviews?.context(task))return{...info,reason:'原供应商候选或比对记录缺失，无法直接回到候选，请先恢复原记录'};
    return{...info,allowed:true,reason:''};
  }
  async returnToSupplierChoice(id,expectedToken,actor=''){
    const info=this.supplierChangeInfo(id);if(!info.allowed)throw new Error(info.reason);
    if(expectedToken!==info.token)throw new Error('商品步骤或供应商已变化，请重新打开更换供应商确认');
    this.busy.add(id);
    try{
      const task=this.workflow.task(id);await this.providers.validateTask?.(task);
      const current=this.supplierChangeInfo(id,{ignoreBusy:true});if(!current.allowed||current.token!==expectedToken)throw new Error(current.reason||'商品资料已变化，请重新确认');
      const restriction=this.providers.supplierRestriction?.(task);
      if(restriction?.reason&&restriction.location)await this.providers.syncSupplierLocation?.(task,restriction.location);
      const at=new Date().toISOString(),changeId=require('node:crypto').randomUUID();
      await this.workflow.mutate(async()=>{
        const fresh=this.workflow.task(id);if(supplierChange.token(fresh)!==expectedToken)throw new Error('当前商品已变化，请重新打开');
        Object.assign(fresh,supplierChange.resetSupplier(fresh,{id:changeId,actor:String(actor).slice(0,120),at}),{updatedAt:at});fresh.automation.updatedAt=at;
        fresh.events.push({at,message:'人工更换供应商，已返回原候选；旧供货资料归档，新供应商需重新核对'});
      });
      let warning='';try{await this.providers.cancelSupplierChangeCommands?.(id);}catch{warning='已返回候选；旧浏览器命令停止状态尚未保存，旧回执仍会按任务版本拒绝';}
      await this.providers.onTaskUpdated?.(this.workflow.task(id));
      return{taskId:id,step:'supplier_compare',warning};
    }finally{this.busy.delete(id);this.kick();}
  }
  async selectErpSupplier(id,input,selectedBy=''){
    this.supplierMappingRequests??=new Set();if(this.supplierMappingRequests.has(id))throw new Error('正在保存供应商选择，请稍候');
    this.supplierMappingRequests.add(id);
    try{
      const task=this.assertSupplierMappingEditable(id);await this.providers.validateTask?.(task);
      const selected=await this.providers.selectSupplierMapping(task,input);this.assertSupplierMappingEditable(id);
      if(selected.sourceSignature!==require('./buyer-mapping').supplierMappingSignature(task))throw new Error('商品供应商资料已变化，请刷新候选后重新选择');
      const manual={...selected,selectedBy:String(selectedBy).slice(0,120)};
      await this.workflow.patchAutomation(id,{manualSupplierMapping:manual,supplierMapping:manual,mapped:null,missing:[],error:'',tags:[],inFlight:null,enabled:true,state:'queued',waitingReason:''},'人工选择互拓供应商：'+selected.supplierName+'（'+selected.supplierAb+'），继续整理原商品资料');
      await this.providers.onTaskUpdated?.(task);await this.continueTask(id);return{supplier:manual};
    }finally{this.supplierMappingRequests.delete(id);}
  }
  async backfillSupplierArticleNo(task){
    const code=confirmedSupplierArticleNo(task);
    if(code&&!task.articleNo)await this.workflow.patchTask(task.id,{articleNo:code},'已回填确认供应商货号：'+code);
  }
  async convertSavedDraft(draftId,revision){
    if(!/^\d+$/.test(String(draftId||'')))throw new Error('草稿编号无效');
    if(this.draftConversions.has(String(draftId)))throw new Error('该草稿正在转换，请等待本次操作完成');
    const task=this.workflow.state.tasks.find(row=>String(row.automation?.draftId||'')===String(draftId));
    if(task){
      const a=task.automation;
      if(a.step!=='draft_review'||a.state!=='attention')throw new Error('该任务当前不在草稿人工检查阶段');
      if(this.busy.has(task.id))throw new Error('该商品仍在处理，请稍后再操作');
    }
    this.draftConversions.add(String(draftId));
    try{
      if(task)await this.workflow.patchAutomation(task.id,{inFlight:{kind:'erp-convert',draftId:String(draftId)}},'人工确认将草稿转入互拓待审核');
      const result=await this.providers.convertDraftEntry(String(draftId),revision);
      if(task){
        await this.workflow.patchAutomation(task.id,{step:'completed',state:'completed',enabled:false,inFlight:null,error:'',waitingReason:'',tags:['已转入互拓待审核'],result:{...(task.automation.result||{}),...result,state:result.productState===1?'listed':'pending_approval',draftId:String(draftId)}},`草稿已转入互拓待审核：${result.productNo}`);
        await this.providers.onTaskUpdated?.(task);
      }
      return result;
    }catch(error){
      if(task)await this.workflow.patchAutomation(task.id,{step:'draft_review',state:'attention',enabled:false,inFlight:null,error:String(error.message||error).slice(0,400),tags:['互拓草稿待检查']},'草稿转换结果待核对，请刷新草稿详情后重试');
      throw error;
    }finally{this.draftConversions.delete(String(draftId));}
  }
  async convertDraftForReview(draftId,revision){return this.convertSavedDraft(draftId,revision);}
  async rejectSupplierCandidate(id,index){
    await this.reviews?.sync(id);
    const task=this.workflow.task(id),a=task?.automation,candidate=a?.searchCandidates?.[index];
    if(!a||!candidate)throw new Error('供应商候选不存在');
    if(this.reviews){await this.reviews.save(id,index,{verdict:'different',note:'人工核对后排除候选'});await this.workflow.patchAutomation(id,{manualReviewNeeded:true,state:'attention',tags:['人工核对中'],error:'已排除此候选，请继续核对其他供应商'},'人工核对后排除此供应商候选');await this.providers.onTaskUpdated?.(task);return;}
    const key=candidate.platform+'|'+candidate.detailUrl,existing=a.rejectedSupplierCandidates||[];
    if(existing.some(row=>row.key===key))return;
    const rejected=[...existing,{key,platform:candidate.platform,detailUrl:candidate.detailUrl,title:String(candidate.title||'').slice(0,300),rejectedAt:new Date().toISOString()}];
    const remaining=(a.searchCandidates||[]).filter(row=>!rejected.some(entry=>entry.key===row.platform+'|'+row.detailUrl));
    await this.workflow.patchAutomation(id,{rejectedSupplierCandidates:rejected,manualReviewNeeded:true,state:'attention',error:remaining.length?`已排除“${candidate.title||candidate.shopName||'该候选'}”；请继续对照剩余图片`:'已排除全部供应商候选，尚未确认同款；可重新搜货或补充链接',tags:remaining.length?['人工核对中']:['未找到人工确认同款']},'人工核对后排除此供应商候选');
    await this.providers.onTaskUpdated?.(task);
  }
  async restoreSupplierCandidate(id,index){
    const task=this.workflow.task(id),candidate=task?.automation?.searchCandidates?.[index];if(!candidate)throw new Error('供应商候选不存在');
    if(this.reviews){await this.reviews.save(id,index,null);await this.workflow.patchAutomation(id,{manualReviewNeeded:true,error:'已撤销人工结论，可以重新核对',tags:['人工核对中']},'已恢复候选');await this.providers.onTaskUpdated?.(task);return;}
    const key=candidate.platform+'|'+candidate.detailUrl,rejected=task.automation.rejectedSupplierCandidates||[];
    await this.workflow.patchAutomation(id,{rejectedSupplierCandidates:rejected.filter(row=>row.key!==key),manualReviewNeeded:true,error:'已恢复候选，可以重新核对',tags:['人工核对中']},'已恢复供应商候选以便重新核对');await this.providers.onTaskUpdated?.(task);
  }
  async deferSupplierCandidate(id,index){
    if(!this.reviews)throw new Error('当前商品没有统一审核记录');
    await this.reviews.save(id,index,{verdict:'uncertain',note:'暂时无法判断，保留待处理'});
    const task=this.workflow.task(id);await this.workflow.patchAutomation(id,{manualReviewNeeded:true,error:'该候选暂不判断，请继续核对其他供应商',tags:['人工核对中']},'人工暂不判断此候选');await this.providers.onTaskUpdated?.(task);
  }
  async attention(task,tag,error,extra={}){await this.workflow.patchAutomation(task.id,{...extra,state:'attention',inFlight:null,waitingReason:'',tags:[tag],error:String(error).slice(0,400)},`待处理：${error}`);await this.providers.onTaskUpdated?.(task);}
  async waitForMappingInput(task,patch,reason='请在当前待办确认类别或补齐资料。'){
    await this.workflow.patchAutomation(task.id,{
      ...patch,step:'mapping',state:'attention',inFlight:null,waitingReason:reason,tags:['待补互拓资料'],error:''
    },reason);
    await this.providers.onTaskUpdated?.(task);
  }
  reopenRejectedMapping(task,submission){
    const a=task.automation;
    const productSubmissionHistory=[...(a.productSubmissionHistory||[]),{attempt:a.productAttempt,submission}];
    return this.waitForMappingInput(task,{productSubmissionHistory,productAttempt:null,productSubmission:null,missing:[]},
      '互拓退回了本次商品资料，请检查已填内容后继续。');
  }
  kick(){if(this.closed||this.signal?.aborted)return;for(const id of this.singleTasks)if(!this.workflow.task(id)||terminal.has(this.workflow.task(id).automation?.state))this.singleTasks.delete(id);if(this.workflow.state.automationPaused&&!this.singleTasks.size)return;for(const task of [...this.workflow.state.tasks].sort((a,b)=>(this.lastTried.get(a.id)||0)-(this.lastTried.get(b.id)||0))){if(this.busy.size>=this.concurrency)break;if(this.workflow.state.automationPaused&&!this.singleTasks.has(task.id)||!task.automation?.enabled||terminal.has(task.automation.state)||this.busy.has(task.id)||this.collectionNotDue(task))continue;this.busy.add(task.id);this.lastTried.set(task.id,Date.now());void this.step(task).catch(error=>!this.closed&&!this.signal?.aborted?this.attention(task,error.tag||'处理失败',error.message||'商品处理失败'):undefined).finally(()=>{this.busy.delete(task.id);});}}
  collectionNotDue(task){return collectionSteps.has(task.automation?.step)&&Date.parse(task.automation?.collectionPolling?.nextCheckAt)>Date.now();}
  async requestTaobaoGallery(id) {
    const task=this.workflow.task(id),a=task?.automation;
    if(this.closed||this.signal?.aborted)throw new Error('当前会话已结束，请重新打开商品任务');
    if(this.busy.has(id))throw new Error('当前商品正在查询或处理，请等本次完成');
    if(!taobaoGallery.canCollectGallery(task)||a.tags?.includes('采集记录冲突'))throw new Error('请先核对当前商品的采集状态及淘宝套图链接');
    if(taobaoGallery.isTaobaoGallery(a.collectionPolling))return this.retry(id);
    if(!['waiting','attention','stopped'].includes(a.state))throw new Error('请等待互拓采集返回后再选择淘宝补采');
    this.busy.add(id);
    try{
      await this.providers.validateTask?.(task);
      if(await this.checkSupplierFilter(task))throw new Error(task.automation.error);
      if(!await this.startTaobaoGallery(task,'买手选择从原淘宝商品补采'))throw new Error('当前商品无法切换到淘宝补采');
    }finally{this.busy.delete(id);}
    return this.continueTask(id);
  }
  async startTaobaoGallery(task, reason, polling=task.automation.collectionPolling) {
    if(!this.providers.collectTaobaoGallery||!taobaoGallery.canCollectGallery(task)||taobaoGallery.isTaobaoGallery(polling))return false;
    await this.workflow.patchAutomation(task.id,{
      state:'queued',error:'',tags:[],waitingReason:'等待配对浏览器读取原淘宝商品图库',
      collectionPolling:{...polling,source:'taobao_browser',state:'browser_waiting',nextCheckAt:null,lastError:'',
        fallbackReason:String(reason||'互拓未取得采集资料').slice(0,240)}
    },'互拓爬虫未取得资料，改用配对浏览器从原淘宝商品补采');
    await this.providers.onTaskUpdated?.(task);
    return true;
  }
  async scheduleCollection(task,value,message=''){
    const a=task.automation,previous=a.collectionPolling||{},now=Date.now(),interval=value.pollAfterMs===60000?60000:30000;
    const polling={...previous,state:value.pollState||'waiting',externalId:value.externalId||a.collectionExternalId||'',startedAt:value.startedAt||previous.startedAt||new Date(now).toISOString(),lastCheckedAt:value.checked===false?previous.lastCheckedAt||null:new Date(now).toISOString(),nextCheckAt:new Date(now+interval).toISOString(),intervalMs:interval,checkCount:(previous.checkCount||0)+(value.checked===false?0:1),lastError:value.queryError||''};
    if(value.checked!==false&&now-Date.parse(polling.startedAt)>=taobaoGallery.waitLimitMs
      &&await this.startTaobaoGallery(task,'互拓采集超过 5 分钟（'+(value.reason||'仍无完整资料')+'）',polling))return;
    const reason=`${value.reason||'互拓正在采集商品资料'}；每${interval/1000}秒查询一次`;
    const changed=a.step!=='collection_wait'||previous.state!==polling.state;
    await this.workflow.patchAutomation(task.id,{step:polling.externalId?'collection_wait':'collection',collectionExternalId:polling.externalId,state:'waiting',enabled:true,error:'',tags:[],inFlight:null,waitingReason:reason,collectionPolling:polling},message||(changed?reason:''));
    if(changed||message)await this.providers.onTaskUpdated?.(task);
  }
  async result(task,name,fn){
    if(task.automation.state!=='waiting'){await this.workflow.patchAutomation(task.id,{state:'running',waitingReason:''},name);await this.providers.onTaskUpdated?.(task);}
    const value=await fn();if(this.signal?.aborted||this.closed)return null;
    if(!value||value.waiting){
      const reason=value?.reason||'等待平台或模型返回结果';
      if(task.automation.state!=='waiting'||task.automation.waitingReason!==reason){await this.workflow.patchAutomation(task.id,{state:'waiting',waitingReason:reason},reason);await this.providers.onTaskUpdated?.(task);}
      return null;
    }
    return value;
  }
  async next(task,step,patch={},message=''){await this.workflow.patchAutomation(task.id,{...patch,step,state:'queued',error:'',waitingReason:'',inFlight:null},message);await this.backfillSupplierArticleNo(task);await this.providers.onTaskUpdated?.(task);}
  async step(task){
    const a=task.automation,p=this.providers;let value;
    if(this.collectionNotDue(task))return;
    await p.validateTask?.(task);
    if(await this.checkSupplierFilter(task))return;
    if(a.step==='source'){
      value=await this.result(task,'读取表格商品来源',()=>p.source(task));if(!value)return;
      await this.next(task,'supplier_search',{source:value},'来源图片和套图资料已取得');
    }else if(a.step==='supplier_search'){
      value=await this.result(task,'在四个供应平台搜索同款',()=>p.searchSuppliers(task));if(!value)return;
      const candidates=Array.isArray(value.items)?value.items:[];
      if(!candidates.length)return this.attention(task,'无供应商结果','没有取得供应商候选。请检查各平台登录或搜图权限，再重新搜索',{platformResults:value.records||[]});
      await this.next(task,'supplier_compare',{searchCandidates:candidates,searchCandidateCount:candidates.length,platformResults:value.records||[]});
    }else if(a.step==='supplier_compare'){
      value=await this.result(task,'模型核对四平台候选细节',()=>p.compareSuppliers(task));if(!value)return;
      const pending=this.pendingHangzhou(task);
      if(pending.length)return this.attention(task,hangzhouPendingTag,`发现 ${pending.length} 款杭州发货候选，可选择保留、隐藏或核对其他供应商。`,{supplierComparison:value,supplierCandidates:(value.items||[]).filter(reliable),manualReviewNeeded:true});
      if(a.supplierChangePendingSelection)return this.attention(task,'待重新选择供应商','请在原候选中人工选择供货商；不会自动选回上一家',{supplierComparison:value,manualReviewNeeded:true});
      if(value.status!=='complete')return this.attention(task,'供应商识别未完成','部分候选没有收到有效识别结果；请对照原商品主图和候选图片人工判断，或重试未完成候选',{supplierComparison:value,supplierCandidates:(value.items||[]).filter(reliable),manualReviewNeeded:true});
      const suppliers=[...new Map(value.items.filter(reliable).map(item=>[item.platform+':'+item.detailUrl,item])).values()];
      if(suppliers.length>1)return this.attention(task,'多供应商同款',`发现${suppliers.length}个可靠同款供应商；请对照商品图片后选择`,{supplierCandidates:suppliers,supplierComparison:value,manualReviewNeeded:true});
      if(!suppliers.length)return this.attention(task,'未确认供应商同款',value.filteredCount?'部分或全部候选已被过滤，可在设置调整隐藏发货地和平台，或核对其他候选':'没有证据充分的同款结论；请对照原商品主图和候选图片人工判断，确认后再继续',{supplierCandidates:[],supplierComparison:value,manualReviewNeeded:true});
      const enabledPlatforms=p.enabledSupplierPlatforms?.()||['wsy','zwd','qcc','e3hui'];
      if(enabledPlatforms.some(key=>(a.platformResults||[]).find(row=>row.key===key)?.phase!=='complete'))return this.attention(task,'平台搜索不完整','部分供应平台未完成搜索；可登录失败平台后重新搜索，或人工对照已返回候选',{supplierCandidates:suppliers,supplierComparison:value,manualReviewNeeded:true});
      const same=this.workflow.state.tasks.find(other=>other.id!==task.id&&other.automation?.supplier?.detailUrl===suppliers[0].detailUrl&&other.automation.state!=='stopped');
      if(same)return this.attention(task,'重复来源','同一供应商商品已关联另一行，保留关系避免重复建款',{duplicateOf:same.id,supplierCandidates:suppliers});
      await this.next(task,'supplier_details',{supplier:suppliers[0],supplierCandidates:suppliers});
    }else if(a.step==='supplier_details'){
      if(!require('../review').canCollectSelectedSupplier(task))return this.attention(task,'未达供应商采集门槛','供应商自动采集须达到92分；低分候选需先看图人工确认并选择，再继续采集该供应商');
      value=await this.result(task,'采集供应商完整商品资料',()=>p.supplierDetails(task));if(!value)return;
      if(task.automation.supplierRefresh){
        const original=task.automation.supplierRefresh.returnStep,patch=require('./supplier-refresh').applyRefresh(task,value);
        await this.workflow.patchAutomation(task.id,patch);
        if(await this.checkSupplierFilter(task))return;
        if(task.automation.facts)return this.attention(task,'供应商资料已更新','已读取供应商资料，原人工填写和尺码裁切保留。'+(patch.supplierRefreshResult.changes.length?'页面信息有变化，请在供货资料核对：'+patch.supplierRefreshResult.changes.join('；'):'可继续原商品。'),{step:original==='mapping'?'mapping':'supplier_facts'});
      }
      await this.next(task,'supplier_facts',{supplierDetails:value,supplierFactsPendingReview:false});
      await this.checkSupplierFilter(task);
    }else if(a.step==='supplier_facts'){
      const confirmed=supplierDetailsConfirmed(task);
      let facts=a.supplierFactsPendingReview?a.facts:null;
      if(!facts){
        await this.workflow.patchAutomation(task.id,{inFlight:{kind:'model',at:new Date().toISOString()}});
        facts=await this.result(task,'模型整理供应商颜色、尺码、成分及供货资料',()=>p.facts(task));if(!facts)return;
      }
      await this.workflow.patchAutomation(task.id,{facts,missing:facts.missing||[],inFlight:null,supplierFactsPendingReview:true,
        ...(task.automation.supplierDetailReview&&!confirmed?{supplierDetailReview:{...task.automation.supplierDetailReview,humanConfirmation:null}}:{})});
      if(await this.checkSupplierFilter(task,{facts}))return;
      if(p.reviewSupplierDetails&&!confirmed){
        value=await this.result(task,'使用多张详情图复核商品结构与工艺',()=>p.reviewSupplierDetails(task));if(!value)return;
        await this.workflow.patchAutomation(task.id,{supplierDetailReview:value});
        if(pendingSupplierDetailReview(task)){
          const reason=value.differences?.length?'发现商品细节差异':'图片证据不足，尚无法确认同款';
          return this.attention(task,'供应商详情未确认同款',reason+'。请在当前待办核对原图和供货商详情图。',{manualReviewNeeded:true});
        }
      }
      const factsReady={supplierFactsPendingReview:false,manualReviewNeeded:false};
      if(facts.missing?.length)return this.attention(task,'供应商资料缺失',facts.missing.join('；'),factsReady);
      if(task.articleNo&&task.articleNo.toUpperCase()!==facts.articleNo?.toUpperCase())return this.attention(task,'货号冲突','表格货号与供应商实际货号不一致，请核对来源后继续',factsReady);
      const collected=hasCompletedCollection(task,facts);
      await this.next(task,collected?'mapping':'marketplace',factsReady,collected?'供货资料已核对，继续整理已采集的互拓资料':'供应商资料已按证据整理');
    }else if(a.step==='marketplace'){
      value=await this.result(task,'确认可采集的淘宝套图链接',()=>p.marketplace(task));if(!value)return;
      if(value.requiresHuman)return this.attention(task,'淘宝套图待人工确认','淘宝候选已按销量优先对比，请对照商品图片确认套图来源后继续',{marketplaceComparison:value});
      if(!value.url)return this.attention(task,'无可靠套图','淘宝未找到可靠同款套图，继续处理下一件');
      await this.next(task,'collection',{marketplace:value,...bypassErpDuplicates(a)},'套图已确认，直接整理到互拓待审核；重复商品由人工在互拓处理');
    }else if(a.step==='duplicate_check'){
      if(a.draftAttempt||a.draftId||a.result?.productId)throw new Error('该任务已有互拓提交记录，请先核对原回执');
      await this.next(task,a.marketplace?.url?'collection':'marketplace',bypassErpDuplicates(a),'旧查重步骤已跳过，继续整理到互拓待审核');
    }else if(collectionSteps.has(a.step)){
      if(taobaoGallery.isTaobaoGallery(a.collectionPolling)){
        try{
          value=await this.result(task,'从原淘宝商品读取主图、色图及详情图',()=>p.collectTaobaoGallery(task));
          if(!value)return;
          await this.next(task,'mapping',{collection:value,
            collectionPolling:{...task.automation.collectionPolling,state:'ready',nextCheckAt:null,lastError:''}},
          '淘宝图库已下载，按互拓完整资料整理当前商品');
        }catch(error){
          if(this.closed||this.signal?.aborted)return;
          const message=error.message||'淘宝图库未能读取';
          await this.attention(task,error.tag||'淘宝图库待补',message,{
            collectionPolling:{...task.automation.collectionPolling,state:'browser_failed',lastError:String(message).slice(0,240)}
          });
        }
        return;
      }
      if(a.step==='collection'&&a.state!=='waiting')await this.workflow.patchAutomation(task.id,{state:'running'},'提交互拓淘宝采集任务');
      try{
        value=await(a.step==='collection_wait'&&p.pollCollection?p.pollCollection(task):p.collect(task));
        if(this.closed||this.signal?.aborted)return;
        if(!value||value.waiting){await this.scheduleCollection(task,value||{});return;}
        await this.next(task,'mapping',{collection:value,collectionPolling:{...task.automation.collectionPolling,state:'ready',nextCheckAt:null,lastCheckedAt:new Date().toISOString(),lastError:''}},'互拓采集资料已取得，继续整理上架资料');
      }catch(error){
        if(this.closed||this.signal?.aborted)throw error;
        if(crawlerFailure(error)&&await this.startTaobaoGallery(task,error.message))return;
        await this.workflow.patchAutomation(task.id,{collectionPolling:{...task.automation.collectionPolling,state:'failed',nextCheckAt:null,lastError:String(error.message||error).slice(0,240)}});throw error;
      }
    }else if(a.step==='mapping'){
      if(supplierChange.submissionExists(a,{allowRejectedHistory:true}))throw new Error('请先核对原互拓提交记录，再处理这件商品。');
      if(a.mappingPrefillRequest){
        const {mappingPrefillRequest}=a;
        await this.workflow.patchAutomation(task.id,{state:'running',inFlight:{kind:'model',at:new Date().toISOString()},
          mappingPrefillRequest:null,waitingReason:'AI 正在预填互拓资料。'},'AI 正在预填互拓资料');
        try{
          const result=await p.prefillMapping(task,mappingPrefillRequest);
          if(this.closed||this.signal?.aborted)return;
          await this.waitForMappingInput(task,{
            ...(result.missing?{missing:result.missing}:{}),
            ...(result.started===false?{mappingPrefillFailure:mappingPrefillRequest.signature}:{})
          },result.message||'请核对当前互拓资料。');
        }catch(error){
          if(this.closed||this.signal?.aborted)throw error;
          await this.waitForMappingInput(task,{mappingPrefillFailure:mappingPrefillRequest.signature},'暂时无法预填互拓资料，请刷新互拓选项后重试。');
        }
        return;
      }
      const direct=typeof p.prepareProduct==='function';
      const completeGallery=a.collection?.origin==='taobao_browser';
      const fieldStep=completeGallery?'按互拓完整资料核对字段':'按互拓类别和字典整理上架资料';
      await this.workflow.patchAutomation(task.id,{inFlight:{kind:'model',at:new Date().toISOString()}});
      value=await this.result(task,fieldStep,()=>p.map(task,{direct}));if(!value)return;
      if(value.missing?.length){
        const remaining=value.missing.slice(0,3).join('、');
        const more=value.missing.length>3?'等 '+value.missing.length+' 项':'';
        return this.waitForMappingInput(task,{mapped:value,missing:value.missing},'仍有待补项。'+remaining+more+'。');
      }
      if(supplierChange.submissionExists(task.automation,{allowRejectedHistory:true}))throw new Error('请先核对原互拓提交记录，再处理这件商品。');
      const attempt=await(direct?p.prepareProduct(value.payload):p.prepare(value.payload));
      await this.next(task,'submit',{mapped:value,missing:[],tags:[],...(direct?{productAttempt:attempt,erpSaveMode:'direct_pending'}:{draftAttempt:attempt})},direct?'已固定待审核商品资料和本机提交检查点':'已固定互拓提交资料及幂等键');
    }else if(a.step==='submit'){
      if(a.productAttempt){
        await this.workflow.patchAutomation(task.id,{inFlight:{kind:'erp-product',key:a.productAttempt.key}});
        value=await this.result(task,'直接保存互拓待审核产品',()=>p.submitProduct(task));if(!value)return;
        if (value.state === 'not_sent') return this.attention(task, '互拓保存请求未发送', value.error, { productSubmission: value });
        if(value.state==='rejected'&&value.code===400)return this.reopenRejectedMapping(task,value);
        if(value.state==='rejected')return this.attention(task,'互拓拒绝资料',value.error,{productSubmission:value});
        await this.next(task,'verify',{productSubmission:value},'查询本次保存的原商品回执，不重复新增');return;
      }
      await this.workflow.patchAutomation(task.id,{inFlight:{kind:'erp',key:a.draftAttempt.key}});
      value=await this.result(task,'保存互拓草稿',()=>p.submit(task));if(!value)return;
      if(value.state==='unknown')return this.attention(task,'互拓回执未知','保存结果未知，保留原请求及幂等键，禁止新建重复商品');
      await this.next(task,'verify',{draftId:value.draftId,result:{draftId:value.draftId,state:'draft_saved'}});
    }else if(a.step==='verify'){
      if(a.productAttempt){
        value=await this.result(task,'回读互拓待审核商品与编号',()=>p.verifyProduct(task));if(!value)return;
        await this.workflow.patchAutomation(task.id,{step:'completed',state:'completed',enabled:false,inFlight:null,error:'',waitingReason:'',tags:['已保存互拓待审核'],result:value},`已保存互拓待审核：${value.productNo}，最终上架由人工完成`);
        await p.onTaskUpdated?.(task);return;
      }
      value=await this.result(task,'回读互拓草稿核验保存结果',()=>p.verify(task));if(!value)return;
      const version=Number(value.draftVersion??value.revision);if(!Number.isInteger(version)||version<1)return this.attention(task,'互拓回执未知','草稿回读缺少有效版本，草稿已保留但无法转换');
      await this.attention(task,'互拓草稿待检查','商品资料已保存到互拓草稿箱。请在软件“互拓草稿箱”查看完整资料和图片，确认后再转入待审核。',{step:'draft_review',enabled:false,draftVersion:version,draftId:String(a.draftId),result:{...(a.result||{}),draftId:String(a.draftId),state:'draft_saved',productName:value.productName||value.productTypeName||'',articleNo:value.articleNo||task.automation.facts?.articleNo||task.articleNo||'',supplierName:value.supplierName||task.automation.facts?.supplierName||''},tags:['互拓草稿待检查']});return;
    }else if(a.step==='convert'){
      await this.next(task,'verify',{},'旧任务转换步骤改为先回读草稿，等待人工检查后再转入待审核');
    }else if(a.step==='draft_review'){
      return this.attention(task,'互拓草稿待检查','商品资料已保存在互拓草稿箱，请在草稿箱中查看并人工确认。',{enabled:false,tags:['互拓草稿待检查']});
    }
    else if(a.step==='completed'){await this.workflow.patchAutomation(task.id,{state:'completed',inFlight:null},'自动买手流程完成，互拓回执与原表行已关联');await p.onTaskUpdated?.(task);}
    else throw new Error('未知买手流程步骤');
  }
  async close(){this.closed=true;clearInterval(this.timer);}
}
module.exports={BuyerEngine,reliable,confirmedSupplierArticleNo,hasCompletedCollection,supplierDetailToken,supplierDetailsConfirmed,pendingSupplierDetailReview};
