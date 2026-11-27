const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const policy=require('../candidate-policy'),{BuyerSettings}=require('../desktop/buyer-settings'),{createDesktopBridge}=require('../desktop/bridge-server'),{compareCandidates}=require('../desktop/comparison'),review=require('../review');
const storage={encrypt:v=>Buffer.from(v).toString('base64'),decrypt:v=>Buffer.from(v,'base64').toString()};
const item=(id,extra={})=>({id,platform:'wsy',imageUrl:'https://imgcdn.wsy.com/'+id+'.jpg',detailUrl:'https://www.wsy.com/item.htm?id='+id,...extra});
test('默认隐藏杭州发货与衣衫汇别名，不从商品标题或店名推测，未知地点保留',()=>{
 for(const address of ['杭州','浙江省杭州市余杭区','浙江 杭州','Hangzhou, Zhejiang','HZ','ｈｚ'])assert.equal(policy.visible(item('1',{address})),false);
 for(const platform of ['e3hui','e3hui-cn','e3hui-com'])assert.equal(policy.visible(item('1',{platform})),false);
 for(const address of ['泉州','嘉兴','常熟','浙江省温州市','宁波杭州湾新区',''])assert.equal(policy.visible(item('1',{address})),true);
 assert.equal(policy.visible(item('1',{title:'杭州商家商品',shopName:'杭州店',address:''})),true);assert.equal(policy.visible(item('1',{shippingAddress:'杭州'})),false);assert.equal(policy.visible(item('1',{platform:'taobao',location:'杭州'})),false);
 assert.equal(policy.visible(item('1',{platform:'e3hui',address:'杭州市'}),policy.unrestricted()),true);assert.deepEqual(policy.enabledPlatforms(['wsy','zwd','qcc','e3hui']),['wsy','zwd','qcc']);
 assert.equal(policy.visible(item('1',{warehouse:'GZ'}),{blockedRegions:['广州'],blockedPlatforms:[]}),false);
 assert.equal(policy.visible(item('1',{address:'福建石狮'}),{blockedRegions:['QZ'],blockedPlatforms:[]}),false);
});
test('过滤配置可修改、重启和升级加载后保留，账号目录隔离且非法输入不保存',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'candidate-policy-settings-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const settings=new BuyerSettings({dataDir:dir,storage,requireManaged:true});await settings.load();assert.deepEqual(settings.snapshot().candidateFilters,policy.defaults());await settings.save({candidateFilters:{blockedRegions:['杭州','广州'],blockedPlatforms:['qcc']}});
 const restored=new BuyerSettings({dataDir:dir,storage,requireManaged:true});await restored.load();assert.deepEqual(restored.snapshot().candidateFilters,{blockedRegions:['杭州','广州'],blockedPlatforms:['qcc']});await restored.clearLocal();assert.equal(restored.value.candidateFilters.blockedPlatforms[0],'qcc');
 for(const bad of [null,{blockedRegions:['x'.repeat(41)],blockedPlatforms:[]},{blockedPlatforms:['taobao']},{blockedRegions:'杭州'}])await assert.rejects(()=>restored.save({candidateFilters:bad}));assert.equal(restored.value.candidateFilters.blockedPlatforms[0],'qcc');
 await restored.save({candidateFilters:policy.unrestricted()});const again=new BuyerSettings({dataDir:dir,storage,requireManaged:true});await again.load();assert.deepEqual(again.snapshot().candidateFilters,policy.unrestricted());const other=new BuyerSettings({dataDir:path.join(dir,'other-user'),storage,requireManaged:true});await other.load();assert.deepEqual(other.snapshot().candidateFilters,policy.defaults());
});
test('旧配置迁移默认过滤，原ERP和个人设置继续保留',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'candidate-policy-migrate-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));await fs.writeFile(path.join(dir,'buyer-settings.json'),JSON.stringify({encrypted:storage.encrypt(JSON.stringify({productRootDir:'',supplyCycle:23,onlineTableBaseUrl:'https://wsfile.cn/maishou/api/online-table'}))}));const settings=new BuyerSettings({dataDir:dir,storage});await settings.load();assert.equal(settings.value.supplyCycle,23);assert.deepEqual(settings.value.candidateFilters,policy.defaults());
});
test('被隐藏候选不下载、不送模、不自动重试，放开后原批次和原索引可继续识别',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'candidate-policy-bridge-')),items=[item('10001',{address:'杭州'}),item('10002',{platform:'e3hui',detailUrl:'https://www.e3hui.cn/product/10002.html'}),item('10003',{address:'泉州'}),item('10004')];let rules=policy.defaults(),bridge;const calls=[],downloads=[];
 t.after(async()=>{await bridge?.close();await fs.rm(dir,{recursive:true,force:true});});bridge=createDesktopBridge({dataDir:dir,port:0,getCandidatePolicy:()=>rules,processJob:(job,update)=>compareCandidates(job,update,{config:{model:'fixture',concurrency:1},signal:new AbortController().signal,allowed:()=>true,eligible:item=>policy.visible(item,rules),downloadImage:async url=>{downloads.push(url);return{buffer:Buffer.from('image'),dataUrl:'data:image/jpeg;base64,YQ==',evidence:{width:800,height:800}};},saveImage:(i,b)=>bridge.storeCandidateImage(job.id,i,b),invoke:async(_,batch)=>{calls.push(batch.candidates.map(row=>row.id));return{model:'fixture',judgments:batch.candidates.map(row=>({id:row.id,verdict:'similar',score:94,matches:[],differences:[],uncertainties:[]}))};}})});const local=await bridge.start(),response=await fetch(`http://127.0.0.1:${local.port}/v1/jobs`,{method:'POST',headers:{'X-Desktop-Token':local.token,'Content-Type':'application/json'},body:JSON.stringify({query:'data:image/jpeg;base64,YQ==',items})});assert.equal(response.status,202);const id=(await response.json()).id;
 const wait=async predicate=>{for(let i=0;i<100;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10));}assert.fail('候选未完成');};await wait(()=>bridge.snapshot().jobs[0].status==='complete');let job=bridge.snapshot().jobs[0];assert.equal(job.items.length,4);assert.equal(job.filteredCount,2);assert.equal(job.visibleTotal,2);assert.deepEqual(calls,[['candidate_3','candidate_4']]);assert.equal(downloads.length,2);await assert.rejects(()=>bridge.retry(id),/没有未完成候选/);
 await assert.rejects(()=>bridge.reviewItem(id,0,{verdict:'likely_same'},review.signature(job.items[0])),/隐藏/);rules=policy.unrestricted();await bridge.retry(id);await wait(()=>bridge.snapshot().jobs[0].status==='complete');job=bridge.snapshot().jobs[0];assert.equal(job.id,id);assert.equal(job.filteredCount,0);assert.deepEqual(calls.slice(1),[['candidate_1'],['candidate_2']]);assert.equal(job.items[2].visualComparison.score,94);
});
test('搜索命令跳过衣衫汇，空范围不回退四站；配对规则按实时设置返回',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'candidate-policy-search-'));let rules=policy.defaults();const bridge=createDesktopBridge({dataDir:dir,port:0,getCandidatePolicy:()=>rules,processJob:async()=>{}}),local=await bridge.start();t.after(async()=>{await bridge.close();await fs.rm(dir,{recursive:true,force:true});});const cmd=await bridge.enqueueBuyerBrowser({kind:'buyer-supplier-search',buyerTaskId:crypto.randomUUID(),slot:'search',imageData:'data:image/jpeg;base64,YQ=='});assert.deepEqual(cmd.platforms,['wsy','zwd','qcc']);assert.deepEqual(cmd.candidateFilters,policy.defaults());await assert.rejects(()=>bridge.enqueueBuyerBrowser({kind:'buyer-supplier-search',buyerTaskId:crypto.randomUUID(),slot:'search',platforms:['e3hui'],imageData:'data:image/jpeg;base64,YQ=='}),/均已在设置中隐藏/);rules=policy.unrestricted();const feed=await(await fetch(`http://127.0.0.1:${local.port}/v1/candidate-policy`,{headers:{'X-Desktop-Token':local.token}})).json();assert.deepEqual(feed.candidateFilters,policy.unrestricted());
});

