const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {setTimeout:delay}=require('node:timers/promises');
const {chromium,_electron}=require('playwright');
const {platformLoginForm}=require('../platform-login');
const {launchPersistentContext}=require('./browser');
const {createDesktopBridge}=require('../desktop/bridge-server');
const root=path.resolve(__dirname,'..');
test('真实配对扩展只从官方登录表单临时读取账号，登录成功且扩展存储不保留密码', {timeout:30000},async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'platform-login-bridge-'));let context,reads=0;
  const bridge=createDesktopBridge({port:0,dataDir:path.join(dir,'jobs'),getPlatformCredential:()=>{reads++;return{username:'fixture-user',password:'fixture-secret'};},processJob:async()=>{}});
  t.after(async()=>{await context?.close();await bridge.close();await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});});const local=await bridge.start();
  context=await launchPersistentContext(path.join(dir,'browser'),{headless:true,ignoreDefaultArgs:['--disable-extensions'],args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`]});
  await context.route('https://**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:route.request().url().includes('/login')?'<form action="/member/home.htm" method="post"><input name="username"><input type="password" name="password"><button type="submit">登录</button></form>':'<h1>登录后工作台</h1>'}));
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
  await worker.evaluate(({endpoint,token})=>chrome.storage.local.set({productComparisonDesktop:{endpoint,token},productComparisonDesktopEnabled:true}),{endpoint:`http://127.0.0.1:${local.port}`,token:local.token});
  const login=await context.newPage();await login.goto('https://www.wsy.com/member/login.htm');
  const workbench=await context.newPage();await workbench.goto(worker.url().replace('background.js','workbench.html'));
  const id=await worker.evaluate(async()=>{const tabs=await chrome.tabs.query({url:'https://www.wsy.com/member/login.htm'});return tabs[0].id;});
  const result=await workbench.evaluate(tabId=>chrome.runtime.sendMessage({type:'ENSURE_PLATFORM_SESSION',platform:'wsy',tabId}),id);
  assert.deepEqual(result,{ok:true,state:'signed_in'});assert.equal(reads,1);assert.match(login.url(),/home\.htm/);
  const stored=await worker.evaluate(async()=>JSON.stringify({local:await chrome.storage.local.get(null),session:await chrome.storage.session.get(null)}));assert.equal(stored.includes('fixture-secret'),false);assert.equal(stored.includes('fixture-user'),false);
});
test('供应商采集接受17网地区商品页，真实登录跳转和站外跳转分别报告', {timeout:30000},async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'supplier-collection-bridge-'));
  let context,credentialReads=0;
  const receipts=new Map();
  const bridge=createDesktopBridge({port:0,dataDir:path.join(dir,'jobs'),processJob:async()=>{},
    getPlatformCredential:()=>{credentialReads++;return null;},
    onBuyerBrowserResult:(command,result,error)=>{receipts.set(command.id,{result,error});}});
  t.after(async()=>{await context?.close();await bridge.close();await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  const local=await bridge.start();
  context=await launchPersistentContext(path.join(dir,'browser'),{headless:true,ignoreDefaultArgs:['--disable-extensions'],args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`]});

  const detailUrl='https://gz.17zwd.com/item/125246401',image='https://img01-gms.17zwd.com/main.jpg';
  const manualUrl='https://www.e3hui.cn/product/egmogcs.html',loginUrl='https://sso.e3hui.cn/';
  const redirectUrl='https://gz.17zwd.com/item/125246402',outsideUrl='https://gz.17zwd.com.example.org/login?session=fixture-private';
  const redirectTo=url=>`<script>location.replace(${JSON.stringify(url)})</script>`;
  const pages=new Map([
    [detailUrl,`<h1>阔腿牛仔裤</h1><script type="application/ld+json">${JSON.stringify({'@type':'Product',name:'阔腿牛仔裤',sku:'885',image})}</script>`],
    [manualUrl,redirectTo(loginUrl)],
    [loginUrl,'<h1>扫码登录</h1>'],
    [redirectUrl,redirectTo(outsideUrl)],
    [outsideUrl,'<h1>外站页面</h1>']
  ]);
  await context.addCookies([{name:'supplier_fixture_session',value:'signed-in',url:'https://gz.17zwd.com/',httpOnly:true,secure:true}]);
  await context.route('https://**/*',async route=>{
    const request=route.request();
    const url=request.url();
    const cookie=url===detailUrl?await request.headerValue('cookie'):'';
    const body=url===detailUrl&&!cookie?.includes('supplier_fixture_session=signed-in')?'<h1>请登录</h1><input type="password">':pages.get(url);
    return body?route.fulfill({contentType:'text/html; charset=utf-8',body}):route.abort();
  });
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker',{timeout:8000});
  await worker.evaluate(pair=>chrome.storage.local.set({productComparisonDesktop:pair,productComparisonDesktopEnabled:true}),{endpoint:`http://127.0.0.1:${local.port}`,token:local.token});
  const workbench=await context.newPage();
  await workbench.goto(worker.url().replace('background.js','workbench.html'));

  const commands=[];
  const cases=[['zwd',detailUrl],['e3hui',manualUrl],['zwd',redirectUrl]];
  const tabs={};
  for(const [index,[,url]] of cases.entries()){
    const page=await context.newPage();
    await page.goto(`data:text/html,<title>supplier-fixture-${index}</title>`);
    tabs[url]=await worker.evaluate(async pageUrl=>(await chrome.tabs.query({})).find(tab=>tab.url===pageUrl)?.id,page.url());
    assert.ok(Number.isInteger(tabs[url]));
  }
  // Navigate Playwright-owned tabs so the first request and redirects are served by the fixtures.
  await worker.evaluate(tabIds=>Object.defineProperty(chrome.tabs,'create',{
    configurable:true,
    value:({url,active})=>chrome.tabs.update(tabIds[url],{url,active})
  }),tabs);
  for(const [platform,url] of cases){
    commands.push(await bridge.enqueueBuyerBrowser({kind:'buyer-source',buyerTaskId:crypto.randomUUID(),slot:'supplier',platform,detailUrl:url}));
  }
  const requested=workbench.evaluate(()=>chrome.runtime.sendMessage({type:'PROCESS_DESKTOP_BROWSER_WORKFLOW'}));
  await Promise.race([requested,delay(10000,undefined,{ref:false})]);
  for(let attempt=0;attempt<100&&receipts.size<commands.length;attempt++)await delay(50);
  assert.equal(receipts.size,commands.length);

  const [regional,manual,outside]=commands.map(command=>receipts.get(command.id));
  assert.equal(regional.error,'');
  assert.equal(regional.result.url,detailUrl);
  assert.equal(regional.result.title,'阔腿牛仔裤');
  assert.deepEqual(regional.result.images,[image]);
  assert.equal(manual.result,null);
  assert.match(manual.error,/平台需要登录/);
  assert.equal(outside.result,null);
  assert.match(outside.error,/商品页面跳转.*gz\.17zwd\.com\.example\.org/);
  assert.doesNotMatch(outside.error,/fixture-private/);
  assert.equal(credentialReads,0);
  const openUrls=context.pages().map(page=>page.url());
  assert.ok(openUrls.includes(loginUrl));
  assert.ok(openUrls.includes(outsideUrl));
});
test('平台登录只提交唯一的 HTTPS 官方表单，验证码、跨域和不明确输入不取用密码', {timeout:30000},async t=>{
  const browser=await chromium.launch({channel:'chromium',headless:true});t.after(()=>browser.close());const page=await browser.newPage();
  const html='<form action="/member/login.htm" method="post"><input name="username"><input type="password" name="password"><button type="submit">登录</button></form>';
  await page.route('https://**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}));await page.goto('https://www.wsy.com/member/login.htm');
  assert.equal((await page.evaluate(platformLoginForm,{platform:'wsy'})).state,'ready');
  await page.evaluate(()=>{document.querySelector('form').addEventListener('submit',e=>{e.preventDefault();document.body.dataset.submitted='yes';});});
  assert.equal((await page.evaluate(platformLoginForm,{platform:'wsy',credential:{username:'fixture-user',password:'fixture-password'}})).state,'submitted');
  assert.equal(await page.locator('body').getAttribute('data-submitted'),'yes');assert.equal(await page.locator('[name=username]').inputValue(),'fixture-user');
  await page.evaluate(()=>{document.querySelector('form').insertAdjacentHTML('beforeend','<input name="captcha" placeholder="验证码">');});
  assert.equal((await page.evaluate(platformLoginForm,{platform:'wsy'})).state,'manual');
  await page.evaluate(()=>{document.querySelector('[name=captcha]').remove();document.querySelector('form').action='https://example.com/login';});
  assert.equal((await page.evaluate(platformLoginForm,{platform:'wsy'})).state,'manual');
  await page.evaluate(()=>{document.querySelector('form').action='/member/login.htm';document.querySelector('form').method='get';});
  assert.equal((await page.evaluate(platformLoginForm,{platform:'wsy'})).state,'manual');
  assert.equal((await page.evaluate(platformLoginForm,{platform:'qcc'})).state,'manual');
});
test('实际桌面平台账号添加编辑删除、密码不回显、重新登录恢复和小窗口布局', {timeout:40000},async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'platform-account-ui-'));let app;t.after(async()=>{await app?.close();await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  const bootstrap=path.join(dir,'main.cjs');
  await fs.writeFile(bootstrap,`const {app}=require('electron');app.setPath('userData',${JSON.stringify(path.join(dir,'profile'))});globalThis.fetch=async url=>{if(!String(url).startsWith('https://wsfile.cn/myladmin/api/auth/'))throw new Error('测试禁止外网');const user={id:'platform-qa',username:'platform-qa',displayName:'平台测试'};return Response.json(String(url).endsWith('/login')?{token:'fixture-token',expiresAt:new Date(Date.now()+3600000).toISOString(),user}:{user,ok:true})};require(${JSON.stringify(path.join(root,'desktop/main.js'))});`);
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  app=await _electron.launch({executablePath:path.join(root,'desktop/node_modules/electron/dist/electron.exe'),args:[bootstrap],env});let page=await app.firstWindow();
  await page.locator('#username').fill('platform-qa');await page.locator('#password').fill('fixture-password');await page.locator('#loginButton').click({noWaitAfter:true});await page.locator('#navSettings').click();
  assert.equal(await page.locator('[data-platform-account]').count(),4);
  await page.locator('[data-platform-account=wsy] .edit-platform-account').click();await page.locator('#platformAccountUsername').fill('fixture-user');await page.locator('#platformAccountPassword').fill('fixture-supplier-password');await page.locator('#savePlatformAccount').click();
  await page.locator('#platformAccountDialog').waitFor({state:'hidden'});assert.match(await page.locator('[data-platform-account=wsy]').innerText(),/密码已加密保存/);
  assert.equal(JSON.stringify(await page.evaluate(()=>window.desktop.snapshot())).includes('fixture-supplier-password'),false);
  await page.locator('[data-platform-account=wsy] .edit-platform-account').click();assert.equal(await page.locator('#platformAccountPassword').inputValue(),'');await page.locator('#savePlatformAccount').click();await page.locator('#platformAccountDialog').waitFor({state:'hidden'});
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(800,620));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await fs.mkdir(path.join(root,'output/playwright'),{recursive:true});await page.screenshot({path:path.join(root,'output/playwright/platform-accounts-settings.png'),fullPage:true});
  await app.close();app=await _electron.launch({executablePath:path.join(root,'desktop/node_modules/electron/dist/electron.exe'),args:[bootstrap],env});page=await app.firstWindow();await page.locator('#navSettings').click();assert.match(await page.locator('[data-platform-account=wsy]').innerText(),/密码已加密保存/);
  await page.locator('[data-platform-account=wsy] .delete-platform-account').click();await page.locator('#confirmDeletePlatformAccount').click();await page.waitForFunction(()=>document.querySelector('[data-platform-account=wsy]').textContent.includes('尚未设置账号'));
});
