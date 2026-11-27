const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const protocol=require('../vision-protocol'),review=require('../review');
const {BuyerEngine,supplierDetailToken,pendingSupplierDetailReview}=require('../desktop/buyer-engine'),{BuyerWorkflow}=require('../desktop/buyer-workflow');
const {buyerTaskComparisonPreview,fullComparisonImage,gallerySlot}=require('../desktop/buyer-preview');
const difference='候选可见针织纹理以纵向罗纹为主，原图更接近细密方格纹';
const candidate={platform:'wsy',id:'26536882',detailUrl:'https://www.wsy.com/item.htm?id=26536882',imageUrl:'https://imgcdn.wsy.com/main.jpg',imageSimilaritySource:protocol.algorithm,visualComparison:{id:'candidate_1',verdict:'similar',score:82,matches:['翻领相近','半拉链相近'],differences:[difference],uncertainties:[]}};

test('D2603纹理冲突不能由领口与拉链吻合覆盖，确认必须记录工艺复核',()=>{
 assert.deepEqual(review.constructionDifferences(candidate),[difference]);
 assert.throws(()=>review.apply(candidate,{verdict:'likely_same',note:'只看主图'}),/工艺差异/);
 const accepted=review.apply(candidate,{verdict:'likely_same',note:'逐图核实',constructionChecked:true});assert.equal(review.decision(accepted).constructionChecked,true);
 assert.equal(review.apply(candidate,{verdict:'different',note:'织纹不同'}).humanReview.verdict,'different');
 const result=protocol.parseResults(JSON.stringify({results:[{...candidate.visualComparison,verdict:'likely_same'}]}),[{id:'candidate_1'}])[0];assert.equal(result.verdict,'similar');
 const prompt=protocol.requestBody({model:'fixture'},{query:'data:image/png;base64,YQ==',candidates:[{id:'candidate_1',dataUrl:'data:image/png;base64,YQ=='}]}).messages[0].content;assert.match(prompt,/纵向罗纹/);assert.match(prompt,/领型和拉链相同不能抵消明确织纹冲突/);
});
test('有工艺差异时预填供货资料，核对当前详情图片后才继续原任务',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'knit-gate-')),workflow=new BuyerWorkflow({dataDir:dir});await workflow.load();t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const created=await workflow.create({sourceType:'taobao',sourceUrl:'https://item.taobao.com/item.htm?id=12345678'}),task=workflow.task(created.id);
 await workflow.patchAutomation(task.id,{step:'supplier_facts',state:'attention',enabled:true,supplier:candidate,supplierDetails:{images:['a','b']},
   supplierDetailReview:{revision:'supplier-structure-v1',verdict:'different',differences:[difference]}});
 let facts=0,details=0,marketplace=0;const engine=new BuyerEngine({workflow,signal:new AbortController().signal,providers:{
   reviewSupplierDetails:async()=>{details++;return{verdict:'different',score:65,matches:['领型相似'],differences:[difference],uncertainties:[],imageCount:5};},
   facts:async()=>{facts++;return {articleNo:'D807',warehouse:'CS',missing:[]};},
   marketplace:async()=>{marketplace++;}}});
 engine.kick=()=>{};t.after(()=>engine.close());
 await workflow.setAutoPaused(true);
 await engine.retry(task.id);
 await engine.step(task);
 assert.equal(task.automation.state,'attention');
 assert.equal(task.automation.step,'supplier_facts');
 assert.deepEqual(task.automation.supplierDetailReview.differences,[difference]);
 assert.equal(task.automation.facts.warehouse,'CS');
 assert.deepEqual([facts,details,marketplace],[1,1,0]);
 await workflow.patchAutomation(task.id,{facts:{...task.automation.facts,cost:38,evidence:{manual:{fields:['cost']}}}});
 await engine.retry(task.id);
 await engine.step(task);
 assert.equal(task.automation.facts.cost,38);
 assert.deepEqual([facts,details,marketplace],[1,2,0]);
 const stale=supplierDetailToken(task);
 await workflow.patchAutomation(task.id,{supplierDetails:{images:['a','b','c']}});
 await assert.rejects(()=>engine.confirmSupplierDetails(task.id,{token:stale,confirmed:true,constructionChecked:true}),/已变化/);
 const token=supplierDetailToken(task);
 await assert.rejects(()=>engine.confirmSupplierDetails(task.id,{token,confirmed:true}),/核实列出的差异/);
 await engine.confirmSupplierDetails(task.id,{token,confirmed:true,constructionChecked:true},'测试买手');
 assert.equal(workflow.state.automationPaused,true);
 assert.equal(engine.singleTasks.has(task.id),true);
 assert.equal(task.automation.supplierDetailReview.humanConfirmation.confirmedBy,'测试买手');
 assert.equal(pendingSupplierDetailReview(task),false);
 await engine.step(task);
 assert.equal(task.automation.step,'marketplace');
 assert.deepEqual([facts,details,marketplace],[1,2,0]);
});
test('旧人工确认没有工艺复核记录时不能直接重新确认有织纹冲突的供应商',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'knit-manual-')),workflow=new BuyerWorkflow({dataDir:dir});await workflow.load();t.after(()=>fs.rm(dir,{recursive:true,force:true}));const created=await workflow.create({sourceType:'taobao',sourceUrl:'https://item.taobao.com/item.htm?id=12345678'}),task=workflow.task(created.id);
 await workflow.patchAutomation(task.id,{step:'supplier_compare',state:'attention',searchCandidates:[candidate],supplierComparison:{items:[candidate]}});const engine=new BuyerEngine({workflow,providers:{},signal:new AbortController().signal});engine.continueTask=async()=>{};t.after(()=>engine.close());
 await assert.rejects(()=>engine.resolveSupplier(task.id,0,{manualConfirmed:true}),/工艺差异/);assert.equal(task.automation.step,'supplier_compare');
 await engine.resolveSupplier(task.id,0,{manualConfirmed:true,constructionChecked:true});assert.equal(task.automation.step,'supplier_details');assert.equal(task.automation.supplierSelection.constructionChecked,true);assert.equal(task.automation.supplier.visualComparison.score,candidate.visualComparison.score);
});
test('高清详情图按原索引读取，失败缩略图不导致放错另一张图片',async()=>{
 const task={id:'fixture',automation:{source:{primaryImageUrl:'https://imgcdn.wsy.com/source.jpg',images:['https://imgcdn.wsy.com/source.jpg','https://imgcdn.wsy.com/source2.jpg']},searchCandidates:[candidate],checkpoints:{[gallerySlot(0,candidate.detailUrl)]:{result:{images:['https://imgcdn.wsy.com/fail.jpg','https://imgcdn.wsy.com/knit.jpg']}}}}};
 const args={workflow:{image:async()=>Buffer.alloc(100)},bridge:{snapshot:()=>({jobs:[],browserCommands:[]})},task,indexes:[0],downloadCandidate:async()=>({dataUrl:'data:image/jpeg;base64,YQ==',evidence:{width:1440,height:1440}}),downloadImagePreview:async url=>{if(url.endsWith('/fail.jpg'))throw Error('network');return{dataUrl:'data:image/jpeg;base64,YQ==',width:420,height:420};}};
 const result=await buyerTaskComparisonPreview(args);assert.equal(result.candidates[0].galleryImages[0].imageIndex,1);
 let downloaded='';await fullComparisonImage({...args,index:0,side:'candidate',imageIndex:1,downloadCandidate:async url=>{downloaded=url;return{dataUrl:'data:image/jpeg;base64,YQ=='};}});assert.equal(downloaded,'https://imgcdn.wsy.com/knit.jpg');
 await assert.rejects(()=>fullComparisonImage({...args,index:0,side:'invalid',imageIndex:0}),/索引/);
});
