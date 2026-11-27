const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {BuyerEngine}=require('../desktop/buyer-engine'),drafts=require('../desktop/form-drafts'),exceptions=require('../desktop/mapping-exceptions');
function memory(tasks){const state={tasks,automationPaused:true};return{state,task:id=>tasks.find(t=>t.id===id),patchAutomation:async(id,patch)=>{const t=tasks.find(t=>t.id===id);t.automation={...t.automation,...patch};},patchTask:async(id,patch)=>Object.assign(tasks.find(t=>t.id===id),patch),setAutoPaused:async paused=>{state.automationPaused=paused;}};}
test('仅继续指定商品贯穿后续步骤，其他商品保持暂停；再次暂停终止单件许可，继续全部才恢复全部',async()=>{
 const tasks=['one','two'].map(id=>({id,automation:{enabled:true,state:'attention',step:'source'}})),workflow=memory(tasks),calls=[];
 tasks[1].automation.state='queued';const engine=new BuyerEngine({workflow,providers:{source:async task=>{calls.push(task.id);return{waiting:true,reason:'等待本商品浏览器'};}}});
 await engine.retry('one');for(let i=0;i<40&&engine.busy.size;i++)await new Promise(r=>setTimeout(r,5));assert.deepEqual(calls,['one']);assert.equal(workflow.state.automationPaused,true);assert.deepEqual(engine.snapshot().singleTaskIds,['one']);
 await engine.pause();engine.kick();assert.equal(calls.length,1);assert.equal(engine.singleTasks.size,0);await engine.resume();for(let i=0;i<40&&engine.busy.size;i++)await new Promise(r=>setTimeout(r,5));assert.equal(workflow.state.automationPaused,false);assert.ok(calls.includes('two'));await engine.close();
});
test('供应商重读取得结果前原资料保留；补图保留字段、裁切、人工值，失败也不清原资料',async()=>{
 const selected={platform:'wsy',detailUrl:'https://www.wsy.com/item.htm?id=12345',imageUrl:'https://imgcdn.wsy.com/main.jpg',imageSimilaritySource:'qwen_multimodal_v1',visualComparison:{verdict:'likely_same',score:98,differences:[],uncertainties:[]}};
 const task={id:'refresh',articleNo:'A1',automation:{step:'mapping',state:'attention',enabled:true,supplier:selected,supplierDetails:{url:selected.detailUrl,sku:'A1',price:39,images:['size.jpg'],colorOptions:[{name:'黑色',image:'black.jpg'}]},facts:{articleNo:'A1',cost:38,colors:['黑色'],sizePic:'local-size-crop:crop',sizePicCropId:'crop'},sizeCrop:{id:'crop',sourceIndex:0,sourceUrl:'size.jpg'},collection:{colors:[{name:'黑色',image:'market.jpg'}]}}};
 task.automation.manualMappingCorrections={signature:exceptions.signature(task),attributes:{弹力:'微弹'},colorPairs:[],fields:{}};
 task.automation.formDrafts={supply:{kind:'supply',binding:drafts.binding(task,'supply'),data:{cost:'37',sizeImageIndex:'0'},at:new Date().toISOString()}};
 const workflow=memory([task]),engine=new BuyerEngine({workflow,providers:{recover:async()=>({checkpoints:{}}),supplierDetails:async()=>({url:selected.detailUrl,sku:'NEW',price:49,images:['new.jpg','size.jpg'],colorOptions:[{name:'黑色',image:'newblack.jpg'}]})}});engine.kick=()=>{};
 await engine.recollectSupplier(task.id,{mode:'images'});assert.equal(task.automation.facts.cost,38);assert.equal(task.automation.sizeCrop.id,'crop');assert.equal(task.automation.supplierDetails.price,39);assert.equal(workflow.state.automationPaused,true);
 await engine.step(task);assert.equal(task.automation.step,'mapping');assert.equal(task.automation.supplierDetails.sku,'A1');assert.deepEqual(task.automation.supplierDetails.images,['size.jpg','new.jpg']);assert.equal(task.automation.sizeCrop.sourceIndex,0);assert.equal(task.automation.facts.cost,38);assert.equal(exceptions.currentCorrection(task).attributes.弹力,'微弹');assert.equal(drafts.read(task,'supply').data.cost,'37');
 await engine.recollectSupplier(task.id,{mode:'all'});engine.providers.supplierDetails=async()=>{throw Error('读取失败');};await assert.rejects(()=>engine.step(task),/读取失败/);assert.equal(task.automation.facts.cost,38);assert.equal(task.automation.supplierDetails.images.length,2);assert.equal(task.automation.sizeCrop.id,'crop');await engine.close();
});
test('互拓提交要求完整资料，未提交的表单草稿可在重启后恢复',async t=>{
 const {BuyerWorkflow}=require('../desktop/buyer-workflow'),dir=await fs.mkdtemp(path.join(os.tmpdir(),'form-draft-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const workflow=new BuyerWorkflow({dataDir:dir});await workflow.load();const task=workflow.task((await workflow.create({sourceType:'taobao',sourceUrl:'https://item.taobao.com/item.htm?id=12345678'})).id);await workflow.patchAutomation(task.id,{step:'mapping',state:'attention',facts:{colors:['黑色']},supplier:{detailUrl:'https://www.wsy.com/item.htm?id=1'},supplierDetails:{colorOptions:[{name:'黑色',image:'a.jpg'}]},collection:{colors:[{name:'黑色',image:'b.jpg'}]}});
 const form={signature:exceptions.signature(task),values:{},dynamic:[{name:'弹力',required:true,type:'select',options:[{value:'微弹'}]}],basic:[{name:'industry',label:'所属大类',required:true,type:'select',options:[{value:'男装'}]}],colors:{suppliers:[{id:'s',image:'a.jpg'}],marketplace:[{id:'m',image:'b.jpg'}]}};
 const input={signature:form.signature,attributes:{弹力:''},fields:{}};assert.throws(()=>exceptions.validateInput(task,form,input,'tester',{requireComplete:true}),/弹力.*所属大类.*颜色/);
 assert.throws(()=>exceptions.validateInput(task,form,{...input,colorPairs:[]},'tester'),/确认颜色对应/);
 const value=drafts.prepare(task,{kind:'mapping',binding:drafts.binding(task,'mapping'),data:{attributes:{弹力:''},fields:{},edits:[]}});await workflow.patchAutomation(task.id,{formDrafts:{mapping:value}});const second=new BuyerWorkflow({dataDir:dir});await second.load();assert.equal(drafts.read(second.task(task.id),'mapping').data.attributes.弹力,'');assert.equal(second.task(task.id).automation.state,'attention');
 second.task(task.id).automation.facts.colors=['白色'];assert.equal(drafts.read(second.task(task.id),'mapping'),null);assert.throws(()=>drafts.prepare(second.task(task.id),{kind:'mapping',binding:value.binding,data:{}}),/已变化/);
});
test('只有互拓明确拒绝的提交回到补填表单，未知回执保留原提交',async()=>{
 const tasks=['rejected','legacy','unknown'].map(id=>({id,automation:{
  step:'submit',state:id==='legacy'?'attention':'queued',enabled:true,productAttempt:{key:id},mapped:{mapping:{style:'休闲'}}
 }}));
 const rejected={state:'rejected',code:400},unknown={state:'unknown'};
 tasks[1].automation.productSubmission=rejected;
 const workflow=memory(tasks),calls=[];
 const engine=new BuyerEngine({workflow,providers:{submitProduct:async task=>{calls.push(task.id);return task.id==='unknown'?unknown:rejected;}}});
 try{
  await engine.step(tasks[0]);
  await engine.retry('legacy');
  for(const task of tasks.slice(0,2)){
   const a=task.automation;
   assert.equal(a.step,'mapping');
   assert.equal(a.state,'attention');
   assert.equal(a.error,'');
   assert.equal(a.productAttempt,null);
   assert.equal(a.productSubmissionHistory[0].attempt.key,task.id);
   assert.equal(a.mapped.mapping.style,'休闲');
   assert.equal(engine.assertSupplierMappingEditable(task.id,{fieldsOnly:true}),task);
   assert.throws(()=>engine.assertSupplierMappingEditable(task.id),/原互拓提交记录/);
  }
  await engine.step(tasks[2]);
  assert.equal(tasks[2].automation.step,'verify');
  assert.equal(tasks[2].automation.productAttempt.key,'unknown');
  assert.equal(tasks[2].automation.productSubmission.state,'unknown');
  await workflow.patchAutomation('unknown',{step:'mapping',state:'attention'});
  assert.throws(()=>engine.assertSupplierMappingEditable('unknown',{fieldsOnly:true}),/原互拓提交记录/);
  assert.deepEqual(calls,['rejected','unknown']);
 }finally{await engine.close();}
});
test('未完成商品关联比对记录在界面及删除接口均受保护，完成后才可删除',async t=>{
 const {createDesktopBridge}=require('../desktop/bridge-server'),dir=await fs.mkdtemp(path.join(os.tmpdir(),'linked-history-')),id=crypto.randomUUID(),taskId=crypto.randomUUID();let completed=false;
 await fs.writeFile(path.join(dir,'jobs.json'),JSON.stringify([{id,buyerTaskId:taskId,status:'complete',items:[],total:0}]));const bridge=createDesktopBridge({dataDir:dir,port:0,processJob:async()=>{},getJobDeletionReason:job=>job.buyerTaskId&&!completed?'关联商品未完成，不能删除':''});await bridge.start();t.after(async()=>{await bridge.close();await fs.rm(dir,{recursive:true,force:true});});assert.match(bridge.snapshot().jobs[0].deletionBlockedReason,/未完成/);await assert.rejects(()=>bridge.deleteJobs([id]),/未完成/);assert.equal(bridge.snapshot().jobs.length,1);completed=true;assert.equal(bridge.snapshot().jobs[0].deletionBlockedReason,'');assert.equal((await bridge.deleteJobs([id])).deleted,1);
});
