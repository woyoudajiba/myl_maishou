const test=require('node:test'),assert=require('node:assert/strict');
const {createBuyerProviders}=require('../desktop/buyer-providers');
const {supplierRows}=require('../desktop/buyer-mapping');
const dictionaries=[['warehouse_infos','常熟仓','CS'],['pallet_infos','休闲','leisure'],['industry','男装','mens'],['season','秋季','autumn'],['technology_infos','普通','normal'],['product_style','休闲','casual'],['ages','成年','adult'],['international_code','M','M'],['material_composition','棉','cotton'],['suit_pic_source','淘宝链接','taobao']].map(([dictType,label,value])=>({dictType,label,value}));
const directory=supplierRows({'动感地带旗舰店':{supplier_ab:'DGDDQJD',store_house:'CS'},'国际服装城1X16':{supplier_ab:'OTHER',store_house:'CS'}});
async function fixture(t,{enabled=true,repair=true,badSupplier=false,explanation=false,visualColor=false,mappingProfile=null,memory,dictionaryRows=dictionaries,modelCategory='针织衫',categories=[{categoryName:'针织衫',categoryAb:'ZZS',status:1}]}={}){
 const task={id:'mapping-fixture',events:[],automation:{facts:{supplierName:'国际服装城11020',articleNo:'D2603',cost:42,colors:['黑色'],sizes:['M'],materials:[{name:'棉',rate:100}],fork:0,sizePic:'https://imgcdn.wsy.com/size.jpg'},supplierDetails:{shopName:'国际服装城11020',title:'动感地带毛衣',visibleText:'国际服装城11020 动感地带旗舰店 9年店',images:['https://imgcdn.wsy.com/black.jpg'],colorOptions:[{name:'黑色',image:'https://imgcdn.wsy.com/black.jpg'}]},source:{images:['https://img.alicdn.com/main.jpg'],url:'https://www.wsy.com/item.htm?id=12345'},marketplace:{url:'https://item.taobao.com/item.htm?id=12345678'},collection:{images:['https://img.alicdn.com/main.jpg'],colors:[{name:'黑色',image:'https://img.alicdn.com/black.jpg'}],sizes:['M']}}};
 t.mock.method(require('node:dns/promises'),'lookup',async()=>[{address:'93.184.216.34',family:4}]);
 if(visualColor){task.automation.facts.colors=['宝蓝色'];task.automation.supplierDetails.images=['https://imgcdn.wsy.com/royal.jpg'];task.automation.supplierDetails.colorOptions=[{name:'宝蓝色',image:'https://imgcdn.wsy.com/royal.jpg'}];task.automation.collection.colors=[{name:'蓝色',image:'https://img.alicdn.com/blue.jpg'}];}
 const workflow={image:async()=>Buffer.alloc(100),patchAutomation:async(_,patch,message='')=>{Object.assign(task.automation,patch);if(message)task.events.push({message});}};
 const modelCalls=[],colorQueries=[];t.mock.method(globalThis,'fetch',async(_url,options)=>{
  if(String(_url).startsWith('https://img'))return new Response(await require('node:fs/promises').readFile(require('node:path').join(__dirname,'../fixtures/supplier-6803-photo.jpg')),{headers:{'content-type':'image/jpeg'}});
  const body=JSON.parse(options.body),instruction=body.messages[0].content,data=JSON.parse(body.messages[1].content[0].text);modelCalls.push({model:body.model,instruction,data});if(body.model==='gpt-primary-fixture'&&data.skuIntersection)throw new Error('HTTP 502：模拟 GPT 网关暂时不可用');let result;
  if(data.supplierCandidates)result={productTypeName:modelCategory,supplierCandidateId:data.supplierCandidates.find(x=>x.supplierName===(badSupplier?'国际服装城1X16':'动感地带旗舰店')).candidateId,supplierEvidence:badSupplier?'国际服装城11020':explanation?'商品页店铺名称原文为“动感地带旗舰店”，页面同时显示档口“国际服装城11020”、发货地“江苏苏州”，与候选供应商“动感地带旗舰店”（DGDDQJD，CS）对应。':'国际服装城11020 动感地带旗舰店'};
  else if(data.supplierImageEvidence)result={assignments:data.supplierColors.map(row=>({supplierId:row.id,imageIndex:data.supplierImageEvidence[0].imageIndex,confidence:.96,reason:'当前图片衣身颜色与供应商色名一致'}))};
  else if(data.imageEvidence)result={matches:data.suppliers.map(row=>({marketplaceId:data.marketplace[0].id,supplierId:row.id,verdict:row.id==='supplier_0'?'same':'different',confidence:.97,reason:'已按衣身颜色深浅、花纹和结构核对'}))};
  else result={productTypeName:'针织衫',storeHouse:'CS',pallet:'休闲',industry:'男装',season:'秋季',technology:'普通',style:'休闲',ageState:['成年'],sizeType:'国际码',extendedAttributes:{领型:repair&&!data.invalidFields?'':'翻领',功能:'保暖'}};
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(result)}}]});
 });
 const client={suppliers:async name=>name==='动感地带旗舰店'?(enabled?[{supplierName:name,supplierAb:'DGDDQJD'}]:[]):name==='国际服装城'?[{supplierName:'国际服装城1X16',supplierAb:'OTHER'}]:[],controls:async()=>[{category:{针织衫:{基础:['领型','功能']}},control:{领型:{type:'select',required:1,option:['翻领']},功能:{type:'multi_select',required:1,option:['保暖']}}},{control:{}}],colors:async name=>{colorQueries.push(name);return[{colorName:visualColor?'宝蓝色':'黑色',colorStatus:1,colorId:visualColor?'ROYAL':'BLACK'}];}};
 const settings={value:{supplyCycle:12},erp:async()=>client,supplierDirectory:async()=>directory,catalogs:async()=>({dictionaries:dictionaryRows,categories,permissions:{user:{nickname:'买手'}}})};
 const providers=createBuyerProviders({workflow,settings,memory,bridge:{},model:()=>({model:'fixture',endpoint:'https://mapping.fixture/v1',apiKey:'fixture'}),mappingModel:()=>mappingProfile||({primary:{model:'fixture',endpoint:'https://mapping.fixture/v1',apiKey:'fixture'},fallback:null})});
 return{providers,task,modelCalls,colorQueries,settings,client,workflow};
}