async function workflowFixture(t,address){
 const {BuyerWorkflow}=require('../desktop/buyer-workflow'),{BuyerReviews}=require('../desktop/buyer-review'),{createBuyerProviders}=require('../desktop/buyer-providers'),{BuyerEngine}=require('../desktop/buyer-engine');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'candidate-policy-workflow-')),workflow=new BuyerWorkflow({dataDir:dir});await workflow.load();const task=workflow.task((await workflow.create({sourceType:'taobao',sourceUrl:'https://item.taobao.com/item.htm?id=12345678'})).id),jobId=crypto.randomUUID(),row=item('10001',{address,imageSimilaritySource:'qwen_multimodal_v1',imageSimilarity:.95,imageSimilarityEngine:'fixture',visualComparison:{id:'10001',verdict:'similar',score:95,matches:[],differences:[],uncertainties:[]}});
 await workflow.patchAutomation(task.id,{enabled:true,state:'attention',step:'supplier_compare',searchCandidates:[row],supplierComparison:{items:[row]},checkpoints:{supplierComparison:{jobId}}});const jobsDir=path.join(dir,'jobs');await fs.mkdir(jobsDir);await fs.writeFile(path.join(jobsDir,'jobs.json'),JSON.stringify([{id:jobId,buyerTaskId:task.id,status:'complete',items:[row],total:1}]));let rules=policy.defaults();const settings={value:{candidateFilters:rules}},bridge=createDesktopBridge({dataDir:jobsDir,port:0,canProcess:()=>false,getCandidatePolicy:()=>settings.value.candidateFilters,getCandidateRestriction:(candidate)=>policy.locationKey(candidate)===policy.locationKey(task.automation.supplier)?policy.supplierRestriction(task,settings.value.candidateFilters,task.automation.facts,task.automation.hangzhouChoices||{}):policy.restriction(candidate,settings.value.candidateFilters,task.automation.hangzhouChoices||{}),processJob:async()=>{}});await bridge.start();const reviews=new BuyerReviews({workflow,bridge,getCandidatePolicy:()=>settings.value.candidateFilters}),providers=createBuyerProviders({workflow,bridge,settings,model:()=>{throw Error('不应调用模型');},signal:new AbortController().signal}),engine=new BuyerEngine({workflow,providers,reviews});engine.continueTask=async()=>{};
 t.after(async()=>{await engine.close();await bridge.close();await fs.rm(dir,{recursive:true,force:true});});return{workflow,task,jobId,row,bridge,reviews,providers,engine,settings};
}
test('升级保留历史同款结论，杭州款等待地点决定，保留后恢复审核',async t=>{
 const f=await workflowFixture(t,'杭州');
 await f.workflow.patchAutomation(f.task.id,{rejectedSupplierCandidates:[{platform:f.row.platform,detailUrl:f.row.detailUrl}],supplierReviewVersion:undefined});
 await f.reviews.importLegacy(f.task.id);
 assert.equal(review.decision(f.bridge.snapshot().jobs[0].items[0]).verdict,'different');
 assert.equal(f.task.automation.searchCandidates[0].humanReview.note,'历史商品任务中人工排除');
 await assert.rejects(()=>f.reviews.save(f.task.id,0,{verdict:'uncertain'}),/杭州发货.*待确认/);
 const pending=f.bridge.snapshot().jobs[0];
 assert.equal(pending.pendingLocationCount,1);
 assert.equal(pending.filteredCount,0);
 await f.engine.decideHangzhou(f.task.id,{candidateKey:policy.locationKey(f.row),location:'杭州',choice:'keep'},'测试用户');
 assert.equal(f.bridge.snapshot().jobs[0].reviewSummary.manualExcluded,1);
});

