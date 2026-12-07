(function(){
  const $=id=>document.getElementById(id),esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let workspaceUser='';
  const workspacePanels={table:$('onlineTableGrid').closest('section.online-table-panel'),progress:$('buyerTaskList').closest('section'),import:$('buyerImportTable').closest('section.buyer-table-entry')};
  for(const [key,panel] of Object.entries(workspacePanels)){panel.id={table:'buyerTablePanel',progress:'buyerProgressPanel',import:'buyerImportPanel'}[key];panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',{table:'buyerTabTable',progress:'buyerTabProgress',import:'buyerTabImport'}[key]);}
  function selectWorkspace(key){
    if(!workspacePanels[key])key='table';
    for(const [name,panel] of Object.entries(workspacePanels))panel.hidden=name!==key;
    document.querySelector('.buyer-manual-entry').hidden=key!=='import';document.querySelector('.buyer-boundary').hidden=key!=='import';
    for(const button of $('buyerWorkspaceTabs').querySelectorAll('[data-buyer-tab]')){const selected=button.dataset.buyerTab===key;button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;}
    if(workspaceUser)sessionStorage.setItem('buyer-workspace-page:'+workspaceUser,key);
  }
  window.BuyerWorkspaceUI={select:selectWorkspace};
  $('buyerWorkspaceTabs').addEventListener('click',event=>{const button=event.target.closest('[data-buyer-tab]');if(button)selectWorkspace(button.dataset.buyerTab);});
  $('buyerWorkspaceTabs').addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const tabs=[...$('buyerWorkspaceTabs').querySelectorAll('button')],index=tabs.indexOf(document.activeElement),next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;selectWorkspace(tabs[next].dataset.buyerTab);tabs[next].focus();});
  for(const id of ['buyerImportTable','buyerAddLink','buyerAutoStart','buyerAutoPause','buyerAutoResume','buyerExportRows'])$('buyerWorkspaceActions').append($(id));
  for(const id of ['buyerAutoSummary','buyerAutoQueueState','buyerAutoConnections','buyerAutoSetup','buyerAutoMessage','buyerMessage'])$('buyerWorkspaceStatus').append($(id));
  const tools=document.createElement('details');tools.className='buyer-table-tools';tools.innerHTML='<summary>筛选、定位与表格工具</summary>';
  const tablePanel=workspacePanels.table,viewport=$('onlineTableViewport');tablePanel.insertBefore(tools,viewport);
  tablePanel.querySelector('.section-heading').append($('buyerOpenWebTable'));
  for(const node of [$('onlineTableHint'),tablePanel.querySelector('.online-table-search')])tools.append(node);
  for(const id of ['onlineTableHealth','onlineTableHistory','onlineTableImportLocal','onlineTableExport'])tools.append($(id));
  for(const id of ['onlineTableSearchButton','onlineTableGoButton'])$(id).addEventListener('click',()=>{tools.open=true;});
  selectWorkspace('table');
  $('buyerOpenWebTable').addEventListener('click',()=>void window.desktop.openBuyerWebTable().catch(error=>notify(errorText(error),true)));
  const steps={source:'打开商品网页并读取主图',supplier_search:'四平台搜货',supplier_compare:'模型核对供应商',supplier_details:'采集供应商资料',supplier_facts:'整理供货资料',marketplace:'匹配套图',duplicate_check:'继续整理互拓资料',collection:'提交互拓采集',collection_wait:'等待互拓采集结果',mapping:'整理上架资料',submit:'保存互拓待审核',verify:'回读核验',draft_review:'在软件草稿箱人工检查',convert:'确认转入互拓待审核',completed:'完成'};
  const stageGroups=[['读取链接图片',['source']],['寻找供应商',['supplier_search','supplier_compare']],['取得供货资料',['supplier_details','supplier_facts']],['核对套图',['marketplace','duplicate_check']],['互拓采集',['collection','collection_wait']],['整理互拓资料',['mapping','submit','verify']],['互拓待审核',['draft_review','convert','completed']]];
  let snapshot=null,preview=null,busy=false,currentTask=null,settingsSignature='',onlineOffset=0,onlineNextOffset=null,onlineRows=[],onlineTables=[],onlineTableUser='',onlineTableLoading=null,historyNext=null,onlineSearch='',onlineBlankRows=[],onlineTableInfo=null,onlineFindResult=null,onlineLoadingRows=false;
  const supplierPreviewPages=new Map(),supplierPreviewBusy=new Set(),supplierPreviewQueued=new Set(),expandedSupplierEvidence=new Map(),allSupplierEvidence=new Set(),supplierRetrySelections=new Map(),erpSupplierPickerStates=new Map();
  const candidateRestriction=(task,item)=>FindCandidatePolicy.restriction(item,snapshot?.buyerSettings?.candidateFilters,task?.automation?.hangzhouChoices||{});
  const candidateVisible=(item,task)=>!candidateRestriction(task,item)?.reason;
  const supplierRestriction=(task,facts)=>FindCandidatePolicy.supplierRestriction(task,snapshot?.buyerSettings?.candidateFilters,facts,task.automation.hangzhouChoices||{});
  const visiblePlatforms=keys=>FindCandidatePolicy.enabledPlatforms(keys,snapshot?.buyerSettings?.candidateFilters);
  let filterSettingsRendered='';
  const dirtyRows=new Set();
  let detailChromeSignature='',detailPaused=null,detailDirty=false,mappingContinuation='';
  const formMemory=new Map();
  function captureCurrentForm(){if(!currentTask)return null;const mapping=$('buyerMappingExceptions');if(mapping?.mappingDraft)return mapping.mappingDraft();const form=$('buyerSupplyFactsForm');if(!form)return null;return{kind:'supply',binding:currentTask.formDraftBindings?.supply,data:Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,String(value)]))};}
  async function saveCurrentFormDraft(){const draft=captureCurrentForm();if(!draft)throw Error('当前表单尚未加载，请稍候再暂存');await window.desktop.saveBuyerFormDraft(currentTask.id,draft);formMemory.set(currentTask.id,draft);detailDirty=false;return draft;}
  async function confirmRecollect(){return new Promise(resolve=>{let d=$('buyerRecollectConfirm');if(!d){d=document.createElement('dialog');d.id='buyerRecollectConfirm';d.className='confirm-dialog';document.body.append(d);}d.innerHTML='<h3>重新读取当前商家的全部资料？</h3><p>会重新访问当前商品页面。取得新结果前保留原资料；人工填写和有效尺码裁切保留，新旧货号或价格变化会列出供核对。仅需补图时可取消，使用“补读供应商图片”。</p><div class="dialog-actions"><button type="button" class="secondary">取消</button><button type="button">确认全部重读</button></div>';const finish=value=>{d.close();resolve(value);};d.querySelector('button').onclick=()=>finish(false);d.querySelectorAll('button')[1].onclick=()=>finish(true);d.oncancel=e=>{e.preventDefault();finish(false);};d.showModal();});}
  async function requestLeave(proceed){
    if(!detailDirty){await proceed();return;}
    let d=$('buyerUnsavedDialog');if(d?.open)return;if(!d){d=document.createElement('dialog');d.id='buyerUnsavedDialog';d.className='confirm-dialog';document.body.append(d);}
    d.innerHTML='<h3>当前商品有未保存的输入</h3><p>暂存只保存在本机，不继续任务，也不提交互拓。</p><p role="alert" class="message"></p><div class="dialog-actions"><button type="button" class="secondary" data-choice="stay">继续编辑</button><button type="button" class="secondary" data-choice="discard">放弃修改</button><button type="button" data-choice="save">暂存并离开</button></div>';
    d.querySelector('[data-choice=stay]').onclick=()=>d.close();d.querySelector('[data-choice=discard]').onclick=async()=>{try{const form=captureCurrentForm();if(form)await window.desktop.discardBuyerFormDraft(currentTask.id,form.kind);formMemory.delete(currentTask.id);detailDirty=false;d.close();await proceed();}catch(e){d.querySelector('[role=alert]').textContent=errorText(e);}};
    d.querySelector('[data-choice=save]').onclick=async()=>{const button=d.querySelector('[data-choice=save]');button.disabled=true;try{await saveCurrentFormDraft();d.close();await proceed();}catch(e){d.querySelector('[role=alert]').textContent=errorText(e);}finally{button.disabled=false;}};d.showModal();
  }
  let detailImageTask='';
  const makeBlankRows=count=>Array.from({length:count},()=>({id:`new-${crypto.randomUUID()}`,articleNo:'',sourceType:'',sourceUrl:'',title:'',note:'',humanStatus:'pending',version:0,isNew:true}));
  const onlineExtraFields=[['selectDate','选品日期（如 11.7）'],['tableId','表格ID（用于商品目录）'],['supplierName','供应商'],['externalCode','运营商品编码'],['selectOperator','选品操作人'],['buyerOperator','买手操作人'],['shopName','店铺名'],['sales7d','近7天销量'],['peerPrice','同行销售价'],['peerLocation','同行发货地'],['goodsCost','货品成本（原表）'],['warehouse','发货仓']];
  $('onlineExtraFields').innerHTML=onlineExtraFields.map(([key,label])=>`<label>${label}<input id="onlineField_${key}" maxlength="200" ${key==='tableId'?'placeholder="留空自动编号"':''}></label>`).join('');
  const errorText=error=>String(error?.message||error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'');
  const notify=(message,error=false)=>{for(const id of ['buyerAutoMessage','buyerConfigMessage']){if($(id)){$(id).textContent=message;$(id).classList.toggle('message-ok',!error);}}};
  async function action(button,fn){
    const online=button.id.startsWith('online')||!!button.closest('.online-table-panel,#onlineHistoryDialog,#onlineAddRowDialog');
    if(busy||(online&&onlineLoadingRows))return;
    busy=true;button.disabled=true;if(online)$('onlineTableGrid').inert=true;
    try{const message=await fn();if(message){notify(message);if(online)onlineMessage(message+(dirtyRows.size?' 仍有未保存输入，请保存或撤销。':''));}busy=false;const current=await window.desktop.snapshot();render(current);window.BuyerUI?.render(current);}
    catch(error){const message=errorText(error);notify(message,true);if(online)onlineMessage(message,true);if($('onlineAddDialog')?.open)$('onlineAddMessage').textContent=message;if($('onlineHistoryDialog')?.open)$('onlineHistoryMessage').textContent=message;if($('buyerAutoDetailDialog').open){$('buyerDetailNotice').textContent=message;$('buyerDetailNotice').classList.remove('message-ok');}}
    finally{busy=false;if(online)$('onlineTableGrid').inert=false;button.disabled=(button.id==='onlineTableSearchPrev'||button.id==='onlineTableSearchNext')?!onlineFindResult?.total:false;}
  }
  const taskMessage=a=>a.error||a.waitingReason||(a.state==='attention'&&a.step==='mapping'?'待补互拓资料':a.state==='waiting'?'等待平台或模型返回结果':a.state==='completed'?'自动买手流程已完成':snapshot?.buyerAutomation?.paused?(snapshot.buyerAutomation.singleTaskIds||[]).includes(currentTask?.id)?'正在仅处理当前商品，其他队列保持暂停':'全部队列已暂停；可仅继续当前商品或继续全部队列':a.state==='queued'?'等待自动队列处理':'任务正在按步骤自动处理');
  function collectionActions(task){
    if(task.readOnly||!['collection','collection_wait'].includes(task.automation?.step))return '';
    const a = task.automation, paused = snapshot?.buyerAutomation?.paused;
    const stopped = ['attention','stopped'].includes(a.state);
    const usingGallery = a.collectionPolling?.source==='taobao_browser';
    const marketplaceUrl = a.marketplace?.url||task.marketplaceCandidate?.url||(task.sourceType==='taobao'?task.sourceUrl:'');
    const canSwitch = marketplaceUrl&&['waiting','attention','stopped'].includes(a.state)&&!a.tags?.includes('采集记录冲突');
    const pausedHere = paused&&!snapshot?.buyerAutomation?.singleTaskIds?.includes(task.id);
    const retryPreflight = !usingGallery && a.step === 'collection' && !a.collectionExternalId
      && (stopped || ['queued','waiting'].includes(a.state) && a.collectionPolling?.state === 'query_error');
    const queryButton = a.collectionExternalId && (!usingGallery || stopped || pausedHere)
      ? `<button type="button" class="secondary buyer-collection-query">${stopped ? '重试查询原记录' : '立即查询采集结果'}</button>`
      : '';
    const galleryButton = usingGallery
      ? stopped || pausedHere
        ? '<button type="button" class="secondary buyer-collection-taobao">继续从淘宝补采</button>' : ''
      : canSwitch ? '<button type="button" class="secondary buyer-collection-taobao">从淘宝补采完整资料</button>' : '';
    const openPage = usingGallery && stopped && marketplaceUrl
      ? `<button type="button" class="secondary buyer-open-source" data-url="${esc(marketplaceUrl)}">打开原淘宝商品检查</button>` : '';
    const retryButton = retryPreflight ? '<button type="button" class="secondary buyer-detail-retry">立即重试采集</button>'
      : !usingGallery && a.collectionExternalId && stopped ? '<button type="button" class="secondary buyer-detail-retry">仅继续当前商品</button>' : '';
    const resumeButton = paused ? '<button type="button" class="secondary buyer-detail-resume">继续全部队列</button>' : '';
    const note = usingGallery ? '沿用当前商品和已确认的套图。缺少图片或必填资料时会停在待处理。'
      : a.collectionExternalId ? '仅查询本商品原采集记录。'
      : retryPreflight ? '先查同一商品，确认无采集记录后再提交。' : '';
    return `<div class="buyer-task-actions buyer-collection-actions">${queryButton}${galleryButton}${openPage}${retryButton}${resumeButton}${note ? `<small>${note}</small>` : ''}</div>`;
  }
  function detailRetryActions(task) {
    const a = task.automation;
    if (task.readOnly || a.state !== 'attention' || ['collection','collection_wait'].includes(a.step)) return '';
    if (a.step === 'draft_review') return '<div class="buyer-task-actions"><button type="button" class="secondary buyer-open-drafts">打开互拓草稿箱</button></div>';
    const label = a.tags?.includes('淘宝图库上传待继续') ? '重试上传淘宝图片'
      : a.productSubmission?.state === 'not_sent' ? '重试保存到待审核'
      : a.step === 'verify' && a.productAttempt ? '重试查询待审核回执' : '仅继续当前商品 / 重试未完成项';
    return `<div class="buyer-task-actions"><button type="button" class="secondary buyer-detail-retry">${label}</button></div>`;
  }
  function helpActions(task,detail=false){
    if(task.readOnly)return '';
    const a=task.automation;
    if(['collection','collection_wait'].includes(a?.step))return detail ? '' : collectionActions(task);
    if(snapshot?.buyerAutomation?.paused&&['waiting','queued'].includes(a?.state))return '<div class="buyer-task-actions"><button type="button" class="secondary buyer-detail-resume">继续全部队列</button></div>';
    if(a?.step==='marketplace'&&['waiting','attention'].includes(a.state)&&(task.marketplaceSearch?.recovery?.kind==='taobao_verification'||/淘宝.*(?:安全验证|图搜|登录)/.test(a.error||task.marketplaceSearch?.error||'')))return '<div class="buyer-task-actions buyer-recovery-actions"><button type="button" class="secondary buyer-taobao-verification">打开淘宝验证页</button><small>在运行插件的浏览器打开；若接口未提供验证链接，将打开淘宝搜图页。完成后点击“继续原任务”。</small></div>';
    if(!a||!['source','supplier_search','supplier_compare','supplier_details'].includes(a.step)||!['waiting','attention'].includes(a.state))return '';
    const message=[a.error,a.waitingReason,...(a.tags||[])].join(' '),urls={wsy:'https://www.wsy.com/',zwd:'https://stu.17zwd.com/',qcc:'https://www.17qcc.com/',e3hui:'https://www.e3hui.cn/'},failed=(a.platformResults||[]).find(row=>row.phase==='failed'||row.phase==='manual_required'),page=a.step==='supplier_details'?a.supplier?.detailUrl:task.sourceUrl;
    return `<div class="buyer-task-actions buyer-recovery-actions">${/插件|浏览器|回执/.test(message)?'<button type="button" class="secondary buyer-plugin-help">查看插件更新与连接步骤</button>':''}${a.step==='supplier_search'&&failed?`<button type="button" class="secondary buyer-platform-login" data-platform="${esc(failed.key)}">打开${esc(platformLabels[failed.key]||'供应商')}登录页</button>`:''}${page?`<button type="button" class="secondary buyer-open-source" data-url="${esc(page)}">打开商品页面检查登录</button>`:''}${detail&&a.state==='attention'?`<button type="button" class="secondary buyer-detail-retry">${a.step==='supplier_search'?'登录后重新搜供应商':a.step==='supplier_compare'?'重试未完成对比':'处理后继续原任务'}</button>`:''}</div>`;
  }
  const platformLabels={wsy:'网商园',zwd:'17网',qcc:'青创网',e3hui:'衣衫汇'};
  const platformPhase=row=>({complete:'已完成',partial:'部分完成',failed:'未完成',manual_required:'需要人工登录或验证'})[row.phase]||row.phase||'状态未知';
  function supplierDiagnostics(task){
    const a=task.automation,savedRows=a.platformResults?.length?a.platformResults:a.checkpoints?.search?.result?.records||[],rows=visiblePlatforms(Object.keys(platformLabels)).map(key=>savedRows.find(row=>row.key===key)||{key,phase:'unknown'}),incomplete=rows.filter(row=>row.phase!=='complete'),eligible=incomplete.map(row=>row.key);
    const chosen=supplierRetrySelections.has(task.id)?supplierRetrySelections.get(task.id).filter(key=>eligible.includes(key)):eligible;
    const jobId=a.checkpoints?.supplierComparison?.jobId||a.comparisonJobId,job=snapshot?.jobs?.find(row=>row.id===jobId),editable=['supplier_search','supplier_compare'].includes(a.step)&&['attention','stopped'].includes(a.state)&&!['queued','processing'].includes(job?.status);
    return '<section id="buyerDetailPlatforms" class="buyer-platform-diagnostics"><h3>供应平台搜索状态</h3><p class="muted">勾选未完成的网站补搜；已完成的网站和已有候选保留。成功返回0条也算搜索完成。</p><div class="buyer-platform-list">'+rows.map(row=>{
      const received=Number.isSafeInteger(row.receivedCount)?row.receivedCount:null,report=row.total==null||row.phase==='failed'?'未知':row.total,complete=row.phase==='complete';
      const groups=(row.searchGroups||[]).map(group=>`${group.type==='accurate'?'准确搜':'相似搜'}${group.phase==='failed'?'失败':`报告 ${group.reportedTotal??'未知'} / 返回 ${group.receivedCount}`}`).join('；');
      const diagnostics=row.diagnostics||{},uncertainQcc=row.key==='qcc'&&diagnostics.failureKind==='timeout'&&diagnostics.retryable===false;
      const diagnosticText=[diagnostics.stage?`阶段 ${diagnostics.stage}`:'',diagnostics.timeoutStage?`超时阶段 ${diagnostics.timeoutStage}`:'',diagnostics.elapsedMs?`耗时 ${Math.ceil(diagnostics.elapsedMs/1000)} 秒`:''].filter(Boolean).join(' · ');
      return `<article class="buyer-platform-state" data-platform-state="${esc(row.key)}"><div><label class="buyer-platform-retry-choice"><input type="checkbox" data-supplier-retry-platform="${esc(row.key)}" aria-label="补搜${esc(platformLabels[row.key])}" ${!complete&&chosen.includes(row.key)?'checked':''} ${complete||!editable?'disabled':''}><strong>${esc(platformLabels[row.key])}</strong>${complete?'<span class="muted">已完成，保留结果</span>':''}</label><small>${esc(platformPhase(row))} · ${received===null?'返回数未保存':`本次收到 ${received} 条`} · ${row.key==='zwd'&&row.searchGroups?.length>1?'两组报告合计（可能重复）':'平台报告总数'} ${esc(report)}${Number.isSafeInteger(row.acceptedCount)?` · 已保留候选 ${row.acceptedCount} 条`:''}</small>${groups?'<small>'+esc(groups)+'</small>':''}${diagnosticText?'<small>'+esc(diagnosticText)+'</small>':''}${row.message?'<p>'+esc(row.message)+'</p>':''}${uncertainQcc?'<small>请求可能已被平台处理。请先打开页面核对，再手动补搜；不会自动重发。</small>':''}</div>${!complete?`<div class="buyer-platform-actions"><button type="button" class="secondary buyer-platform-login" data-platform="${esc(row.key)}">打开${esc(platformLabels[row.key])}核对</button><button type="button" class="secondary buyer-retry-platform-search" data-platform="${esc(row.key)}" ${editable?'':'disabled'}>仅补搜${esc(platformLabels[row.key])}</button></div>`:''}</article>`;
    }).join('')+'</div>'+(incomplete.length?`<div class="buyer-task-actions"><button type="button" class="buyer-retry-platform-search buyer-retry-selected-platforms" ${editable&&chosen.length?'':'disabled'}>补搜所选未完成平台（${chosen.length}）</button><small>新商品去重追加，仅识别新增候选；保留已有模型结果和人工结论。</small></div>`:`<p class="muted">${rows.length?'当前启用的平台均已完成，无需重复搜索。':'所有供应平台均已在设置中隐藏，请先调整过滤设置。'}</p>`)+'</section>';
  }
  function hangzhouChoiceButton(restriction,choice,{selected=false,label}={}){
    return `<button type="button" class="secondary buyer-hangzhou-choice" data-location-key="${esc(restriction.candidateKey)}" data-location="${esc(restriction.location)}" data-choice="${choice}" ${selected?'data-current-supplier="true"':''}>${label||(choice==='hide'?'确认隐藏':'保留此款')}</button>`;
  }
  function hangzhouCandidatePanel(task,rows){
    if(task.automation.step!=='supplier_compare')return '';
    const pending=rows.filter(row=>row.location?.hangzhou==='pending'),hidden=rows.filter(row=>row.location?.hangzhou==='hide');
    if(!pending.length&&!hidden.length)return '';
    const canChoose=['attention','waiting','stopped'].includes(task.automation.state);
    const itemList=(list,isHidden)=>`<ul class="buyer-hangzhou-list">${list.map(({item,location})=>`<li><div><strong>${esc(item.shopName||platformLabels[item.platform]||item.platform)}</strong><p>${esc(item.title||item.goodsId||'候选商品')}</p><small>${esc(location.location)}</small></div><div class="buyer-task-actions"><button type="button" class="secondary buyer-open-candidate" data-url="${esc(item.detailUrl)}">查看商品</button>${canChoose?hangzhouChoiceButton(location,'keep',{label:isHidden?'恢复并保留':'保留此款'}):''}${canChoose&&!isHidden?hangzhouChoiceButton(location,'hide'):''}</div></li>`).join('')}</ul>`;
    return `<div class="buyer-hangzhou-panel">${pending.length?`<h4>${pending.length} 款杭州发货，待确认</h4><p>可以先核对其他候选。保留后，这款也会加入比对。</p>${itemList(pending,false)}`:''}${hidden.length?`<details><summary>已隐藏的杭州款（${hidden.length}）</summary>${itemList(hidden,true)}</details>`:''}</div>`;
  }
  function currentSupplierLocation(task,restriction){
    if(!restriction)return '';
    if(restriction.hangzhou==='keep')return `<section class="buyer-supplier-location"><strong>杭州发货 · 已保留</strong><p>${esc(restriction.location)}</p></section>`;
    if(restriction.hangzhou==='pending'){
      const choices=task.readOnly||task.automation.state==='running'?'':`<div class="buyer-task-actions">${hangzhouChoiceButton(restriction,'keep',{selected:true})}${hangzhouChoiceButton(restriction,'hide',{selected:true,label:'确认隐藏并换供应商'})}</div>`;
      return `<section class="buyer-supplier-filter-warning buyer-hangzhou-prompt" role="status"><h3>当前供应商从杭州发货</h3><p>${esc(restriction.location)}。请选择是否保留这款。</p>${choices}</section>`;
    }
    return `<section class="buyer-supplier-filter-warning" role="alert"><h3>当前供应商已隐藏</h3><p>${esc(restriction.reason)}${restriction.location?' · '+esc(restriction.location):''}</p><div class="buyer-task-actions"><button type="button" class="buyer-filter-change">返回候选重新选择供应商</button>${restriction.hangzhou==='hide'?hangzhouChoiceButton(restriction,'keep',{selected:true,label:'恢复并保留'}):''}</div></section>`;
  }
  async function chooseHangzhou(button){
    const id=currentTask.id,selected=button.dataset.currentSupplier==='true',choice=button.dataset.choice;
    const warehouse=selected&&button.closest('.buyer-supplier-filter-inline')?$('buyerSupplyFactsForm')?.elements.warehouse.value:undefined;
    const input={selected,choice,candidateKey:button.dataset.locationKey,location:button.dataset.location,warehouse};
    const run=async()=>{
      if(currentTask?.id!==id)return;
      const keepEditing=selected&&choice==='keep'&&detailDirty;
      const result=await window.desktop.decideBuyerHangzhou(id,input);
      snapshot=await window.desktop.snapshot();
      if(currentTask?.id!==id||!$('buyerAutoDetailDialog').open)return;
      showDetail(await window.desktop.buyerTaskDetail(id));
      if(keepEditing)detailDirty=true;
      const notice=$('buyerDetailNotice');
      notice.textContent=result.reason?'已隐藏当前供应商。'+result.reason
        :choice==='hide'?'已隐藏这款杭州发货候选。'
        :result.continued?'已保留这款，正在继续处理原商品。':'已保留这款杭州发货候选。';
      notice.classList.toggle('message-ok',!result.reason);
    };
    if(selected&&choice==='hide'&&detailDirty)await requestLeave(run);
    else await run();
  }
  function supplierComparisonPanel(task){
    if(task.readOnly)return '';
    const a=task.automation;if(!(['supplier_search','supplier_compare'].includes(a.step)||a.step==='supplier_facts'&&a.supplierDetailReview)||!['attention','waiting','running'].includes(a.state))return '';
    const candidates=(a.searchCandidates||[]).slice(0,500),compared=(a.supplierComparison?.items||a.checkpoints?.supplierComparison?.result?.items||[]).map(row=>a.supplierDetailReview&&row.detailUrl===a.supplier?.detailUrl?{...row,visualComparison:a.supplierDetailReview}:row),selected=new Set((a.supplierCandidates||[]).map(row=>row.platform+'|'+row.detailUrl)),sourceTitle=task.sourceType==='image'?'商品原图':'商品链接图片';
    if(!candidates.length)return `<section id="buyerDetailCandidates" class="buyer-visual-review"><h3>供应商搜索未返回候选</h3><p class="muted">请查看失败平台，完成登录或验证后重新搜索；不会直接把商品判为不同款。</p>${supplierDiagnostics(task)}</section>`;
    const rows=candidates.map((item,index)=>{
      const judgment=compared.find(row=>row.platform===item.platform&&row.detailUrl===item.detailUrl)||item;
      return {item,index,judgment,location:candidateRestriction(task,{...item,...judgment})};
    });
    const locationPanel=hangzhouCandidatePanel(task,rows);
    const ranked=rows.filter(row=>!row.location?.reason).sort((left,right)=>FindReview.compareSupplierScores(left.judgment,right.judgment)||left.index-right.index);
    const hiddenCount=rows.filter(row=>row.location?.reason&&row.location.hangzhou!=='pending').length;
    if(!ranked.length)return `<section id="buyerDetailCandidates" class="buyer-visual-review">${locationPanel||'<h3>当前没有可见供应商候选</h3>'}${hiddenCount?'<p>已隐藏 '+hiddenCount+' 个候选，可调整发货地或平台设置。</p>':''}${supplierDiagnostics(task)}</section>`;
    const page=Math.min(supplierPreviewPages.get(task.id)||0,Math.floor((ranked.length-1)/4)),start=page*4,visible=ranked.slice(start,start+4),jobId=a.checkpoints?.supplierComparison?.jobId||a.comparisonJobId||'';
    supplierPreviewPages.set(task.id,page);
    const cards=visible.map(({item,index,location})=>{const verdict=compared.find(row=>row.platform===item.platform&&row.detailUrl===item.detailUrl),decision=verdict?.visualComparison?.verdict||'',reliableIndex=(a.supplierCandidates||[]).findIndex(row=>row.platform===item.platform&&row.detailUrl===item.detailUrl),rejected=(a.rejectedSupplierCandidates||[]).some(row=>row.platform===item.platform&&row.detailUrl===item.detailUrl),human=FindReview.decision((a.supplierComparison?.items||[]).find(row=>row.platform===item.platform&&row.detailUrl===item.detailUrl)||item),status=human?({likely_same:'人工已确认同款',different:'人工已排除',uncertain:'人工暂不判断'}[human.verdict]):rejected?'你已人工排除此候选':decision?({likely_same:'模型建议疑似同款',similar:'模型建议相似款',different:'模型建议不同款',uncertain:'模型无法判断'}[decision]||'模型已有结果'):verdict?.imageSimilarityError?'模型未完成识别':'等待模型识别';
      const eligible=FindReview.canCollectSupplierDetails(verdict||item);
      const jobIndex=(snapshot?.jobs?.find(job=>job.id===jobId)?.items||a.supplierComparison?.items||[]).findIndex(row=>row.platform===item.platform&&row.detailUrl===item.detailUrl&&row.imageUrl===item.imageUrl);
      const reviewButton=`<button type="button" class="buyer-supplier-review buyer-supplier-choice" data-index="${index}" data-job="${esc(jobId)}" data-job-index="${jobIndex}" data-model-ready="${a.state==='attention'&&jobIndex>=0}" ${a.state==='attention'&&jobIndex>=0?'':'disabled'}>${human?'查看 / 修改人工结论':'看图核对并选择供应商'}</button>`;
      const choice=reviewButton+(rejected||human?`<button type="button" class="secondary buyer-restore-candidate" data-index="${index}">撤销人工结论</button>`:`<button type="button" class="secondary buyer-reject-candidate" data-index="${index}" ${a.state==='attention'&&jobIndex>=0?'':'disabled'}>排除此候选</button><button type="button" class="secondary buyer-defer-candidate" data-index="${index}" ${a.state==='attention'&&jobIndex>=0?'':'disabled'}>暂不判断</button>`);

      const conflicts=FindReview.constructionDifferences(verdict||item);
      return `<article class="buyer-compare-candidate ${rejected?'buyer-candidate-rejected':''}" data-candidate="${index}"><div class="buyer-compare-image-wrap"><img class="buyer-compare-image" data-preview-index="${index}" alt="${esc(platformLabels[item.platform]||item.platform)}供应商候选图" loading="lazy"><span class="buyer-image-loading">正在取得对照图…</span></div><div class="buyer-compare-copy"><strong>${esc(platformLabels[item.platform]||item.platform)} · ${esc(item.shopName||item.title||'供应商候选')}</strong><small>${esc(item.title||'')}${item.price!=null?` · ¥${esc(item.price)}`:''}</small><small>${esc(status)}${verdict?.visualComparison?.score!=null?` · ${esc(verdict.visualComparison.score)}/100`:''}</small>${item.address?`<small>发货地：${esc(item.address)}</small>`:''}${verdict?.visualComparison?.differences?.length?`<small>差异：${esc(verdict.visualComparison.differences.slice(0,1).join('；'))}</small>`:''}${verdict?.visualComparison?.uncertainties?.length?`<small>待核实：${esc(verdict.visualComparison.uncertainties.slice(0,1).join('；'))}</small>`:''}${conflicts.length?`<small class="buyer-auto-error">需重点核对针织或面料工艺差异，请进入看图审核。</small>`:''}${verdict?.imageSimilarityError?`<small class="buyer-auto-error">${esc(verdict.imageSimilarityError)}</small>`:''}<div class="buyer-task-actions"><button type="button" class="secondary buyer-open-candidate" data-url="${esc(item.detailUrl)}">打开候选商品页</button>${location?.hangzhou==='keep'?`<p class="buyer-supplier-location">杭州发货 · 已保留${location.location?' · '+esc(location.location):''}</p>`:''}${choice}</div><details class="buyer-link-gallery-block" name="buyer-supplier-evidence" data-supplier-evidence="${index}" ${expandedSupplierEvidence.get(task.id)===index?'open':''}><summary>查看此候选详情图</summary><button type="button" class="secondary buyer-load-gallery" data-index="${index}" data-collection-eligible="${eligible&&!rejected}" ${eligible&&!rejected?'':'disabled'}>${eligible&&!rejected?'读取链接全部图片':'未达92分或已排除，不自动采集'}</button><small data-candidate-gallery-status="${index}">主图只能作初筛，正在准备详情图对照</small><div class="buyer-gallery-grid" data-candidate-gallery="${index}"></div></details></div></article>`;}).join('');
    return `<section id="buyerDetailCandidates" class="buyer-visual-review">${locationPanel}<div class="section-heading"><div><h3>对照商品图片，人工选择供应商</h3>${a.supplierChangePendingSelection?'<p class="buyer-auto-error">已返回重新选择：此前看图结论保留，但不代表本次已选供货商。请明确选择另一家或重新确认。</p>':''}<p class="muted">候选按模型匹配分从高到低排列；仅展开正在核对的候选，92分及以上且未被排除时可自动读取新的详情图。低分候选先查看主图或缓存，人工确认并选择后只采集这家供应商；未识别项需先完成比对。点击已有图片可放大。先比较针织组织、纹路密度和面料结构，再确认是否同款。点击“看图核对并选择供应商”完成统一审核，人工结论与比对记录同步。</p></div>${jobId?'<button type="button" class="secondary buyer-open-comparison" data-job="'+esc(jobId)+'">查看本商品比对记录</button>':''}</div><div class="buyer-source-gallery-block"><strong>${esc(sourceTitle)}（${esc(task.automation?.source?.images?.length||task.automation?.checkpoints?.source?.result?.images?.length||1)}张）</strong><div class="buyer-gallery-grid buyer-source-gallery" data-source-gallery></div><small data-source-preview-state>正在读取商品图集…</small><button type="button" class="secondary buyer-source-gallery-retry" hidden>重试加载未成功图片</button></div><div class="buyer-source-compare"><div class="buyer-source-compare-list"><strong>供应商候选（${ranked.length}，已隐藏 ${hiddenCount}）</strong><div class="buyer-compare-grid">${cards}</div><div class="buyer-candidate-pagination"><button type="button" class="secondary buyer-more-candidates" data-next="${page-1}" ${page===0?'disabled':''}>上一组</button><small>第 ${start+1}–${start+visible.length} / ${ranked.length} 个可见候选</small><button type="button" class="secondary buyer-more-candidates" data-next="${page+1}" ${start+visible.length>=ranked.length?'disabled':''}>下一组</button></div></div></div><p class="buyer-manual-caution">无法分辨时可以保留待处理。请确认款式一致后再点击“确认该供应商并继续”。</p>${supplierDiagnostics(task)}</section>`;
  }
  function marketplaceComparisonPanel(task){
    if(task.readOnly||task.automation.step!=='marketplace'||!task.marketplaceCandidates?.length)return '';
    const a=task.automation,jobId=a.checkpoints?.marketplaceComparison?.jobId||a.marketplaceComparisonJobId||task.marketplaceSearch?.jobId||'',job=(snapshot?.jobs||[]).find(row=>row.id===jobId),compared=job?.items||a.marketplaceComparison?.items||[];
    const rows=task.marketplaceCandidates.map((item,index)=>({item,index,ranked:{...item,...(compared.find(row=>row.detailUrl===item.detailUrl)||{}),platform:'taobao',...TaobaoSales.fields(item)}})).filter(row=>candidateVisible(row.ranked)).sort((a,b)=>FindReview.compareTaobao(a.ranked,b.ranked)||a.index-b.index),page=Math.min(supplierPreviewPages.get('taobao:'+task.id)||0,Math.floor((rows.length-1)/4)),start=page*4;
    const cards=rows.slice(start,start+4).map(({item,index})=>{const verdict=compared.find(row=>row.detailUrl===item.detailUrl),jobIndex=job?.items.findIndex(row=>row.detailUrl===item.detailUrl),ready=jobIndex>=0&&!!FindReview.comparison(verdict),locked=job&&['queued','processing'].includes(job.status);return `<article class="buyer-compare-candidate" data-candidate="${index}"><div class="buyer-compare-image-wrap"><img class="buyer-compare-image" data-preview-index="${index}" alt="淘宝候选商品图" loading="lazy"><span class="buyer-image-loading">正在取得对照图…</span></div><div class="buyer-compare-copy"><strong>${esc(item.shopName||'淘宝商品')}</strong><small>${esc(item.title||'')}</small><strong>销量：${esc(TaobaoSales.label(item))}</strong><small>价格：${item.price==null?'未采集':'¥'+esc(item.price)}</small><small>${ready?esc(FindReview.status(verdict,'manual'))+' · '+esc(FindReview.labels[verdict.visualComparison.verdict])+' · '+esc(FindReview.scoreText(FindReview.modelScore(verdict))):'等待模型对比'}</small><div class="buyer-task-actions"><button type="button" class="secondary buyer-open-candidate" data-url="${esc(item.detailUrl)}">打开淘宝商品链接</button><button type="button" class="secondary buyer-marketplace-review buyer-supplier-choice" data-model-ready="${ready&&!locked&&a.state==='attention'}" data-job="${esc(jobId)}" data-index="${jobIndex??-1}" disabled>看图人工确认</button></div></div></article>`;}).join('');
    if(!rows.length)return '<section id="buyerDetailCandidates" class="buyer-visual-review"><h3>淘宝候选已被过滤</h3><p>请到设置调整隐藏发货地；原始候选保留。</p></section>';
    return `<section id="buyerDetailCandidates" class="buyer-visual-review buyer-marketplace-panel"><h3>淘宝候选 · 85分及以上优先（${rows.length} 条）</h3><p class="muted">人工已确认同款优先；模型建议为同款或相似款且匹配分达到85分的候选排在前面，同组按销量排序。明确不同款和人工排除项放在后面。对照商品图片确认款式后，才会继续互拓采集。</p><div class="buyer-source-gallery-block"><strong>原商品 / 供应商参考图</strong><div class="buyer-gallery-grid" data-source-gallery></div><small data-source-preview-state>正在读取参考图…</small><button type="button" class="secondary buyer-source-gallery-retry" hidden>重试加载未成功图片</button></div><div class="buyer-compare-grid">${cards}</div><div class="buyer-candidate-pagination"><button type="button" class="secondary buyer-marketplace-page" data-next="${page-1}" ${page===0?'disabled':''}>上一组</button><small>第 ${start+1}–${Math.min(start+4,rows.length)} / ${rows.length} 个候选</small><button type="button" class="secondary buyer-marketplace-page" data-next="${page+1}" ${start+4>=rows.length?'disabled':''}>下一组</button></div></section>`;
  }
  function card(task,selected=false){const a=task.automation,origin=task.origin||{},status={queued:'等待自动处理',running:'自动处理中',waiting:'等待平台或模型',attention:'待集中处理',completed:'已完成',stopped:'已停止'}[a.state]||a.state,comparisonJobId=a.comparisonJobId||a.checkpoints?.supplierComparison?.jobId||snapshot?.jobs?.find(job=>job.buyerTaskId===task.id&&String(job.queryName||'').includes('供应商同款'))?.id||'';
    const stage=Math.max(0,stageGroups.findIndex(([,keys])=>keys.includes(a.step))),track='<ol class="buyer-stage-track">'+stageGroups.map(([label],index)=>`<li class="${a.state==='completed'||index<stage?'done':index===stage?'current':''}"><span>${index+1}</span>${esc(label)}</li>`).join('')+'</ol>';
    const rowLabel=[origin.fileName||'补录商品',origin.sheetName&&origin.sheetName!==origin.fileName?origin.sheetName:'',origin.rowNumber?'第'+origin.rowNumber+'行':''].filter(Boolean).join(' · ');
    const supplierUrl=a.step==='supplier_details'?a.supplier?.detailUrl:'';
    return `<article class="buyer-task buyer-auto-task" data-buyer-task="${esc(task.id)}"><div class="buyer-task-head"><label class="check"><input class="buyer-select" type="checkbox" ${selected?'checked':''} aria-label="选择此买手任务"><span><strong>${esc(task.sourceTitle||task.articleNo||`第${origin.rowNumber||''}行商品链接`)}</strong><small>${esc(rowLabel)}</small><small>任务 ID：${esc(task.id)}</small></span></label><span class="pill ${a.state==='attention'?'attention-pill':''}">${esc(status)}</span></div>${track}<p class="buyer-step-text">${a.state==='completed'?(a.result?.productNo?'已进入互拓待审核':'互拓草稿已保存'):'当前：'+esc(steps[a.step]||a.step)}</p><p class="buyer-source-url">${supplierUrl?'供应商商品链接：':''}${esc(supplierUrl||task.sourceUrl)}</p>${a.state==='waiting'?'<p class="muted buyer-waiting-reason">'+esc(a.waitingReason||'等待平台或模型返回结果')+'</p>':''}${a.tags?.length?'<div class="buyer-tags">'+a.tags.map(tag=>'<span>'+esc(tag)+'</span>').join('')+'</div>':''}${a.error?'<p class="buyer-auto-error">'+esc(a.error)+'</p>':''}${a.result?.productNo?'<p class="buyer-code">互拓编码：'+esc(a.result.productNo)+'</p>':''}<div class="buyer-task-actions"><button class="secondary buyer-auto-detail" type="button">${a.state==='attention'?'处理例外':'查看详情'}</button>${a.state==='attention'&&a.step==='draft_review'?'<button class="secondary buyer-open-drafts" type="button">打开互拓草稿箱</button>':a.state==='attention'?'<button class="secondary buyer-auto-retry" type="button">继续原任务</button>':''}${['supplier_search','supplier_compare'].includes(a.step)?`<button class="secondary buyer-open-comparison-card" ${comparisonJobId?`data-job="${esc(comparisonJobId)}"`:''} type="button">查看本商品比对记录</button>`:''}</div>${helpActions(task)}<div class="buyer-task-actions">${task.onlineTableRowId?'<button class="secondary buyer-locate-row" type="button">定位原表行</button>':''}<button class="secondary buyer-delete-task" type="button" ${a.enabled&&!['attention','completed','stopped'].includes(a.state)?'disabled':''}>删除本机任务</button></div></article>`;
  }
  function render(current){snapshot=current;if(!snapshot?.authenticated){settingsSignature='';filterSettingsRendered='';preview=null;currentTask=null;expandedSupplierEvidence.clear();allSupplierEvidence.clear();supplierRetrySelections.clear();erpSupplierPickerStates.clear();onlineTableUser='';onlineTables=[];onlineRows=[];onlineBlankRows=[];onlineTableInfo=null;onlineFindResult=null;onlineSearch='';dirtyRows.clear();$('onlineTableGrid').querySelector('tbody').innerHTML='';$('onlineHistoryDialog').close();$('onlineHistoryList').innerHTML='';$('onlineHistoryDetails').innerHTML='';$('onlineAddRowDialog').close();return;}
    if(!snapshot.user?.isAdmin)$('onlineTableCreate').hidden=true;
    // Keep old confirmed draft receipts reachable, while new products follow
    // the direct pending flow and do not offer an unavailable draft entry.
    $('navDrafts').hidden=!(snapshot.buyerTasks||[]).some(task=>task.automation?.draftId);
    const currentWorkspaceUser=snapshot.user?.id||'';if(currentWorkspaceUser!==workspaceUser){workspaceUser=currentWorkspaceUser;selectWorkspace(sessionStorage.getItem('buyer-workspace-page:'+workspaceUser)||((snapshot.buyerTasks||[]).length?'progress':'table'));}
    const userId=snapshot.user?.id||'';if(userId&&onlineTableUser!==userId){onlineTableUser=userId;onlineTables=[];onlineRows=[];onlineSearch='';onlineFindResult=null;onlineTableInfo=null;onlineBlankRows=makeBlankRows(12);$('onlineTableSearch').value='';$('onlineTableState').textContent='正在读取';$('onlineTableName').textContent='正在读取…';void loadOnlineTables().catch(error=>onlineMessage(errorText(error),true));}
    if(currentTask&&$('buyerAutoDetailDialog').open&&!busy){
      const task=(snapshot.buyerTasks||[]).find(row=>row.id===currentTask.id);
      const canRefresh=()=>!detailDirty&&!$('buyerMappingExceptions')?.mappingBusy?.();
      if(task){
        renderDetailChrome(task);
        if((task.updatedAt!==currentTask.updatedAt||detailPaused!==snapshot?.buyerAutomation?.paused)&&canRefresh()){
          void window.desktop.buyerTaskDetail(task.id).then(detail=>{
            if($('buyerAutoDetailDialog').open&&currentTask?.id===detail.id&&canRefresh())showDetail(detail);
          }).catch(()=>{});
        }
      }
    }
    refreshVisibleFlowStates();
    const auto=snapshot.buyerAutomation||{},scoped=tasksForScope(snapshot);$('buyerAutoResume').textContent='继续全部队列（'+(auto.queued||0)+'）';$('buyerAutoResume').title='恢复全部排队商品；单件操作请使用商品详情里的仅继续当前商品';$('buyerAutoPause').title='停止后续调度；正在执行的请求会保留结果';$('buyerAutoSummary').textContent=`当前范围：已完成 ${scoped.filter(task=>task.automation?.state==='completed').length} 件 · 待处理 ${scoped.filter(task=>task.automation?.state==='attention').length} 件 · 全局队列 ${auto.queued||0} 件`;
    $('buyerAutoPause').disabled=auto.paused!==false;$('buyerAutoResume').disabled=auto.paused===false;
    const pending=scoped.filter(task=>task.automation?.state==='queued'&&!task.automation.enabled).length;
    $('buyerAutoStart').hidden=pending===0;
    $('buyerAutoPause').hidden=auto.paused!==false||!auto.queued;
    $('buyerAutoResume').hidden=auto.paused===false||!auto.queued;
    $('buyerExportRows').hidden=!(auto.completed||auto.attention);
    $('buyerAutoQueueState').textContent=pending?`${pending} 件商品等待启动`:!auto.queued?((auto.completed||auto.attention)?'自动处理已结束，例外可单独继续':'等待导入商品链接'):auto.paused?(auto.singleTaskIds?.length?'仅处理 '+auto.singleTaskIds.length+' 件指定商品，其余队列暂停':'全部自动队列已暂停'):'自动队列运行中';
    $('buyerAutoSetup').hidden=!!snapshot.vision?.configured&&!!snapshot.buyerSettings?.configured;
    const browser=snapshot.browserClient;
    $('buyerAutoConnections').textContent=[snapshot.vision?.configured?'视觉模型已配置':'需要配置视觉模型',snapshot.buyerSettings?.configured?'互拓已配置':'需要配置互拓账号',browser?.title||'等待浏览器插件连接'].join(' · ');
    let prompt=$('buyerPluginPrompt');
    if(!prompt){prompt=document.createElement('div');prompt.id='buyerPluginPrompt';prompt.className='buyer-plugin-prompt';prompt.setAttribute('role','status');prompt.innerHTML='<strong></strong><p></p><button type="button" class="secondary buyer-plugin-help">查看插件更新与连接步骤</button>';$('buyerAutoConnections').after(prompt);}
    prompt.hidden=!browser||browser.state==='ready';
    if(!prompt.hidden){prompt.querySelector('strong').textContent=browser.title;prompt.querySelector('p').textContent=browser.message;prompt.querySelector('p').title=browser.message;}
    const filters=FindCandidatePolicy.normalize(snapshot.buyerSettings?.candidateFilters),filterSignature=JSON.stringify(filters);
    if(filterSettingsRendered!==filterSignature){filterSettingsRendered=filterSignature;$('candidateBlockedRegions').value=filters.blockedRegions.join('\n');for(const input of $('candidateFilterForm').querySelectorAll('[name=blockedPlatform]'))input.checked=filters.blockedPlatforms.includes(input.value);}
    const settings=snapshot.buyerSettings||{};if($('buyerConfig_productRootDir'))$('buyerConfig_productRootDir').value=settings.productRootDir||'';
    const fallbackSelect=$('buyerMappingFallbackModel');if(fallbackSelect){const saved=settings.mappingFallbackModelId||'',options=(snapshot.catalog?.models||[]).filter(model=>model.model==='deepseek-flash'&&model.endpoint&&(()=>{try{return new URL(model.endpoint).hostname==='api.deepseek.com';}catch{return false;}})()&&model.hasKey);fallbackSelect.innerHTML='<option value="">不启用备用模型</option>'+options.map(model=>`<option value="${esc(model.id)}">${esc(model.name)} · DeepSeek Flash</option>`).join('')+(saved&&!options.some(model=>model.id===saved)?`<option value="${esc(saved)}">已配置模型不可用</option>`:'');if(document.activeElement!==fallbackSelect)fallbackSelect.value=saved;}
    const configError = settings.configured ? '' : settings.managedError || '请在买手后台保存互拓账号和密码。';
    $('buyerErpState').textContent = configError;
    $('buyerErpState').hidden = !configError;
    $('buyerManagedErpStatus').textContent = settings.configured ? '采集账号已配置' : '采集配置未就绪';
    $('buyerManagedErpUser').textContent = settings.managedUsername || '未关联';
    $('buyerErpMappingPage').textContent = settings.managedUsername ? '修改账号和密码' : '配置采集账号';
  }
  const onlineFields=['articleNo','sourceUrl','title'];
  const onlineAllFields=[...onlineFields,'note','sourceType',...onlineExtraFields.map(([key])=>key)];
  const isBlankRow=row=>!!row?.isNew;
  const onlineAutomationLabel=value=>({queued:'排队中',running:'处理中',waiting:'等待平台/模型',attention:'待处理',completed:'已完成',stopped:'已停止'}[value]||value||'');
  const restartableOnlineRow=row=>!!row?.taskId&&row.humanStatus==='approved'&&row.automationState==='attention'&&(['supplier_search','supplier_compare'].includes(row.automationStep)||!row.automationStep&&/(供应商同款|候选未识别|供应商识别未完成|供应商搜索不完整)/.test(row.automationError||''))&&!row.erpProductNo;
  const onlineRowById=id=>onlineRows.find(row=>row.id===id)||onlineBlankRows.find(row=>row.id===id);
  function onlineFlowMarkup(row,task){
    const a=task?.automation||{state:row.automationState,step:row.automationStep,error:row.automationError};
    const reason=a.error||(a.state==='waiting'?a.waitingReason||'':'');
    return `${esc(onlineAutomationLabel(a.state)||(row.sourceUrl?'等待人工确认':''))}${a.step?'<small>阶段：'+esc(steps[a.step]||a.step)+'</small>':''}${reason?'<small>'+esc(reason)+'</small>':''}`;
  }
  function refreshVisibleFlowStates(){
    for(const row of onlineRows){const task=(snapshot?.buyerTasks||[]).find(task=>task.id===row.taskId&&(!task.onlineTableId||task.onlineTableId===onlineTableInfo?.id)&&task.onlineTableRowId===row.id);if(!task)continue;
      const tr=onlineRowElement(row.id),state=tr?.querySelector('[data-online-flow-state]'),article=task.articleNo||'';if(article&&!row.articleNo){row.articleNo=article;const field=tr?.querySelector('[data-field=articleNo]');if(field&&!field.value)field.value=article;}if(state)state.innerHTML=onlineFlowMarkup(row,task);
      const code=tr?.querySelector('[data-online-flow-code]');if(code)code.textContent=task.automation?.result?.productNo||row.erpProductNo||'';
    }
  }
  async function openOnlineFlow(row){
    const task=row.taskId&&(snapshot?.buyerTasks||[]).find(task=>task.id===row.taskId);
    if(task){if(task.onlineTableRowId!==row.id||task.onlineTableId&&task.onlineTableId!==onlineTableInfo?.id)throw new Error('表行与本机任务关联不一致，请刷新后重新打开。');await window.desktop.locateBuyerTask(task.id);showDetail(await window.desktop.buyerTaskDetail(task.id));}
    else showDetail(onlineReadOnlyTask(row));
  }
  function onlineReadOnlyTask(row){return{id:row.taskId||`row:${row.id}`,readOnly:true,updatedAt:row.updatedAt||row.version,sourceTitle:row.title||row.articleNo||'商品流程',articleNo:row.articleNo,sourceUrl:row.sourceUrl,onlineTableId:onlineTableInfo?.id,onlineTableRowId:row.id,origin:{sheetName:onlineTableInfo?.name,rowNumber:row.position},events:[],automation:{state:row.automationState||'queued',step:row.automationStep||'source',error:row.taskId?(row.automationError||'此任务在原处理电脑运行，当前显示表格已同步的流程；不会在本机重复启动。'):'该商品尚未创建任务，请返回表格确认并提交。',result:{productNo:row.erpProductNo||''}}};}
  async function returnToTaskRow(guarded=false){
    if(detailDirty&&!guarded){await requestLeave(()=>returnToTaskRow(true));return;}
    if(!currentTask?.onlineTableRowId){$('buyerAutoDetailDialog').close();$('navBuyer').click();return;}
    const sameTable=!currentTask.onlineTableId||currentTask.onlineTableId===onlineTableInfo?.id;
    if(dirtyRows.size&&(!sameTable||!onlineRowElement(currentTask.onlineTableRowId)))throw new Error('请先保存或撤销表格输入，再跨表或跨页定位。');
    const located=currentTask.readOnly?await window.desktop.locateOnlineTableRow({rowId:currentTask.onlineTableRowId}):await window.desktop.locateBuyerTask(currentTask.id);
    const rowId=located.rowId||located.row?.id;
    if(!sameTable||!onlineRowElement(rowId)){onlineRows=[];onlineTableInfo=null;onlineBlankRows=makeBlankRows(12);onlineOffset=Math.floor(located.offset/100)*100;clearOnlineFind();await loadOnlineTables();}
    $('buyerAutoDetailDialog').close();$('navBuyer').click();selectWorkspace('table');highlightOnlineRow(rowId,[],true);onlineMessage('已返回此商品对应表行；当前流程状态持续同步。');
  }
  function onlineRowElement(id){return $('onlineTableGrid').querySelector(`[data-online-row="${id}"]`);}
  function readRowInput(row){
    const tr=onlineRowElement(row.id),values={...row};
    if(tr)tr.querySelectorAll('.online-edit').forEach(input=>values[input.dataset.field]=input.value.trim());
    return Object.fromEntries(onlineAllFields.map(key=>[key,String(values[key]||'').trim()]));
  }
  const hasRowContent=data=>onlineAllFields.filter(key=>key!=='sourceType').some(key=>!!String(data[key]||'').trim());
  function onlineThumbnail(row){
    const image=typeof row.thumbnail==='string'&&row.thumbnail.length<=43716&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(row.thumbnail);
    return `<td class="online-thumbnail">${image?`<img src="${esc(row.thumbnail)}" alt="${esc(row.title||'商品缩略图')}" loading="lazy" decoding="async">`:'<span class="muted">—</span>'}</td>`;
  }
  function rowMarkup(row,index){
    const blank=isBlankRow(row),hasLink=!!String(row.sourceUrl||'').trim(),number=blank?Number(onlineTableInfo?.nextPosition||1)+index:row.position;
    const localTask=row.taskId&&(snapshot?.buyerTasks||[]).find(task=>task.id===row.taskId);
    const taskAction=row.taskId?(localTask?`<button type="button" class="secondary online-open-local-task" data-task-id="${esc(row.taskId)}">查看商品流程</button>`:restartableOnlineRow(row)?`<button type="button" class="online-restart-local-task" data-task-id="${esc(row.taskId)}">本机重新开始</button>`:`<small class="online-remote-task-hint">本机没有此任务记录，已保留原处理记录；新商品请新增表格行</small>`):'';
    return `<tr tabindex="${blank?-1:0}" title="${blank?'填写商品':'点击行号、状态或空白处查看商品流程'}" data-online-row="${esc(row.id)}" data-version="${row.version||0}" data-position="${number}" class="${dirtyRows.has(row.id)?'online-dirty ':''}${blank?'online-new-row':''}"><th scope="row" class="online-row-number">${number}</th>${onlineFields.map((field,i)=>`<td><input class="online-edit ${field==='sourceUrl'?'online-url':''}" data-field="${field}" value="${esc(row[field])}" maxlength="${field==='articleNo'?120:field==='title'?300:2000}" aria-label="第${number}行${['货号','商品链接','标题'][i]}" ${row.taskId&&['articleNo','sourceUrl'].includes(field)?'readonly':''}>${field==='sourceUrl'&&hasLink?'<button type="button" class="text-button online-open-source-link">打开链接</button>':''}</td>${field==='sourceUrl'?onlineThumbnail(row):''}`).join('')}<td class="online-confirmed-by" data-online-confirmed-by title="${esc(row.confirmedAt?'确认时间：'+new Date(row.confirmedAt).toLocaleString('zh-CN',{hour12:false}):'')}">${esc(blank||row.humanStatus!=='approved'?'—':row.confirmedBy||'历史未记录')}</td><td>${!hasLink?'<span class="muted">—</span>':`<span class="pill ${row.humanStatus==='approved'?'approved-pill':''}">${row.humanStatus==='approved'?'已确认':row.humanStatus==='rejected'?'已驳回':'待确认'}</span>`}</td><td><div data-online-flow-state>${onlineFlowMarkup(row,localTask)}</div>${row.taskId?'<small class="online-task-id">任务 ID：'+esc(row.taskId)+'</small>':''}${taskAction}</td><td data-online-flow-code>${esc(localTask?.automation?.result?.productNo||row.erpProductNo||'')}</td><td class="online-row-actions"><button type="button" class="secondary online-save-row">保存</button><button type="button" class="secondary online-cancel-row">${blank?'清空':'撤销输入'}</button><button type="button" class="secondary online-details-row">更多字段</button>${!blank&&!row.taskId&&hasLink?'<button type="button" class="online-approve-row">确认并提交</button><button type="button" class="secondary online-reject-row">驳回</button>':''}${!blank?'<button type="button" class="secondary online-delete-row">删除</button>':''}</td></tr>`;
  }
  function renderOnlineRows(result){
    const view=$('onlineTableViewport'),scrollTop=view.scrollTop,scrollLeft=view.scrollLeft;
    const drafts=new Map([...dirtyRows].map(id=>[id,{row:onlineRowById(id),values:onlineRowById(id)?readRowInput(onlineRowById(id)):null}]));
    onlineTableInfo=result.table||onlineTableInfo;
    const fetched=new Set((result.rows||[]).map(row=>row.id));
    onlineRows=(result.rows||[]).map(row=>drafts.get(row.id)?.row||row).concat([...drafts].filter(([id,draft])=>draft.row&&!draft.row.isNew&&!fetched.has(id)).map(([,draft])=>({...draft.row,remoteDeleted:true})));
    onlineNextOffset=result.nextOffset??null;
    if(!onlineBlankRows.length)onlineBlankRows=makeBlankRows(12);
    $('onlineTableState').textContent=onlineTableInfo?.name||'已连接';$('onlineTableName').textContent=onlineTableInfo?.name||'在线选品表';
    $('onlineTableGrid').querySelector('tbody').innerHTML=onlineRows.map(row=>rowMarkup(row,0)).join('')+(onlineNextOffset===null?onlineBlankRows.map(rowMarkup).join(''):'');
    for(const [id,draft] of drafts){const tr=onlineRowElement(id);if(tr&&draft.values)for(const field of onlineFields)tr.querySelector(`[data-field="${field}"]`).value=draft.values[field];}
    const total=onlineTableInfo?.rowTotal??onlineTableInfo?.rowCount??0;
    $('onlineTablePageInfo').textContent=`商品 ${onlineTableInfo?.rowCount||0} 件 · 已保存 ${total} 行`+(result.rows?.length?` · 当前第 ${result.rows[0].position}–${result.rows.at(-1).position} 行`:' · 空白行可直接填写');
    $('onlineTablePrev').disabled=onlineOffset===0;$('onlineTableNext').disabled=onlineNextOffset===null;
    $('onlineTableImportLocal').hidden=!onlineTableInfo;$('onlineTableExport').hidden=!onlineTableInfo;
    view.scrollTop=scrollTop;view.scrollLeft=scrollLeft;window.BuyerUI?.render(snapshot);
    if(currentTask?.readOnly&&$('buyerAutoDetailDialog').open&&currentTask.onlineTableId===onlineTableInfo?.id){const row=onlineRows.find(row=>row.id===currentTask.onlineTableRowId);if(row&&(row.updatedAt||row.version)!==currentTask.updatedAt)showDetail(onlineReadOnlyTask(row));}
    if(onlineFindResult?.row)highlightOnlineRow(onlineFindResult.row.id,onlineFindResult.matchFields||[],false);
  }
  function addBlankRows(count=12){
    if(!onlineTableInfo||onlineNextOffset!==null)return;
    const start=onlineBlankRows.length,rows=makeBlankRows(count);onlineBlankRows.push(...rows);
    $('onlineTableGrid').querySelector('tbody').insertAdjacentHTML('beforeend',rows.map((row,index)=>rowMarkup(row,start+index)).join(''));
  }
  async function loadOnlineRows(offset=onlineOffset){
    if(dirtyRows.size&&offset!==onlineOffset)throw new Error('请先保存或撤销当前页输入，再跳转。');
    const user=onlineTableUser;onlineLoadingRows=true;
    try{
      const desired=offset===onlineOffset?Math.max(100,onlineRows.length):100,rows=[];let result;
      do{result=await window.desktop.loadOnlineTableRows({offset:offset+rows.length,limit:Math.min(1000,Math.max(100,desired-rows.length))});rows.push(...result.rows);}while(result.nextOffset!==null&&rows.length<desired);
      if(user!==onlineTableUser)return;onlineOffset=offset;renderOnlineRows({...result,rows,offset});return result;
    }
    finally{onlineLoadingRows=false;}
  }
  function highlightOnlineRow(id,fields=[],scroll=true){
    $('onlineTableGrid').querySelectorAll('.online-found').forEach(node=>node.classList.remove('online-found'));
    const tr=onlineRowElement(id);if(!tr)return;tr.classList.add('online-found');
    const input=tr.querySelector(`[data-field="${fields.find(field=>onlineFields.includes(field))||'articleNo'}"]`);
    if(scroll){tr.scrollIntoView({block:'center',inline:'nearest'});input?.focus({preventScroll:true});input?.scrollIntoView({block:'nearest',inline:'center'});}
  }
  function clearOnlineFind(){
    onlineSearch='';onlineFindResult=null;$('onlineTableSearch').value='';$('onlineTableSearchStatus').textContent='';
    $('onlineTableSearchPrev').disabled=true;$('onlineTableSearchNext').disabled=true;
    $('onlineTableGrid').querySelectorAll('.online-found').forEach(node=>node.classList.remove('online-found'));
  }
  async function findOnline(direction=0){
    if(dirtyRows.size)throw new Error('请先保存或撤销未保存输入，再查找跳转。');
    const query=$('onlineTableSearch').value.trim();if(!query){clearOnlineFind();return '';}
    const index=query===onlineSearch&&direction?(onlineFindResult?.index||0)+direction:0;
    const result=await window.desktop.findOnlineTableRows({search:query,index});onlineSearch=query;onlineFindResult=result;
    $('onlineTableSearchPrev').disabled=!result.total;$('onlineTableSearchNext').disabled=!result.total;
    if(!result.row){$('onlineTableSearchStatus').textContent='未找到匹配内容';$('onlineTableGrid').querySelectorAll('.online-found').forEach(node=>node.classList.remove('online-found'));return '';}
    await loadOnlineRows(Math.floor(result.offset/100)*100);
    $('onlineTableSearchStatus').textContent=`第 ${result.index+1} / ${result.total} 处 · 已跳到第 ${result.row.position} 行`;
    highlightOnlineRow(result.row.id,result.matchFields);return '';
  }
  async function saveBlankPrefix(lastIndex){
    if(lastIndex<0)return 0;
    const rows=onlineBlankRows.slice(0,lastIndex+1),data=rows.map(row=>({...readRowInput(row),id:row.id.slice(4)}));
    if(!data.some(hasRowContent))return 0;
    let saved=0;
    // Reserve preceding empty rows in the same order, so typing in row 10 stays in row 10.
    for(let offset=0;offset<rows.length;offset+=1000){
      const chunk=rows.slice(offset,offset+1000),result=await window.desktop.importOnlineTableRows(data.slice(offset,offset+1000));
      for(const row of chunk){dirtyRows.delete(row.id);onlineBlankRows=onlineBlankRows.filter(item=>item.id!==row.id);onlineRowElement(row.id)?.remove();}
      onlineRows.push(...(result.rows||[]));onlineTableInfo=result.table;saved+=chunk.length;
    }
    return saved;
  }
  async function saveOnlineRow(row){
    if(row.remoteDeleted)throw new Error('此行已被其他人删除；输入仍保留，请复制所需内容后撤销输入。');
    const data=readRowInput(row);
    if(row.isNew){
      if(!hasRowContent(data)){dirtyRows.delete(row.id);return false;}
      return !!(await saveBlankPrefix(onlineBlankRows.findIndex(item=>item.id===row.id)));
    }
    const patch=Object.fromEntries(Object.entries(data).filter(([key,value])=>value!==String(row[key]||'')));
    if(Object.keys(patch).length)await window.desktop.updateOnlineTableRow({rowId:row.id,version:row.version,patch});dirtyRows.delete(row.id);return true;
  }
  function markOnlineDirty(input){
    const tr=input.closest('[data-online-row]');if(!tr)return;
    dirtyRows.add(tr.dataset.onlineRow);tr.classList.add('online-dirty');
    if(onlineBlankRows.slice(-3).some(row=>row.id===tr.dataset.onlineRow))addBlankRows(20);
    onlineMessage('有尚未保存的输入；自动刷新已暂停，请保存或撤销输入。');
  }
  async function loadOnlineTables(){
    if(onlineTableLoading)return onlineTableLoading;
    if(!snapshot?.authenticated)return;
    const user=onlineTableUser;
    onlineTableLoading=(async()=>{
    try{
      const result=await window.desktop.listOnlineTables();if(user!==onlineTableUser)return;onlineTables=result.tables||[];
      const selected=onlineTables.find(table=>table.id===result.selectedId)||onlineTables[0]||null;
      const admin=snapshot.user?.isAdmin===true;
      $('onlineTableCreate').hidden=!!selected||!admin;
      $('onlineTablePickerLabel').hidden=onlineTables.length<2;$('onlineTablePicker').innerHTML=onlineTables.map(table=>`<option value="${esc(table.id)}" ${table.id===selected?.id?'selected':''}>${esc(table.name)}</option>`).join('');
      if(!selected){
        $('onlineTableState').textContent='未创建';$('onlineTableName').textContent='尚无共享选品表';
      $('onlineTableHint').textContent=admin?'先创建一张共享选品表，其他 TDL 账号即可登录使用。':'等待 TDL 管理员创建共享选品表；创建后本页会自动显示。';
        $('onlineTableGrid').querySelector('tbody').innerHTML='<tr><td colspan="10" class="muted">尚无共享选品表</td></tr>';
        $('onlineTablePageInfo').textContent='0 行';$('onlineTablePrev').disabled=true;$('onlineTableNext').disabled=true;$('onlineTableImportLocal').hidden=true;$('onlineTableExport').hidden=true;
      }else{
        $('onlineTableHint').textContent='直接在空白行填写，按 Enter 或点击保存。所有字段均可留空；只有链接列不为空才计为商品，支持粘贴整段分享文案，保存时自动提取商品链接，确认提交时再校验。可粘贴 Excel 多行多列，填写到末尾会继续延伸。';
        await loadOnlineRows(onlineOffset);
      }
      onlineMessage(onlineRows.some(row=>row.remoteDeleted)?'有编辑中的商品行已被其他人删除；输入仍保留，请复制所需内容后撤销输入。':dirtyRows.size?'有尚未保存的输入；请先保存或撤销输入。':'');
      for(const id of ['onlineTableAddRow','onlineTableHistory'])$(id).disabled=!selected;
    }catch(error){
      $('onlineTableState').textContent='连接失败';$('onlineTableName').textContent='暂时无法连接共享表';$('onlineTableHint').textContent='检查本机网络后点击“刷新表格”重试。';$('onlineTableCreate').hidden=true;
      onlineMessage(errorText(error),true);
      throw error;
    }finally{onlineTableLoading=null;}
    })();return onlineTableLoading;
  }
  function onlineMessage(message,error=false){$('onlineTableMessage').textContent=message;$('onlineTableMessage').classList.toggle('message-ok',!error);}
  $('onlineTablePicker').addEventListener('change',()=>void action($('onlineTablePicker'),async()=>{if(dirtyRows.size){$('onlineTablePicker').value=onlineTableInfo?.id||'';throw new Error('请先保存或撤销当前表格输入，再切换表格。');}await window.desktop.selectOnlineTable($('onlineTablePicker').value);onlineRows=[];onlineTableInfo=null;onlineBlankRows=makeBlankRows(12);clearOnlineFind();onlineOffset=0;await loadOnlineTables();return'已切换选品表，任务列表按当前表格显示。';}));
  $('onlineTableCreate').addEventListener('click',()=>void action($('onlineTableCreate'),async()=>{const name=onlineTables.length?'买手选品表 '+new Date().toLocaleDateString('zh-CN'):'买手共享选品表';const result=await window.desktop.createOnlineTable(name);await loadOnlineTables();return result.table?'共享选品表已创建，所有 TDL 账号均可登录使用。':'共享选品表已创建。';}));
  $('onlineTableConnect').addEventListener('click',()=>void action($('onlineTableConnect'),async()=>{await loadOnlineTables();return onlineTables.length?'共享选品表已刷新。':'已刷新；等待管理员创建共享表。';}));
  $('onlineTableHealth').addEventListener('click',()=>void action($('onlineTableHealth'),async()=>{await window.desktop.healthOnlineTable();await loadOnlineTables();return'在线选品表服务正常。';}));
  async function focusOnlineBlank(){
    if(!onlineTableInfo)throw new Error('请先连接共享表');
    if(onlineNextOffset!==null){if(dirtyRows.size)throw new Error('请先保存或撤销未保存输入，再跳到表格末尾。');await loadOnlineRows(Math.floor(Math.max(0,onlineTableInfo.rowTotal-1)/100)*100);}
    if(!onlineBlankRows.length)addBlankRows();
    const row=onlineBlankRows[0],tr=onlineRowElement(row.id);tr?.scrollIntoView({block:'center'});
    // Focus runs once the table leaves its temporary saving state.
    requestAnimationFrame(()=>tr?.querySelector('[data-field="sourceUrl"]')?.focus());
    return '';
  }
  $('onlineTableAddRow').addEventListener('click',()=>void action($('onlineTableAddRow'),focusOnlineBlank));
  $('onlineTableMoreRows').addEventListener('click',()=>void action($('onlineTableMoreRows'),async()=>{await focusOnlineBlank();addBlankRows(20);return'已增加 20 行空白录入行；只有填写链接的行计入商品。';}));
  $('onlineTableSaveAll').addEventListener('click',()=>void action($('onlineTableSaveAll'),async()=>{
    const newIds=[...dirtyRows].filter(id=>onlineRowById(id)?.isNew),existingIds=[...dirtyRows].filter(id=>!onlineRowById(id)?.isNew);let saved=0;
    for(const id of existingIds){const row=onlineRowById(id);if(row&&await saveOnlineRow(row))saved++;}
    const lastIndex=Math.max(-1,...newIds.map(id=>onlineBlankRows.findIndex(row=>row.id===id)));
    saved+=await saveBlankPrefix(lastIndex);for(const id of newIds)if(!hasRowContent(onlineRowById(id)?readRowInput(onlineRowById(id)):{}))dirtyRows.delete(id);
    await loadOnlineRows(onlineOffset);return saved?`已保存 ${saved} 行，商品数量按链接统计。`:'没有需要保存的内容。';
  }));
  $('onlineTableSearchButton').addEventListener('click',()=>void action($('onlineTableSearchButton'),()=>findOnline(0)));
  $('onlineTableSearchPrev').addEventListener('click',()=>void action($('onlineTableSearchPrev'),()=>findOnline(-1)));
  $('onlineTableSearchNext').addEventListener('click',()=>void action($('onlineTableSearchNext'),()=>findOnline(1)));
  $('onlineTableSearchClear').addEventListener('click',()=>{clearOnlineFind();onlineMessage('已清除查找条件。');});
  $('onlineTableSearch').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();void action($('onlineTableSearchButton'),()=>findOnline(0));}});
  $('onlineTableGoButton').addEventListener('click',()=>void action($('onlineTableGoButton'),async()=>{const position=Number($('onlineTableGoRow').value);if(!Number.isInteger(position)||position<1)throw new Error('请输入有效的行号');const result=await window.desktop.locateOnlineTableRow({position});await loadOnlineRows(Math.floor(result.offset/100)*100);highlightOnlineRow(result.row.id,[],true);return`已跳到第 ${result.row.position} 行。`;}));
  $('onlineTableGoRow').addEventListener('keydown',event=>{if(event.key==='Enter')$('onlineTableGoButton').click();});
  $('onlineAddCancel').addEventListener('click',()=>$('onlineAddRowDialog').close());
  function openOnlineRow(row=null){
    const form=$('onlineAddRowForm');form.reset();form.dataset.rowId=row?.id||'';form.dataset.version=row?.version||'';
    for(const [key,id] of [['articleNo','onlineAddArticleNo'],['sourceType','onlineAddSourceType'],['sourceUrl','onlineAddSourceUrl'],['title','onlineAddTitle'],['note','onlineAddNote']]){$(id).value=row?.[key]||'';$(id).readOnly=!!row?.taskId&&['articleNo','sourceUrl'].includes(key);}
    $('onlineAddSourceType').disabled=!!row?.taskId;
    for(const [key] of onlineExtraFields){$('onlineField_'+key).value=row?.[key]||'';$('onlineField_'+key).readOnly=!!row?.taskId&&['selectDate','tableId'].includes(key);}
    $('onlineAddRowTitle').textContent=row?.isNew?'编辑空白行':row?'编辑在线表商品':'新增在线表内容';form.querySelector('button[type=submit]').textContent=row?'保存修改':'写入共享表';$('onlineAddMessage').textContent='';$('onlineAddRowDialog').showModal();
  }
  $('onlineAddRowForm').addEventListener('submit',event=>{event.preventDefault();void action(event.submitter,async()=>{
    const form=$('onlineAddRowForm'),rowId=form.dataset.rowId,row=onlineRowById(rowId),data={articleNo:$('onlineAddArticleNo').value.trim(),sourceType:$('onlineAddSourceType').value,sourceUrl:$('onlineAddSourceUrl').value.trim(),title:$('onlineAddTitle').value.trim(),note:$('onlineAddNote').value.trim(),...Object.fromEntries(onlineExtraFields.map(([key])=>[key,$('onlineField_'+key).value.trim()]))};
    if(row?.isNew){if(!hasRowContent(data))throw new Error('内容全部为空，暂不写入云端。');Object.assign(row,data);for(const field of onlineFields)onlineRowElement(row.id).querySelector(`[data-field="${field}"]`).value=data[field];await saveOnlineRow(row);}
    else if(rowId){const patch=Object.fromEntries(Object.entries(data).filter(([key,value])=>value!==String(row?.[key]||'')));if(Object.keys(patch).length)await window.desktop.updateOnlineTableRow({rowId,version:Number(form.dataset.version),patch});}
    else await window.desktop.importOnlineTableRows([data]);
    dirtyRows.delete(rowId);$('onlineAddRowDialog').close();await loadOnlineRows(onlineOffset);return rowId?'修改已保存并留痕。':'内容已写入共享表。';
  });});
  $('onlineTableGrid').addEventListener('input',event=>markOnlineDirty(event.target));
  $('onlineTableGrid').addEventListener('click',event=>{const tr=event.target.closest('[data-online-row]'),button=event.target.closest('button');if(!tr||!button)return;const row=onlineRowById(tr.dataset.onlineRow);if(!row)return;void action(button,async()=>{
    if(button.classList.contains('online-save-row')){const saved=await saveOnlineRow(row);await loadOnlineRows(onlineOffset);return saved?'已保存，商品数量只按链接统计。':'空白行未写入云端。';}
    if(button.classList.contains('online-cancel-row')){dirtyRows.delete(row.id);if(row.isNew)for(const key of onlineAllFields)row[key]='';await loadOnlineRows(onlineOffset);return row.isNew?'已清空空白行。':'已撤销此行尚未保存的输入。';}
    if(button.classList.contains('online-details-row')){if(!row.isNew&&dirtyRows.has(row.id))throw new Error('请先保存或撤销此行输入，再编辑更多字段。');if(row.isNew)Object.assign(row,readRowInput(row));openOnlineRow(row);return'';}
    if(dirtyRows.has(row.id))throw new Error('请先保存或撤销此行输入，再确认或删除。');
    if(button.classList.contains('online-open-source-link')){await window.desktop.openProductDetail(row.sourceUrl);return'已在默认浏览器打开商品链接；若需自动处理，请确认本机浏览器插件已连接。';}
    if(button.classList.contains('online-open-local-task')){await openOnlineFlow(row);return'已打开该商品当前流程。';}
    if(button.classList.contains('online-restart-local-task')){const result=await window.desktop.restartOnlineTableTask({rowId:row.id,version:row.version,previousTaskId:button.dataset.taskId});if(result.canceled)return'已取消，原共享表任务未更改。';await loadOnlineRows(onlineOffset);$('navBuyer').click();showDetail(await window.desktop.buyerTaskDetail(result.taskId));return'已在本机重新开始该商品，自动流程正在读取链接图片。';}
    if(button.classList.contains('online-delete-row')){const result=await window.desktop.deleteOnlineTableRow({rowId:row.id,version:row.version});if(result.canceled)return'';await loadOnlineRows(onlineOffset);return'已删除商品行；管理员可从修改记录中恢复。';}
    if(button.classList.contains('online-approve-row')){if(!row.sourceUrl)throw new Error('请先填写商品链接，再确认并提交');await window.desktop.approveOnlineTableRow({rowId:row.id,version:row.version,approved:true});await loadOnlineRows(onlineOffset);return'人工确认已记录，自动流程正在启动。';}
    if(button.classList.contains('online-reject-row')){await window.desktop.approveOnlineTableRow({rowId:row.id,version:row.version,approved:false});await loadOnlineRows(onlineOffset);return'已驳回该行。';}
  });});
  $('onlineTableGrid').addEventListener('click',event=>{const tr=event.target.closest('[data-online-row]');if(!tr||event.target.closest('button,a,input:not([readonly]),textarea,select,label')||window.getSelection()?.toString())return;const row=onlineRowById(tr.dataset.onlineRow);if(!row||row.isNew)return;void openOnlineFlow(row).catch(error=>onlineMessage(errorText(error),true));});
  $('onlineTableGrid').addEventListener('keydown',event=>{if(event.key==='Enter'&&event.target.matches('tr[data-online-row]')){event.preventDefault();const row=onlineRowById(event.target.dataset.onlineRow);if(row&&!row.isNew)void openOnlineFlow(row).catch(error=>onlineMessage(errorText(error),true));}});
  $('onlineTableGrid').addEventListener('keydown',event=>{if(event.key==='Enter'&&event.target.matches('.online-edit')){event.preventDefault();event.target.closest('tr').querySelector('.online-save-row').click();}});
  async function loadHistory(before=''){
    const result=await window.desktop.loadOnlineTableHistory({limit:50,before}),names={import:'新增/导入',update:'修改',claim:'领取任务',delete:'删除行',clear:'清空',rollback:'回档'};historyNext=result.nextBefore;
    const html=(result.history||[]).map(item=>`<article class="online-history-item"><div><strong>#${esc(item.id)} · ${esc(names[item.action]||item.action)}</strong><small>${esc(new Date(item.createdAt).toLocaleString('zh-CN'))} · ${esc(item.actor||'未知用户')} · 操作前 ${esc(item.rowCount)} 行</small><p>${esc(item.summary||'')}</p></div><div class="online-history-actions"><button type="button" class="secondary online-history-detail" data-history-id="${item.id}">查看变更</button>${snapshot?.user?.isAdmin?`<button type="button" class="secondary online-history-rollback" data-history-id="${item.id}">恢复操作前内容</button>`:''}</div></article>`).join('');
    if(before)$('onlineHistoryList').insertAdjacentHTML('beforeend',html);else $('onlineHistoryList').innerHTML=html||'<p class="muted">还没有修改记录；启用记录前的操作不会补录。</p>';
    $('onlineHistoryMore').hidden=historyNext===null;
  }
  $('onlineTableHistory').addEventListener('click',()=>void action($('onlineTableHistory'),async()=>{await loadHistory();$('onlineHistoryMessage').textContent='';$('onlineHistoryDetails').innerHTML='';$('onlineHistoryDialog').showModal();return'';}));
  $('onlineHistoryMore').addEventListener('click',()=>void action($('onlineHistoryMore'),async()=>{await loadHistory(historyNext);return'';}));
  $('onlineHistoryClose').addEventListener('click',()=>$('onlineHistoryDialog').close());
  $('onlineHistoryList').addEventListener('click',event=>{const button=event.target.closest('[data-history-id]');if(!button)return;void action(button,async()=>{
    if(button.classList.contains('online-history-detail')){const result=await window.desktop.loadOnlineTableHistoryDetail(button.dataset.historyId),names={articleNo:'货号',sourceUrl:'商品链接',title:'标题',note:'备注',confirmedBy:'任务确认人',confirmedAt:'确认时间',humanStatus:'人工确认',taskId:'任务编号',automationState:'处理状态',automationError:'处理异常',erpProductNo:'互拓编码',...Object.fromEntries(onlineExtraFields),deleted:'已删除'};$('onlineHistoryDetails').innerHTML=`<h3>记录 #${esc(button.dataset.historyId)} 的变更</h3>`+(result.changes||[]).slice(0,100).map(change=>`<article><strong>${esc(change.after?.articleNo||change.before?.articleNo||change.rowId)} · ${!change.before?'新增':change.after?.deleted?'删除':change.before?.deleted?'恢复':'修改'}</strong>${Object.entries(names).filter(([key])=>change.before?.[key]!==change.after?.[key]).map(([key,label])=>`<p>${label}：<del>${esc(change.before?.[key]??'空')}</del> → <ins>${esc(change.after?.[key]??'空')}</ins></p>`).join('')}</article>`).join('');return'';}
    if(dirtyRows.size)throw new Error('请先保存或撤销表格中尚未保存的输入，再回档。');const result=await window.desktop.rollbackOnlineTable(button.dataset.historyId);if(result.canceled)return'';$('onlineHistoryDialog').close();await loadOnlineRows(0);return`已恢复记录 #${result.historyId} 操作前的内容，恢复前状态已留痕。`;
  });});
  $('onlineTableGrid').addEventListener('focusin',event=>{const tr=event.target.closest('[data-online-row]');if(tr&&onlineBlankRows.slice(-2).some(row=>row.id===tr.dataset.onlineRow))addBlankRows(20);});
  $('onlineTableViewport').addEventListener('scroll',()=>{
    const view=$('onlineTableViewport');if(!onlineTableInfo||busy||onlineLoadingRows||view.scrollHeight-view.clientHeight-view.scrollTop>160)return;
    if(onlineNextOffset===null){addBlankRows(20);return;}
    if(!dirtyRows.size)void action($('onlineTableNext'),async()=>{const oldRows=onlineRows,result=await window.desktop.loadOnlineTableRows({offset:onlineNextOffset,limit:100});renderOnlineRows({...result,rows:oldRows.concat(result.rows)});return '';});
  });
  $('onlineTableGrid').addEventListener('paste',event=>{
    const input=event.target;if(!input.matches('.online-edit')||input.readOnly||busy||onlineLoadingRows)return;
    const text=event.clipboardData?.getData('text/plain')||'';if(!/[\t\r\n]/.test(text))return;
    const lines=text.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n').map(line=>line.split('\t'));
    event.preventDefault();if(lines.length>1000||text.length>2*1024*1024)return onlineMessage('单次请粘贴不超过 1000 行、2MB 的内容，可分批继续。',true);
    const tr=input.closest('[data-online-row]'),start=onlineRows.concat(onlineBlankRows).findIndex(row=>row.id===tr.dataset.onlineRow),column=onlineFields.indexOf(input.dataset.field);
    if(lines.some(line=>line.length>onlineFields.length-column))return onlineMessage('只能粘贴货号、商品链接、标题这三列；任务确认人由确认操作自动记录。',true);
    if(onlineNextOffset!==null&&start+lines.length>onlineRows.length)return onlineMessage('请先加载下一页，再粘贴跨页内容。',true);
    if(start+lines.length>onlineRows.length+onlineBlankRows.length)addBlankRows(start+lines.length-onlineRows.length-onlineBlankRows.length+12);
    const all=onlineRows.concat(onlineBlankRows),changes=[];
    for(let i=0;i<lines.length;i++)for(let j=0;j<lines[i].length;j++){
      const row=all[start+i],target=onlineRowElement(row.id)?.querySelector(`[data-field="${onlineFields[column+j]}"]`);
      if(!target||target.readOnly)return onlineMessage('粘贴区域含已领取任务的只读字段，本次未写入。',true);
      if(lines[i][j].length>Number(target.maxLength))return onlineMessage('粘贴内容超过单元格长度限制，本次未写入。',true);
      changes.push([target,lines[i][j]]);
    }
    for(const [target,value] of changes){target.value=value;markOnlineDirty(target);}
    onlineMessage(`已粘贴 ${lines.length} 行，请点击“保存未保存行”。`);
  });
  $('buyerPage').addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='f'&&!$('onlineAddRowDialog').open&&!$('onlineHistoryDialog').open){event.preventDefault();$('onlineTableSearch').focus();$('onlineTableSearch').select();}});
  setInterval(()=>{if(snapshot?.authenticated&&!busy&&!dirtyRows.size&&!onlineLoadingRows&&!$('onlineTableGrid').contains(document.activeElement)&&!$('onlineHistoryDialog').open&&!$('onlineAddRowDialog').open)void loadOnlineTables().catch(()=>{});},10000);
  $('onlineTableImportLocal').addEventListener('click',()=>void action($('onlineTableImportLocal'),async()=>{if(dirtyRows.size)throw new Error('请先保存或撤销表格输入，再导入文件。');const preview=await window.desktop.previewBuyerTable();if(!preview)return'';const rows=preview.rows.filter(row=>!row.errors.length).map(row=>({articleNo:row.articleNo,sourceType:row.sourceType,sourceUrl:row.sourceUrl,title:row.title||'',note:row.note||'',selectDate:row.selectDate,tableId:row.tableId,supplierName:row.supplierName,externalCode:row.externalCode,selectOperator:row.selectOperator,buyerOperator:row.buyerOperator,...row.tableFields}));if(!rows.length)throw new Error('本地表格没有有效商品链接');const result=await window.desktop.importOnlineTableRows(rows);await loadOnlineRows(0);return`已导入 ${result.imported} 行；异常行未写入在线表格。`;}));
  $('onlineTableExport').addEventListener('click',()=>void action($('onlineTableExport'),async()=>{const result=await window.desktop.exportOnlineTable();return result?`已导出 ${result.rows} 行：${result.filePath}`:'';}));
  $('onlineTablePrev').addEventListener('click',()=>void action($('onlineTablePrev'),async()=>{await loadOnlineRows(Math.max(0,onlineOffset-100));return'';}));
  $('onlineTableNext').addEventListener('click',()=>void action($('onlineTableNext'),async()=>{if(onlineNextOffset!==null)await loadOnlineRows(onlineNextOffset);return'';}));
  $('buyerImportTable').addEventListener('click',()=>void action($('buyerImportTable'),async()=>{preview=await window.desktop.previewBuyerTable();if(!preview)return'';const rows=preview.rows;$('buyerImportTitle').textContent=`${preview.fileName} · ${rows.length}行`;$('buyerImportRows').innerHTML=rows.slice(0,100).map(row=>`<tr><td>${esc(row.selectDate||'未填写')}</td><td>${esc(row.tableId||'')}</td><td>${esc(row.externalCode||'')}</td><td>${esc(row.sheetName)} / ${row.rowNumber}</td><td>${esc(row.articleNo||'待从供应商读取')}</td><td>${esc(({taobao:'淘宝/天猫',douyin:'抖音',wsy:'网商园',zwd:'17网',qcc:'青创网',e3hui:'衣衫汇'})[row.sourceType]||'无法识别')}</td><td>${esc(row.errors.join('；')||row.tags.join('、')||'可导入')}</td></tr>`).join('');$('buyerImportCounts').textContent=`有效 ${rows.filter(row=>!row.errors.length).length} 行，异常 ${rows.filter(row=>row.errors.length).length} 行。日期和表格ID用于商品文件夹命名；商品编码保留为来源编码。`;$('buyerImportDialog').showModal();return'';}));
  $('buyerImportCancel').addEventListener('click',()=>$('buyerImportDialog').close());
  $('buyerAddLink').addEventListener('click',()=>{$('buyerSingleLinkValue').value='';$('buyerSingleLinkError').textContent='';$('buyerSingleLinkDialog').showModal();});
  $('buyerSingleLinkCancel').addEventListener('click',()=>$('buyerSingleLinkDialog').close());
  $('buyerSingleLinkForm').addEventListener('submit',event=>{event.preventDefault();void action($('buyerSingleLinkStart'),async()=>{try{const result=await window.desktop.addBuyerLink($('buyerSingleLinkValue').value),current=await window.desktop.snapshot();if(current.vision?.configured&&current.buyerSettings?.configured)await window.desktop.startBuyerAuto([result.taskId]);$('buyerSingleLinkDialog').close();selectWorkspace('progress');return result.duplicate?'已找到原任务，保留原进度。':'商品链接已加入自动队列，可以直接查看商品流程。';}catch(error){$('buyerSingleLinkError').textContent=errorText(error);throw error;}});});
  $('buyerImportConfirm').addEventListener('click',()=>void action($('buyerImportConfirm'),async()=>{if(!preview)return'';const batchId=preview.batchId,result=await window.desktop.confirmBuyerTable(preview.batchId);preview=null;$('buyerImportDialog').close();selectWorkspace('progress');const current=await window.desktop.snapshot(),ids=current.buyerTasks.filter(task=>task.origin?.batchId===batchId&&task.automation?.state==='queued').map(task=>task.id);if(ids.length&&current.vision?.configured&&current.buyerSettings?.configured){const searchMode=$('buyerSearchMode')?.value==='detail'?'detail':'top';await window.desktop.startBuyerAuto(ids,{searchMode});return`已导入并自动处理 ${ids.length} 行（${searchMode==='detail'?'详细':'Top'}搜索）；有例外会打标签，不影响下一件。`;}return`已导入 ${result.imported} 行。先完成视觉模型和互拓账号配置，再继续自动队列。`}));
  $('buyerAutoStart').addEventListener('click',()=>void action($('buyerAutoStart'),async()=>{const checked=[...document.querySelectorAll('#buyerTaskList .buyer-select:checked')].map(node=>node.closest('[data-buyer-task]').dataset.buyerTask);const ids=checked.length?checked:tasksForScope(snapshot).filter(task=>task.automation&&!['attention','completed'].includes(task.automation.state)).map(task=>task.id);const searchMode=$('buyerSearchMode')?.value==='detail'?'detail':'top';await window.desktop.startBuyerAuto(ids,{searchMode});return`自动处理已启动（${searchMode==='detail'?'详细':'Top'}搜索）。资料完整时直接保存到正式互拓待审核；有例外会标记并继续下一件。`; }));
  $('buyerAutoPause').addEventListener('click',()=>void action($('buyerAutoPause'),async()=>{await window.desktop.pauseBuyerAuto();return'已暂停新步骤，当前已发出的请求会保存结果。';}));
  $('buyerAutoResume').addEventListener('click',()=>void action($('buyerAutoResume'),async()=>{await window.desktop.resumeBuyerAuto();return'自动队列已继续。';}));
  $('buyerExportRows').addEventListener('click',()=>void action($('buyerExportRows'),async()=>{const file=await window.desktop.exportBuyerRows();return file?'回填结果已导出：'+file:'';}));
  $('buyerTemplateExport').addEventListener('click',()=>void action($('buyerTemplateExport'),async()=>{const file=await window.desktop.exportBuyerTemplate();return file?'测试模板已保存：'+file:'';}));
  $('buyerAutoSetup').addEventListener('click',()=>$('navSettings').click());
  $('candidateFilterForm').addEventListener('submit',event=>{event.preventDefault();const button=$('saveCandidateFilters');void action(button,async()=>{const candidateFilters={blockedRegions:$('candidateBlockedRegions').value.split(/[\n，,;；]+/).map(word=>word.trim()).filter(Boolean),blockedPlatforms:[...$('candidateFilterForm').querySelectorAll('[name=blockedPlatform]:checked')].map(input=>input.value)};try{await window.desktop.saveBuyerSettings({candidateFilters});$('candidateFilterMessage').textContent='过滤设置已保存，当前候选立即按新规则显示。';$('candidateFilterMessage').classList.add('message-ok');if(currentTask&&$('buyerAutoDetailDialog').open)showDetail(await window.desktop.buyerTaskDetail(currentTask.id));return'候选过滤已保存。';}catch(error){$('candidateFilterMessage').textContent=errorText(error);$('candidateFilterMessage').classList.remove('message-ok');throw error;}});});
  $('resetCandidateFilters').addEventListener('click',()=>void action($('resetCandidateFilters'),async()=>{await window.desktop.saveBuyerSettings({candidateFilters:FindCandidatePolicy.defaults()});$('candidateFilterMessage').textContent='已恢复默认。杭州发货的买手候选先确认，衣衫汇已隐藏。';$('candidateFilterMessage').classList.add('message-ok');return'已恢复默认过滤。';}));
  $('buyerConfigSelectRoot').addEventListener('click',()=>void action($('buyerConfigSelectRoot'),async()=>{const folder=await window.desktop.selectBuyerRoot();if(folder){await window.desktop.saveBuyerSettings({productRootDir:folder});$('buyerConfig_productRootDir').value=folder;}return folder?'买手资料根目录已保存。':'未修改买手资料根目录。';}));
  $('buyerMappingFallbackModel').addEventListener('change',()=>void action($('buyerMappingFallbackModel'),async()=>{const mappingFallbackModelId=$('buyerMappingFallbackModel').value;await window.desktop.saveBuyerSettings({mappingFallbackModelId});return mappingFallbackModelId?'已启用 DeepSeek Flash 互拓资料备用模型。':'已关闭备用模型，互拓资料填写仅使用 GPT。';}));
  const refreshErpConfig = $('buyerManagedErpRefresh');
  refreshErpConfig.addEventListener('click', () => void action(refreshErpConfig, async () => {
    const result = await window.desktop.refreshBuyerErp();
    return result.configured ? '已刷新互拓采集配置。' : result.managedError || '请在买手后台保存互拓账号和密码。';
  }));
  const openFormalErp = $('buyerErpAccountPage');
  openFormalErp.addEventListener('click', () => void action(openFormalErp, async () => {
    await window.desktop.openBuyerErpAccountPage();
    return '已打开正式互拓管理系统。';
  }));
  const openErpMapping = $('buyerErpMappingPage');
  openErpMapping.addEventListener('click', () => void action(openErpMapping, async () => {
    await window.desktop.openBuyerErpMappingPage();
    return '已打开买手后台的「我的互拓账号」。';
  }));
  function erpProcessingNotice(task){
    const a=task.automation;
    if(!['marketplace','duplicate_check','collection','collection_wait','mapping','submit','verify','draft_review','convert','completed'].includes(a.step))return '';
    return '<section id="buyerErpProcessing"><h3>互拓资料处理</h3><p class="muted">不进行互拓自动同款查询。商品资料完整后直接保存到正式互拓待审核，跳过草稿箱；最终审核上架由人工在互拓完成。保存超时后只查询原商品回执，重复商品由人工搜索和删除。</p>'+(a.step==='duplicate_check'?'<p class="muted">此任务停留在旧查重步骤。点击“继续原任务”即可向后处理，无需重新搜同款。</p>':'')+(a.step==='draft_review'?'<button type="button" class="secondary buyer-open-drafts">打开互拓草稿箱</button>':'')+collectionStatus(task)+'</section>';
  }
  function supplierMappingSummary(task){
    const a=task.automation||{},selected=a.supplierMapping||a.manualSupplierMapping,options=a.mappingCandidates;
    const submitted=!!(a.productAttempt||a.productSubmission||a.draftAttempt||a.draftId||a.result?.productId||a.result?.productNo||a.productSubmissionHistory?.length);
    const editable=task.mappingFieldsEditable&&!task.supplierMappingBusy&&!submitted;
    if(!selected&&!options&&!editable)return '';
    const manual=selected?.method==='manual';
    const statusNote=submitted?'商品已有互拓提交记录，请先核对互拓中的商品。':task.supplierMappingBusy?'正在整理互拓资料，当前选择暂不可用。':'';
    return `<section class="buyer-manual-decision buyer-erp-supplier-section"><strong>${selected?(manual?'已人工选择互拓供应商':'已自动对应互拓供应商'):'未确认对应供应商，请人工选择'}</strong>${statusNote?`<p class="buyer-auto-error">${esc(statusNote)}</p>`:''}${selected?`<p>平台档口：${esc(selected.sourceSupplierName||'—')} · 互拓档案：${esc(selected.supplierName)} · 缩写：${esc(selected.supplierAb)} · 仓库：${esc(selected.storeHouse||'待整理')}</p><small>依据：${esc(selected.evidence||'名称匹配')}${selected.selectedBy?' · 选择人：'+esc(selected.selectedBy):''}。${manual?'后续填写沿用人工选择，不由模型重新替换。':'资料齐全后直接进入互拓待审核。'}</small>`:`<p>平台供应商：${esc(a.facts?.supplierName||a.supplierDetails?.shopName||'待取得')} · 档口：${esc(a.supplierDetails?.boothName||'未取得')}</p><small>自动匹配没有足够依据时，从互拓真实目录选定供应商，确认后继续当前商品。</small>`}${editable?`<details class="buyer-erp-supplier-options" ${!selected||erpSupplierPickerStates.has(task.id)?'open':''}><summary>${selected?'查看 / 修改供应商选择':'选择互拓供应商'}（目录 ${esc(options?.catalogCount||0)} 条）</summary><div id="buyerErpSupplierPicker" data-source-signature="${esc(a.supplierMappingSignature||'')}"><form class="buyer-erp-supplier-search" role="search"><label>搜索全部目录<input type="search" name="supplierQuery" maxlength="200" placeholder="供应商名称、缩写或仓库"></label><button type="submit" class="secondary">搜索</button><button type="button" class="secondary buyer-erp-supplier-reset">清除</button></form><p class="buyer-erp-supplier-status muted" role="status">正在读取供应商候选…</p><div class="buyer-erp-supplier-grid" role="radiogroup" aria-label="选择互拓供应商"></div><div class="buyer-erp-supplier-pager"><button type="button" class="secondary" data-supplier-page="prev">上一页</button><small></small><button type="button" class="secondary" data-supplier-page="next">下一页</button></div><div class="buyer-erp-supplier-footer"><p class="buyer-erp-supplier-chosen">尚未选择供应商</p><button type="button" class="buyer-erp-supplier-confirm" disabled>确认此供应商并继续</button><small>确认前核对供应商名称、缩写和仓库；软件会校验该档案是否已审核启用。</small></div></div></details>`:options&&!submitted?`<details><summary>查看匹配候选（${esc(options.candidates?.length||0)} 条）</summary><div class="buyer-erp-supplier-grid">${(options.candidates||[]).map(row=>`<article class="buyer-erp-supplier-card"><strong>${esc(row.supplierName)}</strong><small>缩写：${esc(row.supplierAb)}</small><small>仓库：${esc(row.storeHouse||'待取得')}</small></article>`).join('')}</div></details>`:''}</section>`;
  }
  function setupSupplierMappingPicker(task){
    const panel=$('buyerErpSupplierPicker');if(!panel)return;
    const signature=panel.dataset.sourceSignature,stored=erpSupplierPickerStates.get(task.id),state=stored?.signature===signature?stored:{signature,query:'',offset:0,rows:(task.automation.mappingCandidates?.candidates||[]).slice(0,24),total:task.automation.mappingCandidates?.candidates?.length||0,pageSize:24,selected:null,loading:false,epoch:0};
    erpSupplierPickerStates.set(task.id,state);
    const form=panel.querySelector('form'),status=panel.querySelector('.buyer-erp-supplier-status'),grid=panel.querySelector('.buyer-erp-supplier-grid'),confirm=panel.querySelector('.buyer-erp-supplier-confirm');
    form.elements.supplierQuery.value=state.query;
    const selection=()=>{
      panel.querySelector('.buyer-erp-supplier-chosen').textContent=state.selected?`已选：${state.selected.supplierName} · ${state.selected.supplierAb} · 仓库 ${state.selected.storeHouse||'待取得'}`:'尚未选择供应商';confirm.disabled=state.loading||!state.selected;
      for(const card of grid.querySelectorAll('[data-supplier-id]'))card.classList.toggle('selected',card.dataset.supplierId===state.selected?.candidateId);
    };
    const render=()=>{
      grid.innerHTML=state.rows.length?state.rows.map(row=>`<label class="buyer-erp-supplier-card" data-supplier-id="${esc(row.candidateId)}"><input type="radio" name="erpSupplierChoice" value="${esc(row.candidateId)}" ${state.selected?.candidateId===row.candidateId?'checked':''}><span><strong>${esc(row.supplierName)}</strong><small>缩写：${esc(row.supplierAb)}</small><small>仓库：${esc(row.storeHouse||'待取得')}</small></span></label>`).join(''):'<p class="muted buyer-erp-supplier-empty">未找到匹配档案，请更换名称或缩写搜索；尚未选定供应商。</p>';
      panel.querySelector('[data-supplier-page=prev]').disabled=state.loading||state.offset===0;panel.querySelector('[data-supplier-page=next]').disabled=state.loading||state.offset+state.pageSize>=state.total;
      panel.querySelector('.buyer-erp-supplier-pager small').textContent=`共 ${state.total} 条 · 第 ${Math.floor(state.offset/state.pageSize)+1} / ${Math.max(1,Math.ceil(state.total/state.pageSize))} 页`;selection();
    };
    const load=async(offset=state.offset)=>{
      const epoch=++state.epoch;state.loading=true;render();status.textContent='正在搜索互拓供应商目录…';
      try{const result=await window.desktop.buyerErpSupplierOptions(task.id,{query:state.query,offset});if(!panel.isConnected||currentTask?.id!==task.id||state.epoch!==epoch)return;
        if(result.sourceSignature!==signature)throw new Error('商品供应商资料已变化，请重新打开当前商品');
        Object.assign(state,{rows:result.rows,total:result.total,offset:result.offset,pageSize:result.pageSize,loading:false});status.textContent=(result.message?result.message+'；':'')+`已搜索${result.completeDirectory?'完整互拓目录':'当前可用候选'} ${result.catalogCount} 条，匹配 ${result.total} 条`;
      }catch(error){if(panel.isConnected&&state.epoch===epoch){state.loading=false;status.textContent='候选读取失败：'+errorText(error)+'。已显示的候选保留，可重试搜索。';}}
      finally{if(panel.isConnected&&state.epoch===epoch){state.loading=false;render();}}
    };
    form.onsubmit=event=>{event.preventDefault();state.query=form.elements.supplierQuery.value.trim();state.selected=null;void load(0);};
    panel.querySelector('.buyer-erp-supplier-reset').onclick=()=>{form.elements.supplierQuery.value='';state.query='';state.selected=null;void load(0);};
    grid.onchange=event=>{const input=event.target;if(input.name!=='erpSupplierChoice')return;state.selected=state.rows.find(row=>row.candidateId===input.value)||null;selection();};
    panel.querySelectorAll('[data-supplier-page]').forEach(button=>button.onclick=()=>{state.selected=null;void load(state.offset+(button.dataset.supplierPage==='next'?state.pageSize:-state.pageSize));});
    confirm.onclick=()=>void action(confirm,async()=>{
      if(!state.selected||state.loading)throw new Error('请先选择一个供应商');
      const selected=state.selected;await window.desktop.selectBuyerErpSupplier(task.id,{candidateId:selected.candidateId,sourceSignature:signature,query:state.query});erpSupplierPickerStates.delete(task.id);showDetail(await window.desktop.buyerTaskDetail(task.id));const message='已人工选择'+selected.supplierName+'，继续整理原商品互拓资料。';$('buyerDetailNotice').textContent=message;$('buyerDetailNotice').classList.add('message-ok');return message;
    });
    render();void load();
  }
  function supplierChangeHistorySummary(task){
    const a=task.automation,rows=a?.supplierChangeHistory||[];if(!rows.length)return '';
    const name=a.facts?.supplierName||a.supplierDetails?.shopName||a.supplier?.shopName||'待重新选择';
    return '<details class="buyer-supplier-change-history" id="buyerSupplierHistory"><summary>供货商更换记录（'+rows.length+' 次）</summary><p class="buyer-history-current">当前供货商：'+esc(name)+' · 货号：'+esc(a.facts?.articleNo||a.supplierDetails?.sku||task.articleNo||'待取得')+'</p>'+[...rows].reverse().map(row=>'<article class="buyer-history-transition"><strong>'+esc(row.fromName||row.facts?.supplierName||row.supplierDetails?.shopName||row.supplier?.shopName||'历史未记录')+' → '+esc(row.toSupplier?.name||'待重新选择')+'</strong><p>原货号：'+esc(row.fromArticle||row.facts?.articleNo||row.articleNo||'未记录')+(row.toSupplier?.articleNo?' · 新货号：'+esc(row.toSupplier.articleNo):'')+'</p><small>'+esc(new Date(row.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}))+' · '+esc(row.actor||'人工操作')+'</small></article>').join('')+'</details>';
  }
  function skuIntersectionSummary(task){
    const value=task.automation?.mapped?.evidence?.skuIntersection;if(!value)return '';
    const method={image:'模型图片对比确认',manual_image:'人工看图确认'};
    const sizes=value.submittedSizes||value.sizes;
    const supplements=value.supplementedSizes?.length?'<p>淘宝断码，按档口可供尺码补入 '+esc(value.supplementedSizes.join('、'))+'</p>':'';
    return `<section class="buyer-manual-decision"><strong>本次提交规格</strong>${value.colors?.length?`<table><thead><tr><th>提交色名</th><th>供应商颜色</th><th>淘宝颜色</th><th>对应依据</th></tr></thead><tbody>${value.colors.map(row=>`<tr><td>${esc(row.outputName||row.supplierName)}</td><td>${esc(row.supplierName)}</td><td>${esc(row.marketplaceNames.join('、'))}</td><td>${esc(method[row.method]||row.method)} · ${esc(row.reason)}</td></tr>`).join('')}</tbody></table>`:'<p class="buyer-auto-error">暂无已确认的颜色交集，尚未提交。</p>'}<p>本次尺码：${esc(sizes?.join('、')||'暂无交集')}</p>${supplements}${value.pending?.length?'<p>颜色待核对，未纳入本次：'+value.pending.map(row=>esc(row.name)+'（'+esc(row.reason)+'）').join('；')+'</p>':''}${value.outside?.length?'<p>交集外淘宝颜色：'+esc(value.outside.join('、'))+'</p>':''}${value.supplierOnly?.length?'<p>未纳入本次的供应商颜色：'+esc(value.supplierOnly.join('、'))+'</p>':''}<small>提交时使用表中的色名及相应互拓颜色编号，并保留淘宝原色名和对应色图。</small></section>`;
  }
  function collectionStatus(task){
    const a=task.automation,p=a.collectionPolling;if(!['collection','collection_wait'].includes(a.step))return '';
    const time=value=>Number.isFinite(Date.parse(value||''))?new Date(value).toLocaleString('zh-CN',{hour12:false}):'尚未查询';
    if(p?.source==='taobao_browser'){
      return `<div class="buyer-collection-status"><h3>从淘宝补采完整资料</h3>
        <p>${esc(a.error||a.waitingReason||'正在读取原淘宝商品的主图、色图和详情图。')}</p>
        <p class="muted">${esc(p.fallbackReason||'')}${a.collectionExternalId?' · 原互拓采集 ID '+esc(a.collectionExternalId):''}</p>
        ${collectionActions(task)}</div>`;
    }
    let status = '正常每30秒查询，取得资料后自动继续。';
    if (a.state === 'attention') status = a.collectionExternalId ? '请处理采集异常后重新查询原记录。' : '请处理采集异常后重试采集。';
    else if (snapshot?.buyerAutomation?.paused && !snapshot.buyerAutomation.singleTaskIds?.includes(task.id)) status = '自动队列已暂停。';
    else if (p?.state === 'query_error') status = a.collectionExternalId ? '互拓暂时不可用，60秒后继续查询原记录。' : '互拓暂时不可用，可立即重试采集，也可等待60秒自动再查。';
    else if (p?.state === 'unknown') status = '采集提交回执尚未确认，每60秒查询原记录。';
    else if (!a.collectionExternalId) status = '先查询同一商品的采集记录。';
    return `<div class="buyer-collection-status"><h3>${a.step==='collection_wait'?'等待互拓采集结果':'提交互拓采集'}</h3><p>采集商品 ID：${esc(a.collectionExternalId||'待提交')}</p><p>${status}</p>${p?`<p class="muted">最近查询：${esc(time(p.lastCheckedAt))} · 已检查 ${esc(p.checkCount||0)} 次</p>${p.nextCheckAt?`<p class="muted">下次查询：${esc(time(p.nextCheckAt))}</p>`:''}${p.lastError?`<p class="buyer-auto-error">${esc(p.lastError)}</p>`:''}`:''}${collectionActions(task)}</div>`;
  }
  function renderDetailChrome(task){
    const a=task.automation||{},stage=stageGroups.findIndex(([,keys])=>keys.includes(a.step)),signature=JSON.stringify([task.id,task.sourceTitle,task.articleNo,task.onlineTableRowId,a.step,a.state,a.error,a.waitingReason,task.origin,task.supplierChange]);
    if(mappingContinuation===task.id&&['attention','stopped','completed'].includes(a.state)){
      const notice=$('buyerDetailNotice'),completed=a.state==='completed';
      const remaining=(a.missing||[]).slice(0,3).join('、');
      notice.textContent=completed?(a.result?.productNo?'已取得互拓商品编码 '+a.result.productNo+'。':'当前商品处理完成。')
        :'资料已保存。'+(remaining?'仍需处理 '+remaining+'。':taskMessage(a));
      notice.classList.toggle('message-ok',completed);
      mappingContinuation='';
    }
    if(signature===detailChromeSignature)return;detailChromeSignature=signature;
    $('buyerAutoDetailTitle').textContent=task.sourceTitle||task.articleNo||'商品流程';
    if(detailImageTask!==task.id){detailImageTask=task.id;const image=$('buyerDetailImage');image.hidden=true;image.removeAttribute('src');if(!task.readOnly)void window.desktop.buyerTaskComparisonPreview(task.id,[]).then(result=>{if(currentTask?.id===task.id&&result.sourceImage){image.src=result.sourceImage;image.hidden=false;}}).catch(()=>{});}
    $('buyerDetailReturnRow').hidden=!task.onlineTableRowId;
    let change=$('buyerChangeSupplier');if(!change){change=document.createElement('button');change.id='buyerChangeSupplier';change.type='button';change.className='secondary';change.textContent='更换供货商';$('buyerAutoDetailClose').before(change);change.onclick=()=>void openSupplierChange().catch(error=>{$('buyerDetailNotice').textContent=errorText(error);});}
    const changeInfo=task.supplierChange||currentTask?.supplierChange;change.hidden=!!task.readOnly||!changeInfo?.visible;change.disabled=!changeInfo?.allowed;change.title=changeInfo?.reason||'返回原候选选择其他供货商';
    $('buyerDetailStatus').textContent=`${task.origin?.sheetName||'本地商品'}${task.origin?.rowNumber?' · 第'+task.origin.rowNumber+'行':''} · ${onlineAutomationLabel(a.state)} · 当前：${steps[a.step]||a.step||'等待开始'}`;
    $('buyerDetailTrack').innerHTML=stageGroups.map(([label],index)=>`<li class="${a.state==='completed'||index<stage?'done':index===stage?'current':''}" ${index===stage?'aria-current="step"':''}><span>${index+1}</span>${esc(label)}</li>`).join('');
    const showErp=['marketplace','duplicate_check','collection','collection_wait','mapping','submit','verify','convert','completed'].includes(a.step);
    const sections=[['overview','当前待办'],['candidates','商品图片'],['facts','供货资料'],...(showErp?[['erp','互拓资料']]:[]),['platforms','平台状态'],['history','历史记录']];
    let flow=$('buyerDetailToolbar').querySelector('.buyer-flow-track');if(!flow){flow=document.createElement('details');flow.className='buyer-flow-track';flow.innerHTML='<summary>查看完整流程</summary>';$('buyerDetailStatus').after(flow);flow.append($('buyerDetailTrack'));}
    $('buyerDetailNav').innerHTML=sections.map(([section,label])=>`<button type="button" class="secondary" data-detail-section="${section}">${label}</button>`).join('');
  }
  async function openSupplierChange(guarded=false){if(detailDirty&&!guarded){await requestLeave(()=>openSupplierChange(true));return;}
    const taskId=currentTask?.id;if(!taskId)return;
    const info=await window.desktop.buyerSupplierChangePreview(taskId);if(!info.allowed){$('buyerDetailNotice').textContent=info.reason;return;}
    let dialog=$('buyerSupplierChangeDialog');
    if(!dialog){dialog=document.createElement('dialog');dialog.id='buyerSupplierChangeDialog';dialog.className='confirm-dialog';document.body.append(dialog);}
    dialog.innerHTML='<h2>更换供货商</h2><p class="buyer-change-current"></p><p>返回原供应商候选，原商品图、四平台搜索结果和看图结论保留。</p><p>确认新供货商后，重新读取价格、货号、成分、颜色尺码，并重新整理互拓资料。当前供货资料保存为历史。</p><p>已有淘宝采集记录保留；再次选择同一套图时只回读原记录，不重复提交采集。</p><p class="buyer-change-error message" role="alert"></p><div class="dialog-actions"><button type="button" class="secondary buyer-change-cancel">取消</button><button type="button" class="buyer-change-confirm">返回候选重新选择</button></div>';
    dialog.querySelector('.buyer-change-current').textContent='当前：'+info.supplierName+' · 可查看 '+info.candidateCount+' 个候选';
    const confirm=dialog.querySelector('.buyer-change-confirm'),cancel=dialog.querySelector('.buyer-change-cancel');let saving=false;
    cancel.onclick=()=>dialog.close();dialog.oncancel=event=>{if(saving)event.preventDefault();};
    confirm.onclick=async()=>{if(saving)return;saving=true;confirm.disabled=true;cancel.disabled=true;
      try{const result=await window.desktop.changeBuyerSupplier(taskId,info.token);dialog.close();for(const key of [taskId,'taobao:'+taskId])supplierPreviewPages.delete(key);expandedSupplierEvidence.delete(taskId);erpSupplierPickerStates.delete(taskId);showDetail(await window.desktop.buyerTaskDetail(taskId));$('buyerAutoDetailBody').scrollTop=0;const target=$('buyerAutoDetailBody').querySelector('.buyer-source-compare-list')||$('buyerDetailCandidates');target?.scrollIntoView({block:'start'});$('buyerDetailNotice').textContent=result.warning||'已返回原供应商候选，请选择其他地区或档口；上一家的看图结论保留。';$('buyerDetailNotice').classList.toggle('message-ok',!result.warning);}
      catch(error){dialog.querySelector('.buyer-change-error').textContent=errorText(error);}
      finally{saving=false;confirm.disabled=false;cancel.disabled=false;}
    };dialog.showModal();
  }
  function mountSupplierDetailReview(task,overview){
    if(!task.supplierDetailReviewToken||task.automation.step!=='supplier_facts'||task.automation.state!=='attention')return;
    const review=task.automation.supplierDetailReview;
    const differences=review.differences||[],uncertainties=review.uncertainties||[];
    const panel=document.createElement('section');panel.id='buyerSupplierDetailReview';panel.className='buyer-detail-review';
    panel.innerHTML=`<h3>复核供货商同款</h3>
      <p class="buyer-auto-error">${differences.length?'发现商品细节差异':'图片证据不足，待人工核对'}</p>
      ${differences.length?`<ul>${differences.map(text=>`<li>${esc(text)}</li>`).join('')}</ul>`:''}
      ${uncertainties.length?`<ul class="muted">${uncertainties.map(text=>`<li>${esc(text)}</li>`).join('')}</ul>`:''}
      <details class="buyer-detail-review-images"><summary>对照原图与供货商商品图</summary>
        <h4>原商品主图</h4><div data-review-source></div>
        <h4>供货商商品图</h4><div class="buyer-gallery-grid"></div>
        <p role="status"></p><button type="button" class="secondary buyer-detail-gallery-more">继续加载图片</button>
      </details>
      <label class="check"><input type="checkbox" data-confirm-details> ${differences.length?'我已对照图片核实列出的差异，确认是同款':'我已对照原商品和供货商的图片，确认是同款'}</label>
      <div class="buyer-task-actions">
        <button type="button" data-confirm-review disabled>确认同款并继续</button>
        ${task.supplierChange?.allowed?'<button type="button" class="secondary" data-change-supplier>更换供货商</button>':''}
      </div>`;
    overview.after(panel);
    const details=panel.querySelector('details'),check=panel.querySelector('[data-confirm-details]'),confirm=panel.querySelector('[data-confirm-review]');
    const load=()=>loadDetailGallery(task,details);
    details.querySelector('.buyer-detail-gallery-more').onclick=load;
    details.addEventListener('toggle',async()=>{
      if(!details.open||details.dataset.opened)return;
      details.dataset.opened='1';
      void load();
      const source=details.querySelector('[data-review-source]');
      try{
        const result=await window.desktop.buyerFullComparisonImage(task.id,0,'source',0);
        const button=document.createElement('button'),img=document.createElement('img');
        button.type='button';button.className='secondary buyer-detail-gallery-image';img.src=result.image;img.alt='原商品主图';
        button.append(img);source.append(button);button.onclick=()=>showBuyerGalleryImage(img);
      }catch(error){source.textContent=errorText(error);}
    });
    check.onchange=()=>{confirm.disabled=!check.checked;};
    confirm.onclick=()=>{if(check.checked)void action(confirm,async()=>{
      if(detailDirty)throw new Error('供货资料有未保存的修改，请先保存后再确认同款');
      await window.desktop.confirmBuyerSupplierDetails(task.id,{token:task.supplierDetailReviewToken,confirmed:true,constructionChecked:differences.length>0});
      showDetail(await window.desktop.buyerTaskDetail(task.id));
      return '同款确认已保存，继续当前商品。';
    });};
    const change=panel.querySelector('[data-change-supplier]');
    if(change)change.onclick=()=>void openSupplierChange().catch(error=>{$('buyerDetailNotice').textContent=errorText(error);});
  }
  function detailSectionTarget(section){
    if(section==='overview'){const step=currentTask?.automation?.step;if(['supplier_search','supplier_compare'].includes(step)&&$('buyerDetailCandidates'))return $('buyerDetailCandidates');if(['supplier_details','supplier_facts'].includes(step))return $('buyerSupplyFactsForm')||$('buyerDetailFacts');}
    if(section==='facts'&&$('buyerSupplyFactsForm'))return $('buyerSupplyFactsForm');
    return $({overview:'buyerDetailOverview',candidates:'buyerDetailCandidates',platforms:'buyerDetailPlatforms',facts:'buyerDetailFacts',history:'buyerDetailHistory',erp:'buyerErpProcessing'}[section]);
  }
  function showDetailBase(task){const sameTask=currentTask?.id===task.id&&$('buyerAutoDetailDialog').open,scrollTop=sameTask?$('buyerAutoDetailBody').scrollTop:0,historyOpen=sameTask&&$('buyerDetailHistory')?.open;currentTask=task;detailDirty=false;detailPaused=snapshot?.buyerAutomation?.paused;const a=task.automation;renderDetailChrome(task);const facts=a.facts||{};
    supplierPreviewPages.set(task.id,supplierPreviewPages.get(task.id)||0);
    const location=['supplier_details','supplier_facts','marketplace','duplicate_check','collection','collection_wait','mapping'].includes(a.step)&&!a.productAttempt&&!a.productSubmission&&!a.draftAttempt&&!a.draftId?supplierRestriction(task):null;
    $('buyerAutoDetailBody').innerHTML=`<section id="buyerDetailOverview"><p class="muted">${esc(task.origin?.sheetName||'')} 第${esc(task.origin?.rowNumber||'—')}行 · ${esc(steps[a.step]||a.step)}</p>${task.productFolder?'<details class="buyer-folder-details"><summary>商品资料文件夹</summary><small>'+esc(task.productFolder)+'</small></details>':''}${a.supplierSelection?.method==='manual'?'<p class="buyer-manual-decision">你已人工确认供应商同款：'+esc(a.supplierSelection.detailUrl)+'</p>':''}<p>${esc(taskMessage(a))}</p>${helpActions(task,true)}${detailRetryActions(task)}</section>${currentSupplierLocation(task,location)}${a.supplierRefreshResult?'<section class="buyer-supplier-refresh-result" role="status"><h3>供应商资料已更新</h3><p>新增图片 '+esc(a.supplierRefreshResult.addedImages)+' 张；原人工填写与有效尺码裁切保留。</p>'+(a.supplierRefreshResult.changes?.length?'<p class="buyer-auto-error">页面信息变化，请核对：'+esc(a.supplierRefreshResult.changes.join('；'))+'</p>':'')+'</section>':''}${a.step==='mapping'?'<section id="buyerMappingExceptions"></section>':''}${supplierChangeHistorySummary(task)}${erpProcessingNotice(task)}${supplierMappingSummary(task)}${skuIntersectionSummary(task)}${supplierComparisonPanel(task)}${marketplaceComparisonPanel(task)}${a.missing?.length?'<p class="buyer-auto-error">待补：'+esc(a.missing.join('、'))+'</p>':''}<div id="buyerDetailFacts" class="buyer-detail-facts"><p>供应商：${esc(facts.supplierName||'待取得')}</p><p>货号：${esc(facts.articleNo||task.articleNo||'待取得')}</p><p>供货价：${facts.cost==null?'待核实':'¥'+esc(facts.cost)}</p><p>颜色：${esc(facts.colors?.join('、')||'待取得')}</p><p>尺码：${esc(SizeOrder.sortSizes(facts.sizes).join('、')||'待取得')}</p><p>成分：${esc(facts.materials?.map(row=>row.name+(Number.isFinite(row.rate)?row.rate+'%':'（比例待核实）')).join('、')||'待取得')}</p></div><details id="buyerDetailHistory"><summary>处理记录</summary>${(task.events||[]).slice(-50).map(event=>'<p class="muted">'+esc(new Date(event.at).toLocaleString('zh-CN',{hour12:false}))+' · '+esc(event.message)+'</p>').join('')}</details>`;
    setupSupplierMappingPicker(task);
    mountSupplierDetailReview(task,$('buyerDetailOverview'));
    const quality=a.supplierDetails?.quality;if(quality){const summary=document.createElement('p');summary.className='muted';summary.textContent=`供应商详情采集：${quality.state==='complete'?'资料齐全':'部分资料缺失'}${quality.missingFields?.length?' · '+quality.missingFields.join('、'):''} · 详情图 ${quality.imageCoverage?.detailImages??'未知'}/${quality.imageCoverage?.detailNodes??'未知'}`;$('buyerAutoDetailBody').querySelector('.buyer-detail-facts')?.before(summary);}
    if((a.searchCandidates||[]).length&&(['supplier_search','supplier_compare'].includes(a.step)||a.step==='supplier_facts'&&a.supplierDetailReview)||a.step==='marketplace'&&task.marketplaceCandidates?.length)void loadComparisonImages(task);
    if(a.state==='attention'&&a.supplierDetails&&!['duplicate_check','marketplace','collection','collection_wait'].includes(a.step)){
      const platformNames={wsy:'网商园',zwd:'17网',qcc:'青创网',e3hui:'衣衫汇'},detailUrl=a.supplierDetails.url||a.supplier?.detailUrl||'';
      const listedPrice=a.supplierDetails.price==null?'价格待核实':`${a.supplierDetails.priceType==='tiered'?'阶梯价':'页面供货价'} ¥${a.supplierDetails.price}`;
      const sourceLink=detailUrl?`<a href="${esc(detailUrl)}" target="_blank" rel="noreferrer">打开当前${esc(platformNames[a.supplier?.platform]||'供应商')}商品页</a>`:'';
      const materialInfo=a.materialInfo||facts.materialInfo||{materials:[],sources:[]},materialRows=facts.materials?.length?facts.materials:materialInfo.materials;
      const supplyHint=task.supplierDetailReviewToken?'供货资料可以先保存，确认同款后继续处理。':'补齐缺项后保存，继续处理当前商品。';
      const form=document.createElement('form');form.id='buyerSupplyFactsForm';form.innerHTML=`<h3>补充已核实的供货资料</h3><p class="muted">当前来源：${esc(platformNames[a.supplier?.platform]||a.supplier?.platform||'供应平台')} · ${esc(a.supplierDetails.title||a.supplier?.title||'')} · ${esc(listedPrice)} · 货号 ${esc(a.supplierDetails.sku||'待取得')} · ${esc(a.supplierDetails.shopName||'档口待核对')}</p>${sourceLink}<div class="buyer-task-actions"><button type="button" class="secondary buyer-supplier-recollect" data-refresh-mode="images">补读供应商图片</button><button type="button" class="secondary buyer-supplier-recollect" data-refresh-mode="all">重新读取当前供应商完整资料与图片</button></div><p class="muted">补图只更新图片；全部重读会对照新旧页面信息，保留原人工填写与有效尺码裁切，读取失败仍保留原资料。</p><p class="muted">${supplyHint}</p><div class="form-grid"><label>供应商货号<input name="articleNo" value="${esc(facts.articleNo||task.articleNo||a.supplierDetails.sku||'')}" required maxlength="64"></label><label>供应商名称<input name="supplierName" value="${esc(facts.supplierName||a.supplierDetails.shopName||'')}" required maxlength="300"></label><label>已核实供货价<input name="cost" type="number" min="0.01" max="1000" step="0.01" value="${facts.cost??(a.supplierDetails.priceType!=='tiered'?a.supplierDetails.price??'':'')}" required></label><label>供应仓库<input name="warehouse" value="${esc(task.supplierWarehouse??facts.warehouse??'')}" placeholder="例如：CS（常熟仓）"></label><label>可供颜色（每行一个）<textarea name="colors" rows="3" required>${esc((facts.colors?.length?facts.colors:a.supplierDetails.colors||[]).join('\n'))}</textarea></label><label>可供尺码（空格分隔）<input name="sizes" value="${esc(SizeOrder.sortSizes(facts.sizes?.length?facts.sizes:a.supplierDetails.sizes||[]).join(' '))}" required></label><label>成分及比例（每行：名称 比例）<textarea name="materials" rows="3" placeholder="页面已提取名称；每行补充真实比例，例如：聚酯纤维 100" required>${esc((materialRows||[]).map(row=>row.name+(Number.isFinite(row.rate)?' '+row.rate:'')).join('\n'))}</textarea></label><label>商品类型<select name="fork"><option value="0" ${facts.fork===0?'selected':''}>公版</option><option value="1" ${facts.fork===1?'selected':''}>专版</option></select></label></div><section class="buyer-material-evidence"><strong>页面已取得的材质信息</strong>${(materialInfo.sources||[]).map(row=>`<p>${esc(row.quote)}</p>`).join('')||'<p>当前页面尚未取得材质原文，请核对供应商页面。</p>'}${(materialRows||[]).some(row=>!Number.isFinite(row.rate))?'<small>已保留成分名称，页面未标明比例；请只补真实比例，不会自动推定100%。面料与填充物分开保留。</small>':''}</section><fieldset class="buyer-size-picker"><legend>选择供应商尺码图</legend><p class="muted">从以下真实商品图中点选尺码表，点“放大”核对文字；未选择时不会默认第一张。共 ${(a.supplierDetails.images||[]).length} 张。</p><input type="hidden" name="sizeImageIndex" value="${esc((a.supplierDetails.images||[]).includes(facts.sizePic)?a.supplierDetails.images.indexOf(facts.sizePic):'')}"><p class="buyer-size-selection" role="status">${(a.supplierDetails.images||[]).includes(facts.sizePic)?'已选图片 '+(a.supplierDetails.images.indexOf(facts.sizePic)+1):'尚未选择尺码图'}</p><div class="buyer-size-images"></div><p class="buyer-size-image-status" role="status"></p><button type="button" class="secondary buyer-size-images-retry" hidden>重试未加载图片</button></fieldset><p id="buyerSupplyFactsError" class="message" role="alert"></p><button type="submit">${task.supplierDetailReviewToken?'保存供货资料':'保存并继续当前商品'}</button>`;
      if(a.step==='supplier_facts'){
        const missing=a.missing?.length?a.missing:facts.missing;
        const problem=missing?.length?`待补资料 · ${missing.join('、')}`:!task.supplierDetailReviewToken?a.error:'';
        if(problem){
          const message=document.createElement('p');message.className='buyer-auto-error';message.textContent=problem;
          form.querySelector('.form-grid').before(message);
        }
        if(!a.facts||!a.supplierDetailReview){
          const retry=document.createElement('button');
          retry.type='button';
          retry.className='secondary';
          retry.textContent=a.facts?'重试同款复核':'用模型补填供货资料';
          form.querySelector('.buyer-task-actions').append(retry);
          retry.onclick=()=>void action(retry,async()=>{
            if(detailDirty)throw new Error('请先保存或暂存当前修改，再重试当前步骤');
            await window.desktop.retryBuyerAuto(task.id);
            showDetail(await window.desktop.buyerTaskDetail(task.id));
            return '已继续处理当前商品。';
          });
        }
      }
      const clearFactErrors=()=>{form.querySelectorAll('.buyer-fact-invalid').forEach(node=>{node.classList.remove('buyer-fact-invalid');node.removeAttribute('aria-invalid');});form.querySelectorAll('.buyer-fact-field-error').forEach(node=>node.remove());$('buyerSupplyFactsError').textContent='';};
      const markFactErrors=error=>{const message=errorText(error),names=message.includes('成分')?['materials']:message.includes('颜色')?['colors']:message.includes('尺码')?['sizes','sizeImageIndex']:message.includes('供货价')?['cost']:message.includes('货号')?['articleNo']:message.includes('名称')?['supplierName']:[];for(const name of names){const field=form.elements[name];if(!field)continue;field.classList.add('buyer-fact-invalid');field.setAttribute('aria-invalid','true');const note=document.createElement('small');note.className='buyer-fact-field-error';note.textContent=message;field.parentElement.append(note);}};
      form.elements.sizes.addEventListener('blur',()=>{form.elements.sizes.value=SizeOrder.sortSizes(form.elements.sizes.value.split(/\s+/)).join(' ');});
      const warehouse=form.elements.warehouse,warning=document.createElement('p');warning.className='buyer-supplier-filter-inline message';warning.setAttribute('role','alert');warehouse.parentElement.append(warning);const showWarehouseFilter=()=>{const restriction=supplierRestriction(task,{...facts,warehouse:warehouse.value}),reason=restriction?.reason;
      warning.textContent=reason||'';
      if(restriction?.hangzhou==='pending'){
        warning.insertAdjacentHTML('beforeend',`<span class="buyer-task-actions">${hangzhouChoiceButton(restriction,'keep',{selected:true})}${hangzhouChoiceButton(restriction,'hide',{selected:true,label:'确认隐藏并换供应商'})}</span>`);
      }else if(reason){
        warning.insertAdjacentHTML('beforeend',' <button type="button" class="secondary buyer-filter-change">返回候选重新选择供应商</button>');
      }
      warehouse.classList.toggle('buyer-fact-invalid',!!reason);
      warehouse.setAttribute('aria-invalid',String(!!reason));};warehouse.addEventListener('input',showWarehouseFilter);showWarehouseFilter();
      form.addEventListener('submit',event=>{event.preventDefault();clearFactErrors();const data=new FormData(form);void action(form.querySelector('button[type=submit]'),async()=>{try{const materials=String(data.get('materials')).split(/\r?\n/).filter(Boolean).map(row=>{const match=row.trim().match(/^(.+?)\s+(\d+(?:\.\d+)?)%?$/);if(!match)throw new Error('成分请按每行“棉 100”的格式填写');return{name:match[1],rate:Number(match[2])};});const input={articleNo:data.get('articleNo'),supplierName:data.get('supplierName'),cost:Number(data.get('cost')),warehouse:data.get('warehouse'),colors:String(data.get('colors')).split(/\r?\n/).map(value=>value.trim()).filter(Boolean),sizes:String(data.get('sizes')).split(/\s+/).filter(Boolean),materials,fork:Number(data.get('fork')),sizeImageIndex:data.get('sizeImageIndex'),sizePicCropId:form.elements.sizePicCropId?.value||''};const result=await window.desktop.saveBuyerFacts(task.id,input);if(result.supplierBlocked){snapshot=await window.desktop.snapshot();showDetail(await window.desktop.buyerTaskDetail(task.id));return currentTask.automation.error||'请处理发货地后继续。';}detailDirty=false;snapshot=await window.desktop.snapshot();showDetail(await window.desktop.buyerTaskDetail(task.id));$('buyerDetailNotice').textContent=result.continued?'资料已保存，仅继续当前商品。':result.error?'资料已保存；继续失败：'+result.error:result.detailReviewPending?'资料已保存，待核对供货商同款。':'资料已保存，仍有待补项，请在当前窗口继续处理。';return $('buyerDetailNotice').textContent;}catch(error){$('buyerSupplyFactsError').textContent=errorText(error);markFactErrors(error);throw error;}});});
      $('buyerAutoDetailBody').append(form);setupSupplierSizePicker(task,form);
    }
    if(!$('buyerAutoDetailDialog').open)$('buyerAutoDetailDialog').showModal();
    if(historyOpen&&$('buyerDetailHistory'))$('buyerDetailHistory').open=true;
    $('buyerAutoDetailBody').scrollTop=scrollTop;
    for(const button of $('buyerDetailNav').querySelectorAll('[data-detail-section]'))button.disabled=!detailSectionTarget(button.dataset.detailSection);
  }
  const unsavedBuyerForm=target=>target.closest('#buyerSupplyFactsForm,#buyerMappingExceptions .mapping-exception-form');
  $('buyerAutoDetailBody').addEventListener('input',event=>{if(unsavedBuyerForm(event.target))detailDirty=true;});
  $('buyerAutoDetailBody').addEventListener('click',event=>{
    const button=event.target.closest('.buyer-hangzhou-choice');
    if(!button||!currentTask)return;
    button.disabled=true;
    void chooseHangzhou(button).catch(error=>{$('buyerDetailNotice').textContent=errorText(error);}).finally(()=>{button.disabled=false;});
  });
  const detailViews=new Map(),detailViewSteps=new Map();
  function selectDetailView(key,remember=false){
    if(!currentTask)return;const a=currentTask.automation,body=$('buyerAutoDetailBody');
    if(remember)detailViews.set(currentTask.id,key);
    for(const button of $('buyerDetailNav').querySelectorAll('button')){const active=button.dataset.detailSection===key;button.setAttribute('aria-selected',String(active));button.classList.toggle('active',active);}
    const inCurrent=node=>node.id==='buyerSupplierDetailReview'||node.id==='buyerDetailOverview'&&!node.dataset.detailEmpty||(node.classList.contains('buyer-supplier-filter-warning')||node.classList.contains('buyer-supplier-refresh-result'))||(['supplier_search','supplier_compare','marketplace'].includes(a.step)&&node.id==='buyerDetailCandidates')||(['supplier_facts','supplier_details'].includes(a.step)&&node.id==='buyerSupplyFactsForm')||(a.step==='mapping'&&(node.id==='buyerMappingExceptions'||node.classList.contains('buyer-erp-supplier-section')&&!a.supplierMapping))||(['collection','collection_wait','draft_review'].includes(a.step)&&node.id==='buyerErpProcessing');
    for(const node of [...body.children]){const views=node.dataset.detailViews?.split(' ')||[];node.hidden=key==='overview'?!inCurrent(node):!views.includes(key);}
    if(key==='history')for(const node of body.querySelectorAll('#buyerDetailHistory,#buyerSupplierHistory'))node.open=true;
    if(key==='candidates'&&$('buyerDetailImages'))void loadDetailGallery(currentTask,$('buyerDetailImages'));
    body.scrollTop=0;
  }
  async function loadDetailGallery(task,host,retryIndexes){
    if(host.dataset.loading==='1')return;host.dataset.loading='1';const urls=task.automation.supplierDetails?.images||[],start=Number(host.dataset.count)||0;
    const indexes=retryIndexes||Array.from({length:Math.min(12,urls.length-start)},(_,index)=>start+index),failed=new Set(JSON.parse(host.dataset.failed||'[]'));
    const display=row=>{let card=host.querySelector('[data-detail-image-index="'+row.index+'"]');if(!card){card=document.createElement('button');card.type='button';card.className='secondary buyer-detail-gallery-image';card.dataset.detailImageIndex=row.index;host.querySelector('.buyer-gallery-grid').append(card);}card.disabled=false;card.replaceChildren();
      if(row.image){failed.delete(row.index);const img=document.createElement('img');img.src=row.image;img.alt='供应商图片 '+(row.index+1);card.append(img);card.onclick=()=>showBuyerGalleryImage({src:row.image,alt:img.alt},async()=>{const values=await window.desktop.supplierImagePreviews(task.id,[row.index],true);if(!values[0]?.image)throw Error('高清图读取失败');return values[0].image;});}
      else{failed.add(row.index);card.textContent='图片 '+(row.index+1)+' 读取失败 · 点击重试';card.onclick=()=>loadDetailGallery(task,host,[row.index]);}
    };
    try{const rows=await window.desktop.supplierImagePreviews(task.id,indexes);if(!host.isConnected)return;for(const index of indexes)display(rows.find(row=>row.index===index)||{index});if(!retryIndexes)host.dataset.count=String(start+indexes.length);}
    catch(error){for(const index of indexes)display({index});host.querySelector('[role=status]').textContent=errorText(error);}
    finally{host.dataset.failed=JSON.stringify([...failed]);host.dataset.loading='0';const count=Number(host.dataset.count)||0;host.querySelector('[role=status]').textContent='已读取 '+host.querySelectorAll('[data-detail-image-index] img').length+' 张 · '+failed.size+' 张失败，可原位重试';host.querySelector('.buyer-detail-gallery-more').hidden=count>=urls.length;let retry=host.querySelector('.buyer-detail-gallery-retry');if(!retry){retry=document.createElement('button');retry.type='button';retry.className='secondary buyer-detail-gallery-retry';host.append(retry);}retry.hidden=!failed.size;retry.textContent='重试失败图片（'+failed.size+'）';retry.onclick=()=>loadDetailGallery(task,host,[...failed]);}
  }

  function organizeDetail(task){
    if(!task.mappingFieldsEditable)$('buyerMappingExceptions')?.remove();
    if(detailViewSteps.get(task.id)!==task.automation.step){detailViews.delete(task.id);detailViewSteps.set(task.id,task.automation.step);}
    const body=$('buyerAutoDetailBody');for(const node of [...body.children]){
      node.dataset.detailViews=node.id==='buyerDetailCandidates'?'candidates':node.id==='buyerDetailFacts'||node.id==='buyerSupplyFactsForm'||node.id==='buyerSupplierDetailReview'?'facts':node.id==='buyerSupplierHistory'||node.id==='buyerDetailHistory'?'history':node.id==='buyerErpProcessing'||node.id==='buyerMappingExceptions'||node.classList.contains('buyer-manual-decision')?'erp':'overview';
    }
    let platforms=$('buyerDetailPlatforms');if(platforms){body.append(platforms);platforms.dataset.detailViews='platforms';}
    if(!platforms&&task.automation.platformResults?.length){const wrapper=document.createElement('div');wrapper.innerHTML=supplierDiagnostics(task);platforms=wrapper.firstElementChild;platforms.dataset.detailViews='platforms';body.append(platforms);}
    if(!$('buyerDetailCandidates')&&task.automation.supplierDetails?.images?.length){const gallery=document.createElement('section');gallery.id='buyerDetailImages';gallery.dataset.detailViews='candidates';gallery.innerHTML='<h3>当前供应商商品图片（'+task.automation.supplierDetails.images.length+' 张）</h3><div class="buyer-gallery-grid"></div><p role="status"></p><button type="button" class="secondary buyer-detail-gallery-more">继续加载图片</button>';gallery.querySelector('button').onclick=()=>loadDetailGallery(task,gallery);body.append(gallery);}
    const a=task.automation;const primaryForm=$('buyerSupplyFactsForm')||a.step==='mapping'&&$('buyerMappingExceptions');
    const overview=$('buyerDetailOverview');if(overview){overview.classList.add('buyer-detail-compact');if(primaryForm&&!a.tags?.includes('淘宝图库上传待继续')){for(const p of overview.querySelectorAll(':scope>p'))if(p.textContent===taskMessage(a))p.remove();overview.querySelector('.buyer-detail-retry')?.closest('.buyer-task-actions')?.remove();}const location=overview.querySelector('.buyer-manual-decision');if(location){location.textContent='当前供货商：'+(a.facts?.supplierName||a.supplierDetails?.shopName||a.supplier?.shopName||'待取得')+' · '+(a.facts?.articleNo||a.supplierDetails?.sku||task.articleNo||'货号待取得');}}
    if(overview){overview.querySelector(':scope>p:first-child')?.remove();if(!overview.textContent.trim())overview.dataset.detailEmpty='1';}
    const erp=$('buyerErpProcessing');if(erp){const intro=erp.querySelector(':scope>p.muted');if(intro){const details=document.createElement('details');details.innerHTML='<summary>处理方式说明</summary>';intro.before(details);details.append(intro);}}
    selectDetailView(detailViews.get(task.id)||'overview');
    for(const button of $('buyerDetailNav').querySelectorAll('[data-detail-section]')){const key=button.dataset.detailSection;button.disabled=key!=='overview'&&![...body.children].some(node=>node.dataset.detailViews?.split(' ').includes(key));}
  }
  function showDetail(task,guarded=false){
    if(currentTask?.id!==task.id&&detailDirty&&!guarded){void requestLeave(()=>showDetail(task,true));return;}
    if(currentTask?.id===task.id&&$('buyerAutoDetailDialog').open&&detailDirty){const draft=captureCurrentForm();if(draft)formMemory.set(task.id,draft);}
    selectWorkspace('progress');showDetailBase(task);organizeDetail(task);
    const host=$('buyerMappingExceptions');
    if(host&&task.mappingFieldsEditable){
      const update=async (continued,result)=>{
       const latest=await window.desktop.buyerTaskDetail(task.id);
       if(!host.isConnected||!$('buyerAutoDetailDialog').open||currentTask?.id!==task.id)return;
       if(!continued){currentTask=latest;renderDetailChrome(latest);return;}
       snapshot=await window.desktop.snapshot();
       if(!host.isConnected||!$('buyerAutoDetailDialog').open||currentTask?.id!==task.id)return;
       const notice=$('buyerDetailNotice');
       notice.classList.remove('message-ok');
       notice.textContent=result?.continued?'资料已保存，已安排继续处理当前商品。':'';
       if(result?.continued)mappingContinuation=task.id;
       showDetail(latest);
      };
      void MappingExceptionsUI.mount(task,host,result=>update(true,result),()=>update(false));
    }
    const saved=formMemory.get(task.id)||task.supplyFormDraft;if(saved?.kind==='supply'||task.supplyFormDraft){const draft=saved?.kind==='supply'?saved:task.supplyFormDraft;const form=$('buyerSupplyFactsForm');if(form&&draft.binding===task.formDraftBindings?.supply){for(const [key,value]of Object.entries(draft.data||{})){const input=form.elements[key];if(input)input.value=value;}form.elements.warehouse?.dispatchEvent(new Event('input'));form.elements.sizeImageIndex?.dispatchEvent(new Event('change',{bubbles:true}));detailDirty=false;}}
    if(host&&formMemory.get(task.id)?.kind==='mapping'&&formMemory.get(task.id).binding===task.formDraftBindings?.mapping){host.pendingLocalDraft=formMemory.get(task.id);detailDirty=true;}
  }
  async function loadComparisonImages(task){
    const targetId=task.id,body=$('buyerAutoDetailBody'),nodes=[...body.querySelectorAll('[data-preview-index]')],indexes=nodes.map(node=>Number(node.dataset.previewIndex));if(!indexes.length)return;
    if(supplierPreviewBusy.has(targetId)){supplierPreviewQueued.add(targetId);return;}supplierPreviewBusy.add(targetId);
    try{const result=await window.desktop.buyerTaskComparisonPreview(targetId,indexes,task.automation.step==='marketplace'?'taobao':'supplier',{galleryIndexes:task.automation.step==='marketplace'?[]:indexes.filter(index=>expandedSupplierEvidence.get(targetId)===index),galleryLimit:allSupplierEvidence.has(targetId+':'+expandedSupplierEvidence.get(targetId))?60:6});if(!body.isConnected||currentTask?.id!==targetId)return;const source=body.querySelector('[data-source-preview]'),sourceState=body.querySelector('[data-source-preview-state]'),sourceReady=!!result.sourceImage;if(source&&sourceReady)source.src=result.sourceImage;if(sourceState)sourceState.textContent=sourceReady?`原图已读取；商品链接共识别 ${result.sourceGalleryCount||1} 张图片${result.sourceGalleryFailed?`，${result.sourceGalleryFailed} 张详情图未能加载`:''}`:'商品链接主图暂不可读取';const sourceGallery=body.querySelector('[data-source-gallery]');if(sourceGallery)sourceGallery.innerHTML=(result.sourceGallery||[]).map((item,index)=>`<img src="${esc(item.image)}" alt="商品图片 ${index+1}" loading="lazy" data-full-side="source" data-full-index="${item.imageIndex??index}" title="商品图片 ${index+1}${item.width&&item.height?` · ${item.width}×${item.height}`:''}">`).join('');const sourceRetry=body.querySelector('.buyer-source-gallery-retry');if(sourceRetry)sourceRetry.hidden=!result.sourceGalleryFailed;for(const candidate of result.candidates||[]){const node=body.querySelector(`[data-preview-index="${candidate.index}"]`),status=node?.closest('.buyer-compare-image-wrap')?.querySelector('.buyer-image-loading'),buttons=node?.closest('.buyer-compare-candidate')?.querySelectorAll('.buyer-supplier-choice'),gallery=body.querySelector(`[data-candidate-gallery="${candidate.index}"]`),galleryStatus=body.querySelector(`[data-candidate-gallery-status="${candidate.index}"]`),galleryButton=body.querySelector(`.buyer-load-gallery[data-index="${candidate.index}"]`);if(!node)continue;if(candidate.image){node.src=candidate.image;if(status)status.textContent=`${candidate.imageWidth||''}×${candidate.imageHeight||''}`;buttons?.forEach(button=>button.disabled=!sourceReady||button.dataset.modelReady==='false');}else{if(status)status.textContent=candidate.error||'候选图暂不可读取';buttons?.forEach(button=>{button.disabled=true;button.title='候选图片未加载，无法进行人工判断';});}if(gallery)gallery.innerHTML=(candidate.galleryImages||[]).map((item,index)=>`<img src="${esc(item.image)}" alt="供应商商品图片 ${index+1}" loading="lazy" data-full-side="candidate" data-full-candidate="${candidate.index}" data-full-index="${item.imageIndex??index}" title="供应商商品图片 ${index+1}${item.width&&item.height?` · ${item.width}×${item.height}`:''}">`).join('');if(galleryStatus)galleryStatus.textContent=candidate.galleryState==='ready'?`商品链接共识别 ${candidate.galleryCount||0} 张详情图${candidate.galleryFailed?`，${candidate.galleryFailed} 张无法加载`:''}`:candidate.galleryState==='waiting'?'已提交浏览器读取商品链接，正在等待图片…':candidate.galleryState==='failed'?`读取失败：${candidate.galleryError||'请检查平台登录状态后重试'}`:candidate.galleryState==='blocked'?'模型匹配分未达92分，不自动采集详情图；可先看图人工确认供应商':'从商品页面读取详情图集以便核对';if(gallery){const more=gallery.parentElement.querySelector('.buyer-gallery-more');more?.remove();if(gallery.parentElement.open&&candidate.galleryState==='ready'&&candidate.galleryCount>(candidate.galleryImages||[]).length&&!allSupplierEvidence.has(targetId+':'+candidate.index)){const next=document.createElement('button');next.type='button';next.className='secondary buyer-gallery-more';next.dataset.index=String(candidate.index);next.textContent='查看全部 '+candidate.galleryCount+' 张图片';gallery.after(next);}}if(galleryButton&&candidate.galleryState==='waiting'){galleryButton.disabled=true;galleryButton.dataset.requested='1';galleryButton.textContent='正在读取商品图集…';}if(galleryButton&&candidate.galleryState==='ready'&&!candidate.galleryFailed)galleryButton.hidden=true;if(galleryButton&&candidate.galleryState==='ready'&&candidate.galleryFailed){galleryButton.textContent='重试加载未成功图片';galleryButton.dataset.retry='1';galleryButton.disabled=galleryButton.dataset.collectionEligible!=='true';}if(galleryButton&&candidate.galleryState==='failed'){galleryButton.textContent='重试读取商品图集';galleryButton.dataset.retry='1';galleryButton.disabled=galleryButton.dataset.collectionEligible!=='true';}if(galleryButton&&candidate.galleryState==='blocked'){galleryButton.disabled=true;}if(galleryButton&&galleryButton.closest('details')?.open&&galleryButton.dataset.collectionEligible==='true'&&candidate.galleryState==='idle'&&task.automation.step!=='marketplace'&&!galleryButton.dataset.autoRequested){galleryButton.dataset.autoRequested='1';setTimeout(()=>{if(galleryButton.isConnected&&!galleryButton.disabled)galleryButton.click();},0);}}}
    catch(error){const state=body.querySelector('[data-source-preview-state]');if(state)state.textContent='图片对照暂不可用：'+errorText(error);}finally{supplierPreviewBusy.delete(targetId);if(supplierPreviewQueued.delete(targetId)&&body.isConnected&&currentTask?.id===targetId)setTimeout(()=>void loadComparisonImages(currentTask),0);}
  }
  function setupSupplierSizePicker(task,form){
    const urls=task.automation.supplierDetails.images||[],grid=form.querySelector('.buyer-size-images'),selected=form.elements.sizeImageIndex,status=form.querySelector('.buyer-size-image-status'),retry=form.querySelector('.buyer-size-images-retry');
    const cropInput=document.createElement('input');cropInput.type='hidden';cropInput.name='sizePicCropId';cropInput.value=task.automation.facts?.sizePicCropId||'';form.append(cropInput);
    const cropBox=document.createElement('section');cropBox.className='buyer-size-crop-preview';cropBox.hidden=true;cropBox.innerHTML='<strong>已裁切的尺码表</strong><img alt="当前裁切尺码图"><p class="muted">原图保留。点击原图卡片可恢复使用整图，也可从原图重新裁切。</p><button type="button" class="secondary buyer-use-size-crop">使用此裁切图</button>';grid.before(cropBox);
    const updateSelection=()=>{grid.querySelectorAll('.buyer-size-image').forEach(card=>{const chosen=!cropInput.value&&card.dataset.index===selected.value;card.classList.toggle('selected',chosen);card.querySelector('input').checked=chosen;});cropBox.classList.toggle('selected',!!cropInput.value);form.querySelector('.buyer-size-selection').textContent=cropInput.value?'已选择裁切后的尺码表（原图保留）':selected.value===''?'尚未选择尺码图':`已选图片 ${Number(selected.value)+1}，请确认是尺码表`;};
    grid.innerHTML=urls.map((_url,index)=>`<article class="buyer-size-image" data-index="${index}"><label><input type="radio" name="sizeImageChoice" value="${index}" disabled><span>图片 ${index+1}</span><img alt="供应商图片 ${index+1}" hidden></label><small>正在加载真实图片…</small><button type="button" class="secondary buyer-size-zoom" disabled>放大查看</button></article>`).join('');
    grid.addEventListener('change',event=>{if(event.target.name==='sizeImageChoice'){cropInput.value='';selected.value=event.target.value;updateSelection();}});
    grid.addEventListener('click',event=>{const zoom=event.target.closest('.buyer-size-zoom');if(!zoom)return;const card=zoom.closest('.buyer-size-image');zoom.disabled=true;void window.desktop.supplierImagePreviews(task.id,[Number(card.dataset.index)],true).then(rows=>{if(!form.isConnected)return;const row=rows[0];if(!row?.image)throw new Error(row?.error||'原图读取失败');showBuyerGalleryImage({src:row.image,alt:`供应商图片 ${Number(card.dataset.index)+1} · 放大核对`},undefined,()=>SizeCropUI.open({loadSource:()=>window.desktop.openBuyerSizeCrop(task.id,Number(card.dataset.index)),onSave:async(token,rect)=>{const cropped=await window.desktop.saveBuyerSizeCrop(task.id,token,rect);if(!form.isConnected)throw Error('商品窗口已关闭，请重新打开查看裁切结果');task.automation.sizeCrop=cropped;cropInput.value=cropped.id;selected.value=String(cropped.sourceIndex);cropBox.querySelector('img').src=cropped.image;cropBox.hidden=false;updateSelection();FindImageViewer.close();}}));}).catch(error=>{if(form.isConnected)status.textContent='放大失败：'+errorText(error);}).finally(()=>{zoom.disabled=false;});});
    let loading=false;
    const load=async()=>{if(loading)return;loading=true;retry.disabled=true;const pending=[...grid.children].filter(card=>!card.dataset.loaded).map(card=>Number(card.dataset.index));
      try{for(let start=0;start<pending.length;start+=12){const rows=await window.desktop.supplierImagePreviews(task.id,pending.slice(start,start+12));if(!form.isConnected||currentTask?.id!==task.id)return;for(const row of rows){const card=grid.querySelector(`[data-index="${row.index}"]`);if(!card)continue;if(row.image){card.dataset.loaded='1';const image=card.querySelector('img');image.src=row.image;image.hidden=false;card.querySelector('input').disabled=false;card.querySelector('button').disabled=false;card.querySelector('small').textContent=`${row.width||''}×${row.height||''}`;}else card.querySelector('small').textContent=row.error||'图片加载失败';}}
      }catch(error){if(form.isConnected)status.textContent='图片读取失败：'+errorText(error);}
      finally{loading=false;if(form.isConnected){const failed=[...grid.children].filter(card=>!card.dataset.loaded).length;retry.hidden=!failed;retry.disabled=false;status.textContent=failed?`${failed} 张图片未加载，重试不影响已填写资料`:`${urls.length} 张真实图片已加载，可选择尺码图`;updateSelection();}}
    };
    cropBox.querySelector('button').onclick=()=>{if(task.automation.sizeCrop){cropInput.value=task.automation.sizeCrop.id;selected.value=String(task.automation.sizeCrop.sourceIndex);updateSelection();}};cropBox.querySelector('img').onclick=()=>showBuyerGalleryImage({src:cropBox.querySelector('img').src,alt:'裁切后的尺码表'});
    if(task.automation.sizeCrop)void window.desktop.previewBuyerSizeCrop(task.id).then(crop=>{if(form.isConnected){cropBox.querySelector('img').src=crop.image;cropBox.hidden=false;}}).catch(error=>{cropInput.value='';updateSelection();status.textContent=errorText(error);});
    retry.addEventListener('click',()=>void load());updateSelection();void load();
  }
  function showBuyerGalleryImage(image,loadFull,onCrop){
    return FindImageViewer.open({id:'buyerGalleryImageDialog',src:image.currentSrc||image.src,alt:image.alt||'商品图片',loadFull,onCrop});
  }
  document.addEventListener('click',event=>{
    if(event.target.closest('.buyer-source-gallery-retry')){if(currentTask)void loadComparisonImages(currentTask);return;}
    const collectGallery=event.target.closest('.buyer-collection-taobao');
    if(collectGallery){
      const id=collectGallery.closest('[data-buyer-task]')?.dataset.buyerTask||currentTask?.id;
      if(id)void action(collectGallery,async()=>{
        await window.desktop.collectBuyerTaobaoGallery(id);
        if($('buyerAutoDetailDialog').open&&currentTask?.id===id)showDetail(await window.desktop.buyerTaskDetail(id));
        return '已安排从原淘宝商品补采图库。请保持配对浏览器在线。';
      });
      return;
    }
    const galleryImage=event.target.closest('.buyer-gallery-grid img,.buyer-compare-image,[data-source-preview]');if(galleryImage?.closest('.buyer-detail-gallery-image'))return;if(galleryImage){if(galleryImage.dataset.fullSide&&currentTask){const taskId=currentTask.id,kind=currentTask.automation.step==='marketplace'?'taobao':'supplier';showBuyerGalleryImage(galleryImage,()=>window.desktop.buyerFullComparisonImage(taskId,Number(galleryImage.dataset.fullCandidate||0),galleryImage.dataset.fullSide,Number(galleryImage.dataset.fullIndex),kind));}else showBuyerGalleryImage(galleryImage);return;}
    const button=event.target.closest('.buyer-supplier-recollect,.buyer-filter-change,.buyer-supplier-review,.buyer-defer-candidate,.buyer-gallery-more,.buyer-plugin-help,.buyer-open-source,.buyer-detail-retry,.buyer-platform-login,.buyer-retry-platform-search,.buyer-confirm-candidate,.buyer-more-candidates,.buyer-open-comparison,.buyer-open-comparison-card,.buyer-open-candidate,.buyer-reject-candidate,.buyer-restore-candidate,.buyer-load-gallery,.buyer-taobao-verification,.buyer-marketplace-page,.buyer-marketplace-review,.buyer-collection-query,.buyer-detail-resume');if(!button)return;
    if(button.classList.contains('buyer-supplier-recollect')){void action(button,async()=>{const mode=button.dataset.refreshMode||'all';if(mode==='all'&&!await confirmRecollect())return '';if(detailDirty)await saveCurrentFormDraft();const result=await window.desktop.recollectBuyerSupplier(currentTask.id,{mode});snapshot=await window.desktop.snapshot();showDetail(await window.desktop.buyerTaskDetail(currentTask.id));return result.supplierBlocked?(currentTask.automation.error||'请处理发货地后继续。'):'已排队读取当前供应商资料，读取完成前保留原资料；仅处理这件商品。';});return;}
    if(button.classList.contains('buyer-filter-change')){void(async()=>{const warehouse=$('buyerSupplyFactsForm')?.elements.warehouse;if(warehouse)await window.desktop.checkBuyerSupplierWarehouse(currentTask.id,warehouse.value);await openSupplierChange();})().catch(error=>{$('buyerDetailNotice').textContent=errorText(error);});return;}
    if(button.classList.contains('buyer-collection-query')||button.classList.contains('buyer-detail-resume')){const id=button.closest('[data-buyer-task]')?.dataset.buyerTask||currentTask?.id;if(!id)return;const querying=button.classList.contains('buyer-collection-query'),label=button.textContent;button.textContent=querying?'正在查询原记录…':'正在继续队列…';void action(button,async()=>{let result;try{result=querying?await window.desktop.queryBuyerCollection(id):await window.desktop.resumeBuyerAuto();}catch(error){snapshot=await window.desktop.snapshot();if($('buyerAutoDetailDialog').open)showDetail(await window.desktop.buyerTaskDetail(id));throw error;}snapshot=await window.desktop.snapshot();if($('buyerAutoDetailDialog').open)showDetail(await window.desktop.buyerTaskDetail(id));const message=querying?(result.state==='ready'?(result.paused?'已取得采集资料，队列仍暂停；点击继续自动队列后整理资料。':'已取得采集资料，正在继续整理。'):'已查询原记录，'+(result.reason||'仍在等待互拓采集结果。')):'自动队列已继续，当前商品窗口保持打开。';if($('buyerAutoDetailDialog').open){$('buyerDetailNotice').textContent=message;$('buyerDetailNotice').classList.add('message-ok');}return message;}).finally(()=>{if(button.isConnected)button.textContent=label;});return;}
    if(button.classList.contains('buyer-supplier-review')){if(!button.disabled)void window.openBuyerSupplierReview(button.dataset.job,Number(button.dataset.jobIndex)).catch(error=>notify(errorText(error),true));return;}
    if(button.classList.contains('buyer-gallery-more')){allSupplierEvidence.add(currentTask.id+':'+button.dataset.index);void loadComparisonImages(currentTask);return;}
    if(button.classList.contains('buyer-marketplace-page')){supplierPreviewPages.set('taobao:'+currentTask.id,Math.max(0,Number(button.dataset.next)||0));showDetail(currentTask);return;}
    if(button.classList.contains('buyer-marketplace-review')){const jobId=button.dataset.job,index=Number(button.dataset.index);void window.openBuyerCandidateReview(jobId,index).catch(error=>notify(errorText(error),true));return;}
    if(button.classList.contains('buyer-taobao-verification')){const id=button.closest('[data-buyer-task]')?.dataset.buyerTask||currentTask?.id;if(id)void action(button,async()=>{await window.desktop.openBuyerTaobaoVerification(id);const message='已请求配对插件打开淘宝验证页；请切换到运行插件的浏览器处理。没有验证链接时会打开淘宝搜图页，完成后再继续原任务。';if($('buyerAutoDetailDialog').open)$('buyerDetailNotice').textContent=message;return message;});return;}
    if(button.classList.contains('buyer-load-gallery')){const id=button.closest('[data-buyer-task]')?.dataset.buyerTask||currentTask?.id,index=Number(button.dataset.index),targetId=id,body=$('buyerAutoDetailBody'),status=body.querySelector(`[data-candidate-gallery-status="${index}"]`);button.disabled=true;button.textContent='正在请求商品链接图集…';if(status)status.textContent='正在配对浏览器中打开商品页面读取图片…';void(async()=>{try{let state=await window.desktop.loadBuyerSupplierGallery(id,index,button.dataset.retry==='1');if(state.state==='failed')throw new Error(state.error||'读取商品图片失败');if(state.state!=='ready'){for(let attempt=0;attempt<180;attempt++){if(!body.isConnected||currentTask?.id!==targetId)return;await new Promise(resolve=>setTimeout(resolve,1000));state=await window.desktop.buyerSupplierGalleryStatus(id,index);if(state.state==='ready')break;if(state.state==='failed')throw new Error(state.error||'读取商品图片失败');if(status)status.textContent='正在等待配对浏览器读取商品链接图片…';}}if(state.state!=='ready'){await window.desktop.cancelBuyerSupplierGallery(id,index);throw new Error('等待商品页面读取超时；请检查浏览器插件连接后重试');}await loadComparisonImages(currentTask);if(button.isConnected&&button.dataset.retry!=='1')button.hidden=true;}catch(error){if(status)status.textContent='读取失败：'+errorText(error);if(button.isConnected){button.disabled=false;button.dataset.retry='1';button.textContent='重试读取商品图集';}}})();return;}
    if(button.classList.contains('buyer-open-candidate')){void window.desktop.openProductDetail(button.dataset.url).catch(error=>notify(errorText(error),true));return;}
    if(button.classList.contains('buyer-open-drafts')){void requestLeave(()=>{if($('buyerAutoDetailDialog').open)$('buyerAutoDetailDialog').close();$('navDrafts').click();});return;}
    if(button.classList.contains('buyer-more-candidates')){supplierPreviewPages.set(currentTask.id,Math.max(0,Number(button.dataset.next)||0));showDetail(currentTask);$('buyerAutoDetailBody').querySelector('.buyer-source-compare')?.scrollIntoView({block:'start'});return;}
    if(button.classList.contains('buyer-open-comparison')||button.classList.contains('buyer-open-comparison-card')){void(async()=>{const taskId=button.closest('[data-buyer-task]')?.dataset.buyerTask||currentTask?.id;const target=await window.desktop.buyerSupplierComparisonContext(taskId);await requestLeave(async()=>{if($('buyerAutoDetailDialog').open)$('buyerAutoDetailDialog').close();await window.openBuyerComparisonJob(target.jobId);});})().catch(error=>notify(errorText(error),true));return;}
    if(button.classList.contains('buyer-plugin-help')){void requestLeave(()=>{if($('buyerAutoDetailDialog').open)$('buyerAutoDetailDialog').close();$('navHelp').click();$('helpPlugin').scrollIntoView({block:'start'});$('preparePlugin').focus({preventScroll:true});});return;}
    const id=button.closest('[data-buyer-task]')?.dataset.buyerTask||currentTask?.id;if(!id)return;
    if(button.disabled)return;
    void action(button,async()=>{if(button.classList.contains('buyer-confirm-candidate')){await window.desktop.resolveBuyerSupplier(id,Number(button.dataset.index),{manualConfirmed:true,constructionChecked:$("buyerAutoDetailBody").querySelector(`.buyer-construction-check[data-index="${button.dataset.index}"]`)?.checked===true});showDetail(await window.desktop.buyerTaskDetail(id));return'已记录人工同款确认，仅继续当前商品。';}if(button.classList.contains('buyer-detail-select-supplier')){await window.desktop.resolveBuyerSupplier(id,Number(button.dataset.index));showDetail(await window.desktop.buyerTaskDetail(id));return'已选择供应商，仅继续当前商品资料采集。';}if(button.classList.contains('buyer-defer-candidate')){await window.desktop.deferBuyerSupplier(id,Number(button.dataset.index));showDetail(await window.desktop.buyerTaskDetail(id));return'已保存暂不判断，商品工作台与比对记录同步。';}if(button.classList.contains('buyer-reject-candidate')){await window.desktop.rejectBuyerSupplier(id,Number(button.dataset.index));showDetail(await window.desktop.buyerTaskDetail(id));return'已排除此候选；原商品和其他候选仍保留供核对。';}if(button.classList.contains('buyer-restore-candidate')){await window.desktop.restoreBuyerSupplier(id,Number(button.dataset.index));showDetail(await window.desktop.buyerTaskDetail(id));return'已恢复候选，可以重新对照。';}if(button.classList.contains('buyer-platform-login')){await window.desktop.openBuyerPlatform(button.dataset.platform);return`已在默认浏览器打开${platformLabels[button.dataset.platform]||'供应商平台'}。请用已加载找商品插件的浏览器资料登录，再回来勾选未完成网站并点击“补搜所选未完成平台”。`;}if(button.classList.contains('buyer-retry-platform-search')){const platforms=button.dataset.platform?[button.dataset.platform]:[...$('buyerDetailPlatforms').querySelectorAll('[data-supplier-retry-platform]:checked:not(:disabled)')].map(node=>node.dataset.supplierRetryPlatform);if(!platforms.length)throw new Error('请至少选择一个未完成的平台');await window.desktop.retryBuyerSupplierSearch(id,platforms);showDetail(await window.desktop.buyerTaskDetail(id));return'仅补搜'+platforms.map(key=>platformLabels[key]).join('、')+'；已有候选和人工结论保留。';}if(button.classList.contains('buyer-detail-retry')){await window.desktop.retryBuyerAuto(id);showDetail(await window.desktop.buyerTaskDetail(id));return'仅继续当前商品；其他任务保持原队列状态。';}
      const task=await window.desktop.buyerTaskDetail(id),url=button.dataset.url||task.sourceUrl;await window.desktop.openProductDetail(url);return'已打开商品页面，请在装有找商品插件的同一浏览器资料中完成登录或验证，再继续原任务。';});
  });
  $('buyerDetailNav').addEventListener('click',event=>{const button=event.target.closest('[data-detail-section]');if(!button)return;selectDetailView(button.dataset.detailSection,true);if(button.dataset.detailSection==='history'&&currentTask){const id=currentTask.id;void window.desktop.buyerTaskDetail(id).then(latest=>{if(currentTask?.id!==id||detailViews.get(id)!=='history')return;const old=$('buyerSupplierHistory');if(old){const wrapper=document.createElement('div');wrapper.innerHTML=supplierChangeHistorySummary(latest);const fresh=wrapper.firstElementChild;if(fresh){fresh.dataset.detailViews='history';fresh.open=true;old.replaceWith(fresh);}}}).catch(error=>{$('buyerDetailNotice').textContent=errorText(error);});}});
  $('buyerDetailReturnRow').addEventListener('click',()=>void returnToTaskRow().catch(error=>{$('buyerDetailNotice').textContent=errorText(error);}));
  $('buyerAutoDetailDialog').addEventListener('close',()=>{mappingContinuation='';$('buyerDetailNotice').textContent='';});
  $('buyerAutoDetailClose').addEventListener('click',()=>void requestLeave(()=>$('buyerAutoDetailDialog').close()));
  $('buyerAutoDetailDialog').addEventListener('cancel',event=>{event.preventDefault();void requestLeave(()=>$('buyerAutoDetailDialog').close());});
  $('buyerAutoDetailBody').addEventListener('change',event=>{if(unsavedBuyerForm(event.target))detailDirty=true;});
  $('buyerAutoDetailBody').addEventListener('buyer-form-dirty',()=>{detailDirty=true;});
  $('buyerAutoDetailBody').addEventListener('buyer-form-saved',()=>{detailDirty=false;if(currentTask)formMemory.delete(currentTask.id);});
  // Supplier selection is handled by the document listener above.
  $('buyerTaskList').addEventListener('click',event=>{const card=event.target.closest('[data-buyer-task]');if(!card)return;
    const locate=event.target.closest('.buyer-locate-row');if(locate)return void action(locate,async()=>{if(dirtyRows.size)throw new Error('请先保存或撤销表格输入，再定位。');const result=await window.desktop.locateBuyerTask(card.dataset.buyerTask);onlineRows=[];onlineTableInfo=null;onlineBlankRows=makeBlankRows(12);onlineOffset=Math.floor(result.offset/100)*100;clearOnlineFind();await loadOnlineTables();selectWorkspace('table');highlightOnlineRow(result.rowId);return'已定位到任务对应的原表格行。';});
    const remove=event.target.closest('.buyer-delete-task');if(remove)return void action(remove,async()=>{const result=await window.desktop.deleteBuyerTask(card.dataset.buyerTask);if(result.canceled)return'';window.BuyerUI?.render(await window.desktop.snapshot());if(onlineTableInfo)await loadOnlineRows(onlineOffset);return result.cleanupWarning||'已删除本机任务，在线表格与互拓回执保留。';});
    const detail=event.target.closest('.buyer-auto-detail');if(detail)return void action(detail,async()=>{showDetail(await window.desktop.buyerTaskDetail(card.dataset.buyerTask));return'';});
    const retry=event.target.closest('.buyer-auto-retry');if(retry)return void action(retry,async()=>{await window.desktop.retryBuyerAuto(card.dataset.buyerTask);return'已从原检查点继续该商品。';});
  });
  function tasksForScope(current){
    const table=current?.onlineTable?.table,tableId=table?.id,ids=Array.isArray(table?.activeTaskIds)?new Set(table.activeTaskIds):null;
    return(current?.buyerTasks||[]).filter(task=>$('buyerTaskScope').value==='all'||!task.onlineTableRowId||
      (!task.onlineTableId||task.onlineTableId===tableId)&&(ids?ids.has(task.id):task.onlineTableId===tableId||onlineRows.some(row=>row.id===task.onlineTableRowId&&row.taskId===task.id&&row.sourceUrl===task.sourceUrl)));
  }
  document.addEventListener('change',event=>{
    const node=event.target;if(!node.matches?.('[data-supplier-retry-platform]')||!currentTask)return;
    const selected=[...$('buyerDetailPlatforms').querySelectorAll('[data-supplier-retry-platform]:checked:not(:disabled)')].map(input=>input.dataset.supplierRetryPlatform);supplierRetrySelections.set(currentTask.id,selected);
    const button=$('buyerDetailPlatforms').querySelector('.buyer-retry-selected-platforms');if(button){button.textContent='补搜所选未完成平台（'+selected.length+'）';button.disabled=!selected.length;}
  });
  document.addEventListener('toggle',event=>{const details=event.target;if(!details.matches?.('details[data-supplier-evidence]')||!currentTask||!$('buyerAutoDetailBody').contains(details))return;const index=Number(details.dataset.supplierEvidence);if(details.open){expandedSupplierEvidence.set(currentTask.id,index);for(const other of $('buyerAutoDetailBody').querySelectorAll('details[data-supplier-evidence][open]'))if(other!==details)other.open=false;void loadComparisonImages(currentTask);}else if(expandedSupplierEvidence.get(currentTask.id)===index)expandedSupplierEvidence.delete(currentTask.id);},true);
  async function openTask(taskId,{candidateIndex,kind='supplier'}={},guarded=false){if(currentTask?.id!==taskId&&detailDirty&&!guarded){await requestLeave(()=>openTask(taskId,{candidateIndex,kind},true));return;}
    const task=await window.desktop.buyerTaskDetail(taskId),a=task.automation;
    if(Number.isInteger(candidateIndex)&&candidateIndex>=0){
      let rows;
      if(kind==='taobao'){
        const jobId=a.checkpoints?.marketplaceComparison?.jobId||a.marketplaceComparisonJobId||task.marketplaceSearch?.jobId,compared=snapshot?.jobs.find(job=>job.id===jobId)?.items||a.marketplaceComparison?.items||[];
        rows=(task.marketplaceCandidates||[]).map((item,index)=>({index,ranked:{...item,...(compared.find(row=>row.detailUrl===item.detailUrl)||{}),platform:'taobao',...TaobaoSales.fields(item)}})).filter(row=>candidateVisible(row.ranked)).sort((left,right)=>FindReview.compareTaobao(left.ranked,right.ranked)||left.index-right.index);
      }else rows=(a.searchCandidates||[]).map((item,index)=>({item,index,judgment:(a.supplierComparison?.items||[]).find(row=>row.platform===item.platform&&row.detailUrl===item.detailUrl)||item})).filter(row=>candidateVisible(row.judgment,task)).sort((left,right)=>FindReview.compareSupplierScores(left.judgment,right.judgment)||left.index-right.index);
      const rank=rows.findIndex(row=>row.index===candidateIndex);if(rank>=0)supplierPreviewPages.set((kind==='taobao'?'taobao:':'')+taskId,Math.floor(rank/4));
    }
    showDetail(task);
    if(Number.isInteger(candidateIndex)){
      const target=$('buyerAutoDetailBody').querySelector('[data-candidate="'+candidateIndex+'"]');
      if(target){selectDetailView('candidates',true);target.classList.add('buyer-job-focus');target.scrollIntoView({block:'start'});}
    }
  }
  async function refreshCurrentTask(taskId){if($('buyerAutoDetailDialog').open&&currentTask?.id===taskId)showDetail(await window.desktop.buyerTaskDetail(taskId));}
  window.BuyerAutoUI={render,card,tasksForScope,openTask,refreshCurrentTask,comparisonTaskId(){const task=snapshot?.buyerTasks?.find(row=>row.id===currentTask?.id);return ['supplier_search','supplier_compare'].includes(task?.automation?.step)?task.id:null;}};
})();
