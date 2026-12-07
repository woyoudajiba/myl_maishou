const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os'),crypto=require('node:crypto');
const {chromium}=require('playwright'),{BuyerWorkflow}=require('../desktop/buyer-workflow'),{createBuyerProviders}=require('../desktop/buyer-providers'),root=path.resolve(__dirname,'..');

test('互拓映射页补读原淘宝SKU色图，沿用同一任务资料并生成AI颜色建议',{timeout:30000},async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'taobao-color-refresh-ui-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const workflow=new BuyerWorkflow({dataDir:dir});await workflow.load();
 const url='https://item.taobao.com/item.htm?id=1101947736826',created=await workflow.create({sourceType:'taobao',sourceUrl:url,sourceTitle:'加绒弯刀裤'}),task=workflow.task(created.id);
 const main='https://img.alicdn.com/main.jpg',detail='https://img.alicdn.com/detail.jpg',supplierColor='https://imgcdn.wsy.com/paris-grey.jpg';
 await workflow.patchAutomation(task.id,{step:'mapping',state:'attention',enabled:true,marketplace:{url,confirmedSame:true},source:{title:'加绒弯刀裤',images:[main],url},supplier:{platform:'zwd',detailUrl:'https://gz.17zwd.com/item/166826774'},supplierDetails:{url:'https://gz.17zwd.com/item/166826774',title:'弯刀裤',images:[supplierColor,detail],imageGroups:{main:[supplierColor],colors:[],details:[detail]},colorOptions:[{name:'花色',image:supplierColor}]},facts:{articleNo:'ZX8678',supplierName:'香克斯男装',cost:55,warehouse:'GZ',colors:['花色'],sizes:['M','2XL','3XL','4XL'],materials:[{name:'棉',rate:62.6},{name:'聚酯纤维/涤纶',rate:37.4}],fork:0,sizePic:supplierColor,missing:[]},supplierMapping:{supplierName:'多格龙堡男装',supplierAb:'DGLGNZ',storeHouse:'GZ',method:'manual'},collection:{origin:'taobao_browser',sourceUrl:url,externalId:'1101947736826',title:'加绒弯刀裤',images:[main,detail],imageGroups:{main:[main],colors:[],details:[detail]},colors:[],sizes:['M','2XL','3XL','4XL']},collectionExternalId:'1101947736826',collectionPolling:{source:'taobao_browser',state:'ready'},mapped:{mapping:{productTypeName:'休闲裤',pallet:'休闲',company:'厦门',industry:'男装',season:'秋冬',technology:'免烫处理',style:'美式休闲',ageState:['18-24'],sizeType:'国际码',storeHouse:'广州仓',extendedAttributes:{厚度:'加绒加厚款',裤型:'阔腿裤',服装版型:'宽松型'}},missing:['请确认至少一组图片颜色对应']}});
 const commands=[];let callbackDone=false,providers;
 const bridge={snapshot:()=>({browserCommands:commands,browserClient:{state:'ready',taobaoGallery:true},lastBrowserSeen:new Date().toISOString()}),enqueueBuyerBrowser:async input=>{const command={...input,id:crypto.randomUUID(),kind:input.kind,status:'queued',createdAt:new Date().toISOString(),supplierRevision:0};commands.push(command);return command;},failBuyerBrowserCommand:async id=>{const command=commands.find(row=>row.id===id);if(command)command.status='failed';return true;}};
 const dictionaries=[['pallet_infos','休闲'],['industry','男装'],['season','秋冬'],['warehouse_infos','广州仓'],['product_style','美式休闲'],['ages','18-24'],['international_code','M'],['material_composition','棉']].map(([dictType,label])=>({dictType,label,value:label}));
 const controls=[{category:{休闲裤:{基础:['厚度','裤型','服装版型']}},control:{厚度:{type:'select',required:1,option:['加绒加厚款']},裤型:{type:'select',required:1,option:['阔腿裤']},服装版型:{type:'select',required:1,option:['宽松型']}}},{}];
 providers=createBuyerProviders({workflow,bridge,settings:{value:{},catalogs:async()=>({categories:[{categoryName:'休闲裤',categoryAb:'XXK',status:1}],dictionaries}),erp:async()=>({controls:async()=>controls})},model:()=>({endpoint:'https://model.fixture/chat/completions',model:'fixture'})});
 t.mock.method(require('node:dns/promises'),'lookup',async()=>[{address:'93.184.216.34',family:4}]);
 const picture=await fs.readFile(path.join(root,'fixtures/supplier-6803-photo.jpg'));
 t.mock.method(globalThis,'fetch',async(url,options={})=>{
  if(String(url).endsWith('.jpg'))return new Response(picture,{headers:{'content-type':'image/jpeg'}});
  const request=JSON.parse(options.body),input=JSON.parse(request.messages[1].content[0].text);
  const matches=input.suppliers.map(supplier=>({
   marketplaceId:input.marketplace[0].id,supplierId:supplier.id,verdict:'same',confidence:.98,
   reason:'两张图片中的裤装颜色主体均为浅灰色'
  }));
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({matches})}}]});
 });
 const browser=await chromium.launch({channel:'chromium',headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1180,height:900}});await page.route('https://**/*',route=>route.fulfill({contentType:'image/jpeg',body:picture}));
 await page.setContent('<main style="padding:24px;max-width:1100px;margin:auto"><section id="exceptions"></section></main>');await page.addStyleTag({path:path.join(root,'desktop/style.css')});
 await page.exposeFunction('readForm',()=>providers.mappingExceptionForm(task));
 await page.exposeFunction('saveForm',input=>providers.saveMappingExceptions(task,input,'测试买手'));
 await page.exposeFunction('queueColorRefresh',async(_id,input)=>{
  const queued=await providers.analyzeMappingColors(task,{...input,browserRefresh:true});
  assert.equal(queued.colorRefreshState,'waiting');
  const command=commands.at(-1);assert.equal(command.slot,'taobao-color-refresh');
  return{queued:true,...queued};
 });
 await page.exposeFunction('snapshot',async()=>{
  if(commands.length&&!callbackDone){callbackDone=true;const command=commands.at(-1);
   await providers.onBrowserResult(command,{url,title:'加绒弯刀裤',images:[main,detail,'https://img.alicdn.com/paris-grey-sku.jpg'],imageGroups:{main:[],colors:['https://img.alicdn.com/paris-grey-sku.jpg'],details:[]},colors:['巴黎灰加绒'],colorOptions:[{name:'巴黎灰加绒',image:'https://img.alicdn.com/paris-grey-sku.jpg'}],selectedColors:['巴黎灰加绒'],sizes:['M','L','XL','2XL','3XL','4XL'],quality:{state:'complete',imageCoverage:{detailImages:0,placeholders:0,complete:true}}},'');
  }
  const saved=task.automation.checkpoints?.['taobao-color-refresh'];
  return{buyerTasks:[{id:task.id,taobaoColorRefresh:saved?.result?{state:'ready'}:saved?.error?{state:'failed',error:saved.error}:{state:'waiting'}}]};
 });
 await page.evaluate(()=>{window.desktop={mappingExceptions:()=>window.readForm(),saveMappingExceptions:(_id,input)=>window.saveForm(input),refreshTaobaoColorImages:(_id,input)=>window.queueColorRefresh(_id,input),snapshot:()=>window.snapshot(),analyzeMappingColors:(_id,input)=>providersAnalyze(_id,input)};window.FindImageViewer={open:()=>{}};});
 await page.exposeFunction('providersAnalyze',(_id,input)=>providers.analyzeMappingColors(task,input));
 await page.addScriptTag({path:path.join(root,'desktop/size-order.js')});await page.addScriptTag({path:path.join(root,'desktop/mapping-exceptions-renderer.js')});
 await page.evaluate(id=>MappingExceptionsUI.mount({id},document.querySelector('#exceptions'),()=>{},async()=>{}),task.id);
 await page.locator('.mapping-refresh-browser-colors').click();
 await page.waitForFunction(()=>document.querySelector('.mapping-color-status')?.textContent.includes('已从淘宝SKU补入'),{},{timeout:12000});
 assert.match(await page.locator('.mapping-save-status').textContent(),/已从淘宝SKU补入/);
 assert.equal(callbackDone,true);assert.deepEqual(task.automation.collection.colors.map(row=>row.name),['巴黎灰加绒']);
 assert.ok(task.automation.collection.images.includes('https://img.alicdn.com/paris-grey-sku.jpg'));
 assert.ok(task.automation.collection.images.includes(detail));assert.equal(task.automation.step,'mapping');
 assert.equal(task.automation.collectionExternalId,'1101947736826');
 assert.match(await page.locator('.mapping-marketplace-colors').textContent(),/巴黎灰加绒/);
 assert.equal(await page.locator('.mapping-marketplace-colors img').count(),1);
});
