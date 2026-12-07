const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {_electron}=require('playwright');
const {profileId}=require('../desktop/accounts');
const root=path.resolve(__dirname,'..');

test('互拓采集独立步骤显示定时查询，30秒到期只回读，资料齐全自动推进',{timeout:35000},async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'erp-collection-ui-'));let app;
  t.after(async()=>{await app?.close();await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  const profile=path.join(dir,'profile'),user={id:'collection-ui',username:'collection-ui',displayName:'采集查询测试'},data=path.join(profile,'profiles',profileId(user)),id=crypto.randomUUID(),now=new Date().toISOString();
  const task={id,sourceType:'image',sourceTitle:'等待互拓采集的衣服',sourceUrl:'',createdAt:now,updatedAt:now,events:[],marketplaceCandidates:[],automation:{step:'collection_wait',state:'waiting',enabled:true,error:'',waitingReason:'ERP正在取得商品资料；每30秒查询一次',collectionExternalId:'12345678',collectionPolling:{state:'waiting',externalId:'12345678',startedAt:now,lastCheckedAt:now,nextCheckAt:new Date(Date.now()+30000).toISOString(),intervalMs:30000,checkCount:2},marketplace:{url:'https://item.taobao.com/item.htm?id=12345678'},facts:{articleNo:'6803',supplierName:'测试档口'},supplierDetails:{images:[],sku:'6803'},checkpoints:{}}};
  await fs.mkdir(data,{recursive:true});await fs.writeFile(path.join(data,'buyer-tasks.json'),JSON.stringify({tasks:[task],automationPaused:false}));
  const bootstrap=path.join(dir,'main.cjs');await fs.writeFile(bootstrap,`const {app}=require('electron');app.setPath('userData',${JSON.stringify(profile)});require(${JSON.stringify(path.join(root,'desktop/main.js'))});`);
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  app=await _electron.launch({executablePath:process.env.PC_QA_EXECUTABLE||path.join(root,'desktop/node_modules/electron/dist/electron.exe'),args:process.env.PC_QA_EXECUTABLE?[`--user-data-dir=${profile}`]:[bootstrap],env});
  const page=await app.firstWindow(),errors=[];page.on('pageerror',error=>errors.push(error.message));await app.context().route('https://**/*',route=>route.abort());
  await app.evaluate((_,user)=>{
    const originalNow=Date.now.bind(Date);globalThis.collectionClockOffset=0;Date.now=()=>originalNow()+collectionClockOffset;
    globalThis.collectionFixture={ready:false,failed:false,queries:0,posts:0,other:[]};
    globalThis.fetch=async(url,options={})=>{
      const target=String(url),fixture=collectionFixture;
      if(target.startsWith('https://wsfile.cn/myladmin/api/auth/'))return Response.json(target.endsWith('/login')?{user,token:'fixture',expiresAt:new Date(originalNow()+3600000).toISOString()}:{user,ok:true});
      if(target.endsWith('/erp-config/me'))return Response.json({ready:true,config:{baseUrl:'https://wsfile.cn/maishou/api',username:'fixture',canSubmitDrafts:true,canConvertDrafts:true}});
      if(target.includes('/taobao/product-crawler/get-original-images'))return Response.json({code:0,data:{mainPic:'https://img.alicdn.com/ready.jpg'}});
      if(target.includes('/taobao/product-crawler/get?id=')){fixture.queries++;return Response.json({code:0,data:fixture.failed?{title:'数据获取失败'}:fixture.ready?{externalId:'12345678',articleNo:'6803',supplierName:'测试档口',title:'淘宝夹克',productData:{main_pic:'https://img.alicdn.com/ready.jpg'}}:null});}
      if(target.includes('/taobao/product-crawler/taobao_product_crawler_add')){fixture.posts++;throw Error('不得重复提交');}
      fixture.other.push(target);throw Error('隔离测试禁止其他接口和ERP写入');
    };
  },user);
  await page.locator('#username').fill(user.username);await page.locator('#password').fill('fixture');await page.locator('#loginButton').click();await page.locator('#appShell').waitFor({state:'visible'});
  await page.locator('.buyer-auto-detail').click();const dialog=page.locator('#buyerAutoDetailDialog');await dialog.waitFor({state:'visible'});
  assert.match(await page.locator('#buyerDetailStatus').textContent(),/等待互拓采集结果/);assert.match(await dialog.locator('.buyer-collection-status').textContent(),/30秒查询.*最近查询[\s\S]*下次查询/);
  assert.equal(await dialog.locator('#buyerSupplyFactsForm').count(),0);assert.equal(await app.evaluate(()=>collectionFixture.queries),0);assert.equal(await page.locator('#buyerDetailTrack li[aria-current="step"]').textContent(),'5互拓采集');
  const check=dialog.locator('.buyer-collection-status .buyer-collection-query');assert.equal(await check.isEnabled(),true);
  await page.evaluate(()=>window.desktop.pauseBuyerAuto());await page.waitForFunction(()=>document.querySelector('.buyer-collection-status .buyer-detail-resume'));
  await dialog.locator('.buyer-collection-status .buyer-detail-resume').click();assert.equal(await dialog.isVisible(),true);assert.equal((await page.evaluate(()=>window.desktop.snapshot())).buyerAutomation.paused,false);
  await page.evaluate(()=>window.desktop.pauseBuyerAuto());await page.waitForFunction(()=>document.querySelector('.buyer-collection-status .buyer-detail-resume'));
  await check.click();await page.waitForFunction(()=>document.querySelector('.buyer-collection-status').textContent.includes('已检查 3 次'));assert.equal(await app.evaluate(()=>collectionFixture.queries),1);assert.equal((await page.evaluate(()=>window.desktop.snapshot())).buyerAutomation.paused,true);assert.equal(await dialog.isVisible(),true);
  assert.equal(await dialog.getByRole('button',{name:'从淘宝补采完整资料',exact:true}).isVisible(),true);
  await app.evaluate(()=>{collectionFixture.failed=true;});await check.click();
  await dialog.getByRole('heading',{name:'从淘宝补采完整资料',exact:true}).waitFor({state:'visible'});
  assert.match(await dialog.locator('.buyer-collection-status').textContent(),/ERP 标记采集失败/);
  assert.equal(await dialog.getByRole('button',{name:'继续从淘宝补采',exact:true}).isEnabled(),true);
  assert.equal(await dialog.isVisible(),true);
  await app.evaluate(()=>{collectionFixture.failed=false;});await check.click();
  assert.equal((await page.evaluate(()=>window.desktop.snapshot())).buyerAutomation.paused,true);
  const qa=path.join(root,'output/qa/erp-manual-query-2026-11-15');await fs.mkdir(qa,{recursive:true});await dialog.screenshot({path:path.join(qa,'collection-controls.png')});
  await app.evaluate(()=>{collectionFixture.ready=true;});await check.click();
  await page.waitForFunction(()=>window.desktop.buyerTaskDetail(document.querySelector('[data-buyer-task]').dataset.buyerTask).then(task=>task.automation.step==='mapping'));
  assert.equal((await page.evaluate(()=>window.desktop.snapshot())).buyerAutomation.paused,true,'单件手动查询成功不继续整队列');assert.equal(await dialog.isVisible(),true);assert.match(await page.locator('#buyerDetailNotice').textContent(),/队列仍暂停/);
  const saved=await page.evaluate(id=>window.desktop.buyerTaskDetail(id),id);assert.equal(saved.automation.collection.externalId,'12345678');assert.equal(saved.automation.collectionPolling.state,'ready');assert.equal(await app.evaluate(()=>collectionFixture.posts),0);assert.equal(errors.length,0,errors.join('\n'));
});