test('买手填表和待补项使用当前记忆，人工填写优先，关闭后新任务照常填写', async t => {
  let enabled = true;
  const rule = { productType: '毛衣', categoryName: '针织衫', style: '青春活力', ageState: ['青年人'] };
  const memory = { status: () => ({ enabled }), list: () => ({ items: [rule] }), sync: async () => {} };
  const dictionaryRows = [...dictionaries, { dictType: 'product_style', label: '青春活力', value: 'youthful' },
    { dictType: 'ages', label: '青年', value: 'young' }];
  const { task, providers } = await fixture(t, { repair: false, memory, dictionaryRows });
  const result = await providers.map(task);
  assert.deepEqual(result.missing, []);
  assert.equal(result.payload.style, '青春活力');
  assert.equal(result.payload.ageState, 'young');
  assert.deepEqual(result.evidence.memoryFields, { style: '青春活力', ageState: ['青年'] });
  let form = await providers.mappingExceptionForm(task);
  assert.equal(form.values.style, '青春活力');
  assert.deepEqual(form.values.ageState, ['青年']);
  await providers.saveMappingExceptions(task, {
    signature: form.signature, fields: { style: '休闲' }, attributes: {}, colorPairs: form.suggestedPairs, colorsConfirmed: true
  }, '测试买手');
  const edited = await providers.map(task);
  assert.equal(edited.payload.style, '休闲');
  assert.equal(edited.payload.ageState, 'young');

  enabled = false;
  form = await providers.mappingExceptionForm(task);
  assert.equal(form.memoryFields, undefined);
  const normal = await providers.map(task);
  assert.equal(normal.payload.style, '休闲');
  assert.equal(normal.payload.ageState, 'adult');
  assert.equal(normal.evidence.memoryFields, undefined);
});
test('无效类别转成待办，先保存通用字段，再从真实目录选类并补齐',async t=>{
 const f=await fixture(t,{modelCategory:'未识别类目',dictionaryRows:[...dictionaries,{dictType:'company',label:'厦门',value:'厦门'}]});
 const result=await f.providers.map(f.task);
 assert.deepEqual(result.missing,['请选择互拓商品类别']);
 assert.equal(result.payload,null);
 assert.equal(f.task.automation.mappingModelResults.category.productTypeName,'未识别类目');
 assert.equal(f.task.automation.mappingModelResults.categoryResolved,false);
 assert.equal(f.task.automation.mappingCandidates.candidates.length,2);
 assert.equal(f.task.automation.supplierMapping,undefined);
 f.task.automation.step='mapping';f.task.automation.mapped={missing:['无法确认互拓类别']};
 let form=await f.providers.mappingExceptionForm(f.task);
 assert.equal(form.categoryName,'');
 assert.deepEqual(form.categoryOptions,[{name:'针织衫',code:'ZZS'}]);
 assert.deepEqual(form.dynamic,[]);
 const partial=await f.providers.saveMappingExceptions(f.task,{signature:form.signature,fields:{industry:'男装',season:'秋季'}},'测试买手');
 assert.equal(partial.saved,true);
 assert.ok(partial.missing.includes('请选择互拓商品类别'));
 assert.equal((await f.providers.selectMappingCategory(f.task,{signature:form.categorySignature,category:'未知类'},'测试买手')).saved,false);
 assert.equal((await f.providers.selectMappingCategory(f.task,{signature:form.categorySignature,category:'ZZS'},'测试买手')).saved,true);
 form=await f.providers.mappingExceptionForm(f.task);
 assert.equal(form.categoryName,'针织衫');
 assert.equal(form.values.season,'秋季');
 assert.ok(form.dynamic.some(row=>row.name==='领型'&&row.required));
 const {supplierMappingSignature}=require('../desktop/buyer-mapping');
 f.task.automation.manualSupplierMapping={...directory[0],sourceSignature:supplierMappingSignature(f.task),evidence:'人工选择'};
 const saved=await f.providers.saveMappingExceptions(f.task,{signature:form.signature,categoryName:'针织衫',
  fields:{pallet:'休闲',style:'休闲',ageState:['成年'],sizeType:'国际码',company:'厦门'},
  attributes:{领型:'翻领',功能:['保暖']},colorPairs:[{supplierId:'supplier_0',marketplaceId:'taobao_0'}],colorsConfirmed:true},'测试 Agent');
 assert.deepEqual(saved,{saved:true,missing:[]});
 assert.equal(f.task.automation.manualMappingCorrections.fields.industry,'男装');
 const recovery=await f.providers.recover(f.task);
 assert.equal(recovery.step,'mapping');
 Object.assign(f.task.automation,recovery);
 const filled=await f.providers.map(f.task,{direct:true});
 assert.deepEqual(filled.missing,[]);
 assert.equal(filled.payload.productType,'ZZS');
 assert.equal(filled.payload.company,'厦门');
 assert.equal(filled.payload.extendedAttributes.领型,'翻领');
 assert.equal(f.modelCalls.length,1,'资料齐全后直接用人工结果，只有最初一次自动识别调用');
});
test('类别读取暂不可用时可独立保存其他字段，刷新后保留填写并重读可选类别',async t=>{
 const f=await fixture(t),original=f.settings.catalogs;
 f.settings.catalogs=async(signal,{refresh}={})=>refresh?original(signal):{categories:[],categoriesReady:false,dictionaries};
 const form=await f.providers.mappingExceptionForm(f.task);
 assert.match(form.optionsMessage,/暂未取得互拓类别/);
 assert.deepEqual(form.basic.find(row=>row.name==='industry').options,[{label:'男装',value:'男装'}]);
 assert.equal((await f.providers.saveMappingExceptions(f.task,{signature:form.signature,fields:{industry:'男装'}},'测试买手')).saved,true);
 const refreshed=await f.providers.mappingExceptionForm(f.task,{refresh:true});
 assert.equal(refreshed.optionsMessage,'');
 assert.equal(refreshed.categoryOptions[0].code,'ZZS');
 assert.equal(refreshed.values.industry,'男装');
});
test('互拓目录缺少类别时不请求模型，返回账号或权限可恢复的诊断',async t=>{
 const f=await fixture(t,{categories:[]}),result=await f.providers.map(f.task);
 assert.match(result.missing[0],/没有返回有效商品类别/);
 assert.equal(result.payload,null);
 assert.equal(f.modelCalls.length,0);
 assert.equal(f.task.automation.supplierMapping,undefined);
});
test('互拓类别缩写唯一匹配时归一到正式类别名称',async t=>{
 const f=await fixture(t,{modelCategory:'zzs'}),result=await f.providers.map(f.task);
 assert.deepEqual(result.missing,[]);
 assert.equal(f.task.automation.mappingModelResults.categoryResolved,true);
 assert.equal(f.task.automation.mappingModelResults.categoryName,'针织衫');
});
test('真实填写调用补全里料并缓存AI颜色建议；人工只确认预填结果后继续不重复调用颜色模型',async t=>{
 const f=await fixture(t,{repair:false}),originalControls=f.client.controls;f.client.controls=async()=>{const c=await originalControls();c[0].category.针织衫.基础.push('里料材质','里料材质成分含量');Object.assign(c[0].control,{里料材质:{type:'text',required:1},里料材质成分含量:{type:'select',required:1,option:['100%']}});return c;};
 const result=await f.providers.map(f.task);assert.deepEqual(result.missing,[]);assert.equal(result.payload.extendedAttributes.里料材质,'棉');assert.equal(result.payload.extendedAttributes.里料材质成分含量,'100%');
 f.task.automation.mapped=result;const form=await f.providers.mappingExceptionForm(f.task);assert.equal(form.suggestedPairs.length,1);assert.equal(form.colors.suppliers[0].image,'https://imgcdn.wsy.com/black.jpg');
 await f.providers.saveMappingExceptions(f.task,{signature:form.signature,attributes:{里料材质:'棉'},fields:{},colorPairs:form.suggestedPairs,colorsConfirmed:true},'吴少凡');const next=await f.providers.map(f.task);assert.deepEqual(next.missing,[]);assert.equal(f.modelCalls.filter(r=>r.data.imageEvidence).length,1);assert.equal(next.evidence.skuIntersection.colors[0].method,'manual_image');
});
test('颜色补读只查询原淘宝商品，并合并回填SKU图片后执行AI，不重新提交采集任务',async t=>{
 const f=await fixture(t,{repair:false});f.task.automation.collectionExternalId='12345678';f.task.automation.collection.colors=[];f.task.automation.mappingModelResults={category:{productTypeName:'针织衫'}};let queries=0;
 f.client.getCollection=async id=>{queries++;assert.equal(id,'12345678');return{externalId:id,title:'当前淘宝商品',productData:{main_pic:'https://img.alicdn.com/main.jpg',colors:['黑色'],colorPic:['https://img.alicdn.com/black.jpg']}};};
 const form=await f.providers.mappingExceptionForm(f.task);const result=await f.providers.analyzeMappingColors(f.task,{signature:form.signature,refresh:true});assert.equal(queries,1);assert.equal(result.colors.marketplace.length,1);assert.equal(result.suggestedPairs.length,1);
 f.client.getCollection=async()=>({externalId:'OTHER'});await assert.rejects(()=>f.providers.analyzeMappingColors(f.task,{refresh:true}),/其他淘宝/);
});
test('空颜色名加备注色图的真实结构：补读后出现两张OSS图片，保留已填属性与套图，重复补读不重调AI',async t=>{
 const f=await fixture(t,{repair:false}),exceptions=require('../desktop/mapping-exceptions');
 const pics=['https://hutuo-erp.oss-cn-shenzhen.aliyuncs.com/info/20261117/aaaaaaaa.jpg','https://hutuo-erp.oss-cn-shenzhen.aliyuncs.com/info/20261117/bbbbbbbb.jpg'];
 f.task.automation.collectionExternalId='12345678';f.task.automation.collection={externalId:'12345678',colors:[],images:['https://img.alicdn.com/main.jpg','https://img.alicdn.com/detail.jpg'],sizes:['M'],supplyBinding:{signature:'kept'},rawPrefill:{article_no:'OLD-SUPPLIER'}};
 f.task.automation.mapped={mapping:{productTypeName:'针织衫'}};
 f.task.automation.manualMappingCorrections={signature:exceptions.signature(f.task),attributes:{领型:'翻领',功能:['保暖']},fields:{style:'休闲'},colorPairs:[],actor:'吴少凡'};
 f.client.getCollection=async()=>({externalId:'12345678',title:'原淘宝牛仔裤',productData:{main_pic:'https://img.alicdn.com/other-main.jpg',colors:',',color_pic:pics.join(','),color_remark:'2622-复古蓝,2622-浅蓝',article_no:'UNRELATED',size_category:'S'}});
 const originalFetch=globalThis.fetch,image=await require('node:fs/promises').readFile(require('node:path').join(__dirname,'../fixtures/supplier-6803-photo.jpg'));let imageCalls=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{if(String(url).startsWith('https://hutuo-erp.')){imageCalls++;return new Response(image,{headers:{'content-type':'image/jpeg'}});}return originalFetch(url,options);});
 // Match the production workflow: patchAutomation replaces automation rather than mutating it.
 f.workflow.patchAutomation=async(_,patch)=>{f.task.automation={...f.task.automation,...patch};};
 const first=await f.providers.analyzeMappingColors(f.task,{refresh:true});assert.equal(first.colors.marketplace.length,2);assert.deepEqual(first.colors.marketplace.map(r=>r.name),['2622-复古蓝','2622-浅蓝']);assert.deepEqual(first.colors.marketplace.map(r=>r.image),pics);assert.match(first.refreshMessage,/2 张/);assert.equal(imageCalls,2);
 assert.equal(first.values.extendedAttributes.领型,'翻领');assert.deepEqual(first.values.extendedAttributes.功能,['保暖']);assert.deepEqual(f.task.automation.collection.sizes,['M']);assert.equal(f.task.automation.collection.images.length,2);assert.equal(f.task.automation.collection.rawPrefill.article_no,'OLD-SUPPLIER');assert.equal(f.task.automation.collection.supplyBinding.signature,'kept');
 const calls=f.modelCalls.length;await f.providers.analyzeMappingColors(f.task,{refresh:true});assert.equal(f.modelCalls.length,calls);assert.equal(imageCalls,2);
 const mapped=await f.providers.map(f.task);assert.deepEqual(mapped.missing,[]);assert.deepEqual(mapped.payload.colorPic,[pics[0]]);assert.deepEqual(mapped.payload.colorRemark,['淘宝：2622-复古蓝、2622-浅蓝']);
});
test('补读没有新色图或原记录仍在等待时提示真实原因且保留旧资料，不空转颜色模型',async t=>{
 const f=await fixture(t,{repair:false});f.task.automation.collectionExternalId='12345678';f.task.automation.mapped={mapping:{productTypeName:'针织衫'}};
 f.client.getCollection=async()=>({externalId:'12345678',title:'待获取商品',productData:null});const before=structuredClone(f.task.automation.collection);await assert.rejects(()=>f.providers.analyzeMappingColors(f.task,{refresh:true}),/补读未完成/);assert.deepEqual(f.task.automation.collection,before);
 f.task.automation.collection.colors=[];f.client.getCollection=async()=>({externalId:'12345678',title:'已取得商品',productData:{main_pic:'https://img.alicdn.com/main.jpg',colors:',',color_pic:'',color_remark:''}});const result=await f.providers.analyzeMappingColors(f.task,{refresh:true});assert.match(result.refreshMessage,/没有返回/);assert.equal(result.colors.marketplace.length,0);assert.equal(f.modelCalls.length,0);
 delete f.task.automation.collectionExternalId;delete f.task.automation.collection.externalId;await assert.rejects(()=>f.providers.analyzeMappingColors(f.task,{refresh:true}),/没有淘宝采集编号/);
});
test('裁切尺码表先上传再统一填表，最终互拓payload使用裁切URL，失败时不调用模型',async t=>{
 const f=await fixture(t,{repair:false});f.task.automation.facts.sizePic='local-size-crop:fixture';f.task.automation.facts.sizePicCropId='fixture';let uploaded=0;
 const providers=createBuyerProviders({workflow:f.workflow,settings:f.settings,bridge:{},sizeCropStore:{ensureUploaded:async task=>{uploaded++;assert.equal(f.modelCalls.length,0);task.automation.facts={...task.automation.facts,sizePic:'https://files.example/cropped-size.png'};}},model:()=>({model:'fixture',endpoint:'https://mapping.fixture/v1',apiKey:'fixture'})});
 const result=await providers.map(f.task);assert.equal(uploaded,1);assert.equal(result.payload.sizePic,'https://files.example/cropped-size.png');assert.deepEqual(result.missing,[]);
 const before=f.modelCalls.length;const blocked=createBuyerProviders({workflow:f.workflow,settings:f.settings,bridge:{},sizeCropStore:{ensureUploaded:async()=>{throw Error('裁切上传失败');}},model:()=>({model:'fixture',endpoint:'https://mapping.fixture/v1',apiKey:'fixture'})});
 await assert.rejects(()=>blocked.map(f.task),/上传失败/);assert.equal(f.modelCalls.length,before);
});
test('档口位置自动对应真实店名，全部字段一次填写并自动补齐校验缺项',async t=>{
 const f=await fixture(t),result=await f.providers.map(f.task);
 assert.deepEqual(result.missing,[]);assert.equal(result.payload.supplierName,'动感地带旗舰店');assert.equal(result.payload.supplierAb,'DGDDQJD');assert.equal(result.payload.storeHouse,'CS');assert.equal(result.payload.talkCost,42);assert.equal(result.payload.extendedAttributes.领型,'翻领');assert.deepEqual(result.payload.extendedAttributes.功能,['保暖']);assert.equal(f.modelCalls.length,4);assert.ok(f.modelCalls[2].data.dictionaries.length===dictionaries.length);assert.deepEqual(f.modelCalls[3].data.invalidFields,['类别必填：领型']);assert.equal(f.task.automation.supplierMapping.method,'model_alias');assert.equal(f.task.automation.mappingCandidates.catalogCount,2);
});
test('资料齐全时经过类目供应商选择、颜色图片对比和统一填表',async t=>{
 const f=await fixture(t,{repair:false}),result=await f.providers.map(f.task);assert.deepEqual(result.missing,[]);assert.equal(f.modelCalls.length,3);
});
test('手工补填保存后模型和自动修正不能覆盖，人工颜色交集进入最终互拓字段',async t=>{
 const f=await fixture(t,{repair:false}),exceptions=require('../desktop/mapping-exceptions');f.task.automation.manualMappingCorrections={signature:exceptions.signature(f.task),categoryName:'针织衫',fields:{},attributes:{领型:'翻领',功能:['保暖']},colorPairs:[{supplierId:'supplier_0',marketplaceId:'taobao_0'}],actor:'吴少凡'};const result=await f.providers.map(f.task);assert.deepEqual(result.missing,[]);assert.equal(result.payload.extendedAttributes.领型,'翻领');assert.deepEqual(result.payload.extendedAttributes.功能,['保暖']);assert.equal(result.evidence.skuIntersection.colors[0].method,'manual_image');
 f.task.automation.facts.articleNo='CHANGED';const invalid=await f.providers.map(f.task);assert.match(invalid.missing[0],/已变化/);assert.equal(invalid.payload,null);
});
test('供应商解释句通过真实商家名称验证后继续填写，不再变成待人工异常',async t=>{
 const f=await fixture(t,{repair:false,explanation:true}),result=await f.providers.map(f.task);
 assert.deepEqual(result.missing,[]);assert.equal(result.payload.supplierName,'动感地带旗舰店');assert.equal(f.task.automation.supplierMapping.method,'page_name');assert.equal(f.task.automation.supplierMapping.evidence,'动感地带旗舰店');assert.match(f.task.automation.supplierMapping.modelReason,/商品页店铺名称原文为/);assert.equal(f.modelCalls.length,3);
});
test('供应商档案待核对时仍预填可独立确定的字段',async t=>{
 for(const [options,reason] of [[{enabled:false},/未在已审核启用/],[{badSupplier:true},/没有可核实/]]){
  const f=await fixture(t,{...options,repair:false}),result=await f.providers.map(f.task);
  assert.match(result.missing[0],reason);
  assert.equal(result.payload,null);
  assert.equal(f.task.automation.supplierMapping,undefined);
  assert.equal(f.task.automation.mappingCandidates.catalogCount,2);
  assert.equal(f.modelCalls.filter(call=>call.data.skuIntersection).length,1);
  const form=await f.providers.mappingExceptionForm(f.task);
  assert.equal(form.supplierPending,true);
  assert.equal(form.values.season,'秋季');
  assert.equal(form.values.extendedAttributes.领型,'翻领');
 }
});

