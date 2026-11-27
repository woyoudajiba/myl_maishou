const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const review=require('../review'),{BuyerWorkflow}=require('../desktop/buyer-workflow'),{BuyerEngine,supplierDetailToken}=require('../desktop/buyer-engine'),{BuyerReviews}=require('../desktop/buyer-review'),{createDesktopBridge}=require('../desktop/bridge-server');
const candidate=(id,score=94)=>({id,platform:'wsy',title:id,shopName:'测试供应商',imageUrl:'https://imgcdn.wsy.com/'+id+'.jpg',detailUrl:'https://www.wsy.com/item.htm?id='+id,imageSimilaritySource:'qwen_multimodal_v1',imageSimilarityEngine:'fixture',imageSimilarity:score/100,imageSimilarityStatus:'compared',visualComparison:{id,verdict:'similar',score,matches:['领型相近'],differences:[],uncertainties:[]}});
async function fixture(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pc-buyer-review-')),workflow=new BuyerWorkflow({dataDir:dir});await workflow.load();const task=workflow.task((await workflow.create({sourceType:'taobao',sourceUrl:'https://item.taobao.com/item.htm?id=12345678'})).id),jobId=crypto.randomUUID(),items=[candidate('12345'),candidate('67890'),candidate('22222',84)],jobDir=path.join(dir,'jobs');
 await workflow.patchAutomation(task.id,{step:'supplier_compare',state:'attention',enabled:true,searchCandidates:structuredClone(items),supplierComparison:{items:structuredClone(items)},checkpoints:{supplierComparison:{jobId}}});
 await fs.mkdir(jobDir);await fs.writeFile(path.join(jobDir,'jobs.json'),JSON.stringify([{id:jobId,buyerTaskId:task.id,queryName:'供应商同款',status:'complete',total:items.length,items}]));
 const bridge=createDesktopBridge({dataDir:jobDir,port:0,canProcess:()=>false,processJob:async()=>{}});await bridge.start();const reviews=new BuyerReviews({workflow,bridge}),engine=new BuyerEngine({workflow,providers:{},reviews,signal:new AbortController().signal});engine.continueTask=async()=>{};
 t.after(async()=>{await engine.close();await bridge.close();await fs.rm(dir,{recursive:true,force:true});});return{dir,workflow,task,jobId,items,jobDir,bridge,reviews,engine};
}
test('商品详情排除/恢复和批次审核共用同一人工结论，计数与重启持久化一致',async t=>{
 const f=await fixture(t);await f.engine.rejectSupplierCandidate(f.task.id,0);
 let job=f.bridge.snapshot().jobs[0];assert.equal(review.decision(job.items[0]).verdict,'different');assert.equal(job.reviewSummary.manualExcluded,1);assert.equal(f.reviews.view(f.task).automation.rejectedSupplierCandidates.length,1);
 await f.engine.restoreSupplierCandidate(f.task.id,0);job=f.bridge.snapshot().jobs[0];assert.equal(review.decision(job.items[0]),null);assert.equal(f.reviews.view(f.task).automation.rejectedSupplierCandidates.length,0);
 await f.reviews.saveFromJob(f.jobId,1,{verdict:'different',note:'从批次入口保存'},review.signature(job.items[1]));
 assert.equal(f.reviews.view(f.task).automation.rejectedSupplierCandidates[0].detailUrl,f.items[1].detailUrl);
 await f.engine.deferSupplierCandidate(f.task.id,0);assert.equal(review.decision(f.bridge.snapshot().jobs[0].items[0]).verdict,'uncertain');
 const persisted=JSON.parse(await fs.readFile(path.join(f.jobDir,'jobs.json'),'utf8'));assert.equal(review.decision(persisted[0].items[1]).verdict,'different');assert.equal(review.decision(persisted[0].items[0]).verdict,'uncertain');
});
test('人工确认不受自动92分门槛限制，确认后只推进一次并保留备注',async t=>{
 const f=await fixture(t);assert.equal(review.canCollectSupplierDetails(f.items[2]),false);assert.equal(f.task.automation.step,'supplier_compare');
 const note='已放大核对衣领及袖口';await f.reviews.save(f.task.id,0,{verdict:'likely_same',note});
 await f.engine.resolveSupplier(f.task.id,0,{manualConfirmed:true});assert.equal(f.task.automation.step,'supplier_details');assert.equal(review.decision(f.bridge.snapshot().jobs[0].items[0]).note,note);assert.equal(f.bridge.snapshot().jobs[0].reviewSummary.confirmed,1);
 const events=f.task.events.length;await f.engine.resolveSupplier(f.task.id,0,{manualConfirmed:true});assert.equal(f.task.events.length,events);
 await f.workflow.patchAutomation(f.task.id,{step:'mapping'});await assert.rejects(()=>f.engine.rejectSupplierCandidate(f.task.id,0),/已进入其他步骤/);
});
test('模型和图片证据变更使旧审核失效，不能从商品任务旧投影恢复旧结论',async t=>{
 const f=await fixture(t);await f.engine.rejectSupplierCandidate(f.task.id,0);const latest=structuredClone(f.bridge.snapshot().jobs[0]);latest.items[0].imageUrl='https://imgcdn.wsy.com/replaced.jpg';
 const service=new BuyerReviews({workflow:f.workflow,bridge:{snapshot:()=>({jobs:[latest]})}}),view=service.view(f.task);
 assert.equal(view.automation.rejectedSupplierCandidates.length,0);assert.equal(review.decision(view.automation.searchCandidates[0]),null);
 await assert.rejects(()=>service.saveFromJob(f.jobId,0,{verdict:'likely_same'},review.signature(f.items[0])),/已变化|已变更/);
});
test('历史排除仅在完整模型签名一致时导入，不能仅凭URL将旧状态套到新结果',async t=>{
 const f=await fixture(t);await f.workflow.patchAutomation(f.task.id,{rejectedSupplierCandidates:[{platform:'wsy',detailUrl:f.items[0].detailUrl}],supplierReviewVersion:0});
 await f.reviews.importLegacy(f.task.id);assert.equal(review.decision(f.bridge.snapshot().jobs[0].items[0]).verdict,'different');
 const g=await fixture(t);g.task.automation.supplierComparison.items[0].visualComparison.score=80;await g.workflow.patchAutomation(g.task.id,{rejectedSupplierCandidates:[{platform:'wsy',detailUrl:g.items[0].detailUrl}],supplierReviewVersion:0});
 await g.reviews.importLegacy(g.task.id);assert.equal(review.decision(g.bridge.snapshot().jobs[0].items[0]),null);assert.equal(g.task.automation.rejectedSupplierCandidates.length,0);
});

