const crypto = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const sharp = require('sharp');
const review = require('../review');
const {sourceLink,sourceLinks,validSourceUrl} = require('./buyer-links');
const supplierSearch = require('./supplier-search');
const {submissionExists} = require('./supplier-change');
const {candidateGallery, queueBuyerCandidateGallery} = require('./buyer-preview');
const {pendingSupplierDetailReview,supplierDetailToken}=require('./buyer-engine');
const {supplierWarehouse}=require('./buyer-evidence');
const tools = require('./buyer-agent-tools');

const short = (value, max = 240) => String(value ?? '').slice(0, max);
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const unique = rows => [...new Set(rows.filter(Boolean))];
const activeStates = new Set(['queued', 'running', 'waiting']);
const platformEntries = {
  wsy:['网商园','https://www.wsy.com/new/search/image'],
  zwd:['17网','https://stu.17zwd.com/SearchSimilar'],
  qcc:['青创网','https://www.17qcc.com/imagesearch.html'],
  e3hui:['衣衫汇','https://www.e3hui.cn/'],
  taobao:['淘宝/天猫','https://www.taobao.com/']
};
const platformMessages = {
  signed_in:'页面显示已登录',
  available:'已检测到搜图所需的会话或入口',
  login_required:'需要登录，请在配对浏览器登录后重新检查',
  verification_required:'需要安全验证，请在配对浏览器完成后重新检查',
  permission_required:'当前账号的搜图权限受限',
  not_open:'未打开对应页面，请在配对浏览器打开并核对',
  unverified:'页面未提供足够的登录证据，请在配对浏览器核对'
};
const blockedPlatformStates = new Set(['login_required','verification_required','permission_required']);
const preflightLifetime = 5 * 60 * 1000;
const pageOf = (rows, {offset = 0, limit = 12}) => ({
  total: rows.length, items: rows.slice(offset, offset + limit),
  nextOffset: offset + limit < rows.length ? offset + limit : null
});
const revisionOf = task => {
  const a = task.automation;
  return digest([task.id, task.updatedAt, a?.updatedAt, a?.step, a?.state, a?.supplierChangeRevision, task.events?.length]);
};

function publicComparison(item) {
  const model = review.comparison(item);
  if (!model) return null;
  const facts = values => (values || []).slice(0, 6).map(value => short(value, 200));
  return {verdict: model.verdict, score: model.score, matches: facts(model.matches), differences: facts(model.differences), uncertainties: facts(model.uncertainties)};
}
function publicRestriction(restriction) {
  return restriction ? {location: short(restriction.location), reason: short(restriction.reason), hangzhou: restriction.hangzhou || null} : null;
}
function publicFacts(facts, address) {
  if (!facts) return null;
  const {articleNo, supplierName, cost, warehouse, colors, sizes, materials, fork, missing} = facts;
  return {articleNo, supplierName, cost, warehouse:supplierWarehouse(warehouse,address), colors, sizes, materials: materials?.map(({name, rate}) => ({name, rate})), fork, missing};
}

function previewLink(value) {
  const [link,...other] = sourceLinks(value);
  if (!link || other.length) throw new Error('请提供一条支持的商品详情链接');
  const url = new URL(link.sourceUrl);
  const itemPath = /^\/(?:item|goods|product)(?:\/detail)?\/[\w-]+(?:\.html?)?\/?$/i.test(url.pathname);
  const hasId = ['id','goodsId','goods_id','productId'].some(key=>/^\d+$/.test(url.searchParams.get(key) || ''));
  const itemQuery = /^\/item\.htm$/i.test(url.pathname) && hasId;
  const douyinPage = link.sourceType === 'douyin' && (
    url.hostname === 'v.douyin.com' && /^\/[\w-]+\/?$/.test(url.pathname)
    || /^\/ecommerce\/trade\/detail\/index\.html$/i.test(url.pathname) && hasId
  );
  if (!itemPath && !itemQuery && !douyinPage) throw new Error('请提供支持平台的商品详情页链接');
  for (const key of [...url.searchParams.keys()]) {
    if (!['id','goodsId','goods_id','productId','skuId'].includes(key)) url.searchParams.delete(key);
  }
  return {...link,sourceUrl:url.href};
}