test('色号查询失败仍保留预填，接口恢复后沿用原资料',async t=>{
 const f=await fixture(t,{repair:false});
 const query=f.client.colors;
 f.client.colors=async()=>{throw Error('色号接口暂时不可用');};
 const result=await f.providers.map(f.task);
 assert.ok(result.missing.some(issue=>issue.includes('暂未取得互拓色号')));
 assert.equal(result.mapping.extendedAttributes.领型,'翻领');
 f.task.automation.mapped=result;
 const form=await f.providers.mappingExceptionForm(f.task);
 assert.equal(form.prefill.state,'ready');
 assert.equal(form.values.season,'秋季');
 assert.equal(form.values.sizeType,'国际码');
 assert.deepEqual(form.values.extendedAttributes.功能,['保暖']);
 f.client.colors=query;
 assert.deepEqual((await f.providers.map(f.task)).missing,[]);
 assert.equal(f.modelCalls.filter(call=>call.data.skuIntersection).length,1);
});

test('图库参考图和材质映射可保存到原商品并保留原面料比例',async t=>{
 const dictionaryRows=[...dictionaries,{dictType:'material_composition',label:'聚酯纤维',value:'polyester'}];
 const f=await fixture(t,{repair:false,dictionaryRows});
 const a=f.task.automation,photo=a.supplierDetails.images[0];
 a.facts.materials=[{name:'聚酯纤维/涤纶',rate:80},{name:'档口原文名称',rate:20}];
 a.supplierDetails.colorOptions=[];
 a.mappingModelResults={category:{productTypeName:'针织衫'}};
 const form=await f.providers.mappingExceptionForm(f.task);
 assert.equal(form.colors.suppliers[0].image,'');
 assert.deepEqual(form.colors.supplierGallery,[photo]);
 assert.equal(form.basic.some(row=>row.name==='material_0'),false);
 const material=form.basic.find(row=>row.name==='material_1');
 assert.match(material.label,/档口原文名称.*20%/);
 assert.ok(material.options.some(row=>row.value==='棉'));
 const pair={supplierId:'supplier_0',marketplaceId:'taobao_0',supplierImageIndex:0};
 const input={signature:form.signature,fields:{material_1:'棉'},colorPairs:[pair],colorsConfirmed:true};
 assert.equal((await f.providers.saveMappingExceptions(f.task,{...input,colorPairs:[{...pair,supplierImageIndex:1}]},'测试买手')).saved,false);
 assert.equal((await f.providers.saveMappingExceptions(f.task,input,'测试买手')).saved,true);
 const result=await f.providers.map(f.task);
 assert.deepEqual(result.missing,[]);
 assert.deepEqual(result.payload.material,['聚酯纤维','棉']);
 assert.deepEqual(result.payload.materialRate,['80','20']);
 assert.equal(a.facts.materials[0].name,'聚酯纤维/涤纶');
 assert.equal(result.evidence.skuIntersection.colors[0].imageEvidence.find(row=>row.side==='supplier').url,photo);
 assert.deepEqual((await f.providers.mappingExceptionForm(f.task)).manualPairs,[pair]);
});