test('审核写入失败不改商品状态，商品投影失败可由唯一审核记录恢复',async t=>{
 const f=await fixture(t),before=structuredClone(f.task.automation),item=f.bridge.snapshot().jobs[0].items[0];
 await assert.rejects(()=>f.reviews.saveFromJob(f.jobId,0,{verdict:'different'}),/已变化/);
 await fs.mkdir(path.join(f.jobDir,'jobs.json.tmp'));
 await assert.rejects(()=>f.reviews.save(f.task.id,0,{verdict:'different',note:'存储中断'}));
 assert.equal(review.decision(f.bridge.snapshot().jobs[0].items[0]),null);assert.deepEqual(f.task.automation,before);
 await fs.rmdir(path.join(f.jobDir,'jobs.json.tmp'));
 const patch=f.workflow.patchAutomation;f.workflow.patchAutomation=async()=>{throw Error('商品存储中断');};
 await assert.rejects(()=>f.reviews.save(f.task.id,0,{verdict:'different',note:'已保存结论'}),/人工审核已保存/);
 assert.equal(review.decision(f.bridge.snapshot().jobs[0].items[0]).verdict,'different');
 assert.equal(f.reviews.view(f.task).automation.supplierReviewSummary.manualExcluded,1);
 f.workflow.patchAutomation=patch;await f.reviews.sync(f.task.id);
 assert.equal(f.task.automation.rejectedSupplierCandidates.length,1);
 await assert.rejects(()=>f.reviews.saveFromJob(f.jobId,0,{verdict:'likely_same'},'stale-signature'),/已变化/);
 assert.equal(review.signature(item),review.signature(f.bridge.snapshot().jobs[0].items[0]));
});

