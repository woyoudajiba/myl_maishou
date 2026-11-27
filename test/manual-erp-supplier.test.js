const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {BuyerWorkflow}=require('../desktop/buyer-workflow'),{BuyerEngine}=require('../desktop/buyer-engine'),{supplierMappingSignature,supplierRows}=require('../desktop/buyer-mapping');
async function fixture(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'manual-erp-supplier-')),workflow=new BuyerWorkflow({dataDir:dir});await workflow.load();const task=workflow.task((await workflow.create({sourceType:'taobao',sourceUrl:'https://item.taobao.com/item.htm?id=12345678'})).id),row=supplierRows([{supplierName:'人工供货档口',supplierAb:'RG',storeHouse:'CS'}])[0];
 await workflow.patchAutomation(task.id,{enabled:true,state:'attention',step:'mapping',facts:{supplierName:'页面档口',articleNo:'SKU1'},supplierDetails:{url:'https://www.wsy.com/item.htm?id=12345'},collection:{externalId:'12345678',images:['https://img.alicdn.com/main.jpg']},mapped:{payload:{supplierName:'旧建议'}},missing:['供应商未匹配'],checkpoints:{source:{result:{images:['原图']}}}});
 const providers={selectSupplierMapping:async(_,input)=>({...row,method:'manual',sourceSignature:input.sourceSignature,evidence:'人工选择互拓供应商档案'}),onTaskUpdated:async()=>{}},engine=new BuyerEngine({workflow,providers});engine.continueTask=()=>workflow.setAutoPaused(false);
 t.after(async()=>{await engine.close();await fs.rm(dir,{recursive:true,force:true});});return{dir,workflow,task,row,providers,engine,input:{candidateId:row.candidateId,sourceSignature:supplierMappingSignature(task)}};
}
test('人工选择持久化后继续当前mapping，保留原采集记录和模型配置',async t=>{
 const f=await fixture(t),collection=structuredClone(f.task.automation.collection),checkpoints=structuredClone(f.task.automation.checkpoints);
 await f.engine.selectErpSupplier(f.task.id,f.input,'吴少凡');assert.equal(f.task.automation.state,'queued');assert.equal(f.task.automation.step,'mapping');assert.equal(f.task.automation.mapped,null);assert.deepEqual(f.task.automation.collection,collection);assert.deepEqual(f.task.automation.checkpoints,checkpoints);assert.equal(f.task.automation.manualSupplierMapping.selectedBy,'吴少凡');
 const restored=new BuyerWorkflow({dataDir:f.dir});await restored.load();assert.equal(restored.task(f.task.id).automation.manualSupplierMapping.candidateId,f.row.candidateId);assert.equal(f.task.events.filter(e=>e.message.startsWith('人工选择互拓供应商')).length,1);
 await assert.rejects(()=>f.engine.selectErpSupplier(f.task.id,f.input),/整理互拓资料|可选择互拓供应商/);
});
test('互拓已提交和并发处理中不允许修改供应商，失败不改变原任务',async t=>{
 const f=await fixture(t);
 for(const patch of [{productAttempt:{key:'fixed'}},{productSubmission:{state:'unknown'}},{draftAttempt:{key:'fixed'}},{draftId:'1'},{inFlight:{kind:'model'}},{state:'running'}]){
  await f.workflow.patchAutomation(f.task.id,{productAttempt:null,productSubmission:null,draftAttempt:null,draftId:'',inFlight:null,state:'attention',...patch});await assert.rejects(()=>f.engine.selectErpSupplier(f.task.id,f.input),/互拓提交|整理互拓资料|可选择互拓供应商/);
 }
 await f.workflow.patchAutomation(f.task.id,{state:'attention',inFlight:null});f.engine.busy.add(f.task.id);await assert.rejects(()=>f.engine.selectErpSupplier(f.task.id,f.input));f.engine.busy.delete(f.task.id);
});
test('供应商读取期间商品来源变更、存储失败时不留下半完成选择',async t=>{
 const f=await fixture(t);f.providers.selectSupplierMapping=async()=>{f.task.automation.facts.supplierName='来源已更改';return{...f.row,sourceSignature:f.input.sourceSignature};};await assert.rejects(()=>f.engine.selectErpSupplier(f.task.id,f.input),/已变化/);assert.equal(f.task.automation.manualSupplierMapping,undefined);
 f.task.automation.facts.supplierName='页面档口';f.providers.selectSupplierMapping=async()=>({...f.row,sourceSignature:f.input.sourceSignature});const original=f.workflow.patchAutomation;f.workflow.patchAutomation=async()=>{throw Error('模拟磁盘不可写');};await assert.rejects(()=>f.engine.selectErpSupplier(f.task.id,f.input),/磁盘不可写/);assert.equal(f.task.automation.manualSupplierMapping,undefined);f.workflow.patchAutomation=original;
 const [a,b]=await Promise.allSettled([f.engine.selectErpSupplier(f.task.id,f.input),f.engine.selectErpSupplier(f.task.id,f.input)]);assert.equal([a,b].filter(r=>r.status==='fulfilled').length,1);
});
