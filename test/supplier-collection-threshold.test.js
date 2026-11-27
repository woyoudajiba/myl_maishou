const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const review=require('../review'),{createDesktopBridge}=require('../desktop/bridge-server'),{queueBuyerCandidateGallery,candidateGallery}=require('../desktop/buyer-preview'),{BuyerWorkflow}=require('../desktop/buyer-workflow'),{BuyerEngine}=require('../desktop/buyer-engine');
const item=score=>({id:'supplier',platform:'wsy',title:'供应商',imageUrl:'https://imgcdn.wsy.com/item.jpg',detailUrl:'https://www.wsy.com/item.htm?id=12345',imageSimilaritySource:'qwen_multimodal_v1',visualComparison:{verdict:'similar',score,matches:['领型'],differences:[],uncertainties:[]}});

test('92分包含边界，人工加分和历史最终分均不能代替模型分数',()=>{
 for(const score of [84,91,91.999,null,undefined,NaN,'99',101])assert.equal(review.canCollectSupplierDetails({...item(score),humanReview:{score:100},finalScore:100}),false);
 for(const score of [92,93,100])assert.equal(review.canCollectSupplierDetails(item(score)),true);
 const values=[item(84),item(93),item(null),item(92),item(93)],before=[...values];const sorted=[...values].sort(review.compareSupplierScores);
 assert.deepEqual(sorted.map(row=>row.visualComparison.score),[93,93,92,84,null]);assert.equal(sorted[0],values[1]);assert.deepEqual(values,before);
});

test('低分图集调用不能排队，旧缓存仍可查看，实时模型分数优先于历史比较结果',async()=>{
 const candidate=item(84),task={id:crypto.randomUUID(),automation:{searchCandidates:[candidate],checkpoints:{supplierComparison:{jobId:'live',result:{items:[candidate]}}}}},commands=[];
 const workflow={task:()=>task,patchAutomation:async(_,patch)=>{Object.assign(task.automation,patch);}},bridge={snapshot:()=>({jobs:[],browserCommands:commands}),enqueueBuyerBrowser:async command=>{commands.push(command);return{id:'command'};}};
 await assert.rejects(()=>queueBuyerCandidateGallery({workflow,bridge,task,index:0}),/须达到92分/);assert.equal(commands.length,0);assert.equal(Object.keys(task.automation.checkpoints).length,1);
 assert.equal(candidateGallery(task,0,candidate,bridge).state,'blocked');
 bridge.snapshot=()=>({jobs:[{id:'live',buyerTaskId:task.id,items:[item(92)]}],browserCommands:commands});
 assert.equal((await queueBuyerCandidateGallery({workflow,bridge,task,index:0})).state,'waiting');assert.equal(commands.length,1);
  const slot=commands[0].slot;task.automation.checkpoints[slot]={result:{images:['https://imgcdn.wsy.com/cached.jpg']}};
  bridge.snapshot=()=>({jobs:[{id:'live',buyerTaskId:task.id,items:[item(84)]}],browserCommands:commands});
  assert.deepEqual(await queueBuyerCandidateGallery({workflow,bridge,task,index:0}),{state:'ready',total:1});assert.equal(commands.length,1);
});

test('已排除高分候选也不会重新提交图集；不触发浏览器入口',async()=>{
 const candidate=item(96),task={id:crypto.randomUUID(),automation:{searchCandidates:[candidate],checkpoints:{},rejectedSupplierCandidates:[{platform:candidate.platform,detailUrl:candidate.detailUrl}]}};let calls=0;
 await assert.rejects(()=>queueBuyerCandidateGallery({task,index:0,workflow:{patchAutomation:async()=>{throw Error('不能写入');}},bridge:{snapshot:()=>({jobs:[],browserCommands:[]}),enqueueBuyerBrowser:async()=>{calls++;}}}),/已排除/);
 assert.equal(calls,0);
});

test('旧版本已排队低分详情在浏览器领取前取消，人工确认或评分不能绕过门槛',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pc-threshold-queue-')),id=crypto.randomUUID(),commandId=crypto.randomUUID(),candidate=review.apply(item(84),{verdict:'likely_same',score:99,note:'历史人工确认'});let bridge;
 t.after(async()=>{await bridge?.close();await fs.rm(dir,{recursive:true,force:true});});
 await fs.writeFile(path.join(dir,'jobs.json'),JSON.stringify([{id,createdAt:new Date().toISOString(),status:'complete',total:1,query:'',items:[candidate]}]));
 await fs.writeFile(path.join(dir,'browser-commands.json'),JSON.stringify([{id:commandId,kind:'product-details',jobId:id,itemIndex:0,status:'queued',createdAt:new Date().toISOString(),attempts:0,platform:'wsy',detailUrl:candidate.detailUrl}]));
 bridge=createDesktopBridge({dataDir:dir,port:0,canProcess:()=>false,processJob:async()=>{}});const local=await bridge.start();
 await assert.rejects(()=>bridge.enqueueDetails(id,0),/须达到92分/);
 const response=await fetch('http://127.0.0.1:'+local.port+'/v1/browser-commands/next',{headers:{'X-Desktop-Token':local.token}}),body=await response.json();
 assert.equal(body.command,null);assert.equal(bridge.snapshot().browserCommands[0].status,'failed');assert.match(bridge.snapshot().browserCommands[0].error,/须达到92分/);
});

test('恢复到旧低分supplier_details检查点时，供应商provider不会被调用',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pc-threshold-resume-')),workflow=new BuyerWorkflow({dataDir:dir});await workflow.load();let calls=0;const task=workflow.task((await workflow.create({sourceType:'taobao',sourceUrl:'https://item.taobao.com/item.htm?id=12345678'})).id);
 const engine=new BuyerEngine({workflow,providers:{supplierDetails:async()=>{calls++;return{};}},signal:new AbortController().signal});t.after(async()=>{await engine.close();await fs.rm(dir,{recursive:true,force:true});});
 await workflow.patchAutomation(task.id,{state:'queued',step:'supplier_details',enabled:true,supplier:item(84)});
 await engine.step(task);assert.equal(calls,0);assert.equal(task.automation.state,'attention');assert.match(task.automation.error,/92分/);
});
