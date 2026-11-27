const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {BuyerWorkflow}=require('../desktop/buyer-workflow'),{BuyerEngine}=require('../desktop/buyer-engine'),{BuyerReviews}=require('../desktop/buyer-review'),{createBuyerProviders}=require('../desktop/buyer-providers'),{createDesktopBridge}=require('../desktop/bridge-server'),{compareCandidates}=require('../desktop/comparison'),review=require('../review'),search=require('../desktop/supplier-search');
const raw=(platform,id)=>({id,platform,title:'候选'+id,detailUrl:({wsy:'https://www.wsy.com/item.htm?id=',zwd:'https://www.17zwd.com/item/',qcc:'https://www.17qcc.com/item/'}[platform]||'https://www.e3hui.cn/item/')+id,imageUrl:'https://pics.17qcc.com/'+id+'.jpg',price:45});
const compared=(platform,id)=>({...raw(platform,id),imageSimilaritySource:'qwen_multimodal_v1',imageSimilarityEngine:'fixture',imageSimilarityStatus:'compared',imageSimilarity:.94,visualComparison:{id,verdict:'similar',score:94,matches:['领口相近'],differences:[],uncertainties:[]}});
const wait=async predicate=>{for(let i=0;i<300;i++){if(predicate())return;await new Promise(r=>setTimeout(r,5));}assert.fail('补搜任务未按预期完成');};
async function fixture(t,{failModel=false}={}){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pc-selective-search-')),workflow=new BuyerWorkflow({dataDir:dir});await workflow.load();const task=workflow.task((await workflow.create({sourceType:'taobao',sourceUrl:'https://item.taobao.com/item.htm?id=12345678'},Buffer.alloc(128,7))).id),jobId=crypto.randomUUID();
 const items=[review.apply(compared('wsy','10001'),{verdict:'different',note:'口袋不同'}),review.apply(compared('zwd','20001'),{verdict:'uncertain',note:'袖口遮挡'}),compared('qcc','30001'),{...raw('wsy','10002'),imageSimilarityStatus:'not_started',imageSimilarityError:'旧候选等待模型'}];
 const records=search.platforms.map(key=>({key,phase:key==='qcc'?'partial':'complete',total:key==='e3hui'?0:25,receivedCount:key==='e3hui'?0:1,acceptedCount:items.filter(row=>row.platform===key).length,message:key==='qcc'?'请求超时':'成功'}));
 await fs.mkdir(path.join(dir,'jobs','queries'),{recursive:true});await fs.writeFile(path.join(dir,'jobs','queries',jobId+'.txt'),'data:image/jpeg;base64,YQ==');await fs.writeFile(path.join(dir,'jobs','jobs.json'),JSON.stringify([{id:jobId,buyerTaskId:task.id,queryId:crypto.randomUUID(),queryName:'供应商同款',status:'partial',total:items.length,items,autoRetryCount:3}]));
 await workflow.patchAutomation(task.id,{state:'attention',step:'supplier_compare',enabled:true,searchCandidates:items,platformResults:records,supplierCandidates:[],checkpoints:{search:{commandId:'old-search',result:{items,records}},supplierComparison:{jobId,result:{status:'partial',items}}}});
 let providers,bridge;const calls=[];
 const bridgeOptions={dataDir:path.join(dir,'jobs'),port:0,canProcess:()=>true,onBuyerBrowserResult:(...args)=>providers.onBrowserResult(...args),processJob:async(job,update)=>compareCandidates(job,update,{config:{model:'fixture',concurrency:1},signal:new AbortController().signal,allowed:()=>true,downloadImage:async()=>({buffer:Buffer.from('image'),dataUrl:'data:image/jpeg;base64,YQ==',evidence:{width:800,height:800}}),saveImage:(index,bytes)=>bridge.storeCandidateImage(job.id,index,bytes),invoke:async(_,batch)=>{calls.push(batch.candidates.map(row=>row.id));if(failModel)throw Error('HTTP 502');return{model:'fixture',judgments:batch.candidates.map(row=>({id:row.id,verdict:'similar',score:94,matches:[],differences:[],uncertainties:[]}))};}})};
 bridge=createDesktopBridge(bridgeOptions);const local=await bridge.start();providers=createBuyerProviders({workflow,bridge,settings:{},model:()=>({model:'fixture'}),signal:new AbortController().signal});const reviews=new BuyerReviews({workflow,bridge}),engine=new BuyerEngine({workflow,providers,reviews});engine.continueTask=()=>workflow.setAutoPaused(false);
 t.after(async()=>{await engine.close();await bridge.close();await fs.rm(dir,{recursive:true,force:true});});
 const ack=async(command,result,status='accepted')=>fetch(`http://127.0.0.1:${local.port}/v1/browser-commands/${command.id}/ack`,{method:'POST',headers:{'X-Desktop-Token':local.token,'Content-Type':'application/json'},body:JSON.stringify({status,...(status==='accepted'?{result}:{error:'platform_timeout'})})});
 const queue=async()=>{await engine.retrySupplierSearch(task.id,['qcc']);await engine.step(task);return bridge.snapshot().browserCommands.filter(row=>row.kind==='buyer-supplier-search').at(-1);};
 return{dir,workflow,task,jobId,items,records,bridge,bridgeOptions,providers,engine,reviews,calls,ack,queue};
}
test('只补青创网，原候选、索引、人工结论与其他平台成功统计保留，仅新增候选送模',async t=>{
 const f=await fixture(t),command=await f.queue();assert.deepEqual(command.platforms,['qcc']);assert.equal(f.task.automation.searchCandidates.length,4);assert.equal(f.task.automation.checkpoints.supplierComparison.jobId,f.jobId);
 const result={items:[raw('qcc','30001'),raw('qcc','30002'),raw('qcc','30002'),raw('wsy','ignored')],records:[{key:'qcc',phase:'complete',total:80,items:[{},{}]},{key:'wsy',phase:'failed',total:0}]};
 assert.equal((await f.ack(command,result)).status,200);await f.engine.step(f.task);
 assert.equal(f.task.automation.searchCandidates.length,5);for(let i=0;i<4;i++){assert.equal(review.signature(f.task.automation.searchCandidates[i]),review.signature(f.items[i]));assert.deepEqual(f.task.automation.searchCandidates[i].humanReview,f.items[i].humanReview);}
 assert.deepEqual(f.task.automation.platformResults.find(row=>row.key==='wsy'),f.records[0]);assert.equal(f.task.automation.platformResults.find(row=>row.key==='e3hui').phase,'complete');
 await f.engine.step(f.task);await wait(()=>f.calls.length===1&&f.bridge.snapshot().jobs[0].status==='partial');
 const job=f.bridge.snapshot().jobs[0];assert.equal(job.id,f.jobId);assert.equal(f.bridge.snapshot().jobs.length,1);assert.deepEqual(f.calls,[['candidate_5']]);assert.deepEqual(review.decision(job.items[0]),review.decision(f.items[0]));assert.deepEqual(review.decision(job.items[1]),review.decision(f.items[1]));assert.equal(job.items[3].imageSimilarityStatus,'not_started');assert.equal(f.reviews.view(f.task).automation.rejectedSupplierCandidates.length,1);
 await f.providers.compareSuppliers(f.task);assert.equal(f.calls.length,1,'重复读取回执不会重新调用模型');
 const persisted=JSON.parse(await fs.readFile(path.join(f.dir,'jobs','jobs.json'),'utf8'));assert.equal(persisted[0].items.length,5);assert.equal(review.decision(persisted[0].items[0]).verdict,'different');
});
test('空选、非法平台与已完成零结果平台均不能重搜；重复点击不生成重复请求',async t=>{
 const f=await fixture(t);
 for(const platforms of [[],['bad'],['wsy'],['e3hui'],undefined])await assert.rejects(()=>f.engine.retrySupplierSearch(f.task.id,platforms));
 const results=await Promise.allSettled([f.engine.retrySupplierSearch(f.task.id,['qcc']),f.engine.retrySupplierSearch(f.task.id,['qcc'])]);assert.equal(results.filter(row=>row.status==='fulfilled').length,1);await f.engine.step(f.task);assert.equal(f.bridge.snapshot().browserCommands.length,1);
 assert.equal(f.task.events.filter(event=>event.message.startsWith('只补搜所选平台')).length,1);
});
test('再次补搜失败保留全部旧候选，旧回执和越界平台回执不能覆盖新请求',async t=>{
 const f=await fixture(t),first=await f.queue();assert.equal((await f.ack(first,null,'failed')).status,200);await assert.rejects(()=>f.engine.step(f.task));await f.engine.attention(f.task,'平台失败','重试');
 const second=await f.queue();assert.notEqual(first.id,second.id);assert.deepEqual(second.platforms,['qcc']);assert.equal((await f.ack(first,{items:[],records:[]})).status,409);
 await assert.rejects(()=>f.providers.onBrowserResult({...second,platforms:['wsy']},{items:[],records:[]},''),/范围/);
 assert.equal((await f.ack(second,{items:[],records:[{key:'qcc',phase:'failed',total:null,message:'仍在超时'}]})).status,200);await f.engine.step(f.task);
 assert.equal(f.task.automation.searchCandidates.length,4);assert.equal(f.task.automation.platformResults.find(row=>row.key==='qcc').acceptedCount,1);assert.equal(f.calls.length,0);
});
test('新增候选模型失败时只对新增项自动重试，原未识别项保持不动',async t=>{
 const f=await fixture(t,{failModel:true}),command=await f.queue();assert.equal((await f.ack(command,{items:[raw('qcc','30002')],records:[{key:'qcc',phase:'complete'}]})).status,200);await f.engine.step(f.task);await f.engine.step(f.task);
 await wait(()=>f.calls.length===4&&f.bridge.snapshot().jobs[0].status==='partial');assert.ok(f.calls.every(ids=>ids.length===1&&ids[0]==='candidate_5'));assert.equal(f.bridge.snapshot().jobs[0].items[3].imageSimilarityStatus,'not_started');assert.equal(f.bridge.snapshot().jobs[0].autoRetryCount,3);
});
test('追加保存失败会回滚同一比对批次，不丢审核、不提交模型',async t=>{
 const f=await fixture(t),before=f.bridge.snapshot().jobs[0];await fs.mkdir(path.join(f.dir,'jobs','jobs.json.tmp'));
 await assert.rejects(()=>f.bridge.appendBuyerComparison(f.jobId,{buyerTaskId:f.task.id,items:[...f.items,raw('qcc','30002')],platformSearches:[],searchIssues:[]}));assert.deepEqual(f.bridge.snapshot().jobs[0],before);assert.equal(f.calls.length,0);await fs.rmdir(path.join(f.dir,'jobs','jobs.json.tmp'));await f.bridge.setReviewMode(f.jobId,'manual');
});

test('旧任务只有搜索回执时复用已成功平台和候选，不清空检查点中的结果',async t=>{
 const f=await fixture(t);await f.workflow.patchAutomation(f.task.id,{platformResults:[],searchCandidates:[]});assert.deepEqual(search.incompletePlatforms(f.task),['qcc']);
 await f.engine.retrySupplierSearch(f.task.id,['qcc']);assert.equal(f.task.automation.searchCandidates.length,4);assert.equal(f.task.automation.platformResults[0].phase,'complete');assert.equal(f.task.automation.checkpoints.supplierComparison.jobId,f.jobId);
 await f.engine.step(f.task);assert.deepEqual(f.bridge.snapshot().browserCommands[0].platforms,['qcc']);
});
