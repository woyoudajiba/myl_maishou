const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {mergeColorRefresh,canCollectGallery,colorRefreshSlot}=require('../desktop/taobao-gallery');
const {BuyerWorkflow}=require('../desktop/buyer-workflow');
const {createBuyerProviders}=require('../desktop/buyer-providers');

test('mapping 阶段仅对原淘宝商品补入SKU色图，保留已采图库与已核对资料',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'taobao-color-refresh-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const id=crypto.randomUUID(),url='https://item.taobao.com/item.htm?id=1101947736826';
 const oldMain='https://img.alicdn.com/main.jpg',oldDetail='https://img.alicdn.com/detail.jpg';
 const task={id,sourceType:'taobao',sourceUrl:url,automation:{enabled:true,step:'mapping',state:'attention',marketplace:{url,confirmedSame:true},collection:{origin:'taobao_browser',sourceUrl:url,externalId:'1101947736826',title:'加绒弯刀裤',images:[oldMain,oldDetail],imageGroups:{main:[oldMain],colors:[],details:[oldDetail]},colors:[],sizes:['M','2XL']}}};
 const workflow={dataDir:dir,task:()=>task,patchAutomation:async(_id,patch)=>{task.automation={...task.automation,...patch};}};
 assert.equal(canCollectGallery(task,colorRefreshSlot),true);
 const grey='https://img.alicdn.com/imgextra/paris-grey.jpg',khaki='https://img.alicdn.com/imgextra/khaki.jpg';
 const result=await mergeColorRefresh(workflow,task,{url,title:'加绒弯刀裤',imageGroups:{main:[],colors:[grey,khaki],details:[]},colorOptions:[{name:'巴黎灰加绒',image:grey},{name:'卡其加绒',image:khaki}],selectedColors:['巴黎灰加绒'],sizes:['M','L','XL','2XL','3XL','4XL'],quality:{state:'complete',imageCoverage:{complete:true}}},{download:async()=>Buffer.from('image')});
 assert.equal(result.addedColors,2);
 assert.deepEqual(task.automation.collection.imageGroups,{main:[oldMain],colors:[grey,khaki],details:[oldDetail]});
 assert.deepEqual(task.automation.collection.images,[oldMain,oldDetail,grey,khaki]);
 assert.deepEqual(task.automation.collection.colors.map(row=>row.name),['巴黎灰加绒','卡其加绒']);
 assert.deepEqual(task.automation.collection.sizes,['M','2XL']);
 assert.deepEqual(task.automation.collection.colorSizeEvidence,{colorName:'巴黎灰加绒',sizes:['M','L','XL','2XL','3XL','4XL']});
 assert.equal((await fs.readdir(path.join(dir,'buyer-taobao-gallery',id))).filter(name=>name.endsWith('.jpg')).length,2);
 await assert.rejects(()=>mergeColorRefresh({dataDir:dir},task,{url:'https://item.taobao.com/item.htm?id=99999999',title:'错误商品',imageGroups:{},colorOptions:[],quality:{state:'complete',imageCoverage:{complete:true}}}),/不一致/);
});

test('颜色补读拒绝映射以外状态、未启用任务和已有提交',()=>{
 const url='https://item.taobao.com/item.htm?id=12345678',base={sourceType:'taobao',sourceUrl:url,automation:{enabled:true,step:'mapping',marketplace:{url,confirmedSame:true},collection:{origin:'taobao_browser'}}};
 assert.equal(canCollectGallery(base,colorRefreshSlot),true);
 assert.equal(canCollectGallery({...base,automation:{...base.automation,step:'supplier_search'}},colorRefreshSlot),false);
 assert.equal(canCollectGallery({...base,automation:{...base.automation,enabled:false}},colorRefreshSlot),false);
 assert.equal(canCollectGallery({...base,automation:{...base.automation,productAttempt:{key:'sent'}}},colorRefreshSlot),false);
});

test('浏览器颜色回执只暂存来源SKU资料，等待映射阶段明确合并',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'taobao-color-ack-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const workflow=new BuyerWorkflow({dataDir:dir});await workflow.load();
 const url='https://item.taobao.com/item.htm?id=12345678',task=workflow.task((await workflow.create({sourceType:'taobao',sourceUrl:url})).id);
 const main='https://img.alicdn.com/main.jpg',detail='https://img.alicdn.com/detail.jpg';
 await workflow.patchAutomation(task.id,{enabled:true,state:'attention',step:'mapping',marketplace:{url,confirmedSame:true},facts:{supplierName:'档口',articleNo:'S1'},collection:{origin:'taobao_browser',sourceUrl:url,externalId:'12345678',title:'商品',images:[main,detail],imageGroups:{main:[main],colors:[],details:[detail]},colors:[],sizes:['M']}});
 const providers=createBuyerProviders({workflow,bridge:{snapshot:()=>({browserCommands:[]})},settings:{},model:()=>null});
 await providers.onBrowserResult({kind:'buyer-source',slot:colorRefreshSlot,platform:'taobao',detailUrl:url,buyerTaskId:task.id,supplierRevision:0},{
  url,title:'商品',images:['https://img.alicdn.com/paris-grey.jpg'],imageGroups:{main:[],colors:['https://img.alicdn.com/paris-grey.jpg'],details:[]},colors:['巴黎灰加绒'],colorOptions:[{name:'巴黎灰加绒',image:'https://img.alicdn.com/paris-grey.jpg'}],quality:{state:'complete',imageCoverage:{complete:true}}
 },'');
 assert.deepEqual(task.automation.collection.images,[main,detail],'浏览器回执阶段不改动已核实图库');
 assert.deepEqual(task.automation.checkpoints[colorRefreshSlot].result.colorOptions,[{name:'巴黎灰加绒',image:'https://img.alicdn.com/paris-grey.jpg'}]);
 assert.equal(task.automation.step,'mapping');assert.equal(task.automation.state,'attention');
});
