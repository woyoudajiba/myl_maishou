const test=require('node:test'),assert=require('node:assert/strict');
const {colorKey,planColors,alignColors,intersectSpecs}=require('../desktop/sku-intersection');
const {buildPayload}=require('../desktop/buyer-evidence');
test('互拓颜色名为空但颜色备注与图一一对应时，恢复原SKU全名且不移动空位',async()=>{
 const {marketplaceColors}=require('../desktop/sku-intersection'),{normalizeCollection}=await import('../desktop/erp/contract.mjs');
 const pics=['https://hutuo-erp.oss-cn-shenzhen.aliyuncs.com/info/20261117/aaaaaaaa.jpg','https://hutuo-erp.oss-cn-shenzhen.aliyuncs.com/info/20261117/bbbbbbbb.jpg'];
 const raw={main_pic:'https://img.alicdn.com/main.jpg',colors:',',color_pic:pics.join(','),color_remark:'2622-复古蓝,2622-浅蓝'};
 const expected=[['2622-复古蓝',pics[0]],['2622-浅蓝',pics[1]]];
 const source=normalizeCollection({title:'同一款牛仔裤',productData:raw}).source;assert.deepEqual(source.colors.map(row=>[row.sourceName,row.image]),expected);
 assert.deepEqual(marketplaceColors({colors:[{name:'',image:pics[0],remark:'2622-复古蓝'},{name:'',image:pics[1],remark:'2622-浅蓝'}]}).map(row=>[row.sourceName,row.image]),expected);
 const partial=marketplaceColors({rawPrefill:{colors:',蓝色',color_pic:pics.join(','),color_remark:'黑色,蓝色'}});assert.deepEqual(partial.map(row=>[row.sourceName,row.image]),[['黑色',pics[0]],['蓝色',pics[1]]]);
 assert.deepEqual(marketplaceColors({rawPrefill:{colors:',',color_pic:pics.join(','),color_remark:'只有一条备注'}}),[],'数量不对应时不把备注按猜测配到图片');
 assert.deepEqual(marketplaceColors({rawPrefill:{colors:',',color_remark:'黑色,蓝色'}}),[],'只有备注没有图片不补造SKU');
});
test('淘宝色图从当前商品原始SKU恢复，不按图库次序猜配，也不把尺码属性当颜色',async()=>{
 const {marketplaceColors}=require('../desktop/sku-intersection'),{normalizeCollection}=await import('../desktop/erp/contract.mjs');
 const raw={collection_colors:[],colors:['蓝色','黑色'],colorPic:['https://img.alicdn.com/blue.jpg',''],collection_product_data:{data:{skuBase:{props:[{name:'颜色分类',values:[{name:'黑色',image:'//img.alicdn.com/black.jpg'}]},{name:'尺码',values:[{name:'M',image:'size.jpg'}]}]}}}};
 const result=normalizeCollection({title:'当前商品',productData:{...raw,main_pic:'https://img.alicdn.com/main.jpg'}}).source;
 assert.deepEqual(result.colors.map(r=>[r.sourceName,r.image]),[['蓝色','https://img.alicdn.com/blue.jpg'],['黑色','https://img.alicdn.com/black.jpg']]);
 const old={colors:[{name:'黑色',image:''}],rawPrefill:raw};assert.equal(marketplaceColors(old)[0].image,'https://img.alicdn.com/black.jpg');assert.equal(marketplaceColors({colors:[{name:'黑色'}],images:['not-a-swatch.jpg']})[0].image,'');
});
test('供应商未提供色卡时AI从已采集商品图识别，保留依据，跨颜色冲突或模糊判断不强配',async()=>{
 const {recoverSupplierColorImages}=require('../desktop/sku-intersection'),details={colorOptions:[{name:'黑色',image:''},{name:'蓝色',image:''}],images:['black.jpg','blue.jpg','size.jpg']};let calls=0;
 const request={details,names:['黑色','蓝色'],download:async url=>'data:'+url,invoke:async r=>{calls++;assert.equal(r.images.length,3);assert.deepEqual(r.data.supplierImageEvidence.map(e=>e.imageIndex),[0,1,2]);return{assignments:[{supplierId:'supplier_0',imageIndex:0,confidence:.98,reason:'主体衣身清晰为纯黑色'},{supplierId:'supplier_1',imageIndex:1,confidence:.97,reason:'主体衣身清晰为蓝色'}]};}};
 const result=await recoverSupplierColorImages(request);assert.equal(calls,1);assert.equal(result[0].image,'black.jpg');assert.equal(result[1].image,'blue.jpg');assert.equal(result[0].method,'image_identified');
 const conflict=await recoverSupplierColorImages({...request,invoke:async()=>({assignments:[{supplierId:'supplier_0',imageIndex:0,confidence:.99,reason:'同图中无法区分具体颜色'},{supplierId:'supplier_1',imageIndex:0,confidence:.99,reason:'同图中无法区分具体颜色'}]})});assert.deepEqual(conflict.map(r=>r.image),['','']);
 const uncertain=await recoverSupplierColorImages({...request,invoke:async()=>({assignments:[{supplierId:'supplier_0',imageIndex:null,confidence:.5,reason:'没有清晰对应图片'},{supplierId:'supplier_1',imageIndex:1,confidence:.8,reason:'蓝色衣身可能有偏色'}]})});assert.deepEqual(uncertain.map(r=>r.image),['','']);
});

