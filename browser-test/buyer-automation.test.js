const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {_electron,chromium}=require('playwright');
const {startFetchSafeServer}=require('../test/http-fixture');
const {launchPersistentContext}=require('./browser');
const root=path.resolve(__dirname,'..');
const packagedExecutable=process.env.PC_QA_EXECUTABLE;
async function runBuyerFlow(t, useMcp = false, crawlerFails = false) {
  const articleNo=crawlerFails?'26611-1':'ABC123';
  const expectedProductNo=(useMcp?'CS':'GZ')+'-CS-TEST-'+articleNo;
  const supplierSizes=useMcp?['S','M','L','XL','2XL']:['M','L'];
  const marketplaceSizes=useMcp?['S','XL','2XL']:['M','L'];
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'auto-buyer-e2e-'));let app,tableService,web,extension,tableOrigin='',tableId;
  t.after(async()=>{await extension?.close();await web?.close();await app?.close();await tableService?.close();await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  if(useMcp){
    const {createOnlineTableServer}=await import('../table-server/server.mjs');
    tableService=createOnlineTableServer({port:0,dataDir:path.join(dir,'tables'),authUrl:'https://fixture.test/me',
      fetchImpl:async(_url,{headers})=>Response.json({user:{id:headers.Authorization.slice(7),displayName:'测试同事',isAdmin:headers.Authorization==='Bearer admin'}}),logger:{error(){}}});
    tableOrigin=await startFetchSafeServer(tableService);
    const created=await fetch(tableOrigin+'/api/tables',{method:'POST',headers:{Authorization:'Bearer admin','Content-Type':'application/json'},body:'{}'});
    assert.equal(created.status,201);
    tableId=(await created.json()).table.id;
  }
  const file=path.join(dir,'运营选品.csv');await fs.writeFile(file,'货号,套图链接\n'+articleNo+',https://item.taobao.com/item.htm?id=12345678');
  const bootstrap=path.join(dir,'main.cjs');
  await fs.writeFile(bootstrap,`const {app,dialog}=require('electron');app.setPath('userData',${JSON.stringify(path.join(dir,'profile'))});dialog.showOpenDialog=async()=>({canceled:false,filePaths:[${JSON.stringify(file)}]});dialog.showMessageBox=async()=>({response:1});require(${JSON.stringify(path.join(root,'desktop/main.js'))});`);
  const env={...process.env,PC_QA_LOCAL_ERP:'1'};delete env.ELECTRON_RUN_AS_NODE;app=await _electron.launch({executablePath:packagedExecutable||path.join(root,'desktop/node_modules/electron/dist/electron.exe'),args:packagedExecutable?[`--user-data-dir=${path.join(dir,'profile')}`]:[bootstrap],env});const page=await app.firstWindow();
  if(packagedExecutable)await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},file);
  const uiErrors=[];page.on('pageerror',error=>uiErrors.push(error.message));let browserImage;await app.context().route('https://**/*',route=>new URL(route.request().url()).hostname==='img.alicdn.com'&&browserImage?route.fulfill({status:200,contentType:'image/png',body:browserImage}):route.abort());
  const image=await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=900;canvas.height=1200;const ctx=canvas.getContext('2d');ctx.fillStyle='#e6ece9';ctx.fillRect(0,0,900,1200);ctx.fillStyle='#58706b';ctx.fillRect(260,100,380,1000);return canvas.toDataURL('image/png');});browserImage=Buffer.from(image.split(',')[1],'base64');
  await app.evaluate((_,{image,tableOrigin,useMcp,expectedProductNo,supplierSizes,marketplaceSizes,crawlerFails,articleNo})=>{
    process.getBuiltinModule('node:dns/promises').lookup=async()=>[{address:'93.184.216.34',family:4}];
    const collectionRealNow=Date.now.bind(Date);globalThis.autoCollectionClock=0;Date.now=()=>collectionRealNow()+autoCollectionClock;
    globalThis.autoFixture={models:0,factCalls:0,detailReviews:0,submits:0,converts:0,duplicateLookups:0,collection:false,draftConverted:false,payload:null,
      collectionPosts:0,uploads:[],uploadRejected:false};
    const dictionaries=[['warehouse_infos','GZ','广州仓'],['pallet_infos','leisure','休闲'],['industry','mens','男装'],['season','autumn','秋季'],['technology_infos','wash','水洗'],['product_style','casual','休闲'],['ages','adult','成年'],['suit_pic_source','qita','其他平台链接'],['material_composition','cotton','棉'],['international_code','M','M'],['international_code','L','L'],['company','0','厦门']].map(([dictType,value,label])=>({dictType,value,label}));
    dictionaries.push({dictType:'warehouse_infos',label:'常熟仓',value:'CS'});
    for(const label of supplierSizes.filter(size=>size!=='M'&&size!=='L'))dictionaries.push({dictType:'international_code',label,value:label});
    const actualFetch=globalThis.fetch;
    globalThis.fetch=async(url,options={})=>{
      const target=String(url);
      if(tableOrigin&&target.startsWith('https://wsfile.cn/maishou/api/online-table'))return actualFetch(target.replace('https://wsfile.cn/maishou/api/online-table',tableOrigin),options);
      if(target.startsWith('https://wsfile.cn/myladmin/api/auth/')){const user={id:'auto-qa',username:'auto-qa',displayName:'自动买手测试'};return Response.json(target.endsWith('/login')?{token:'fixture',expiresAt:new Date(Date.now()+3600000).toISOString(),user}:{user,ok:true});}
      if(/^https:\/\/(img\.alicdn\.com|pics\.17qcc\.com)\//.test(target))return new Response(Buffer.from(image.split(',')[1],'base64'),{headers:{'content-type':'image/png'}});
      if(target.startsWith('https://vision.fixture/')){
        autoFixture.models++;const body=JSON.parse(options.body),instruction=body.messages[0].content,content=body.messages[1].content;let result;
        if(instruction.includes('以实际图片为主核对')){const data=JSON.parse(content.find(part=>part.type==='text').text);result={matches:data.suppliers.map(row=>({marketplaceId:data.marketplace[0].id,supplierId:row.id,verdict:'same',confidence:.97,reason:'衣身颜色与深浅一致，图案和结构一致'}))};}
        else if(instruction.includes('复核供应商详情图是否')){
          autoFixture.detailReviews++;
          result=useMcp?{verdict:'different',score:88,matches:['外形一致'],differences:['口袋缝线疑似不同'],uncertainties:['下摆被遮挡，暂时无法核对']}
            :{verdict:'likely_same',score:96,matches:['领型一致','织纹方向密度一致'],differences:[],uncertainties:[]};
        }
        else if(instruction.includes('提取供应商事实')){
          autoFixture.factCalls++;
          result={articleNo,supplierName:'测试档口',cost:39,colors:['黑色'],sizes:supplierSizes,materials:[{name:'棉',rate:100}],sizeImageIndex:0,fork:0,warehouse:'广州仓',categoryName:'衬衫',priceConflict:false,evidence:{articleNo:'货号'+articleNo,cost:'供货价39元',colors:'颜色黑色',sizes:'尺码'+supplierSizes.join(' '),materials:'成分100%棉'}};
        }
        else if(content.some(part=>part.type==='text'&&part.text.includes('"supplierCandidates":'))){
          const input=JSON.parse(content.find(part=>part.type==='text'&&part.text.includes('"supplierCandidates":')).text);
          result={productTypeName:useMcp?'已停用类目':'衬衫',supplierCandidateId:input.supplierCandidates.find(x=>x.supplierName==='测试档口').candidateId,supplierEvidence:'测试档口'};
        }
        else if(instruction.includes('互拓字典'))result={productTypeName:'衬衫',storeHouse:'广州仓',pallet:'休闲',industry:'男装',season:'秋季',technology:'水洗',style:'休闲',ageState:['成年'],sizeType:'国际码',extendedAttributes:{款式:useMcp?'':'衬衫'}};
        else if(instruction.includes('判断已有互拓商品是否')){const input=JSON.parse(content.find(part=>part.type==='text').text);result={matches:input.candidates.map(candidate=>({candidateId:candidate.candidateId,verdict:'uncertain',visualEvidence:['翻领与口袋结构接近'],codeEvidence:['货号仅作辅助'],uncertainties:['需人工确认']}))};}
        else{const ids=content.filter(part=>part.type==='text'&&part.text.startsWith('候选编号：')).map(part=>part.text.slice(5));result={results:ids.map(id=>({id,verdict:'likely_same',score:96,matches:['领型一致','口袋一致'],differences:[],uncertainties:[]}))};}
        return Response.json({model:'fixture-vision',choices:[{finish_reason:'stop',message:{content:JSON.stringify(result)}}]});
      }
      if(!target.startsWith('https://erp.fixture/'))throw new Error('验收禁止真实外网和远端写入');
      const route=new URL(target).pathname.replace('/api','');let data;
      if(route==='/system/oauth2/token')data={access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:3600};
      else if(route==='/system/auth/get-permission-info')data={user:{nickname:'测试买手'}};
      else if(route==='/system/dict-data/list-all-simple')data=dictionaries;
      else if(route==='/erp/category/list')data=[{categoryName:'衬衫',categoryAb:'CS',status:1,processScope:'面料^30|面料质量/证据/30*车缝^40|车缝/证据/40'}];
      else if(route==='/erp/category/info')data={category:{衬衫:{重要属性:['款式'],品牌区:['品牌']}},control:{款式:{field:'款式',type:'select',required:1,option:['衬衫']},品牌:{field:'品牌',type:'select',required:1,option:['测试品牌']}}};
      else if(route==='/erp/attributes-extend/extend-category')data={control:{}};
      else if(route==='/erp/supplier-infos/getSupplier')data={'测试档口':{supplier_ab:'TEST',store_house:'GZ'}};
      else if(route==='/erp/supplier-infos/sample-list')data=[{supplier_id:'11',supplierName:'测试档口',supplierAb:'TEST'}];
      else if(route==='/erp/colors/query')data=[{colorName:'黑色',colorId:'BLACK',colorStatus:1}];
      else if(route==='/erp/pool-product/page'){autoFixture.receiptQueries=(autoFixture.receiptQueries||0)+1;const query=JSON.parse(options.body);if(query.productNo!==expectedProductNo)throw Error('互拓编码与供应仓库不一致');data={list:autoFixture.submits?[{id:'201',articleNo,supplierName:'测试档口',productNo:expectedProductNo,productState:0}]:[],total:autoFixture.submits?1:0};}
      else if(route==='/taobao/product-crawler/get'){
        data=autoFixture.collection?{externalId:'12345678',title:'纯棉衬衫',productData:JSON.stringify({title:'纯棉衬衫',main_pic:'https://img.alicdn.com/main.jpg',collection_colors:[{name:'黑色',image:'https://img.alicdn.com/black.jpg'}],collection_sizes:marketplaceSizes})}:null;
        if(crawlerFails&&data)data={externalId:'12345678',title:'信息获取失败'};
      }
      else if(route==='/taobao/product-crawler/taobao_product_crawler_add'){autoFixture.collection=true;autoFixture.collectionPosts++;data={some_num:1,err_url:''};}
      else if(route==='/taobao/product-crawler/get-original-images')data={mainPic:'https://img.alicdn.com/main.jpg',mainPic11:['https://img.alicdn.com/main11.jpg'],mainPic34:[],detailPic:['https://img.alicdn.com/detail.jpg']};
      else if(route==='/infra/file/upload'&&crawlerFails){
        const file=options.body.get('file');
        if(options.body.get('directory')!=='pool'||file.type!=='image/jpeg'||!file.size)throw Error('图库上传请求不完整');
        autoFixture.uploads.push(file.name);
        if(autoFixture.uploads.length===2){
          autoFixture.uploadRejected=true;
          return Response.json({code:503},{status:503});
        }
        data='https://hutuo-erp.oss-cn-shenzhen.aliyuncs.com/pool/'+file.name;
      }
      else if(route==='/erp/product-addition/add'){autoFixture.submits++;autoFixture.payload=JSON.parse(options.body);data=0;}
      else if(route==='/erp/product-draft/page'){const query=JSON.parse(options.body);autoFixture.draftQuery=query;data={list:autoFixture.draftConverted?[]:[{id:'101',draftVersion:2,draftState:'DRAFT',productName:'纯棉衬衫',productTypeName:'衬衫',articleNo:'ABC123',supplierName:'测试档口',talkCost:39,mainPic:'https://img.alicdn.com/main.jpg'}],total:autoFixture.draftConverted?0:21};}
      else if(route==='/erp/product-draft/get')data=autoFixture.draftConverted?{id:'101',draftVersion:2,draftState:'CONVERTED',convertedProductId:'201'}:{id:'101',draftVersion:2,draftState:'DRAFT',productName:'纯棉衬衫',productTypeName:'衬衫',articleNo:'ABC123',supplierName:'测试档口',supplierAb:'TEST',talkCost:39,material:['棉'],materialRate:['100'],colors:['黑色'],sizeCategory:['M','L'],suitPicInfo:[{mainPic:'https://img.alicdn.com/main.jpg',suitPic:'https://img.alicdn.com/suit.jpg'}]};
      else if(route==='/erp/product-draft/attributes')data={extendedAttributes:{款式:'衬衫'},sizeList:[{size:'M',height:'160',weight:'100'},{size:'L',height:'170',weight:'120'}]};
      else if(route==='/erp/product-draft/public-pic')data=[{imageUrl:'https://img.alicdn.com/detail.jpg'}];
      else if(route==='/erp/product-draft/convert'){autoFixture.converts++;autoFixture.draftConverted=true;data='201';}
      else if(route==='/erp/pool-product/getProductInfosDetailById')data={id:'201',articleNo,supplierName:'测试档口',productNo:expectedProductNo,productState:0};
      else throw new Error('未约定的互拓接口：'+route);
      return Response.json({code:0,data});
    };
  },{image,tableOrigin,useMcp,expectedProductNo,supplierSizes,marketplaceSizes,crawlerFails,articleNo});
  await page.locator('#username').fill('auto-qa');await page.locator('#password').fill('fixture-password');await page.locator('#loginButton').click({noWaitAfter:true});await page.locator('#appShell').waitFor({state:'visible'});
  await page.evaluate(async()=>{const saved=await window.desktop.saveModel({name:'验收模型',model:'fixture',endpoint:'https://vision.fixture/v1',apiKey:'fixture-key'});await window.desktop.selectModel(saved.models.find(model=>model.name==='验收模型').id);await window.desktop.saveBuyerSettings({erpBaseUrl:'https://erp.fixture/api',erpTenantId:'1',erpClientId:'fixture',erpClientSecret:'fixture-secret',erpUsername:'fixture',erpPassword:'fixture-password',target:'pending'});});
  let mcp, submitted;
  const call = async (name, args={})=>{
    const result=await mcp.callTool({name,arguments:args});
    assert.notEqual(result.isError,true,result.content?.[0]?.text);
    return result.structuredContent;
  };
  if(useMcp){
    const requireDesktop=require('node:module').createRequire(path.join(root,'desktop/package.json'));
    const {Client}=requireDesktop('@modelcontextprotocol/sdk/client/index.js');
    const {StdioClientTransport}=requireDesktop('@modelcontextprotocol/sdk/client/stdio.js');
    await page.locator('#navSettings').click();
    assert.equal(await page.locator('#buyerMcpMode').inputValue(),'off');
    const docsDir=await app.evaluate(({app,shell},projectRoot)=>{
      const path=process.getBuiltinModule('node:path');
      shell.openPath=async folder=>{globalThis.openedMcpDocs=folder;return '';};
      shell.openExternal=async url=>{globalThis.openedMcpReference=url;};
      return path.join(app.isPackaged?process.resourcesPath:projectRoot,'docs','mcp');
    },root);
    await page.locator('#viewBuyerMcpGuide').click();
    const guide=page.locator('#buyerMcpGuideDialog');
    await guide.getByRole('heading',{name:'连接一次'}).waitFor();
    assert.match(await guide.locator('table').textContent(),/互拓已回读待审核/);
    await guide.getByRole('link',{name:'WorkBuddy MCP 指南'}).click();
    assert.match(await app.evaluate(()=>openedMcpReference),/^https:\/\/www\.codebuddy\.cn\//);
    const originalWindow=await app.evaluate(({BrowserWindow})=>{
      const window=BrowserWindow.getAllWindows()[0];
      const size=window.getSize();
      window.setSize(800,620);
      return size;
    });
    const metrics=await guide.evaluate(dialog=>{
      const rect=dialog.getBoundingClientRect();
      const body=dialog.querySelector('article');
      return {fits:rect.left>=0&&rect.right<=innerWidth&&rect.bottom<=innerHeight, scrolls:body.scrollHeight>body.clientHeight, horizontal:body.scrollWidth>body.clientWidth};
    });
    assert.deepEqual(metrics,{fits:true,scrolls:true,horizontal:false});
    if(process.env.PC_QA_MCP_GUIDE_SCREENSHOT)await page.screenshot({path:process.env.PC_QA_MCP_GUIDE_SCREENSHOT});
    await page.keyboard.press('Escape');
    await guide.waitFor({state:'hidden'});
    await app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setSize(...size),originalWindow);
    await page.locator('#openBuyerMcpDocs').click();
    assert.equal(await app.evaluate(()=>openedMcpDocs),docsDir);
    await app.evaluate(({clipboard})=>{
      globalThis.copiedBuyerConfig='';
      clipboard.writeText=text=>{globalThis.copiedBuyerConfig=text;};
    });
    await page.locator('#buyerMcpMode').selectOption('operate');
    await page.locator('#copyBuyerMcpWorkbuddy').click();
    await page.waitForFunction(()=>document.getElementById('buyerMcpMessage').textContent.includes('已复制'));
    const config=JSON.parse(await app.evaluate(()=>copiedBuyerConfig)).mcpServers.find_product;
    mcp=new Client({name:'buyer-desktop-qa',version:'1.0.0'});
    t.after(()=>mcp.close());
    await mcp.connect(new StdioClientTransport({command:config.command,args:config.args,env:config.env}));
    const connection=await call('buyer_status');
    assert.equal(connection.erpReady,true);
    assert.equal(connection.queue.paused,true);
    const link='请处理 https://item.taobao.com/item.htm?id=12345678&spm=qa';
    const guarded=await call('buyer_submit_link',{link});
    assert.equal(guarded.preflightRequired,true);
    assert.equal((await call('buyer_list_tasks')).total,0);
    const desktop=await page.evaluate(()=>window.desktop.snapshot());
    const endpoint='http://127.0.0.1:'+desktop.port+'/v1/browser-commands/';
    const headers={'X-Desktop-Token':desktop.token,'Content-Type':'application/json','X-PC-Extension-Version':require('../manifest.json').version,'X-PC-Buyer-Protocol':'1'};
    const checking=call('buyer_check_platforms');
    let inspection;
    for(let i=0;!inspection&&i<100;i++){
      await new Promise(resolve=>setTimeout(resolve,30));
      inspection=(await (await fetch(endpoint+'next?inspection=1',{headers})).json()).command;
    }
    assert.equal(inspection?.kind,'buyer-inspect');
    const outcome={platforms:inspection.platforms.map(platform=>({platform,status:'signed_in'}))};
    const ack=await fetch(endpoint+inspection.id+'/ack',{method:'POST',headers,body:JSON.stringify({status:'accepted',result:outcome})});
    assert.equal(ack.status,200,await ack.text());
    const report=await checking;
    submitted=await call('buyer_submit_link',{link,preflightId:report.preflightId,confirmed:true});
    assert.ok(submitted.taskId);
    assert.equal(submitted.sharedRow.tableId,tableId);
    assert.equal(submitted.sharedRow.position,1);
    assert.equal(submitted.duplicate,false);
    assert.equal(submitted.queuePaused,true);
    await page.locator('#navBuyer').click();
    await page.locator('[data-buyer-tab=progress]').click();
  }else{
    await page.locator('#navBuyer').click();await page.locator('#buyerImportTable').click();await page.locator('#buyerImportDialog').waitFor({state:'visible'});assert.match(await page.locator('#buyerImportCounts').textContent(),/有效 1 行/);await page.locator('#buyerImportConfirm').click();await page.locator('#buyerImportDialog').waitFor({state:'hidden'});
  }
  await page.waitForFunction(()=>document.querySelectorAll('.buyer-auto-task').length===1);
  let extensionWorker, extensionWorkbench, openGalleryFixture, galleryVisits=0;
  let draftSaved,collectionWaitObserved=false;
  for(let attempt=0;attempt<220;attempt++){
    const data=await page.evaluate(()=>window.desktop.snapshot()),task=data.buyerTasks[0];
    const headers={'X-Desktop-Token':data.token,'Content-Type':'application/json','X-PC-Extension-Version':require('../manifest.json').version,'X-PC-Buyer-Protocol':'1','X-PC-Taobao-Gallery':'1'};
    for(const command of data.browserCommands.filter(command=>command.status==='queued')){
      if(command.slot==='taobao-gallery'){
        assert.equal(crawlerFails,true);
        if(!extensionWorkbench){
          const endpoint='http://127.0.0.1:'+data.port;
          const oldHeaders={...headers};
          delete oldHeaders['X-PC-Taobao-Gallery'];
          assert.equal((await(await fetch(endpoint+'/v1/browser-commands/next',{headers:oldHeaders})).json()).command,null,'旧插件不会接到图库请求');
          await page.waitForFunction(async id=>{
            const saved=(await window.desktop.snapshot()).buyerTasks.find(row=>row.id===id);
            return saved.automation.state==='waiting'&&saved.automation.waitingReason.includes('等待支持淘宝补采的插件');
          },task.id);
          const extensionPath=process.env.PC_QA_EXTENSION||root;
          extension=await launchPersistentContext(path.join(dir,'extension-profile'),{
            headless:true,ignoreDefaultArgs:['--disable-extensions'],
            args:['--disable-extensions-except='+extensionPath,'--load-extension='+extensionPath]
          });
          await extension.route('https://**/*',route=>{
            if(route.request().url()===command.detailUrl){
              galleryVisits++;
              const lazyDetail=galleryVisits>1?`<script>
                const detail=document.querySelector('#lazy-detail');
                new IntersectionObserver(([entry],observer)=>{
                  if(!entry.isIntersecting)return;
                  observer.disconnect();
                   setTimeout(()=>{
                     detail.dataset.src='https://img.alicdn.com/detail9.jpg';
                     const last=document.createElement('img');
                     last.width=600;last.height=800;last.dataset.original='https://img.alicdn.com/detail10.jpg';
                     document.querySelector('#description').append(last);
                   },350);
                }).observe(detail);
              </script>`:'';
              return route.fulfill({contentType:'text/html; charset=utf-8',body:`
                <meta property="og:image" content="https://img.alicdn.com/main.jpg">
                <h1>纯棉衬衫</h1>
                <div class="picGallery"><img width="600" height="800" data-original="https://img.alicdn.com/main.jpg" alt="商品主图"></div>
                <section data-prop-name="颜色分类"><button data-value-name="黑色"><img width="60" height="60" src="https://img.alicdn.com/black.jpg" alt="黑色"></button></section>
                <section data-prop-name="尺码"><button data-value-name="M">M</button><button data-value-name="L">L</button></section>
                <div style="height:950px"></div>
                <section id="description">
                  <img width="600" height="800" data-src="https://img.alicdn.com/detail1.jpg" alt="第一张详情图">
                  <img id="lazy-detail" width="600" height="800" src="https://img.alicdn.com/placeholder.gif" alt="第二张详情图">
                   ${Array.from({length:7},(_,index)=>'<img width="600" height="800" data-src="https://img.alicdn.com/detail'+(index+2)+'.jpg" alt="详情图">').join('')}
                  <div class="recommend"><img width="600" height="800" src="https://img.alicdn.com/unrelated.jpg" alt="推荐商品"></div>
                </section>${lazyDetail}`});
            }
            return new URL(route.request().url()).hostname==='img.alicdn.com'
              ?route.fulfill({contentType:'image/png',body:browserImage}):route.abort();
          });
          extensionWorker=extension.serviceWorkers()[0]||await extension.waitForEvent('serviceworker',{timeout:10000});
          // Attach request interception before the tab's first navigation. The
          // worker still opens, inspects and acknowledges the real fixture tab.
          await extensionWorker.evaluate(url=>{
            const createTab=chrome.tabs.create.bind(chrome.tabs);
            let attempts=0;
            Object.defineProperty(chrome.tabs,'create',{configurable:true,value:async options=>{
              if(options.url!==url)return createTab(options);
              if(++attempts===1)throw new Error('Tabs cannot be edited right now (user may be dragging a tab).');
              const id=globalThis.galleryFixtureTab;
              if(!Number.isInteger(id))throw new Error('图库测试页还未打开');
              globalThis.galleryFixtureTab=null;
              return chrome.tabs.get(id);
            }});
          },command.detailUrl);
          openGalleryFixture=async()=>{
            const previous=await extensionWorker.evaluate(async url=>(await chrome.tabs.query({})).filter(tab=>tab.url===url).map(tab=>tab.id),command.detailUrl);
            const fixturePage=await extension.newPage();
            await fixturePage.goto(command.detailUrl);
            await extensionWorker.evaluate(async({url,previous})=>{
              const tab=(await chrome.tabs.query({})).find(tab=>tab.url===url&&!previous.includes(tab.id));
              if(!tab)throw new Error('预先打开的图库测试页不存在');
              globalThis.galleryFixtureTab=tab.id;
            },{url:command.detailUrl,previous});
          };
          await openGalleryFixture();
          await extensionWorker.evaluate(pair=>chrome.storage.local.set({productComparisonDesktop:pair,productComparisonDesktopEnabled:true}),{endpoint,token:data.token});
          extensionWorkbench=await extension.newPage();
          await extensionWorkbench.goto(extensionWorker.url().replace('background.js','workbench.html'));
        }
        await extensionWorkbench.evaluate(()=>{void chrome.runtime.sendMessage({type:'PROCESS_DESKTOP_BROWSER_WORKFLOW'}).catch(()=>{});});
        continue;
      }
      let result;
      if(command.kind==='buyer-source'&&command.slot==='supplier'){
        await page.waitForFunction(({taskId,detailUrl})=>{
          const card=document.querySelector(`.buyer-auto-task[data-buyer-task="${taskId}"]`);
          return card?.querySelector('.buyer-source-url')?.textContent==='供应商商品链接：'+detailUrl;
        },{taskId:task.id,detailUrl:command.detailUrl},{timeout:5000});
      }
        if(command.kind==='buyer-source')result={url:command.detailUrl,title:'纯棉衬衫',sku:articleNo,shopName:'测试档口',colors:['黑色'],colorOptions:command.platform==='taobao'?[]:[{name:'黑色',image:'https://pics.17qcc.com/detail.jpg'}],images:command.platform==='taobao'?['https://img.alicdn.com/main.jpg']:['https://pics.17qcc.com/size.jpg','https://pics.17qcc.com/detail.jpg'],visibleText:'货号'+articleNo+'，供货价39元，颜色黑色，尺码'+supplierSizes.join(' ')+'，成分100%棉',salesText:'总销量300+'};
      else if(command.kind==='buyer-supplier-search')result={items:[{id:'supplier1',platform:'qcc',title:'纯棉衬衫',shopName:'测试档口',detailUrl:'https://www.17qcc.com/goods/123.html',imageUrl:'https://pics.17qcc.com/item.jpg',price:39,...(useMcp?{address:'浙江省杭州市'}:{})}],records:['wsy','zwd','qcc','e3hui'].map(key=>({key,phase:'complete',items:[],total:1}))};
        if(useMcp&&command.slot==='supplier')result.address='江苏常熟';
      if(result){const response=await fetch(`http://127.0.0.1:${data.port}/v1/browser-commands/${command.id}/ack`,{method:'POST',headers,body:JSON.stringify({status:'accepted',result})});assert.equal(response.status,200,await response.text());}
    }
    if(task?.automation?.step==='collection_wait'&&!collectionWaitObserved){collectionWaitObserved=true;await app.evaluate(()=>{autoCollectionClock+=31000;});}
    if(task?.automation?.state==='attention'){
      if(crawlerFails&&task.automation.collectionPolling?.state==='browser_failed'){
        assert.equal(galleryVisits,1,task.automation.error);
        assert.match(task.automation.error,/图库尚未读取完整.*完整详情图/);
        assert.equal(await app.evaluate(()=>autoFixture.uploads.length),0,'图库缺图时不会开始上传');
        await openGalleryFixture();
        await page.locator('.buyer-auto-task .buyer-auto-detail').click();
        const details=page.locator('#buyerAutoDetailDialog');
        await details.getByRole('button',{name:'继续从淘宝补采',exact:true}).click();
        await page.waitForFunction(async id=>{
          const saved=(await window.desktop.snapshot()).buyerTasks.find(row=>row.id===id);
          return saved.automation.collectionPolling.state!=='browser_failed';
        },task.id);
        await details.locator('#buyerAutoDetailClose').click();
      }else if(crawlerFails&&task.automation.tags.includes('淘宝图库上传待继续')){
        assert.equal(await app.evaluate(()=>autoFixture.submits),0,'图片尚未传齐时不会新增产品');
        await page.locator('.buyer-auto-task .buyer-auto-detail').click();
        const details=page.locator('#buyerAutoDetailDialog');
        const retry=details.getByRole('button',{name:'重试上传淘宝图片',exact:true});
        await retry.click();
        await details.locator('#buyerAutoDetailClose').click();
      }else if(useMcp&&task.automation.tags.includes('待确认杭州发货')){
        const candidates=await call('buyer_candidates',{taskId:submitted.taskId,kind:'supplier'});
        const candidate=candidates.items[0];
        assert.equal(candidate.restriction.hangzhou,'pending');
        const images=await mcp.callTool({name:'buyer_images',arguments:{taskId:submitted.taskId,kind:'supplier_candidate',candidateRef:candidate.candidateRef}});
        assert.equal(images.content.filter(row=>row.type==='image').length,2);
        const decision={taskId:submitted.taskId,revision:candidates.revision,candidateRef:candidate.candidateRef,choice:'keep',confirmed:true};
        const rejected=await mcp.callTool({name:'buyer_decide_hangzhou',arguments:{...decision,revision:'0'.repeat(64)}});
        assert.equal(rejected.isError,true);
        await call('buyer_decide_hangzhou',decision);
      }else if(useMcp&&task.automation.tags.includes('供应商详情未确认同款')){
        const current=await call('buyer_get_task',{taskId:task.id});
        assert.ok(current.actions.includes('buyer_confirm_supplier_details'));
        assert.equal(current.supply.detailCheck.pending,true);
        assert.deepEqual(current.supply.detailCheck.differences,['口袋缝线疑似不同']);
        assert.equal(current.supply.facts.warehouse,'CS');
        assert.equal(await app.evaluate(()=>autoFixture.submits),0);
        const unverified=await mcp.callTool({name:'buyer_confirm_supplier_details',arguments:{taskId:task.id,revision:current.revision,confirmed:true}});
        assert.equal(unverified.isError,true);
        await page.locator('.buyer-auto-task .buyer-auto-detail').click();
        const panel=page.locator('#buyerSupplierDetailReview');
        await panel.waitFor({state:'visible'});
        assert.match(await panel.textContent(),/口袋缝线疑似不同/);
        assert.match(await panel.textContent(),/下摆被遮挡/);
        assert.equal(await page.locator('#buyerSupplyFactsForm [name=warehouse]').inputValue(),'CS');
        await page.locator('#buyerSupplyFactsForm').getByRole('button',{name:'保存供货资料',exact:true}).click();
        await page.waitForFunction(()=>document.getElementById('buyerDetailNotice').textContent.includes('待核对供货商同款'));
        await panel.locator('summary').click();
        await panel.locator('[data-review-source] img').waitFor();
        const detailImage=panel.locator('[data-detail-image-index] img').first();
        await detailImage.click();
        await page.waitForFunction(()=>document.querySelector('#buyerGalleryImageDialog img')?.naturalWidth>420);
        await page.locator('#buyerGalleryImageDialog .image-viewer-close').click();
        const confirm=panel.getByRole('button',{name:'确认同款并继续'});
        assert.equal(await confirm.isDisabled(),true);
        await panel.getByRole('checkbox').check();
        await confirm.click();
        await panel.waitFor({state:'detached'});
        await page.locator('#buyerAutoDetailClose').click();
      }else if(useMcp&&task.automation.step==='mapping'){
        let form=await call('buyer_mapping_form',{taskId:task.id});
        if(!form.categoryName){
          assert.deepEqual(form.categoryOptions,[{name:'衬衫',code:'CS'}]);
          const partial=await call('buyer_save_mapping',{taskId:task.id,revision:form.revision,signature:form.signature,fields:{season:'秋季'}});
          assert.equal(partial.saved,true);
          assert.equal(partial.continued,false);
          assert.equal(partial.state,'attention');
          assert.ok(partial.missing.includes('请选择互拓商品类别'));
          const category=await call('buyer_select_erp_category',{taskId:task.id,revision:partial.revision,categorySignature:form.categorySignature,category:'CS'});
          assert.equal(category.saved,true);
          form=await call('buyer_mapping_form',{taskId:task.id});
          assert.equal(form.values.season,'秋季');
          assert.equal(form.categoryName,'衬衫');
          assert.ok(form.dynamic.some(row=>row.name==='款式'&&row.required));
          const prefill=await call('buyer_prefill_mapping',{taskId:task.id,revision:form.revision,signature:form.signature});
          assert.equal(prefill.started,true);
          let state=prefill;
          while(state.state!=='attention'){
            state=await call('buyer_get_task',{taskId:task.id,afterRevision:state.revision,waitSeconds:5});
          }
          form=await call('buyer_mapping_form',{taskId:task.id});
          assert.equal(form.prefill.state,'ready');
          assert.deepEqual(form.sizeReview.collectedMarketplaceSizes,marketplaceSizes);
          assert.deepEqual(form.sizeReview.submittedSizes,supplierSizes);
          assert.deepEqual(form.sizeReview.supplementedSizes,['M','L']);
          assert.equal(form.values.style,'休闲');
          assert.equal(form.values.season,'秋季');
          assert.equal(await app.evaluate(()=>autoFixture.submits),0);
          const suppliers=await call('buyer_erp_suppliers',{taskId:task.id,query:'测试档口'});
          await call('buyer_select_erp_supplier',{taskId:task.id,revision:suppliers.revision,sourceSignature:suppliers.sourceSignature,candidateId:suppliers.items[0].candidateId,confirmed:true});
        }else{
          assert.equal(form.categoryName,'衬衫');
          assert.equal(form.values.season,'秋季');
          assert.ok(form.missing.includes('请填写款式'));
          assert.equal(await app.evaluate(()=>autoFixture.submits),0);
          const saved=await call('buyer_save_mapping',{taskId:task.id,revision:form.revision,signature:form.signature,categoryName:form.categoryName,attributes:{款式:'衬衫'}});
          assert.equal(saved.saved,true);
          assert.deepEqual(saved.missing,[]);
          assert.equal(saved.continued,true);
          assert.equal(saved.scope,'single');
        }
      }else assert.fail([task.automation.error,...task.automation.missing||[]].join(' · '));
    }
    if(task?.automation?.state==='completed'){draftSaved=data;break;}
    await new Promise(resolve=>setTimeout(resolve,150));
  }
  assert.equal(collectionWaitObserved,true,'采集提交后进入独立等待步骤');assert.ok(draftSaved,'完整资料应直接保存待审核');const savedTask=draftSaved.buyerTasks[0];assert.equal(savedTask.automation.state,'completed');assert.equal(savedTask.automation.enabled,false);assert.equal(savedTask.automation.result.productNo,expectedProductNo);assert.equal(savedTask.automation.result.productState,0);assert.equal(savedTask.automation.draftId,'');assert.equal(savedTask.automation.erpDuplicatePolicy,'manual_after_pending');assert.equal(savedTask.origin.rowNumber,useMcp?1:2);
  const fixture=await app.evaluate(()=>autoFixture);assert.equal(fixture.submits,1);assert.equal(fixture.converts,0);assert.equal(fixture.factCalls,1);assert.equal(fixture.detailReviews,1);assert.equal(fixture.payload.storeHouse,useMcp?'CS':'GZ');assert.deepEqual(fixture.payload.colors,['黑色']);assert.deepEqual(fixture.payload.colorNo,['BLACK']);assert.deepEqual(fixture.payload.sizeCategory,supplierSizes);assert.deepEqual(fixture.payload.sizeList.map(row=>row.size),supplierSizes);assert.equal(fixture.payload.talkCost,39);assert.equal(fixture.payload.company,'厦门');assert.equal(Object.hasOwn(fixture.payload,'productState'),false);assert.deepEqual(fixture.payload.standardScore,[['0'],['0']]);assert.equal(fixture.payload.suitPicInfo[0].mainPicSource,'其他平台链接');assert.equal(fixture.payload.extendedAttributes.品牌,undefined);assert.equal(fixture.receiptQueries,1);assert.equal(await page.locator('#navDrafts').isVisible(),false);assert.deepEqual(uiErrors,[]);
  if(crawlerFails){
    assert.equal(galleryVisits,2,'真实插件先读取一次缺图页面，再读取修复后的同一商品');
    assert.equal(savedTask.automation.collectionPolling.source,'taobao_browser');
    assert.equal(fixture.collectionPosts,1);
    assert.equal(fixture.uploadRejected,true);
    assert.equal(fixture.uploads.length,13);
    assert.equal(fixture.uploads[1],fixture.uploads[2],'只重试失败的图片');
    const uploaded=name=>'https://hutuo-erp.oss-cn-shenzhen.aliyuncs.com/pool/'+name;
    assert.equal(fixture.payload.articleNo,articleNo);
    assert.equal(fixture.payload.complete_state,0);
    assert.equal(fixture.payload.stockCount,0);
    assert.equal(fixture.payload.publicPicInfo.detailPic.split(',').length,10,'完整资料模式要求并已上传10张详情图片');
    assert.equal(fixture.payload.suitPicInfo[0].mainPic,uploaded(fixture.uploads[0]));
    assert.deepEqual(fixture.payload.colorPic,[uploaded(fixture.uploads[2])]);
    assert.equal(fixture.payload.publicPicInfo.mainPic34,uploaded(fixture.uploads[0]));
    assert.equal(fixture.payload.publicPicInfo.detailPic,fixture.uploads.slice(3).map(uploaded).join(','));
    return;
  }
  assert.deepEqual(fixture.payload.colorPic,['https://img.alicdn.com/black.jpg']);
  if(useMcp){
    const done=await call('buyer_get_task',{taskId:submitted.taskId});
    assert.deepEqual(done.receipt,{productId:'201',productNo:expectedProductNo,state:'pending_approval'});
    const repeat=await call('buyer_submit_link',{link:'https://item.taobao.com/item.htm?id=12345678&spm=another'});
    assert.equal(repeat.taskId,submitted.taskId);
    assert.equal(repeat.duplicate,true);
    assert.deepEqual(repeat.receipt,done.receipt);
    const readShared=async suffix=>(await (await fetch(tableOrigin+'/api/tables/'+tableId+suffix,{headers:{Authorization:'Bearer colleague'}})).json());
    const located=await readShared('/find?search='+encodeURIComponent('https://item.taobao.com/item.htm?id=12345678'));
    assert.equal(located.total,1);
    assert.equal(located.row.id,submitted.sharedRow.rowId);
    const shared=(await readShared('?thumbnails=1')).rows[0];
    assert.equal(shared.taskId,submitted.taskId);
    assert.equal(shared.title,'纯棉衬衫');
    assert.equal(shared.erpProductNo,expectedProductNo);
    const jpeg=Buffer.from(shared.thumbnail.split(',')[1],'base64');
    const metadata=await require('../desktop/node_modules/sharp')(jpeg).metadata();
    assert.equal(metadata.format,'jpeg');
    assert.deepEqual([metadata.width,metadata.height],[180,240]);
    assert.ok(jpeg.length<=32*1024);
    await page.locator('[data-buyer-tab=table]').click();
    await page.locator('#onlineTableConnect').click();
    const visible=page.locator('#onlineTableGrid td.online-thumbnail img');
    await visible.waitFor({state:'visible'});
    assert.equal(await visible.evaluate(async img=>{await img.decode();return img.naturalHeight;}),240);
    assert.equal(await visible.evaluate(img=>img.closest('td').previousElementSibling.querySelector('input').value),shared.sourceUrl);

    web=await chromium.launch({channel:'chromium',headless:true});
    const colleague=await web.newPage();
    await colleague.addInitScript(()=>sessionStorage.setItem('maishou-tdl-token','colleague'));
    const webRoot=path.join(root,'maishou-service','site','maishou','table');
    await colleague.route('https://table.fixture/**',async route=>{
      const url=new URL(route.request().url());
      if(url.pathname==='/myladmin/api/auth/me')return route.fulfill({json:{user:{id:'colleague',displayName:'测试同事'}}});
      if(url.pathname.startsWith('/maishou/api/online-table/')){
        const response=await fetch(tableOrigin+url.pathname.replace('/maishou/api/online-table','')+url.search,
          {headers:{Authorization:route.request().headers().authorization}});
        return route.fulfill({status:response.status,json:await response.json()});
      }
      const asset={'/maishou/table/':'index.html','/maishou/table/table.js':'table.js','/maishou/table/table.css':'table.css'}[url.pathname];
      return asset?route.fulfill({path:path.join(webRoot,asset)}):route.abort();
    });
    await colleague.goto('https://table.fixture/maishou/table/');
    const imageCell=colleague.locator('td.product-thumbnail img');
    await imageCell.waitFor({state:'visible'});
    assert.equal(await imageCell.evaluate(async img=>{await img.decode();return img.naturalHeight;}),240);
    assert.equal(await imageCell.evaluate(img=>img.closest('td').previousElementSibling.querySelector('a').href),shared.sourceUrl);
    assert.equal((await app.evaluate(()=>autoFixture)).submits,1);
    assert.deepEqual((await call('buyer_list_tasks',{state:'completed',query:'ABC123'})).items.map(row=>row.taskId),[done.taskId]);
    await page.evaluate(()=>window.desktop.logout());
    assert.equal((await mcp.callTool({name:'buyer_get_task',arguments:{taskId:submitted.taskId}})).isError,true);
    return;
  }
  await page.locator('#navBuyer').click();
  await page.waitForFunction(()=>document.querySelector('#buyerAutoSummary').textContent.includes('已完成 1 件'));assert.equal(await page.locator('.buyer-auto-task:visible .buyer-stage-track li.done').count(),7);
  await page.locator('.buyer-auto-detail').click();await page.locator('#buyerAutoDetailDialog').waitFor({state:'visible'});await page.locator('[data-detail-section=erp]').click();assert.match(await page.locator('#buyerAutoDetailBody').textContent(),/已自动对应互拓供应商/);assert.match(await page.locator('#buyerAutoDetailBody').textContent(),/互拓档案：测试档口/);assert.match(await page.locator('#buyerAutoDetailBody').textContent(),/本次提交规格/);assert.match(await page.locator('#buyerAutoDetailBody').textContent(),/本次尺码：M、L/);assert.match(await page.locator('#buyerAutoDetailBody').textContent(),/模型图片对比确认/);await fs.mkdir(path.join(root,'output/qa/sku-intersection-2026-11-16'),{recursive:true});assert.equal(await page.locator('.buyer-manual-decision').filter({hasText:'本次提交规格'}).isVisible(),true);await page.screenshot({path:path.join(root,'output/qa/sku-intersection-2026-11-16/spec-intersection.png')});await page.locator('#buyerAutoDetailClose').click();
  await page.locator('#buyerAddLink').click();await page.locator('#buyerSingleLinkValue').fill('https://item.taobao.com/item.htm?id=12345678');await page.locator('#buyerSingleLinkStart').click();await page.locator('#buyerSingleLinkDialog').waitFor({state:'hidden'});assert.equal((await page.evaluate(()=>window.desktop.snapshot())).buyerTasks.length,1);assert.equal((await app.evaluate(()=>autoFixture)).models,fixture.models,'再次输入已完成链接不重新识别');
  await fs.mkdir(path.join(root,'output/playwright'),{recursive:true});await page.locator('.buyer-auto-task').screenshot({path:path.join(root,'output/playwright/buyer-task-seven-stages.png')});await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(root,'output/playwright/buyer-automation-completed.png')});
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(800,620));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(root,'output/playwright/buyer-automation-800.png')});
  await page.evaluate(()=>window.desktop.logout());await page.locator('#loginScreen').waitFor({state:'visible'});assert.deepEqual(uiErrors,[]);
}

test('自动买手真实Electron全链路：跳过草稿直接保存待审核并回填商品编码',{timeout:65000},t=>runBuyerFlow(t));
test('买手 MCP 提交后共享链接与缩略图，确认杭州款并取得原互拓回执',{timeout:85000},t=>runBuyerFlow(t,true));
test('互拓爬虫失败后由真实插件补采，缺图与上传失败均可恢复且只新增一次',{timeout:85000},t=>runBuyerFlow(t,false,true));