test('多款杭州候选逐款决定，待确认期间只比对其他候选，隐藏与保留分别记录',async t=>{
 const f=await workflowFixture(t,'杭州');
 const extra=item('10020',{address:'Hangzhou, Zhejiang'}),other=item('10021',{address:'福建泉州'});
 await f.workflow.patchAutomation(f.task.id,{searchCandidates:[f.row,extra,other],state:'queued'});
 let continued=0;
 const compared=[];
 f.bridge.appendBuyerComparison=async (jobId,{items})=>{compared.push(items.map(row=>row.id));return {status:'complete',items};};
 f.engine.continueTask=async()=>{continued++;};
 await f.engine.step(f.task);
 assert.deepEqual(compared,[[other.id]]);
 assert.match(f.task.automation.error,/2 款杭州发货/);
 await assert.rejects(()=>f.engine.decideHangzhou(f.task.id,{candidateKey:policy.locationKey(extra),location:'旧地区',choice:'keep'}),/已变化/);
 await f.engine.decideHangzhou(f.task.id,{candidateKey:policy.locationKey(f.row),location:'杭州',choice:'hide'});
 assert.equal(continued,0);
 assert.equal(f.providers.candidateRestriction(f.task,f.row).hangzhou,'hide');
 await f.engine.decideHangzhou(f.task.id,{candidateKey:policy.locationKey(extra),location:extra.address,choice:'keep'});
 assert.equal(continued,1);
 assert.equal(f.task.automation.state,'queued');
 assert.equal(f.providers.candidateRestriction(f.task,extra).reason,'');
 assert.equal(f.providers.candidateRestriction(f.task,other),null);
 const restored=new f.workflow.constructor({dataDir:f.workflow.dataDir});
 await restored.load();
 assert.deepEqual(restored.task(f.task.id).automation.hangzhouChoices,{[policy.locationKey(f.row)]:'hide',[policy.locationKey(extra)]:'keep'});
 await f.engine.step(f.task);
 assert.deepEqual(compared,[[other.id],[extra.id,other.id]]);
});