function createBuyerAgent({workflow, engine, providers, bridge, reviews, settings, memory, canUseModel, addLink, saveSupply, saveMapping, selectMappingCategory, analyzeColors, confirmTaobao, downloadPreview, actor, signal}) {
  const platformReports = new Map();
  const taskById = id => {
    const task = workflow.task(id);
    if (!task) throw new Error('当前账号没有这条买手任务');
    return task;
  };
  function requireReady() {
    if (!canUseModel()) throw new Error('请在找商品设置中启用视觉模型');
    if (!settings.configured()) throw new Error('请先配置当前买手的互拓账号，并在找商品刷新连接');
  }
  const enabledPlatforms = () => providers.enabledSupplierPlatforms?.() || supplierSearch.platforms;
  function searchPlatforms(requested) {
    const enabled = enabledPlatforms();
    const selected = requested ? supplierSearch.selectedPlatforms(requested) : enabled;
    if (!selected.length || selected.some(platform=>!enabled.includes(platform))) throw new Error('请至少选择一个已启用的供应平台');
    return selected;
  }
  const startPlatforms = (type, selected) => unique([...selected, Object.hasOwn(platformEntries,type) ? type : null]);
  function preflightBlock(input, required) {
    const report = platformReports.get(input.preflightId);
    const data = {preflightRequired:true,requiredPlatforms:required};
    if (!report || Date.now() >= Date.parse(report.expiresAt) || required.some(key=>!report.platforms.some(row=>row.platform===key))) {
      return {...data,blocked:'请先检查本次涉及的平台，并向用户展示检查结果'};
    }
    const platforms = report.platforms.filter(row=>required.includes(row.platform));
    if (platforms.some(row=>blockedPlatformStates.has(row.status))) {
      return {...data,platforms,blocked:'请先处理受阻站点并重新检查，或由用户选定可继续搜索的供应平台'};
    }
    if (input.confirmed !== true) return {...data,platforms,blocked:'请让用户核对检查结果并确认本次搜索范围'};
    return null;
  }
  async function checkPlatforms(input, requestSignal) {
    const keys = unique(input.platforms || [...enabledPlatforms(),'taobao']);
    const result = await bridge.inspectBrowser({mode:'platforms',platforms:keys},requestSignal);
    const platforms = keys.map(platform=>{
      const raw = Array.isArray(result.platforms) ? result.platforms.find(row=>row?.platform===platform) : null;
      const status = Object.hasOwn(platformMessages,raw?.status) ? raw.status : 'unverified';
      const [name,url] = platformEntries[platform];
      const page = validSourceUrl(raw?.page,platform);
      const inspected = page && new URL(page);
      return {platform,name,status,url,...(inspected?{page:inspected.origin+inspected.pathname}:{}),message:platformMessages[status]};
    });
    const checkedAt = Date.now();
    for (const [id, report] of platformReports) {
      if (Date.parse(report.expiresAt)<=checkedAt || report.platforms.some(row=>keys.includes(row.platform))) platformReports.delete(id);
    }
    const report = {preflightId:crypto.randomUUID(),checkedAt:new Date(checkedAt).toISOString(),
      expiresAt:new Date(checkedAt+preflightLifetime).toISOString(),platforms};
    platformReports.set(report.preflightId,report);
    return report;
  }
  function candidateRows(task, kind) {
    const a = task.automation || {};
    const supplier = kind === 'supplier';
    const source = supplier ? a.searchCandidates : task.marketplaceCandidates;
    const jobId = a.checkpoints?.marketplaceComparison?.jobId || task.marketplaceSearch?.jobId;
    const job = supplier ? reviews.context(task)?.job : bridge.snapshot().jobs.find(row => row.buyerTaskId === task.id && row.id === jobId);
    return (source || []).map((entry, index) => {
      const platform = supplier ? entry.platform : 'taobao';
      const jobIndex = job?.items.findIndex(item => item.platform === platform && item.detailUrl === entry.detailUrl && item.imageUrl === entry.imageUrl) ?? -1;
      const result = job?.items[jobIndex];
      const item = {...entry, ...result, platform};
      const pendingDetail = supplier && a.supplier?.detailUrl === item.detailUrl && a.supplierDetailReview?.verdict && a.supplierDetailReview.verdict !== 'likely_same';
      const evidence = pendingDetail ? {...item, visualComparison:a.supplierDetailReview} : item;
      const restriction = providers.candidateRestriction(task, item);
      const candidateRef = digest([task.id, kind, a.supplierChangeRevision || 0, job?.id, review.signature(evidence), restriction?.location]);
      return {index, job, jobIndex, item, evidence, restriction, candidateRef,
        canConfirm: !!result && !!review.comparison(result) && !['queued','processing'].includes(job.status) && !restriction?.reason && review.decision(result)?.verdict !== 'different'};
    });
  }
  function candidate(task, kind, ref) {
    const row = candidateRows(task, kind).find(entry => entry.candidateRef === ref);
    if (!row) throw new Error('候选或图片证据已变化，请重新读取当前候选');
    return row;
  }
  function publicCandidate(row) {
    const {item, evidence} = row;
    return {candidateRef: row.candidateRef, platform:item.platform, title:short(item.title),
      supplier:short(item.shopName), url:sourceLink(item.detailUrl)?.sourceUrl || '', articleNo:short(item.goodsId,100),
      shippingLocation:short(item.address), price:item.price ?? null, sales:short(item.salesText,80),
      restriction:publicRestriction(row.restriction), comparison:publicComparison(evidence), canConfirm:row.canConfirm,
      constructionReviewRequired:review.constructionDifferences(evidence).length > 0};
  }
  function status(task, detail = false) {
    const a = task.automation || {};
    const state = a.state || 'queued';
    const receipt = a.result?.productNo && a.result?.productId && a.result?.productState === 0
      ? {productId:String(a.result.productId), productNo:a.result.productNo, state:'pending_approval'}
      : null;
    const base = {taskId:task.id, revision:revisionOf(task), title:short(task.sourceTitle), sourceUrl:sourceLink(task.sourceUrl)?.sourceUrl || '',
      articleNo:short(a.facts?.articleNo || task.articleNo,120), step:a.step || 'source', state, enabled:a.enabled === true,
      message:short(a.error || a.waitingReason,400), updatedAt:task.updatedAt, receipt,
      ...(task.onlineTableRowId?{sharedRow:{tableId:task.onlineTableId,rowId:task.onlineTableRowId,position:task.onlineTablePosition??task.origin?.rowNumber}}:{})};
    if (!detail) return base;
    const restriction = providers.supplierRestriction(task);
    const actions = [];
    const add = (...names) => actions.push(...names);
    const waitingForUser = state === 'attention' || state === 'stopped';
    if (waitingForUser && !receipt && a.step !== 'draft_review') add('buyer_continue_task');
    if (restriction?.hangzhou === 'pending' && !submissionExists(a)) add('buyer_decide_hangzhou');
    if (a.step === 'supplier_compare') add('buyer_candidates','buyer_images','buyer_inspect_link','buyer_read_candidate_details','buyer_decide_hangzhou','buyer_confirm_candidate','buyer_retry_platforms');
    if (a.step === 'supplier_search' && waitingForUser) add('buyer_check_platforms','buyer_retry_platforms');
    const detailReviewPending = a.step==='supplier_facts'&&pendingSupplierDetailReview(task);
    if (a.step === 'supplier_facts' && waitingForUser) {
      add('buyer_images','buyer_save_supply');
      if(detailReviewPending&&a.state==='attention')add('buyer_confirm_supplier_details');
    }
    if (a.step === 'marketplace' && waitingForUser) add('buyer_candidates','buyer_images','buyer_confirm_candidate');
    if (a.step === 'marketplace' && task.marketplaceSearch?.recovery?.kind === 'taobao_verification') add('buyer_open_taobao_verification');
    if (['collection','collection_wait'].includes(a.step) && a.collectionExternalId
      && (a.collectionPolling?.source!=='taobao_browser'||state==='attention'
        ||workflow.state.automationPaused&&!engine.singleTasks.has(task.id))) add('buyer_query_collection');
    if (a.step === 'mapping' && a.state === 'attention') {
      if (!submissionExists(a,{allowRejectedHistory:true})) add('buyer_mapping_form','buyer_prefill_mapping','buyer_select_erp_category','buyer_refresh_colors','buyer_images','buyer_save_mapping');
      if (!submissionExists(a)) add('buyer_erp_suppliers','buyer_select_erp_supplier');
    }
    if (waitingForUser && engine.supplierChangeInfo(task.id).allowed) add('buyer_change_supplier');
    if (activeStates.has(state) && !engine.busy.has(task.id) && (!a.enabled || workflow.state.automationPaused && !engine.singleTasks.has(task.id))) add('buyer_continue_task');
    const nextDue = Date.parse(a.collectionPolling?.nextCheckAt);
    const nextPollSeconds = Number.isFinite(nextDue) ? Math.max(1, Math.ceil((nextDue-Date.now())/1000)) : 3;
    const sizeImageIndex = (a.supplierDetails?.images || []).indexOf(a.facts?.sizePic);
    const mapping = a.mapped?.mapping;
    const filledFields = receipt && mapping ? { categoryName: short(mapping.productTypeName, 80),
      style: short(mapping.style, 80), ageState: (Array.isArray(mapping.ageState) ? mapping.ageState : []).slice(0, 8).map(value => short(value, 80)) } : null;
    return {...base, actions:unique(actions), tags:(a.tags || []).slice(0,8),
      ...(filledFields ? { filledFields } : {}),
      supplier:a.supplier ? {name:short(a.facts?.supplierName || a.supplierDetails?.shopName || a.supplier.shopName),
        url:sourceLink(a.supplier.detailUrl)?.sourceUrl || '', shippingLocation:short(a.supplierDetails?.address || a.supplier.address), restriction:publicRestriction(restriction)} : null,
      supply:a.supplierDetails ? {facts:publicFacts(a.facts,a.supplierDetails.address||a.supplier?.address), images:a.supplierDetails.images?.length || 0, sizeImageIndex,
        detailCheck:a.supplierDetailReview ? {verdict:a.supplierDetailReview.verdict,score:a.supplierDetailReview.score,
          matches:(a.supplierDetailReview.matches||[]).map(value=>short(value)),differences:(a.supplierDetailReview.differences||[]).map(value=>short(value)),
          uncertainties:(a.supplierDetailReview.uncertainties||[]).map(value=>short(value)),pending:detailReviewPending} : null} : null,
      missing:(a.missing || a.facts?.missing || []).slice(0,24).map(value=>short(value)),
      platforms:(a.platformResults || []).slice(0,4).map(({key,phase,message})=>({key,phase,message:short(message)})),
      supplierCandidates:a.searchCandidates?.length || 0, taobaoCandidates:task.marketplaceCandidates?.length || 0,
      draftId:a.step === 'draft_review' ? String(a.draftId || '') : '',
      receiptStatus:receipt ? 'verified' : a.productAttempt ? a.productSubmission?.state || 'prepared' : 'none',
      collection:a.collectionExternalId||a.collectionPolling?.source==='taobao_browser' ? {
        externalId:String(a.collectionExternalId||''), source:a.collectionPolling?.source||'erp',
        state:a.collectionPolling?.state||'', nextCheckAt:a.collectionPolling?.nextCheckAt||null,
        ...(a.collectionPolling?.fallbackReason?{fallbackReason:short(a.collectionPolling.fallbackReason)}:{}),
        ...(a.collection?.origin==='taobao_browser'?{downloadedImages:a.collection.images.length}:{})
      } : null,
      nextPollSeconds, queuePaused:workflow.state.automationPaused
    };
  }
  function checkRevision(task, input) {
    if (revisionOf(task) !== input.revision) throw new Error('商品状态已变化，请先重新读取当前任务');
  }
  async function startTask(task, searchMode, platforms) {
    requireReady();
    if (!task.automation?.enabled && !submissionExists(task.automation || {})) {
      await engine.start([task.id], {searchMode, platforms, scope:'single'});
    } else if (!engine.busy.has(task.id) && workflow.state.automationPaused) await engine.continueTask(task.id);
  }
  async function getStatus({taskId, afterRevision, waitSeconds = 0}, requestSignal) {
    const deadline = Date.now() + waitSeconds * 1000;
    let task = taskById(taskId);
    while (afterRevision && afterRevision === revisionOf(task) && activeStates.has(task.automation?.state) && Date.now() < deadline) {
      await delay(Math.min(500, Math.max(1, deadline - Date.now())), undefined, {signal:requestSignal});
      task = taskById(taskId);
    }
    return status(task,true);
  }
  async function images(task, input, requestSignal) {
    const a = task.automation || {};
    const {kind, offset = 0} = input;
    let rows, model = null, galleryState = '';
    const source = {label:'原商品主图', local:true};
    if (kind === 'supplier_candidate' || kind === 'taobao_candidate') {
      const row = candidate(task,kind === 'supplier_candidate' ? 'supplier' : 'taobao',input.candidateRef);
      if (row.restriction?.reason && row.restriction.hangzhou !== 'pending') throw new Error(row.restriction.reason);
      const gallery = kind === 'supplier_candidate' ? candidateGallery(task,row.index,row.item,bridge) : null;
      galleryState=gallery?.state || '';
      rows = [source, {label:'候选商品主图', url:row.item.imageUrl, jobId:row.job?.id, jobIndex:row.jobIndex},
        ...(gallery?.images || []).slice(0,60).map((url,i)=>({url,label:'候选详情图 '+(i+1)}))];
      model = publicCandidate(row);
    } else if (kind === 'supplier_details') {
      rows = (a.supplierDetails?.images || []).map((url,index)=>({url,label:'供应商图片 '+index}));
    } else if (kind === 'supplier_colors' || kind === 'taobao_colors') {
      const form = await providers.mappingExceptionForm(task);
      const side = kind === 'supplier_colors' ? 'suppliers' : 'marketplace';
      rows = form.colors[side].map(({id,name,image})=>{
        const reference=side==='suppliers'&&form.manualPairs?.find(pair=>pair.supplierId===id&&pair.supplierImageIndex!==undefined);
        return {id,label:name,url:reference?form.colors.supplierGallery?.[reference.supplierImageIndex]||image:image};
      });
    } else {
      const first = a.source?.primaryImageUrl || a.source?.images?.[0];
      rows = [source, ...(a.source?.images || []).filter(url=>url!==first).map((url,i)=>({url,label:'原商品补充图 '+(i+1)}))];
    }
    const result = await renderImages(rows,offset,requestSignal,task.id);
    return {...result,data:{taskId:task.id,kind,candidate:model,galleryState,...result.data}};
  }
  async function renderImages(rows, offset, requestSignal, taskId) {
    const content = [], selected = rows.slice(offset,offset+3);
    const data = await Promise.all(selected.map(async (row,i)=>{
      const metadata={index:offset+i, id:row.id || '', label:short(row.label)};
      try {
        let uri;
        if (row.local) {
          const raw = await workflow.image(taskId);
          const bytes=await sharp(raw,{limitInputPixels:50000000}).rotate().resize(640,800,{fit:'inside',withoutEnlargement:true}).jpeg({quality:78}).toBuffer();
          uri='data:image/jpeg;base64,'+bytes.toString('base64');
        } else if (row.jobId && row.jobIndex >= 0) {
          try { uri = await bridge.candidateImage(row.jobId,row.jobIndex); } catch { /* Use the same candidate's saved URL below. */ }
        }
        if (!uri && row.url) uri = (await downloadPreview(row.url,requestSignal)).dataUrl;
        const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(uri || '');
        if (!match) return {metadata:{...metadata,error:'没有可读图片'}};
        if (match[1].length <= 520000) return {metadata,image:match[1]};
        const resized=await sharp(Buffer.from(match[1],'base64'),{limitInputPixels:50000000}).resize(640,800,{fit:'inside',withoutEnlargement:true}).jpeg({quality:78}).toBuffer();
        return {metadata,image:resized.toString('base64')};
      } catch {
        return {metadata:{...metadata,error:'当前图片读取失败'}};
      }
    }));
    for (const row of data) if (row.image) {
      content.push({type:'text',text:'图片 '+row.metadata.index+' · '+row.metadata.label});
      content.push({type:'image',data:row.image,mimeType:'image/jpeg',annotations:{audience:['user','assistant']}});
    }
    return {data:{images:data.map(row=>row.metadata), total:rows.length,
      nextOffset:offset+3<rows.length?offset+3:null}, content};
  }
  async function inspectLink({link,group='all',offset=0}, requestSignal) {
    const target = previewLink(link);
    const result = await bridge.inspectBrowser({mode:'product',platform:target.sourceType,detailUrl:target.sourceUrl,group},requestSignal);
    const failureMessages = {
      login_required:'请在配对浏览器登录这个商品所属站点后重试',
      verification_required:'请在配对浏览器完成这个商品页的安全验证后重试',
      timeout:'商品页没有在时限内加载，请在配对浏览器打开商品页后重试',
      different_product:'页面已跳转到另一个商品，请核对链接',
      redirected:'页面跳转到其他站点或不可读取的地址，请核对链接',
      unsupported_url:'请提供支持平台的商品详情页链接',
      unverified:'商品页面暂时无法读取，请在配对浏览器打开商品页后重试'
    };
    const info = {url:target.sourceUrl,platform:target.sourceType,status:result.status};
    if (!['viewed','images_unavailable'].includes(result.status)) {
      return {data:{...info,message:failureMessages[result.status] || failureMessages.unverified},content:[]};
    }
    const all = unique((Array.isArray(result.images)?result.images:[]).filter(url=>typeof url==='string')).slice(0,60);
    const knownGroup = key => unique((Array.isArray(result.imageGroups?.[key])?result.imageGroups[key]:[]).filter(url=>all.includes(url)));
    const details = knownGroup('details'), colors = knownGroup('colors');
    const main = result.imageGroups ? knownGroup('main') : all;
    const urls = group==='details' ? details : group==='main' ? main : unique([...main,...details,...colors,...all]);
    const rows = urls.map(url=>({url,label:details.includes(url)?'商品详情图':main.includes(url)?'商品主图':colors.includes(url)?'颜色图':'商品图'}));
    const preview = await renderImages(rows,offset,requestSignal);
    const message = !rows.length ? '页面暂未读到所选类型的图片'
      : !preview.data.images.length ? '已到这一组图片的末尾'
      : !preview.content.length ? '这一页的图片暂时无法下载，请打开商品页核对' : '';
    return {...preview,data:{...info,title:short(result.title),supplier:short(result.shopName),articleNo:short(result.sku,120),
      price:Number.isFinite(result.price)?result.price:null,priceType:result.priceType==='tiered'?'tiered':'supply',
      shippingLocation:short(result.address),sales:short(result.salesText,80),group,imageCounts:{main:main.length,details:details.length,colors:colors.length},
      ...(message?{message}:{}),...preview.data}};
  }
  const handlers = {
    buyer_status: () => {
      const connection = bridge.snapshot().browserClient;
      return {signedIn:true, buyer:actor, browser:{state:connection.state, message:short(connection.message,300)},
        modelReady:!!canUseModel(), erpReady:settings.configured(), target:'pending_approval', queue:engine.snapshot(),
        memoryEnabled: memory?.status().enabled === true};
    },
    async buyer_list_memory({ query, offset, limit }) {
      if (!memory?.status().enabled) return { enabled: false, items: [], total: 0, message: '填写记忆默认关闭。可选在找商品「设置 → Agent 填写记忆」开启。' };
      return memory.lookup(query, offset, limit);
    },
    async buyer_save_memory({ confirmed, ...rule }) {
      if (!memory?.status().enabled) return { enabled: false, saved: false, message: '填写记忆已关闭。可选在找商品「设置 → Agent 填写记忆」开启。' };
      const result = await memory.save(rule);
      return { ...result, saved: !!result.item };
    },
    buyer_check_platforms: checkPlatforms,
    buyer_inspect_link: inspectLink,
    buyer_list_tasks: input => {
      const query = input.query?.toLowerCase() || '';
      const [source,...more] = sourceLinks(input.query);
      const matches = workflow.state.tasks.filter(task=>{
        if (input.state && (task.automation?.state || 'queued') !== input.state) return false;
        if (source && !more.length && sourceLink(task.sourceUrl)?.sourceUrl===source.sourceUrl) return true;
        return [task.sourceTitle, task.sourceUrl, task.articleNo, task.automation?.result?.productNo].some(value=>short(value,10000).toLowerCase().includes(query));
      }).sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
      const page=pageOf(matches,input);
      return {...page,items:page.items.map(task=>status(task))};
    },
    buyer_get_task: getStatus,
    async buyer_submit_link(input) {
      const {link,searchMode} = input;
      const sources = sourceLinks(link);
      if (sources.length!==1) throw new Error('请只填写一条有效的淘宝、抖音或供应商商品链接');
      const [source] = sources;
      const existing = workflow.state.tasks.find(task=>sourceLink(task.sourceUrl)?.sourceUrl===source.sourceUrl);
      const current = existing?.automation;
      if (current && (!activeStates.has(current.state) || current.enabled || submissionExists(current))) {
        const linked = await addLink(link,{agent:true});
        if (linked.sharedOnly) return linked;
        return {...status(taskById(linked.taskId),true),duplicate:true};
      }
      const selected = searchPlatforms(input.platforms);
      const blocked = preflightBlock(input,startPlatforms(source.sourceType,selected));
      if (blocked) return {...(existing?status(existing,true):{}),...blocked};
      const linked = await addLink(link, {agent:true});
      if (linked.sharedOnly) return linked;
      const {taskId,duplicate} = linked;
      const task = taskById(taskId), a = task.automation || {};
      if (!activeStates.has(a.state) || a.enabled || submissionExists(a)) return {...status(task,true),duplicate};
      try { await startTask(task,searchMode,selected); }
      catch (error) { return {...status(task,true),duplicate,blocked:short(error.message,300)}; }
      return {...status(task,true),duplicate};
    },
    async buyer_continue_task(input) {
      const task=taskById(input.taskId);
      checkRevision(task,input);
      const a=task.automation || {};
      if(a.state==='completed'||engine.busy.has(task.id))return status(task,true);
      const fresh = !a.enabled && (!a.state || a.state==='queued') && !submissionExists(a);
      const stopped = ['attention','stopped'].includes(a.state);
      const needsSearch = a.step==='supplier_search' && stopped;
      const needsSource = fresh || (a.step==='source' && stopped);
      const waitingOnGallery = ['collection','collection_wait'].includes(a.step) && a.collectionPolling?.source==='taobao_browser';
      const loginBlocked = /登录|验证|拖动滑块/.test(a.error || '') && (['supplier_details','marketplace'].includes(a.step)||waitingOnGallery);
      let platforms;
      if (needsSource || needsSearch || loginBlocked) {
        platforms = needsSource || needsSearch ? searchPlatforms(a.supplierSearchRetry?.platforms || a.checkpoints?.search?.platforms) : [];
        if (needsSearch) platforms = platforms.filter(platform=>supplierSearch.incompletePlatforms(task).includes(platform));
        const retryPlatform = a.step==='supplier_details' ? a.supplier?.platform : a.step==='marketplace'||waitingOnGallery ? 'taobao' : task.sourceType;
        const required = needsSource ? startPlatforms(task.sourceType,platforms)
          : needsSearch ? platforms : Object.hasOwn(platformEntries,retryPlatform) ? [retryPlatform] : [];
        if (required.length) {
          const blocked = preflightBlock(input,required);
          if (blocked) return {...status(task,true),...blocked};
        }
      }
      requireReady();
      if (!task.onlineTableRowId && task.origin?.fileName==='MCP 商品链接') {
        const linked = await addLink(task.sourceUrl,{agent:true});
        if (linked.sharedOnly) return linked;
      }
      if(fresh) await startTask(task,a.searchMode,platforms);
      else if(needsSearch && platforms.length) await engine.retrySupplierSearch(task.id,platforms);
      else await engine.retry(task.id);
      return status(task,true);
    },
    async buyer_query_collection(input) {
      const task=taskById(input.taskId);
      checkRevision(task,input);
      await engine.queryCollection(task.id);
      return status(task,true);
    },
    async buyer_retry_platforms(input) {
      const task=taskById(input.taskId);
      checkRevision(task,input);
      const platforms=searchPlatforms(input.platforms);
      const blocked=preflightBlock(input,platforms);
      if (blocked) return {...status(task,true),...blocked};
      requireReady();
      await engine.retrySupplierSearch(task.id,platforms);
      return status(task,true);
    },
    buyer_candidates(input) {
      const task=taskById(input.taskId);
      const rows=candidateRows(task,input.kind).filter(row=>!row.restriction?.reason||row.restriction.hangzhou);
      rows.sort((a,b)=>input.kind==='supplier'?review.compareSupplierScores(a.evidence,b.evidence):review.compareTaobao(a.item,b.item));
      const page=pageOf(rows,input);
      return {taskId:task.id, revision:revisionOf(task), ...page, items:page.items.map(publicCandidate)};
    },
    buyer_images: (input, requestSignal)=>images(taskById(input.taskId),input,requestSignal),
    async buyer_read_candidate_details(input) {
      const task=taskById(input.taskId);
      checkRevision(task,input);
      const row=candidate(task,'supplier',input.candidateRef);
      if(task.automation?.step!=='supplier_compare'||row.restriction?.reason)throw new Error(row.restriction?.reason||'当前商品不在供应商候选核对阶段');
      await providers.validateTask?.(task);
      checkRevision(task,input);
      const result=await queueBuyerCandidateGallery({workflow,bridge,task,index:row.index,retry:input.retry===true});
      return {taskId:task.id,revision:revisionOf(task),candidateRef:input.candidateRef,galleryState:result.state};
    },
    async buyer_decide_hangzhou(input) {
      const task=taskById(input.taskId);
      checkRevision(task,input);
      const row=input.candidateRef ? candidate(task,'supplier',input.candidateRef) : null;
      const restriction=row ? row.restriction : providers.supplierRestriction(task);
      if (!restriction?.hangzhou) throw new Error('当前候选没有适用的杭州发货决定');
      await engine.decideHangzhou(task.id,{choice:input.choice,selected:!row,candidateKey:restriction.candidateKey,location:restriction.location},actor);
      return status(task,true);
    },
    async buyer_confirm_candidate(input) {
      const task=taskById(input.taskId);
      checkRevision(task,input);
      const row=candidate(task,input.kind,input.candidateRef);
      if (!row.canConfirm) throw new Error('当前候选尚未完成比对、已被排除或受过滤限制');
      requireReady();
      if(input.kind==='supplier'){
        await engine.resolveSupplier(task.id,row.index,{manualConfirmed:true,constructionChecked:input.constructionChecked===true,detailReviewToken:supplierDetailToken(task),actor});
      }else{
        await confirmTaobao(task.id,row.job.id,row.jobIndex,{verdict:'likely_same',note:actor+' 确认淘宝套图',constructionChecked:input.constructionChecked===true},review.signature(row.job.items[row.jobIndex]));
      }
      return status(task,true);
    },
    async buyer_confirm_supplier_details(input) {
      const task=taskById(input.taskId);
      checkRevision(task,input);
      requireReady();
      await engine.confirmSupplierDetails(task.id,{...input,token:supplierDetailToken(task)},actor);
      return status(task,true);
    },
    async buyer_change_supplier(input) {
      const task=taskById(input.taskId);
      checkRevision(task,input);
      const info=engine.supplierChangeInfo(task.id);
      if (!info.allowed) throw new Error(info.reason);
      await engine.returnToSupplierChoice(task.id,info.token,actor);
      return status(task,true);
    },
    async buyer_save_supply(input) {
      const task=taskById(input.taskId), a=task.automation;
      checkRevision(task,input);
      if (a?.step!=='supplier_facts') throw new Error('请在供货资料步骤补齐原供货事实');
      const facts=a.facts || {}, details=a.supplierDetails || {};
      const {articleNo,supplierName,cost,warehouse,colors,sizes,materials,fork,sizeImageIndex} = input;
      const previousIndex=(details.images || []).indexOf(facts.sizePic);
      await saveSupply(task.id,{articleNo:articleNo ?? facts.articleNo ?? details.sku,
        supplierName:supplierName ?? facts.supplierName ?? details.shopName,
        cost:cost ?? facts.cost, warehouse:supplierWarehouse(warehouse ?? facts.warehouse,details.address||a.supplier?.address) || details.address,
        colors:colors ?? facts.colors ?? details.colors, sizes:sizes ?? facts.sizes ?? details.sizes,
        materials:materials ?? facts.materials, fork:fork ?? facts.fork,
        sizeImageIndex:sizeImageIndex ?? (previousIndex >= 0 ? previousIndex : ''),
        sizePicCropId:sizeImageIndex === undefined ? facts.sizePicCropId : ''});
      return status(task,true);
    },
    async buyer_mapping_form({taskId,refresh}) {
      const task=taskById(taskId);
      if (task.automation?.step !== 'mapping') throw new Error('当前商品不在互拓资料整理步骤');
      const revision=revisionOf(task);
      const {localDraft, colors, sizeReview, ...form} = await providers.mappingExceptionForm({...task},{refresh});
      const {dictionaries, ...publicSizeReview}=sizeReview;
      return {taskId,revision,...form,sizeReview:publicSizeReview,
        colors:{supplierGalleryCount:colors.supplierGallery?.length||0,suppliers:colors.suppliers.map(({id,name,image})=>({id,name,
          hasImage:!!image||form.manualPairs?.some(pair=>pair.supplierId===id&&!!colors.supplierGallery?.[pair.supplierImageIndex])||false})),
          marketplace:colors.marketplace.map(({id,name,image})=>({id,name,hasImage:!!image})),unmatched:colors.unmatched}};
    },
    async buyer_prefill_mapping(input) {
      const task=taskById(input.taskId);
      checkRevision(task,input);
      const result=await engine.queueMappingPrefill(task.id,input);
      return {...status(task,true),...result};
    },
    async buyer_select_erp_category(input) {
      const task=taskById(input.taskId);
      checkRevision(task,input);
      const result=await selectMappingCategory(task.id,{signature:input.categorySignature,category:input.category},actor);
      return {...status(task,true),...result};
    },
    async buyer_refresh_colors(input) {
      const task=taskById(input.taskId);
      checkRevision(task,input);
      const form = await providers.mappingExceptionForm(task);
      checkRevision(task,input);
      const result = await analyzeColors(task.id,{
        signature:form.signature,refresh:input.mode==='refresh',retry:input.mode==='match',
        browserRefresh:input.mode==='browser',browserRefreshCheck:input.mode==='browser_check'
      });
      if (input.mode==='browser'||input.mode==='browser_check') {
        return {...status(task,true),colorRefreshState:result.colorRefreshState,refreshMessage:result.refreshMessage};
      }
      return {...status(task,true), colorRefresh:short(result.refreshMessage || result.colorAnalysis?.error)};
    },
    async buyer_save_mapping(input) {
      const task=taskById(input.taskId);
      checkRevision(task,input);
      const {signature,categoryName,fields,attributes,colorPairs,verifiedMarketplaceSizes,continueWhenReady}=input;
      const result=await saveMapping(task.id,{signature,categoryName,fields,attributes,colorPairs,verifiedMarketplaceSizes,colorsConfirmed:input.confirmed,continueWhenReady},actor);
      return {...status(task,true),...result};
    },
    async buyer_erp_suppliers(input) {
      const task=engine.assertSupplierMappingEditable(input.taskId);
      const page=await providers.supplierMappingOptions(task,{offset:input.offset,query:input.query});
      return {taskId:task.id,revision:revisionOf(task),sourceSignature:page.sourceSignature,total:page.total,
        nextOffset:page.offset+page.pageSize<page.total?page.offset+page.pageSize:null,
        items:page.rows.map(({candidateId,supplierName,supplierAb,storeHouse})=>({candidateId,supplierName,supplierAb,storeHouse}))};
    },
    async buyer_select_erp_supplier(input) {
      const task=taskById(input.taskId);
      checkRevision(task,input);
      await engine.selectErpSupplier(task.id,input,actor);
      return status(task,true);
    },
    async buyer_open_taobao_verification(input) {
      const task=taskById(input.taskId);
      checkRevision(task,input);
      const a=task.automation;
      const hasVerification=task.marketplaceSearch?.recovery?.kind==='taobao_verification'
        || /淘宝.*(?:安全验证|图搜|登录)/.test(a?.error||task.marketplaceSearch?.error||'');
      if (a?.step !== 'marketplace' || !hasVerification) throw new Error('当前任务没有待处理的淘宝验证');
      const result=await bridge.enqueueTaobaoVerification(task.id);
      return {taskId:task.id, queued:!!result, message:'已交给配对浏览器打开，完成平台验证后继续当前任务'};
    }
  };

  return async (name, raw, requestSignal) => {
    const definition=Object.hasOwn(tools,name) ? tools[name] : null;
    if (!definition) throw new Error('找商品 MCP 工具不存在');
    const parsed=definition.input.safeParse(raw ?? {});
    if (!parsed.success) throw new Error('工具参数无效，请按当前工具定义和任务状态填写');
    const activeSignal=signal && requestSignal ? AbortSignal.any([signal,requestSignal]) : signal || requestSignal;
    activeSignal?.throwIfAborted();
    const result = await handlers[name](parsed.data,activeSignal);
    activeSignal?.throwIfAborted();
    return ['buyer_images','buyer_inspect_link'].includes(name) ? result : {data:result};
  };
}

module.exports = {createBuyerAgent};