test('同名和明确别名只辅助标识，没有颜色图不能自动纳入交集',async()=>{
 assert.equal(colorKey(' 浅灰色 '),'浅灰');assert.notEqual(colorKey('深灰色'),colorKey('浅灰'));
 let calls=0;const plan=await alignColors({supplierNames:['浅灰色','橘色','藏青色','咖色'],collectionColors:[{name:'浅灰'},{name:'橙色'},{name:'藏蓝色'},{name:'咖啡色'}],download:async()=>{throw Error('没有图片不应下载');},invoke:async()=>calls++});
 assert.equal(calls,0);assert.equal(plan.matches.length,0);assert.equal(plan.unmatched.length,4);assert.ok(plan.unmatched.every(r=>r.state==='pending'));
});
test('真实名称回放：浅灰、深灰、黑色全部待模型看图，不误报不供',()=>{
 const result=intersectSpecs({supplierColors:['米色','浅灰色','麻灰色','黑灰色','咖色'],marketplaceColors:[{name:'浅灰',image:'light.jpg'},{name:'深灰',image:'dark.jpg'},{name:'黑色',image:'black.jpg'}],supplierSizes:['L','M'],marketplaceSizes:['M']});
 assert.deepEqual(result.colors,[]);assert.deepEqual(result.pending.map(r=>r.name),['浅灰','深灰','黑色']);assert.deepEqual(result.outside,[]);assert.deepEqual(result.sizes,['M']);
});
test('宝蓝/蓝、橘红/橙必须有两边对应颜色图，不能把同色系当作同色',async()=>{
  for(const [supplierName,marketName] of [['宝蓝色','蓝色'],['橘红色','橙色']]){
    let calls=0;const result=await alignColors({supplierNames:[supplierName],collectionColors:[{name:marketName,image:'market.jpg'}],supplierOptions:[],download:async()=>'',invoke:async()=>calls++});
    assert.equal(calls,0);assert.equal(result.matches.length,0);assert.match(result.unmatched[0].reason,/缺少标明颜色/);
  }
});

async function visual(supplierNames,marketName,{verdict='same',confidence=.95,failDownload=false,invalidId=false}={}){
  const calls=[];const options=supplierNames.map((name,i)=>({name,image:'supplier-'+i+'.jpg'}));
  const collection=[{name:marketName,image:'taobao.jpg'}];
  const plan=await alignColors({supplierNames,collectionColors:collection,supplierOptions:options,download:async url=>failDownload&&url.startsWith('supplier')?null:'data:'+url,invoke:async request=>{
    calls.push(request);const matches=request.data.suppliers.map((s,i)=>({marketplaceId:request.data.marketplace[0].id,supplierId:invalidId?'invented':s.id,verdict:i===0?verdict:'different',confidence,reason:i===0?'两图衣身颜色与深浅一致，款式结构相同':'衣身色调与目标明显不同'}));
    return{matches};
  }});return{plan,calls,options,collection};
}
test('图片证实异名同色后取交集并保留两边名称，图片编号实际相对应',async()=>{
  const {plan,calls,collection}=await visual(['宝蓝色','藏蓝色'],'蓝色');
  assert.equal(calls.length,1);assert.equal(calls[0].images.length,3);assert.deepEqual(calls[0].data.imageEvidence.map(r=>r.side),['taobao','supplier','supplier']);assert.deepEqual(plan.matches.map(r=>r.method),['image']);
  assert.ok(calls[0].jsonSchema);assert.equal(calls[0].validate({matches:[]}),false);
  const result=intersectSpecs({supplierColors:['宝蓝色','藏蓝色'],marketplaceColors:collection,supplierSizes:['XL','XXS','M'],marketplaceSizes:['M','2XS'],colorAlignment:plan});
  assert.deepEqual(result.colors.map(r=>[r.supplierName,r.marketplaceNames,r.image]),[['宝蓝色',['蓝色'],'taobao.jpg']]);assert.deepEqual(result.sizes,['XXS','M']);
  const stale=intersectSpecs({supplierColors:['宝蓝色','藏蓝色'],marketplaceColors:[{name:'蓝色',image:'changed.jpg'}],colorAlignment:plan});assert.deepEqual(stale.colors,[],'图片变动后不能沿用旧的颜色结论');
});

