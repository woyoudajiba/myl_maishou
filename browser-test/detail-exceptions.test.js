const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {_electron}=require('playwright'),{profileId}=require('../desktop/accounts');const root=path.resolve(__dirname,'..');
test('已预填字段可核对，供应商缺色卡时可从图库选图、恢复暂存并保存',{timeout:35000},async t=>{
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'detail-exception-')),profile=path.join(temp,'profile'),user={id:'exception-ui',username:'exception-ui',displayName:'吴少凡'},id=crypto.randomUUID(),dir=path.join(profile,'profiles',profileId(user)),image=await fs.readFile(path.join(root,'fixtures/supplier-6803-photo.jpg'));let app;
 t.after(async()=>{await app?.close();await fs.rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 const task={id,sourceType:'taobao',sourceUrl:'https://item.taobao.com/item.htm?id=12345678',sourceTitle:'待补弹力及颜色的休闲裤',articleNo:'HK9570',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),events:[],automation:{enabled:true,state:'attention',step:'mapping',error:'供应商与淘宝颜色暂无已确认交集；类别必填：弹力；颜色不能为空',missing:['类别必填：弹力','颜色不能为空'],supplier:{platform:'wsy',detailUrl:'https://www.wsy.com/item.htm?id=21818240',shopName:'当前商家'},supplierDetails:{url:'https://www.wsy.com/item.htm?id=21818240',title:'休闲裤',shopName:'牛仔很忙旗舰店',images:['https://imgcdn.wsy.com/detail.jpg','https://imgcdn.wsy.com/blue.jpg'],colorOptions:[{name:'黑色',image:'https://imgcdn.wsy.com/black.jpg'},{name:'蓝色',image:''}]},facts:{articleNo:'HK9570',supplierName:'牛仔很忙旗舰店',cost:40,colors:['黑色','蓝色'],sizes:['M'],materials:[{name:'棉',rate:100}],fork:0,sizePic:'https://imgcdn.wsy.com/size.jpg'},collection:{externalId:'12345678',title:'套图',colors:[{name:'浅黑',image:'https://img.alicdn.com/black.jpg'}],sizes:['M']},source:{images:[]},mapped:{mapping:{productTypeName:'休闲裤',industry:'男装',season:'秋季',style:'休闲',pallet:'休闲',sizeType:'国际码',ageState:['青年'],extendedAttributes:{弹力:''}},missing:['类别必填：弹力','颜色不能为空'],evidence:{skuIntersection:{colors:[],sizes:['M'],supplierOnly:['黑色','蓝色']}}},checkpoints:{},searchCandidates:[{detailUrl:'https://www.17qcc.com/item/5142229.html',shopName:'鼎蒂威登工厂店'}],supplierChangeHistory:[{id:'h',at:'2026-11-18T06:39:48Z',actor:'吴少凡',articleNo:'K272',supplier:{detailUrl:'https://www.17qcc.com/item/5142229.html'}}]}};
 const replacement='https://imgcdn.wsy.com/alternate-blue.jpg';
 task.automation.supplierDetails.images.push(replacement);
 task.automation.marketplace={url:task.sourceUrl};
 const supplierSizes=['S','M','L','XL','2XL'];
 task.automation.facts.sizes=supplierSizes;
 task.automation.collection.sizes=['4XL'];
 task.automation.supplierMapping={supplierName:'牛仔很忙旗舰店',supplierAb:'NZHM'};
 const {colorSignature}=require('../desktop/mapping-exceptions'),{planColors,marketplaceColors}=require('../desktop/sku-intersection');task.automation.facts.materials=[{name:'棉',rate:49.5},{name:'聚酯纤维/涤纶',rate:34.2},{name:'再生纤维素纤维',rate:13.3},{name:'其他材质',rate:3}];const plan=planColors(task.automation.facts.colors,marketplaceColors(task.automation.collection));plan.matches=[{supplierId:'supplier_0',marketplaceId:'taobao_0',method:'image',reason:'衣身颜色与结构一致'}];plan.unmatched=[];task.automation.colorAlignmentReview={signature:colorSignature(task),plan,state:'ready'};await fs.mkdir(dir,{recursive:true});await fs.writeFile(path.join(dir,'buyer-tasks.json'),JSON.stringify({tasks:[task],automationPaused:true}));const bootstrap=path.join(temp,'main.cjs');await fs.writeFile(bootstrap,"const{app}=require('electron');app.setPath('userData',"+JSON.stringify(profile)+");require("+JSON.stringify(path.join(root,'desktop/main.js'))+");");const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;app=await _electron.launch({executablePath:process.env.PC_QA_EXECUTABLE||path.join(root,'desktop/node_modules/electron/dist/electron.exe'),args:process.env.PC_QA_EXECUTABLE?['--user-data-dir='+profile]:[bootstrap],env});const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));await app.context().route('https://**/*',r=>['/black.jpg','/blue.jpg','/alternate-blue.jpg'].some(file=>r.request().url().endsWith(file))?r.fulfill({contentType:'image/jpeg',body:image}):r.abort());
 await app.evaluate(({app},{user,root,supplierSizes})=>{
  globalThis.businessWrites=0;
  globalThis.fetch=async(url,options={})=>{
   const target=String(url);
   if(target.startsWith('https://wsfile.cn/myladmin/api/auth/')){
    return Response.json(target.endsWith('/login')
     ?{user,token:'fixture',expiresAt:new Date(Date.now()+3600000).toISOString()}
     :{user,ok:true});
   }
   if(target.endsWith('/erp-config/me'))return Response.json({ready:false});
   if(options.method==='POST'&&!target.includes('/vision/')&&!target.includes('chat/completions'))businessWrites++;
   throw Error('界面回归不调用正式业务');
  };
  const runtimeRoot=app.isPackaged?app.getAppPath():root;
  const requireApp=process.getBuiltinModule('node:module').createRequire(runtimeRoot+'/package.json');
  const {BuyerSettings}=requireApp(runtimeRoot+'/desktop/buyer-settings.js');
  const dictionaries=[
   ['industry','男装'],['season','秋季'],['product_style','休闲'],['pallet_infos','休闲'],['ages','青年'],
   ...['棉','聚酯纤维','再生纤维素纤维','其他材质'].map(label=>['material_composition',label]),
   ...supplierSizes.map(label=>['international_code',label])
  ].map(([dictType,label])=>({dictType,label,value:label}));
  BuyerSettings.prototype.catalogs=async()=>({categories:[{categoryName:'休闲裤',categoryAb:'XXK',status:1}],dictionaries});
  BuyerSettings.prototype.erp=async()=>({
   controls:async()=>[{category:{休闲裤:{基础:['弹力','里料材质','里料材质成分含量']}},control:{
    弹力:{type:'select',required:1,option:['无弹','微弹','高弹']},
    里料材质:{type:'material_select'},
    里料材质成分含量:{type:'select',option:['89%-95%(含)','95%及以上']}
   }},{}],
   supplierDirectory:async()=>[],
   suppliers:async()=>[]
  });
 },{user,root,supplierSizes});
 await app.evaluate(({app},root)=>{
  const runtimeRoot=app.isPackaged?app.getAppPath():root;
  const requireApp=process.getBuiltinModule('node:module').createRequire(runtimeRoot+'/package.json');
  const {BuyerEngine}=requireApp(runtimeRoot+'/desktop/buyer-engine.js');
  // Check real save and scheduling without dispatching a submission to ERP.
  BuyerEngine.prototype.kick=function(){};
 },root);
 await page.locator('#username').fill(user.username);await page.locator('#password').fill('fixture');await page.locator('#loginButton').click({noWaitAfter:true});await page.locator('#appShell').waitFor({state:'visible'}).catch(async error=>{console.log('isolated login diagnostics',JSON.stringify({message:await page.locator('#loginMessage').textContent(),button:await page.locator('#loginButton').textContent(),pageErrors:errors}));throw error;});await page.locator('[data-buyer-tab=progress]').click();await page.locator('.buyer-auto-detail').click();await page.locator('.mapping-exception-form').waitFor();assert.match(await page.locator('.mapping-prefill-status').textContent(),/已载入预填资料/);assert.equal(await page.locator('[data-exception-name=season]').inputValue(),'秋季');assert.equal(await page.locator('.mapping-invalid').count(),0);assert.equal(await page.locator('[data-exception-name=material_1]').count(),0);assert.equal(await page.locator('.mapping-dynamic [data-exception-name="弹力"]').isVisible(),true);assert.equal(await page.locator('#buyerSupplierHistory').isVisible(),false);assert.equal(await page.locator('#buyerDetailTrack').isVisible(),false);assert.equal(await page.locator('#buyerSupplyFactsForm').isVisible(),false);assert.equal(await page.locator('[data-exception-name=里料材质]').inputValue(),'棉');assert.equal(await page.locator('[data-exception-name=里料材质成分含量]').inputValue(),'95%及以上');assert.match(await page.locator('.mapping-default-note').textContent(),/主成分最高/);
 await app.evaluate((_,image)=>{const previous=globalThis.fetch;let attempts=0;globalThis.fetch=async(url,options)=>String(url)==='https://imgcdn.wsy.com/detail.jpg'?(++attempts===1?new Response('',{status:503}):new Response(Buffer.from(image,'base64'),{headers:{'content-type':'image/jpeg'}})):previous(url,options);process.getBuiltinModule('node:dns/promises').lookup=async()=>[{address:'93.184.216.34',family:4}];},image.toString('base64'));await page.locator('[data-detail-section=candidates]').click();await page.locator('.buyer-detail-gallery-retry').waitFor({state:'visible'});assert.match(await page.locator('[data-detail-image-index="0"]').textContent(),/点击重试/);await page.locator('.buyer-detail-gallery-retry').click();await page.locator('[data-detail-image-index="0"] img').waitFor();await page.locator('[data-detail-image-index="0"]').click();await page.locator('#buyerGalleryImageDialog').waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('#buyerGalleryImageDialog img').naturalHeight>420);await page.locator('#buyerGalleryImageDialog .image-viewer-close').click();await page.locator('[data-detail-section=overview]').click();
 await page.locator('.mapping-dynamic [data-exception-name="弹力"]').selectOption('微弹');assert.match(await page.locator('[data-output-color=supplier_0]').textContent(),/最终色名 黑色.*淘宝 浅黑/s);assert.equal(await page.locator('.mapping-supplier-colors > .mapping-source-color').count(),2);assert.equal(await page.locator('.mapping-marketplace-colors figure').count(),1);await page.waitForFunction(()=>[...document.querySelectorAll('.mapping-color-review img')].filter(img=>!img.closest('.mapping-supplier-gallery')).every(img=>img.complete&&img.naturalWidth>0));assert.match(await page.locator('.mapping-color-status').textContent(),/AI预填/);
 await page.getByRole('button',{name:'淘宝 浅黑',exact:true}).click();
 await page.getByRole('button',{name:'供应商 蓝色',exact:true}).click();
 const picker=page.getByRole('dialog',{name:'为蓝色选择参考图',exact:true});
 await picker.waitFor({state:'visible'});
 const selectReference=async index=>{
  const button=picker.getByRole('button',{name:'用商品图 '+(index+1)+' 作为参考图',exact:true});
  await button.scrollIntoViewIfNeeded();
  await page.waitForFunction(index=>{
   const img=document.querySelector('.mapping-reference-dialog [data-reference-index="'+index+'"]')?.closest('figure')?.querySelector('img');
   return img?.complete&&img.naturalWidth>0;
  },index);
  await button.click();
  await picker.waitFor({state:'hidden'});
 };
 await selectReference(1);
 const changeReference=page.getByRole('button',{name:'为蓝色更换参考图',exact:true});
 await changeReference.click();
 await picker.waitFor({state:'visible'});
 assert.match(await picker.textContent(),/商品图 2 · 当前参考图/);
 await picker.getByRole('button',{name:'取消',exact:true}).click();
 await picker.waitFor({state:'hidden'});
 assert.equal(await page.locator('[data-color-id=supplier_1] img').getAttribute('src'),'https://imgcdn.wsy.com/blue.jpg');
 await changeReference.click();
 await selectReference(2);
 assert.equal(await page.locator('[data-color-id=supplier_1] img').getAttribute('src'),replacement);
 await page.locator('.mapping-reload').click();await page.locator('[data-output-color=supplier_1]').waitFor();assert.equal(await page.locator('[data-exception-name="弹力"]').inputValue(),'微弹');
 await page.locator('[data-exception-name="弹力"]').selectOption('');await page.locator('.mapping-exception-form [type=submit]').click();assert.equal(await page.locator('[data-exception-name="弹力"]').getAttribute('aria-invalid'),'true');assert.match(await page.locator('.mapping-missing').textContent(),/请填写弹力/);await page.locator('[data-exception-name="弹力"]').selectOption('微弹');assert.doesNotMatch(await page.locator('.mapping-missing').textContent(),/弹力/);
 await page.locator('#buyerAutoDetailClose').click();await page.locator('#buyerUnsavedDialog').waitFor({state:'visible'});await page.locator('[data-choice=stay]').click();assert.equal(await page.locator('#buyerAutoDetailDialog').isVisible(),true);
 await page.locator('#buyerAutoDetailClose').click();await page.locator('#buyerUnsavedDialog [data-choice=save]').click();await page.locator('#buyerAutoDetailDialog').waitFor({state:'hidden'});await page.locator('.buyer-auto-detail').click();await page.locator('.mapping-exception-form').waitFor();assert.match(await page.locator('[data-output-color=supplier_1]').textContent(),/最终色名 蓝色.*淘宝 浅黑/s);assert.equal(await page.locator('[data-exception-name="弹力"]').inputValue(),'微弹');
 const qa=path.join(root,'output/qa/hangzhou-color-2026-11-23');await fs.mkdir(qa,{recursive:true});await page.locator('#buyerAutoDetailBody').evaluate(node=>node.scrollTop=0);await page.screenshot({path:path.join(qa,'current-required-fields.png')});await page.locator('.mapping-color-review').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(qa,'color-ai-review.png')});await page.waitForTimeout(2100);assert.equal(await page.locator('[data-exception-name="弹力"]').inputValue(),'微弹');await page.locator('[data-detail-section=history]').click();assert.match(await page.locator('#buyerSupplierHistory').textContent(),/鼎蒂威登工厂店 → 牛仔很忙旗舰店/);assert.match(await page.locator('#buyerSupplierHistory').textContent(),/HK9570/);await page.screenshot({path:path.join(qa,'supplier-transitions.png')});await page.locator('[data-detail-section=overview]').click();assert.equal(await page.locator('[data-exception-name="弹力"]').inputValue(),'微弹');
 await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(800,700));assert.equal(await page.locator('#buyerAutoDetailDialog').evaluate(node=>node.scrollWidth<=node.clientWidth),true);await page.locator('.mapping-exception-form').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(qa,'required-fields-800.png')});
 assert.match(await page.locator('.mapping-size-result').textContent(),/尺码没有交集/);
 assert.equal(await page.getByRole('button',{name:'保存已填资料',exact:true}).count(),1);
 await page.getByRole('button',{name:'保存已填资料',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.mapping-save-status')?.textContent.includes('供应商与淘宝尺码没有交集'),null,{timeout:5000}).catch(async error=>{
  console.log('Size save status:',await page.locator('.mapping-save-status').textContent());
  throw error;
 });
 const blocked=await page.evaluate(id=>window.desktop.buyerTaskDetail(id),id);
 assert.equal(blocked.automation.state,'attention');
 await page.getByLabel('从原商品核对的淘宝尺码').fill('S XL 2XL');
 assert.equal(await page.locator('.mapping-size-result').textContent(),'本次可提交尺码 S、M、L、XL、2XL');
 assert.equal(await page.locator('.mapping-size-supplement').textContent(),'淘宝断码，按档口可供尺码补入 M、L');
 await page.getByRole('button',{name:'供应商 黑色',exact:true}).click();
 assert.match(await page.locator('.mapping-color-instruction').textContent(),/已选供应商「黑色」/);
 assert.equal(await page.getByRole('button',{name:'确认颜色与资料并继续',exact:true}).count(),1);
 await page.getByRole('button',{name:'确认颜色与资料并继续',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('#buyerDetailNotice')?.textContent.includes('已安排继续处理当前商品'),null,{timeout:5000});
 const saved=await page.evaluate(id=>window.desktop.buyerTaskDetail(id),id);
 assert.equal(saved.automation.state,'queued');
 assert.deepEqual(saved.automation.manualMappingCorrections.verifiedMarketplaceSizes,['S','XL','2XL']);
 assert.deepEqual(saved.automation.collection.sizes,['4XL']);
 const {buyerAutomation}=await page.evaluate(()=>window.desktop.snapshot());
 assert.equal(buyerAutomation.paused,true);
 assert.deepEqual(buyerAutomation.singleTaskIds,[id]);
 assert.match(await page.locator('#buyerDetailNotice').textContent(),/已安排继续处理当前商品/);
 assert.equal(saved.automation.manualMappingCorrections.attributes.弹力,'微弹');assert.deepEqual(saved.automation.manualMappingCorrections.attributes.里料材质,['棉']);assert.equal(saved.automation.manualMappingCorrections.attributes.里料材质成分含量,'95%及以上');assert.deepEqual(saved.automation.manualMappingCorrections.colorPairs,[{supplierId:'supplier_1',marketplaceId:'taobao_0',supplierImageIndex:2}]);assert.equal(saved.automation.manualMappingCorrections.actor,'吴少凡');assert.equal(await app.evaluate(()=>businessWrites),0);assert.deepEqual(errors,[]);
});