test('淘宝断码时表单预览与互拓提交均使用档口补入的可供尺码',async t=>{
 const available=['S','M','L','XL','2XL'];
 const {providers,task}=await fixture(t,{repair:false,dictionaryRows:[
  ...dictionaries,...['S','L','XL','2XL','3XL'].map(value=>({dictType:'international_code',label:value,value}))
 ]});
 const a=task.automation;
 a.facts.sizes=[...available,'3XL'];
 a.collection.sizes=['S','XL','2XL'];
 a.mapped=await providers.map(task);
 const form=await providers.mappingExceptionForm(task);
 assert.deepEqual(form.sizeReview.submittedSizes,available);
 assert.deepEqual(form.sizeReview.supplementedSizes,['M','L']);
 assert.deepEqual(a.mapped.missing,[]);
 assert.deepEqual(a.mapped.payload.sizeCategory,available);
 assert.deepEqual(a.mapped.payload.sizeList.map(row=>row.size),available);
 assert.deepEqual(a.mapped.evidence.skuIntersection.sizes,['S','XL','2XL']);
 assert.deepEqual(a.mapped.evidence.skuIntersection.submittedSizes,available);
 assert.match(a.mapped.payload.suitPicInfo[0].remark,/淘宝断码，按档口可供尺码补入 M、L/);
 assert.match(a.mapped.payload.suitPicInfo[0].remark,/未纳入本次的供应商尺码：3XL/);
 assert.deepEqual(a.collection.sizes,['S','XL','2XL']);
});