test('图片明确不同、低把握、捏造编号和图片失败分别保留真实状态',async()=>{
  const different=await visual(['橘红色'],'橙色',{verdict:'different'});assert.equal(different.plan.matches.length,0);assert.equal(different.plan.unmatched[0].state,'outside');
  for(const options of [{confidence:.8},{invalidId:true},{failDownload:true}]){const result=await visual(['橘红色'],'橙色',options);assert.equal(result.plan.matches.length,0);assert.equal(result.plan.unmatched[0].state,'pending');}
});

test('深浅与加绒名称交给模型核对，普通蓝不能吞并多个备选',async()=>{
  for(const [supplier,market] of [['浅灰色','深灰色'],['蓝色加绒','蓝色不加绒']]){const plan=planColors([supplier],[{name:market}]);assert.equal(plan.matches.length,0);assert.equal(plan.unmatched[0].state,'pending');assert.equal(plan.unmatched[0].candidateIds.length,1);}
  const result=await alignColors({supplierNames:['宝蓝色','藏蓝色'],collectionColors:[{name:'蓝色',image:'t.jpg'}],supplierOptions:[{name:'宝蓝色',image:'a.jpg'},{name:'藏蓝色',image:'b.jpg'}],download:async()=> 'data:fixture',invoke:async request=>({matches:request.data.suppliers.map(s=>({marketplaceId:'taobao_0',supplierId:s.id,verdict:'same',confidence:.99,reason:'无法唯一对应的同色系颜色'}))})});
  assert.equal(result.matches.length,0);assert.equal(result.unmatched[0].state,'pending');
});

test('淘宝原始规格名优先于ERP归一后的名称，不把不同款式吞掉',()=>{
  const result=planColors(['黑色'],[{name:'黑色',sourceName:'黑色加绒'}]);assert.equal(result.matches.length,0);assert.equal(result.unmatched[0].state,'pending');
  const collision=planColors(['黑色','黑'],[{name:'黑色'}]);assert.equal(collision.matches.length,0,'供应商归一名称冲突需要核对');
  const unknown=planColors(['卡其色'],[{name:'砂砾色'}]);assert.equal(unknown.unmatched[0].state,'pending','营销色名无法识别时不能判为不供');
});