test('详情复核工艺冲突必须人工核实，低分不替代人工结论；进入ERP提交后禁止回退',async t=>{
 const f=await fixture(t),detail={...f.items[0].visualComparison,score:94,differences:['针织组织存在差异']};
 await f.workflow.patchAutomation(f.task.id,{step:'supplier_facts',supplier:f.items[0],supplierDetailReview:detail,supplierDetails:{images:['https://imgcdn.wsy.com/detail.jpg']}});
 await assert.rejects(()=>f.reviews.save(f.task.id,0,{verdict:'likely_same'}),/工艺差异/);
 assert.equal(review.decision(f.bridge.snapshot().jobs[0].items[0]),null);
 await f.reviews.save(f.task.id,0,{verdict:'likely_same',constructionChecked:true,note:'已核对织纹'});
 await f.engine.resolveSupplier(f.task.id,0,{manualConfirmed:true,constructionChecked:true,detailReviewToken:supplierDetailToken(f.task)});
 assert.equal(f.task.automation.step,'supplier_facts');assert.equal(f.task.automation.state,'queued');
 assert.ok(f.task.automation.supplierDetailReview.humanConfirmation);
 assert.equal(f.task.automation.supplierDetails.images.length,1);
 await f.workflow.patchAutomation(f.task.id,{step:'supplier_facts',state:'attention',supplierDetailReview:{...detail,score:84}});
 await f.reviews.save(f.task.id,0,{verdict:'likely_same',constructionChecked:true});
 await f.workflow.patchAutomation(f.task.id,{step:'supplier_compare',productAttempt:{id:'pending'}});
 await assert.rejects(()=>f.reviews.save(f.task.id,0,null),/已进入其他步骤/);
});

test('低于92分只在本次人工明确选择后采集，原分数保留且更换图片使授权失效',async t=>{
 const f=await fixture(t);assert.equal(review.canCollectSupplierDetails(f.items[2]),false);
 await f.engine.resolveSupplier(f.task.id,2,{manualConfirmed:true});const task=f.task;
 assert.equal(task.automation.step,'supplier_details');assert.equal(task.automation.supplier.visualComparison.score,84);
 assert.equal(review.decision(task.automation.supplier).verdict,'likely_same');assert.equal(review.canCollectSelectedSupplier(task),true);
 assert.equal(review.canCollectSelectedSupplier({...task,automation:{...task.automation,supplierSelection:{...task.automation.supplierSelection,detailUrl:f.items[0].detailUrl}}}),false);
 assert.equal(review.canCollectSelectedSupplier(task,{...task.automation.supplier,imageUrl:'https://imgcdn.wsy.com/new.jpg'}),false);
 const restored=new BuyerWorkflow({dataDir:f.dir});await restored.load();const restoredTask=restored.task(task.id);assert.equal(review.canCollectSelectedSupplier(restoredTask),true);
 let calls=0;const engine=new BuyerEngine({workflow:restored,providers:{supplierDetails:async()=>{calls++;return{waiting:true};}}});t.after(()=>engine.close());await engine.step(restoredTask);assert.equal(calls,1);
});

test('供应商指针丢失或误指向淘宝时按原候选图片恢复，回退保留该批次而不发起新比对',async t=>{
 const f=await fixture(t),taobaoId=crypto.randomUUID();
 const original=f.bridge.snapshot.bind(f.bridge);f.bridge.snapshot=()=>{const data=original();return{...data,jobs:[...data.jobs,{id:taobaoId,buyerTaskId:f.task.id,status:'complete',items:[{...f.items[0],platform:'taobao'}]}]};};
 await f.workflow.patchAutomation(f.task.id,{comparisonJobId:taobaoId,checkpoints:{supplierComparison:{jobId:taobaoId},marketplaceComparison:{jobId:taobaoId}}});
 assert.equal(f.reviews.context(f.task).job.id,f.jobId);assert.equal(f.reviews.fromJob(taobaoId),null);await f.reviews.sync(f.task.id);
 assert.equal(f.task.automation.checkpoints.supplierComparison.jobId,f.jobId);assert.equal(f.task.automation.comparisonJobId,f.jobId);
 const other=structuredClone(f.task);other.automation.checkpoints={};delete other.automation.comparisonJobId;other.automation.searchCandidates=other.automation.searchCandidates.map(row=>({...row,imageUrl:'https://imgcdn.wsy.com/other.jpg'}));assert.equal(f.reviews.context(other),null);
});