test('原采集只返回一个不供货的尺码时，可保存核实后的淘宝尺码并提交真实交集',async t=>{
 const orderSizes=['M','L','XL','2XL','3XL','4XL'];
 const {providers,task}=await fixture(t,{repair:false,dictionaryRows:[
  ...dictionaries,...['2XL','3XL','4XL'].map(value=>({dictType:'international_code',label:value,value}))
 ]});
 const a=task.automation;
 a.facts.sizes=['S','M','2XL','3XL','4XL','均码'];
 a.collection.sizes=['L'];
 a.collection.colors.push({name:'浅黑',image:'https://img.alicdn.com/charcoal.jpg'});
 a.mapped=await providers.map(task);
 assert.ok(a.mapped.missing.includes('供应商与淘宝尺码没有交集'));
 const form=await providers.mappingExceptionForm(task);
 assert.deepEqual(form.sizeReview.collectedMarketplaceSizes,['L']);
 const [first,second]=form.suggestedPairs;
 assert.ok(second);
 const input={signature:form.signature,colorPairs:[first],colorsConfirmed:true};
 const blocked=await providers.saveMappingExceptions(task,input,'测试买手');
 assert.deepEqual(blocked.missing,['供应商与淘宝尺码没有交集']);
 const saved=await providers.saveMappingExceptions(task,{...input,verifiedMarketplaceSizes:orderSizes},'测试买手');
 assert.deepEqual(saved.missing,[]);
 const mapped=await providers.map(task);
 assert.deepEqual(mapped.missing,[]);
 assert.deepEqual(mapped.payload.sizeCategory,['M','2XL','3XL','4XL']);
 assert.deepEqual(mapped.payload.sizeList.map(row=>row.size),mapped.payload.sizeCategory);
 assert.deepEqual(a.collection.sizes,['L']);
 assert.deepEqual(a.facts.sizes,['S','M','2XL','3XL','4XL','均码']);
 assert.deepEqual(mapped.evidence.marketplaceSizeReview.sizes,orderSizes);
 const changed=await providers.saveMappingExceptions(task,{...input,colorPairs:[first,second]},'测试买手');
 assert.deepEqual(changed.missing,['供应商与淘宝尺码没有交集']);
 assert.deepEqual((await providers.mappingExceptionForm(task)).sizeReview.verifiedMarketplaceSizes,[]);
});