test('详情采集新发现杭州发货暂停后续步骤，保留后使用原采集记录',async t=>{
 const f=await workflowFixture(t,'');
 await f.workflow.patchAutomation(f.task.id,{step:'supplier_details',state:'queued',supplier:f.row});
 await f.providers.onBrowserResult({kind:'buyer-source',buyerTaskId:f.task.id,slot:'supplier',platform:f.row.platform,detailUrl:f.row.detailUrl,supplierRevision:0},{url:f.row.detailUrl,address:'浙江省杭州市余杭区',images:[]},'');
 assert.equal(f.bridge.snapshot().jobs[0].pendingLocationCount,1);
 assert.equal(f.task.automation.searchCandidates[0].address,'浙江省杭州市余杭区');
 let detailsRequested=0;
 f.providers.supplierDetails=async task=>{detailsRequested++;return task.automation.checkpoints.supplier.result;};
 await f.engine.step(f.task);
 assert.equal(detailsRequested,0);
 assert.equal(f.task.automation.state,'attention');
 assert.match(f.task.automation.error,/杭州.*保留或隐藏/);
 await f.engine.decideHangzhou(f.task.id,{candidateKey:policy.locationKey(f.row),location:'浙江省杭州市余杭区',choice:'keep',selected:true});
 assert.equal(f.bridge.snapshot().jobs[0].visibleTotal,1);
 await f.engine.step(f.task);
 assert.equal(detailsRequested,1);
 assert.equal(f.task.automation.step,'supplier_facts');
});

