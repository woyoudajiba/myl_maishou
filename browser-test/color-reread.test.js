const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises');
const {chromium}=require('playwright'),{createBuyerProviders}=require('../desktop/buyer-providers'),root=path.resolve(__dirname,'..');

test('补读按钮恢复备注中的两张淘宝色图，显示AI预填，保留进行中的属性输入并一次确认',{timeout:25000},async t=>{
 const picture=await fs.readFile(path.join(root,'fixtures/supplier-6803-photo.jpg')),erpPics=['https://hutuo-erp.oss-cn-shenzhen.aliyuncs.com/info/20261117/aaaaaaaa.jpg','https://hutuo-erp.oss-cn-shenzhen.aliyuncs.com/info/20261117/bbbbbbbb.jpg'];
 const task={id:'color-reread-ui',sourceUrl:'https://item.taobao.com/item.htm?id=1027663372901',automation:{step:'mapping',state:'attention',enabled:true,supplier:{detailUrl:'https://www.wsy.com/item.htm?id=21818240'},marketplace:{url:'https://item.taobao.com/item.htm?id=1027663372901'},facts:{articleNo:'HK9570',colors:['黑色','蓝色'],sizes:['M'],materials:[{name:'棉',rate:100}]},supplierDetails:{images:['https://imgcdn.wsy.com/black.jpg','https://imgcdn.wsy.com/blue.jpg'],colorOptions:[{name:'黑色',image:'https://imgcdn.wsy.com/black.jpg'},{name:'蓝色',image:'https://imgcdn.wsy.com/blue.jpg'}]},collectionExternalId:'1027663372901',collection:{externalId:'1027663372901',images:['https://img.alicdn.com/main.jpg'],sizes:['M'],colors:[]},mapped:{mapping:{productTypeName:'休闲裤',pallet:'休闲',industry:'男装',season:'秋季',style:'休闲',ageState:['青年'],sizeType:'国际码',extendedAttributes:{弹力:'无弹'}},missing:['颜色不能为空']}}};
 const workflow={task:()=>task,patchAutomation:async(_,patch)=>{task.automation={...task.automation,...patch};}};
 task.automation.supplierMapping={supplierName:'测试档口',supplierAb:'CSDK'};
 let reads=0,modelCalls=0,ready=false,releaseRead,continued=0,saveCalls=0,allowSecondImage=false;
 const client={controls:async()=>[{category:{休闲裤:{基础:['弹力']}},control:{弹力:{type:'select',required:1,option:['无弹','微弹']}}},{}],getCollection:async()=>{reads++;if(!ready)return{title:'商品',externalId:'1027663372901',productData:{main_pic:'https://img.alicdn.com/main.jpg',colors:',',color_pic:'',color_remark:''}};await new Promise(resolve=>releaseRead=resolve);return{title:'商品',externalId:'1027663372901',productData:{main_pic:'https://img.alicdn.com/main.jpg',colors:',',color_pic:erpPics.join(','),color_remark:'2622-复古蓝,2622-浅蓝'}};}};
 const dictionaries=[['pallet_infos','休闲'],['industry','男装'],['season','秋季'],['product_style','休闲'],['ages','青年'],['material_composition','棉']]
  .map(([dictType,label])=>({dictType,label,value:label}));
 const providers=createBuyerProviders({workflow,bridge:{},settings:{value:{},catalogs:async()=>({categories:[{categoryName:'休闲裤',categoryAb:'XXK',status:1}],dictionaries}),erp:async()=>client},model:()=>({endpoint:'https://model.fixture/chat/completions',model:'fixture'})});
 t.mock.method(require('node:dns/promises'),'lookup',async()=>[{address:'93.184.216.34',family:4}]);
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(String(url).includes('.jpg'))return new Response(picture,{headers:{'content-type':'image/jpeg'}});
  const data=JSON.parse(JSON.parse(options.body).messages[1].content[0].text);modelCalls++;
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({matches:data.suppliers.map(s=>({marketplaceId:data.marketplace[0].id,supplierId:s.id,verdict:s.id==='supplier_1'?'same':'different',confidence:.98,reason:s.id==='supplier_1'?'图中均为同样蓝色牛仔面料':'图中黑色与蓝色明显不同'}))})}}]});
 });
 const browser=await chromium.launch({channel:'chromium',headless:true});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1160,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://**/*',route=>route.request().url()===erpPics[1]&&!allowSecondImage
  ?route.abort()
  :route.fulfill({contentType:'image/jpeg',body:picture}));
 await page.setContent('<main style="padding:24px;max-width:1050px;margin:auto"><section id="exceptions"></section></main>');await page.addStyleTag({path:path.join(root,'desktop/style.css')});
 await page.exposeFunction('readForm',()=>providers.mappingExceptionForm(task));await page.exposeFunction('analyzeColors',input=>providers.analyzeMappingColors(task,input));
 await page.exposeFunction('saveForm',input=>{saveCalls++;return providers.saveMappingExceptions(task,input,'吴少凡');});
 await page.exposeFunction('continued',()=>{continued++;});
 await page.evaluate(()=>{window.desktop={mappingExceptions:()=>window.readForm(),analyzeMappingColors:(_id,input)=>window.analyzeColors(input),saveMappingExceptions:(_id,input)=>window.saveForm(input)};window.FindImageViewer={open:()=>{}};});await page.addScriptTag({path:path.join(root,'desktop/size-order.js')});await page.addScriptTag({path:path.join(root,'desktop/mapping-exceptions-renderer.js')});await page.evaluate(()=>MappingExceptionsUI.mount({id:'color-reread-ui'},document.querySelector('#exceptions'),()=>window.continued()));
 await page.locator('.mapping-refresh-colors').click();await page.waitForFunction(()=>document.querySelector('.mapping-color-status').textContent.includes('没有返回'));assert.equal(modelCalls,0);await page.locator('[type=submit]').click();await page.waitForFunction(()=>document.querySelector('.mapping-save-status').textContent.includes('待补'));assert.equal(continued,0);
 ready=true;await page.locator('.mapping-refresh-colors').click();await page.waitForFunction(()=>document.querySelector('.mapping-color-status').textContent.includes('正在补读'));
 await page.locator('[data-exception-name=弹力]').selectOption('微弹');while(!releaseRead)await new Promise(resolve=>setTimeout(resolve,10));releaseRead();
 await page.waitForFunction(()=>document.querySelectorAll('.mapping-marketplace-colors figure').length===2);
 await page.waitForFunction(url=>[...document.querySelectorAll('.mapping-marketplace-colors img')].some(img=>img.src===url&&img.complete&&!img.naturalWidth),erpPics[1]);
 assert.match(await page.locator('.mapping-color-status').textContent(),/读到 2 张/);
 assert.match(await page.locator('[data-output-color=supplier_1]').textContent(),/复古蓝.*浅蓝/s);
 const savesBeforeColorCheck=saveCalls;
 await page.getByRole('button',{name:'确认颜色与资料并继续',exact:true}).click();
 assert.match(await page.locator('.mapping-save-status').textContent(),/淘宝「2622-浅蓝」的色图尚未加载成功/);
 assert.equal(saveCalls,savesBeforeColorCheck);
 assert.equal(continued,0);
 allowSecondImage=true;
 await page.getByRole('button',{name:'重试加载色图',exact:true}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll('.mapping-marketplace-colors img,.mapping-supplier-colors > .mapping-source-color img')].every(img=>img.complete&&img.naturalWidth));
 assert.equal(await page.locator('[data-exception-name=弹力]').inputValue(),'微弹');
 assert.match(await page.locator('[data-output-color=supplier_1]').textContent(),/复古蓝.*浅蓝/s);
 assert.equal(reads,2);
 await page.getByRole('button',{name:'供应商 黑色',exact:true}).click();
 await page.getByRole('button',{name:'淘宝 2622-复古蓝',exact:true}).click();
 await page.locator('.mapping-reload').click();
 assert.match(await page.locator('[data-output-color=supplier_0]').textContent(),/最终色名 黑色.*淘宝 2622-复古蓝/s);
 await page.locator('.mapping-analyze').click();
 await page.waitForFunction(()=>!document.querySelector('.mapping-analyze').disabled);
 assert.match(await page.locator('[data-output-color=supplier_0]').textContent(),/复古蓝/);
 assert.equal(await page.locator('[data-exception-name=弹力]').inputValue(),'微弹');
 await page.getByRole('button',{name:'取消淘宝 2622-复古蓝 的配对',exact:true}).click();
 assert.equal(await page.locator('[data-output-color=supplier_0]').count(),0);
 assert.doesNotMatch(await page.locator('[data-output-color=supplier_1]').textContent(),/复古蓝/);
 await page.locator('.mapping-use-ai').click();
 assert.match(await page.locator('[data-output-color=supplier_1]').textContent(),/复古蓝.*浅蓝/s);
 await page.getByRole('button',{name:'采用淘宝色名 2622-浅蓝',exact:true}).click();
 const output=page.locator('[data-output-color=supplier_1]');
 assert.match(await output.textContent(),/最终色名 2622-浅蓝/);
 assert.equal(await output.locator('img').getAttribute('src'),erpPics[1]);
 await page.locator('.mapping-reload').click();
 await page.getByRole('button',{name:'采用淘宝色名 2622-浅蓝',exact:true,pressed:true}).waitFor();
 const qa=path.join(root,'output/qa/hangzhou-color-2026-11-23');await fs.mkdir(qa,{recursive:true});await page.locator('.mapping-color-review').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(qa,'recovered-taobao-color-images.png')});await page.setViewportSize({width:800,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(qa,'recovered-taobao-color-images-800.png')});
 await page.evaluate(()=>{window.desktop.saveMappingExceptions=async(_id,input)=>{await window.saveForm(input);return{saved:true,continued:false,message:'资料已保存。模拟在线表暂时无法连接',missing:[]};};window.desktop.retryBuyerAuto=async()=>({scope:'single'});});await page.locator('[type=submit]').click();await page.locator('.mapping-retry-continue').waitFor();assert.equal(continued,0);assert.match(await page.locator('.mapping-save-status').textContent(),/资料已保存.*模拟在线表暂时无法连接/);assert.equal(task.automation.manualMappingCorrections.attributes.弹力,'微弹');await page.locator('.mapping-retry-continue').click();assert.equal(continued,1);assert.equal(task.automation.manualMappingCorrections.attributes.弹力,'微弹');assert.equal(task.automation.manualMappingCorrections.colorPairs.length,2);assert.deepEqual(task.automation.manualMappingCorrections.colorPairs[1],{supplierId:'supplier_1',marketplaceId:'taobao_1',nameSource:'marketplace'});assert.equal(task.automation.manualMappingCorrections.actor,'吴少凡');assert.deepEqual(errors,[]);
});