test('互拓重试按钮立即恢复当前商品采集和未发送的待审核保存', { timeout: 38000 }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'erp-retry-ui-'));
  let app;
  t.after(async () => { await app?.close(); await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const profile = path.join(dir, 'profile');
  const user = { id: 'erp-retry-ui', username: 'buyer', displayName: '互拓重试测试' };
  const data = path.join(profile, 'profiles', profileId(user));
  const ids = { collecting: crypto.randomUUID(), saving: crypto.randomUUID() };
  const now = new Date().toISOString(), sourceUrl = 'https://item.taobao.com/item.htm?id=12345678';
  const payload = {
    company: '厦门', articleNo: 'K2028JR', productType: 'XXK', productTypeName: '休闲裤',
    storeHouse: 'GZ', supplierName: '测试供应商', supplierAb: '1HYFS', pallet: '休闲',
    sizeType: '国际码', sizeCategory: ['M'], colors: ['黑'], colorNo: ['BLACK'], colorPic: [''],
    colorRemark: [''], material: ['棉'], materialRate: ['100'], sizePic: 'https://img.alicdn.com/size.jpg',
    buyerName: '买手', industry: '男装', season: '秋季', technology: '水洗', style: '休闲', ageState: '成年',
    talkCost: 65, supplyCycle: 12, fork: 0, extendedAttributes: {}, sizeList: [], standardScore: [],
    suitPicInfo: [{ mainPic: 'https://img.alicdn.com/main.jpg', mainPicSource: '其他平台链接', suitPic: sourceUrl, picBuyerName: '买手' }]
  };
  const { prepareProductAttempt } = await import('../desktop/erp/contract.mjs');
  const productAttempt = prepareProductAttempt(payload);
  const product = { id: '211', productNo: productAttempt.productNo, articleNo: payload.articleNo, supplierName: payload.supplierName, productState: 0 };
  const base = { sourceType: 'taobao', sourceUrl, createdAt: now, updatedAt: now, events: [], marketplaceCandidates: [] };
  const collecting = { ...base, id: ids.collecting, sourceTitle: '提交前查询遇到503', automation: {
    step: 'collection', state: 'waiting', enabled: true, collectionExternalId: '', waitingReason: '互拓临时不可用',
    collectionPolling: { state: 'query_error', nextCheckAt: '2090-01-01T00:00:00.000Z', intervalMs: 60000, checkCount: 3 },
    marketplace: { url: sourceUrl }, facts: { articleNo: '6803', supplierName: '测试档口' }, checkpoints: {}
  } };
  const saving = { ...base, id: ids.saving, sourceTitle: '待审核保存授权失败', automation: {
    step: 'submit', state: 'attention', enabled: true, error: '等待恢复待审核保存', productAttempt, checkpoints: {}
  } };
  await fs.mkdir(data, { recursive: true });
  await fs.writeFile(path.join(data, 'buyer-tasks.json'), JSON.stringify({ tasks: [collecting, saving], automationPaused: true }));
  const bootstrap = path.join(dir, 'main.cjs');
  await fs.writeFile(bootstrap, `require(${JSON.stringify(path.join(root, 'desktop/main.js'))});`);
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({
    executablePath: process.env.PC_QA_EXECUTABLE || path.join(root, 'desktop/node_modules/electron/dist/electron.exe'),
    args: [...(process.env.PC_QA_EXECUTABLE ? [] : [bootstrap]), '--user-data-dir=' + profile], env
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await app.context().route('https://**/*', route => route.abort());
  await app.evaluate((_, { user, product }) => {
    const result = data => Response.json({ code: 0, data });
    globalThis.erpRetryQa = { queries: 0, collectionPosts: 0, saveBodies: [], verifies: 0 };
    globalThis.fetch = async (url, options = {}) => {
      const route = new URL(url).pathname, qa = erpRetryQa;
      if (route.endsWith('/auth/login')) return Response.json({ user, token: 'fixture', expiresAt: new Date(Date.now() + 3600000).toISOString() });
      if (route.endsWith('/auth/me')) return Response.json({ user });
      if (route.endsWith('/erp-config/me')) return Response.json({ ready: true, config: { baseUrl: 'https://wsfile.cn/maishou/api', username: 'fixture', canSavePending: true } });
      if (route.endsWith('/online-table/tables')) return Response.json({ tables: [] });
      if (route.endsWith('/product-crawler/get')) { qa.queries++; return result(null); }
      if (route.endsWith('/taobao_product_crawler_add')) { qa.collectionPosts++; return result({ some_num: 1 }); }
      if (route.endsWith('/product-addition/add')) {
        qa.saveBodies.push(options.body);
        if (qa.saveBodies.length === 1) return Response.json({ code: 'ERP_UNAVAILABLE' }, { status: 503, headers: { 'X-Erp-Request-Forwarded': 'false' } });
        return result(0);
      }
      if (route.endsWith('/pool-product/page')) return result({ list: [product], total: 1 });
      if (route.endsWith('/getProductInfosDetailById')) { qa.verifies++; return result(product); }
      throw Error('隔离测试禁止其他外部请求');
    };
  }, { user, product });
  await page.locator('#username').fill(user.username);
  await page.locator('#password').fill('fixture');
  await page.locator('#loginButton').click();
  await page.locator('#appShell').waitFor({ state: 'visible' });
  const dialog = page.locator('#buyerAutoDetailDialog');
  await page.locator(`[data-buyer-task="${ids.collecting}"] .buyer-auto-detail`).click();
  const retry = dialog.getByRole('button', { name: '立即重试采集', exact: true });
  assert.equal(await retry.isEnabled(), true);
  await retry.click();
  await dialog.getByRole('heading', { name: '等待互拓采集结果', exact: true }).waitFor({ state: 'visible' });
  assert.deepEqual(await app.evaluate(() => erpRetryQa), { queries: 1, collectionPosts: 1, saveBodies: [], verifies: 0 });
  assert.equal((await page.evaluate(() => window.desktop.snapshot())).buyerAutomation.paused, true);

  await dialog.locator('#buyerAutoDetailClose').click();
  await page.locator(`[data-buyer-task="${ids.saving}"] .buyer-auto-detail`).click();
  await dialog.getByRole('button', { name: '仅继续当前商品 / 重试未完成项', exact: true }).click();
  const retrySave = dialog.getByRole('button', { name: '重试保存到待审核', exact: true });
  await retrySave.click();
  await page.waitForFunction(() => document.querySelector('#buyerDetailStatus').textContent.includes('已完成'));
  const calls = await app.evaluate(() => erpRetryQa);
  assert.deepEqual(calls.saveBodies, [productAttempt.body, productAttempt.body]);
  assert.equal(calls.verifies, 1);
  assert.equal(calls.collectionPosts, 1);
  assert.deepEqual(errors, []);
});