test('旧任务的空必填覆盖值由 AI 补齐，人工选定的字段继续优先',async t=>{
 const {signature}=require('../desktop/mapping-exceptions');
 const f=await fixture(t,{repair:false});
 f.task.automation.mappingModelResults={category:{productTypeName:'针织衫'}};
 f.task.automation.manualMappingCorrections={signature:signature(f.task),categoryName:'针织衫',
  fields:{season:'秋季',industry:'',style:'',ageState:[]},attributes:{领型:'',功能:[]},colorPairs:[]};
 const before=await f.providers.mappingExceptionForm(f.task);
 assert.equal(before.prefill.state,'idle');
 assert.equal((await f.providers.prefillMapping(f.task,{signature:before.signature})).started,true);
 const after=await f.providers.mappingExceptionForm(f.task);
 assert.equal(after.prefill.state,'ready');
 assert.equal(after.values.industry,'男装');
 assert.equal(after.values.season,'秋季');
 assert.deepEqual(after.values.ageState,['成年']);
 assert.equal(after.values.extendedAttributes.领型,'翻领');
 assert.deepEqual(after.values.extendedAttributes.功能,['保暖']);
 assert.deepEqual(f.task.automation.manualMappingCorrections.fields,{season:'秋季',industry:'',style:'',ageState:[]});
});