function args(){return{mapping:{productTypeName:'针织衫',sizeType:'国际码'},facts:{articleNo:'C1',cost:42,colors:['黑色','浅灰色','宝蓝色'],sizes:['XL','L','M'],materials:[{name:'棉',rate:100}],sizePic:'size.jpg',fork:0},source:{url:'https://www.wsy.com/item.htm?id=12345',images:['main.jpg']},marketplace:{url:'https://item.taobao.com/item.htm?id=12345678',salesText:'100人付款'},collection:{colors:[{name:'浅灰',image:'light.jpg'},{name:'蓝色',image:'blue.jpg'},{name:'红色',image:'red.jpg'}],sizes:['L','M','S'],images:[]},catalog:{categories:[{categoryName:'针织衫',categoryAb:'ZZS',status:1}],dictionaries:[{dictType:'international_code',label:'M',value:'M'},{dictType:'international_code',label:'L',value:'L'},{dictType:'material_composition',label:'棉',value:'cotton'}]},controls:[],settings:{},supplier:{supplierName:'档口',supplierAb:'DK'},colors:[{colorName:'浅灰',colorId:'LIGHT',colorStatus:1}]};}
test('人工配对可以采用淘宝宝蓝色和供应商红色，保留原淘宝色图与备注',()=>{
 const {applyColors}=require('../desktop/mapping-exceptions');
 const input=args();
 input.facts.colors=['蓝色','红色'];
 input.collection.colors=[{name:'宝蓝色',image:'royal-blue.jpg'},{name:'橘红色',image:'orange-red.jpg'}];
 input.colors=[{colorName:'宝蓝色',colorId:'ROYAL',colorStatus:1},{colorName:'红色',colorId:'RED',colorStatus:1}];
 const plan=planColors(input.facts.colors,input.collection.colors);
 const colorAlignment=applyColors(plan,{colorPairs:[{supplierId:'supplier_0',marketplaceId:'taobao_0',nameSource:'marketplace'},{supplierId:'supplier_1',marketplaceId:'taobao_1'}],actor:'验收用户'});
 const {payload,evidence}=buildPayload({...input,colorAlignment});
 assert.deepEqual(payload.colors,['宝蓝色','红色']);
 assert.deepEqual(payload.colorNo,['ROYAL','RED']);
 assert.deepEqual(payload.colorPic,['royal-blue.jpg','orange-red.jpg']);
 assert.deepEqual(payload.colorRemark,['淘宝：宝蓝色','淘宝：橘红色']);
 assert.deepEqual(evidence.skuIntersection.colors.map(row=>row.method),['manual_image','manual_image']);
});
async function mappedArgs(){
 const input=args();input.colorAlignment=await alignColors({supplierNames:input.facts.colors,collectionColors:input.collection.colors,supplierOptions:input.facts.colors.map((name,index)=>({name,image:'supplier-'+index+'.jpg'})),download:async url=>'data:'+url,invoke:async request=>({matches:request.data.suppliers.map(row=>({marketplaceId:request.data.marketplace[0].id,supplierId:row.id,verdict:request.data.marketplace[0].name==='浅灰'&&row.name==='浅灰色'?'same':request.data.marketplace[0].name==='蓝色'?'uncertain':'different',confidence:.95,reason:'按对应衣身图片比较色调与结构后的结论'}))})});return input;
}
test('ERP四个颜色数组与模型图片交集严格对齐，备注不混淆待核对和不供',async()=>{
 const input=await mappedArgs(),copy=structuredClone(input.facts),result=buildPayload(input);
 assert.deepEqual(result.payload.colors,['浅灰色']);assert.deepEqual(result.payload.colorNo,['LIGHT']);assert.deepEqual(result.payload.colorPic,['light.jpg']);assert.deepEqual(result.payload.colorRemark,['淘宝：浅灰']);
 assert.deepEqual(result.payload.sizeCategory,['M','L']);assert.deepEqual(result.payload.sizeList.map(r=>r.size),['M','L']);assert.deepEqual(input.facts,copy);
 assert.ok(!result.missing.some(r=>/颜色库/.test(r)));const remark=result.payload.suitPicInfo[0].remark;
 assert.match(remark,/颜色对应.*浅灰色↔浅灰/);assert.match(remark,/颜色待核对.*蓝色/);assert.match(remark,/交集外淘宝颜色：红色/);assert.doesNotMatch(remark,/供应商不供/);
});
test('零交集或淘宝规格缺失阻止提交；ERP颜色编号不唯一仍然阻止',async()=>{
 const input=await mappedArgs(),empty=buildPayload({...input,collection:{...input.collection,colors:[],sizes:[]}});assert.ok(empty.missing.some(r=>/颜色暂无已确认交集/.test(r)));assert.ok(empty.missing.some(r=>/淘宝采集尺码缺失/.test(r)));assert.deepEqual(empty.payload.colors,[]);assert.deepEqual(empty.payload.sizeCategory,[]);
 const conflict=buildPayload({...input,colors:[...input.colors,{colorName:'浅灰',colorId:'OTHER',colorStatus:1}]});assert.ok(conflict.missing.includes('颜色库未匹配：浅灰色'));assert.deepEqual(conflict.payload.colorNo,['']);
});
test('同名也可以被模型排除，名称与色系不同也不阻止实际图片匹配',async()=>{
 const sameName=await visual(['黑色'],'黑色',{verdict:'different'});assert.equal(sameName.calls.length,1);assert.deepEqual(sameName.plan.matches,[]);assert.equal(sameName.plan.unmatched[0].state,'outside');
 const namesDiffer=await visual(['浅灰色'],'深灰色');assert.equal(namesDiffer.calls.length,1);assert.equal(namesDiffer.plan.matches.length,1);
 const hueNamesDiffer=await visual(['蓝色'],'红色');assert.equal(hueNamesDiffer.calls.length,1);assert.equal(hueNamesDiffer.plan.matches.length,1);
});
test('多个分批覆盖全部档口颜色，后批次的竞争匹配和图片失败不能当成唯一交集',async()=>{
 const supplierNames=['黑色','白色','红色','蓝色','宝蓝色'],collectionColors=[{name:'蓝色',image:'taobao.jpg'}],supplierOptions=supplierNames.map((name,i)=>({name,image:'supplier-'+i+'.jpg'}));
 for(const scenario of ['last','multiple','failed']){
  const calls=[];const plan=await alignColors({supplierNames,collectionColors,supplierOptions,download:async url=>scenario==='failed'&&url==='supplier-4.jpg'?null:'data:'+url,invoke:async request=>{calls.push(request);return{matches:request.data.suppliers.map(row=>({marketplaceId:'taobao_0',supplierId:row.id,verdict:(scenario!=='failed'&&row.id==='supplier_4'||scenario!=='last'&&row.id==='supplier_0')?'same':'different',confidence:.98,reason:'已对照双方衣身图片进行颜色与款式核对'}))};}});
  assert.ok(calls.every(c=>c.images.length<=5));
  if(scenario==='last'){assert.equal(calls.length,2);assert.equal(plan.matches[0].supplierId,'supplier_4');assert.equal(calls.flatMap(c=>c.data.suppliers).length,5);}
  else{assert.deepEqual(plan.matches,[]);assert.equal(plan.unmatched[0].state,'pending');}
 }
});