test('杭州仓库即使候选地址非杭州也提示，只有确认隐藏才换回原候选',async t=>{
 const f=await workflowFixture(t,'泉州');
 await f.workflow.patchAutomation(f.task.id,{step:'supplier_facts',state:'attention',supplier:f.row,supplierDetails:{url:f.row.detailUrl,address:'',images:[]},facts:{articleNo:'K612',warehouse:'浙江省杭州市',missing:['供应商尺码图']}});
 assert.match(policy.supplierReason(f.task),/杭州/);
 let next=0;f.providers.reviewSupplierDetails=async()=>{next++;};f.providers.facts=async()=>{next++;};
 await f.engine.step(f.task);
 assert.equal(next,0);
 assert.match(f.task.automation.error,/保留或隐藏/);
 assert.equal(f.bridge.snapshot().jobs[0].filteredCount,0);
 assert.equal(f.task.automation.supplierRestriction.location,'浙江省杭州市');
 const decision=await f.engine.decideHangzhou(f.task.id,{candidateKey:policy.locationKey(f.row),location:'浙江省杭州市',choice:'hide',selected:true},'测试用户');
 assert.equal(decision.returned,true);
 assert.equal(f.task.automation.step,'supplier_compare');
 assert.equal(f.task.automation.searchCandidates[0].address,'浙江省杭州市');
 assert.equal(f.bridge.snapshot().jobs[0].filteredCount,1);
 f.settings.value.candidateFilters=policy.unrestricted();
 assert.equal(f.bridge.snapshot().jobs[0].filteredCount,0);
 assert.equal(f.task.automation.searchCandidates.length,1);
});

test('模型新返回杭州仓库立即提示，等待人工决定再推进套图',async t=>{
 const f=await workflowFixture(t,'');
 await f.workflow.patchAutomation(f.task.id,{step:'supplier_facts',state:'queued',supplier:f.row,supplierDetails:{url:f.row.detailUrl,address:'',images:[]}});
 f.providers.reviewSupplierDetails=undefined;
 f.providers.facts=async()=>({articleNo:'K612',warehouse:'浙江省杭州市',missing:[]});
 await f.engine.step(f.task);
 assert.equal(f.task.automation.step,'supplier_facts');
 assert.equal(f.task.automation.state,'attention');
 assert.match(f.task.automation.error,/杭州.*保留或隐藏/);
 assert.equal(f.bridge.snapshot().jobs[0].pendingLocationCount,1);
});

test('重新采集只清当前商家检查点并保留旧资料历史，禁止已提交商品和受限仓库重采',async t=>{
 const f=await workflowFixture(t,'泉州');await f.workflow.patchAutomation(f.task.id,{step:'supplier_facts',state:'attention',supplier:f.row,supplierSelection:{method:'manual',detailUrl:f.row.detailUrl},supplierDetails:{url:f.row.detailUrl,images:['https://pics.17qcc.com/old.jpg']},facts:{articleNo:'K272',warehouse:'福建省泉州市'},checkpoints:{...f.task.automation.checkpoints,supplier:{result:{images:['old']}},search:{result:{items:[f.row]}}}});
 const jobId=f.task.automation.checkpoints.supplierComparison.jobId;await f.engine.recollectSupplier(f.task.id);assert.equal(f.task.automation.step,'supplier_details');assert.equal(f.task.automation.supplierDetails.images[0],'https://pics.17qcc.com/old.jpg');assert.equal(f.task.automation.facts.articleNo,'K272');assert.equal(f.task.automation.checkpoints.supplier,undefined);assert.equal(f.task.automation.checkpoints.supplierComparison.jobId,jobId);assert.equal(f.task.automation.supplierSelection.detailUrl,f.row.detailUrl);assert.equal(f.task.automation.supplierRecollectionHistory[0].facts.articleNo,'K272');assert.equal(f.task.automation.searchCandidates.length,1);
 await f.workflow.patchAutomation(f.task.id,{state:'attention',facts:{warehouse:'浙江杭州'}});assert.equal((await f.engine.recollectSupplier(f.task.id)).supplierBlocked,true);assert.match(f.task.automation.error,/杭州/);
 await f.workflow.patchAutomation(f.task.id,{productAttempt:{key:'unknown'}});await assert.rejects(()=>f.engine.recollectSupplier(f.task.id),/不可重新采集/);
});