test('统一填表实际调用带对应颜色图的模型阶段，并将异名交集写入互拓字段',async t=>{
 const f=await fixture(t,{repair:false,visualColor:true}),result=await f.providers.map(f.task);
 assert.deepEqual(result.missing,[]);assert.equal(f.modelCalls.length,3);assert.ok(f.modelCalls[1].data.imageEvidence);assert.deepEqual(result.payload.colors,['宝蓝色']);assert.deepEqual(result.payload.colorNo,['ROYAL']);assert.deepEqual(result.payload.colorPic,['https://img.alicdn.com/blue.jpg']);assert.deepEqual(result.payload.colorRemark,['淘宝：蓝色']);assert.equal(result.evidence.skuIntersection.colors[0].method,'image');assert.ok(f.modelCalls[2].data.skuIntersection);
});
test('人工采用淘宝色名后按最终名称查询互拓色号，并保存配对色图',async t=>{
 const f=await fixture(t,{repair:false,visualColor:true});
 const original=await f.providers.map(f.task);
 f.task.automation.mapped=original;
 f.client.colors=async name=>{f.colorQueries.push(name);return name==='蓝色'?[{colorName:'蓝色',colorStatus:1,colorId:'BLUE'}]:[];};
 f.colorQueries.length=0;
 const form=await f.providers.mappingExceptionForm(f.task);
 await f.providers.saveMappingExceptions(f.task,{signature:form.signature,colorPairs:[{supplierId:'supplier_0',marketplaceId:'taobao_0',nameSource:'marketplace'}],colorsConfirmed:true},'测试买手');
 const mapped=await f.providers.map(f.task);
 assert.deepEqual(f.colorQueries,['蓝色']);
 assert.deepEqual(mapped.missing,[]);
 assert.deepEqual(mapped.payload.colors,['蓝色']);
 assert.deepEqual(mapped.payload.colorNo,['BLUE']);
 assert.deepEqual(mapped.payload.colorPic,['https://img.alicdn.com/blue.jpg']);
 assert.deepEqual(f.task.automation.facts.colors,['宝蓝色']);
});

test('交集外供应商颜色不再请求ERP颜色字典，避免无关查询失败阻塞当前商品',async t=>{
 const f=await fixture(t,{repair:false});f.task.automation.facts.colors.push('红色');f.task.automation.supplierDetails.colorOptions.push({name:'红色',image:'https://imgcdn.wsy.com/red.jpg'});const result=await f.providers.map(f.task);
 assert.deepEqual(result.missing,[]);assert.deepEqual(f.colorQueries,['黑色']);assert.deepEqual(result.payload.colors,['黑色']);assert.deepEqual(result.evidence.skuIntersection.supplierOnly,['红色']);
});

test('同名黑色没有色卡时先让AI识别供应商商品图，再对比淘宝图，不能仅凭名称通过',async t=>{
 const f=await fixture(t,{repair:false});f.task.automation.supplierDetails.colorOptions=[];const result=await f.providers.map(f.task);
 assert.deepEqual(result.payload.colors,['黑色']);assert.ok(f.modelCalls.some(r=>r.data.supplierImageEvidence));assert.ok(f.modelCalls.some(r=>r.data.imageEvidence));assert.equal(result.evidence.skuIntersection.colors[0].method,'image');
 const form=await f.providers.mappingExceptionForm({...f.task,automation:{...f.task.automation,mapped:result}});assert.equal(form.colors.suppliers[0].image,'https://imgcdn.wsy.com/black.jpg');
});

test('填表GPT累计6次失败后仅字段填写切换DeepSeek，类别与颜色图阶段仍使用GPT',async t=>{
 const profile={primary:{model:'gpt-primary-fixture',endpoint:'https://gpt.fixture/v1',apiKey:'gpt-test'},fallback:{model:'deepseek-flash',endpoint:'https://api.deepseek.com/v1',apiKey:'deepseek-test'}};
 const f=await fixture(t,{repair:false,mappingProfile:profile}),first=await f.providers.map(f.task);
 assert.match(first.evidence.modelDiagnostic,/GPT 互拓资料模型暂未成功/);assert.ok(first.missing.includes('类别必填：领型'));assert.equal(f.task.automation.modelRetryState.mapping_fields.primaryRetryCount,3);
 const result=await f.providers.map(f.task);assert.deepEqual(result.missing,[]);assert.equal(result.payload.sizeType,'国际码');
 const categoryCalls=f.modelCalls.filter(call=>call.data.supplierCandidates),colorCalls=f.modelCalls.filter(call=>call.data.imageEvidence),fieldCalls=f.modelCalls.filter(call=>call.data.skuIntersection);
 assert.ok(categoryCalls.every(call=>call.model==='gpt-primary-fixture'));
 assert.ok(colorCalls.every(call=>call.model==='gpt-primary-fixture'));
 assert.equal(fieldCalls.filter(call=>call.model==='gpt-primary-fixture').length,8);
 assert.equal(fieldCalls.filter(call=>call.model==='deepseek-flash').length,1);
 assert.ok(f.task.events.some(event=>/累计失败6次.*DeepSeek Flash/.test(event.message)));
});

test('人工选定已启用供应商后沿用该身份，模型再次选错不能覆盖',async t=>{
 const f=await fixture(t,{repair:false,badSupplier:true}),{supplierMappingSignature}=require('../desktop/buyer-mapping');
 const target=directory.find(row=>row.supplierName==='动感地带旗舰店'),selected=await f.providers.selectSupplierMapping(f.task,{candidateId:target.candidateId,sourceSignature:supplierMappingSignature(f.task),supplierName:'客户端伪造名称',supplierAb:'FAKE'});
 assert.equal(selected.supplierName,'动感地带旗舰店');assert.equal(selected.supplierAb,'DGDDQJD');f.task.automation.manualSupplierMapping={...selected,selectedBy:'吴少凡'};
 const result=await f.providers.map(f.task);assert.deepEqual(result.missing,[]);assert.equal(result.payload.supplierName,'动感地带旗舰店');assert.equal(result.payload.supplierAb,'DGDDQJD');assert.equal(f.task.automation.supplierMapping.method,'manual');assert.equal(f.task.automation.supplierMapping.selectedBy,'吴少凡');assert.equal(f.modelCalls[0].data.fixedErpSupplier.candidateId,target.candidateId);
 f.task.automation.facts.supplierName='另一个档口';const invalid=await f.providers.map(f.task);assert.match(invalid.missing[0],/重新人工选择/);assert.equal(invalid.payload,null);
});

test('人工选档案校验过期来源、启用状态与当前真实候选，失败不改变选择',async t=>{
 const f=await fixture(t,{enabled:false}),{supplierMappingSignature}=require('../desktop/buyer-mapping'),target=directory[0],input={candidateId:target.candidateId,sourceSignature:supplierMappingSignature(f.task)};
 await assert.rejects(()=>f.providers.selectSupplierMapping(f.task,{...input,sourceSignature:'stale'}),/已变化/);
 await assert.rejects(()=>f.providers.selectSupplierMapping(f.task,{...input,candidateId:'s000000000000'}),/不在当前互拓候选/);
 await assert.rejects(()=>f.providers.selectSupplierMapping(f.task,input),/已审核启用/);assert.equal(f.task.automation.manualSupplierMapping,undefined);
});

test('人工目录搜索覆盖80条推荐之外，分页与字段裁剪只返回当前24条',async t=>{
 const f=await fixture(t),rows=supplierRows(Array.from({length:5792},(_,i)=>({supplierName:'供应商'+String(i).padStart(4,'0'),supplierAb:'SUP'+i,storeHouse:i%2?'CS':'QZ',password:'private-value'})));
 f.settings.supplierDirectory=async()=>rows;
 const first=await f.providers.supplierMappingOptions(f.task,{query:'',offset:0});assert.equal(first.catalogCount,5792);assert.equal(first.rows.length,24);assert.equal(first.completeDirectory,true);assert.doesNotMatch(JSON.stringify(first),/private-value|password/);
 const result=await f.providers.supplierMappingOptions(f.task,{query:'SUP5791',offset:0});assert.equal(result.total,1);assert.equal(result.rows[0].supplierAb,'SUP5791');assert.equal(result.sourceSignature,first.sourceSignature);
 const page=await f.providers.supplierMappingOptions(f.task,{query:'',offset:24});assert.equal(page.offset,24);assert.equal(page.rows.length,24);assert.notEqual(page.rows[0].candidateId,first.rows[0].candidateId);
 await assert.rejects(()=>f.providers.supplierMappingOptions(f.task,{query:'x'.repeat(201)}),/条件无效/);
});

test('完整目录暂不可用时按名称搜索出的档案仍可人工选择并继续填表',async t=>{
 const f=await fixture(t,{repair:false,badSupplier:true}),{supplierMappingSignature}=require('../desktop/buyer-mapping');
 f.settings.supplierDirectory=async()=>{throw Error('目录服务临时超时');};f.task.automation.mappingCandidates={candidates:[directory[1]]};
 const result=await f.providers.supplierMappingOptions(f.task,{query:'动感地带旗舰店',offset:0});assert.equal(result.rows.length,1);assert.equal(result.completeDirectory,false);
 const selected=await f.providers.selectSupplierMapping(f.task,{candidateId:result.rows[0].candidateId,query:'动感地带旗舰店',sourceSignature:supplierMappingSignature(f.task)});f.task.automation.manualSupplierMapping=selected;
 const mapped=await f.providers.map(f.task);assert.deepEqual(mapped.missing,[]);assert.equal(mapped.payload.supplierName,'动感地带旗舰店');assert.equal(mapped.payload.supplierAb,'DGDDQJD');
});
