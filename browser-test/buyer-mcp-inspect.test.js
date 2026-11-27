const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');
const {Client} = require('../desktop/node_modules/@modelcontextprotocol/sdk/dist/cjs/client/index.js');
const {StdioClientTransport} = require('../desktop/node_modules/@modelcontextprotocol/sdk/dist/cjs/client/stdio.js');
const sharp = require('../desktop/node_modules/sharp');
const {createDesktopBridge} = require('../desktop/bridge-server');
const {createBuyerAgent} = require('../desktop/buyer-agent');
const {BuyerAgentConnection} = require('../desktop/buyer-agent-connection');
const {launchPersistentContext} = require('./browser');

test('配对浏览器只读检查平台，MCP 返回商品页的正文信息和图片块', {timeout:30000}, async t=>{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'buyer-inspect-mcp-'));
  const root = path.resolve(__dirname,'..');
  const bridge = createDesktopBridge({port:0,dataDir:path.join(dir,'jobs')});
  const image = await sharp({create:{width:240,height:320,channels:3,background:'#123456'}}).jpeg().toBuffer();
  const downloads = [];
  const call = createBuyerAgent({
    bridge, providers:{}, workflow:{state:{tasks:[]}},
    downloadPreview:async url=>{
      downloads.push(url);
      return {dataUrl:'data:image/jpeg;base64,'+image.toString('base64')};
    }
  });
  const script = path.join(root,'desktop','buyer-mcp.cjs');
  const gateway = new BuyerAgentConnection({dataDir:dir,command:process.execPath,script,canAccess:()=>true,call});
  const client = new Client({name:'buyer-inspect-qa',version:'1.0.0'});
  let context;
  t.after(async()=>{
    await client.close();
    await context?.close();
    await gateway.close();
    await bridge.close();
    await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  });
  const local = await bridge.start();
  await gateway.setMode('read');
  await client.connect(new StdioClientTransport({command:process.execPath,args:[script,gateway.file]}));
  context = await launchPersistentContext(path.join(dir,'browser'),{
    headless:true,ignoreDefaultArgs:['--disable-extensions'],
    args:[`--disable-extensions-except=${root}`,`--load-extension=${root}`]
  });
  const regional = 'https://gz.17zwd.com/item/161831431';
  const main = 'https://img01-gms.17zwd.com/main.jpg';
  const detail = 'https://img01-gms.17zwd.com/detail.jpg';
  const html = new Map([
    ['https://www.wsy.com/member/login.htm','<form><input type="password"></form>'],
    ['https://stu.17zwd.com/SearchSimilar','<header><a href="/logout">退出登录</a></header>'],
    ['https://www.17qcc.com/imagesearch.html','<h1>青创搜款</h1>'],
    ['https://www.taobao.com/','<h1>淘宝首页</h1>'],
    [regional,'<h1>弯刀裤</h1><div class="index-titleBox-test">弯刀裤</div><div class="index-itemNoPanel-test"><span>34510</span></div>'
      + '<div class="index-pifaPriceWrapper-test"><b>53.00</b></div><div class="index-shopName-test"><h2><a>测试档口</a></h2></div>'
      + `<a href="/SearchSimilar?img_url=${encodeURIComponent(main)}">找同款</a><div class="index-detailWrapper-test"><img src="${detail}"></div>`]
  ]);
  let writes = 0;
  await context.route('https://**/*', route=>{
    const request = route.request(),body = html.get(request.url());
    if (request.method()!=='GET') writes++;
    return body ? route.fulfill({contentType:'text/html; charset=utf-8',body}) : route.abort();
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:8000});
  await worker.evaluate(pair=>chrome.storage.local.set({productComparisonDesktop:pair,productComparisonDesktopEnabled:true}),
    {endpoint:'http://127.0.0.1:'+local.port,token:local.token});
  for (const url of html.keys()) await (await context.newPage()).goto(url);
  const workbench = await context.newPage();
  await workbench.goto(worker.url().replace('background.js','workbench.html'));
  const invoke = async (name, args)=>{
    let done = false;
    const request = client.callTool({name,arguments:args}).finally(()=>{done=true;});
    try {
      while (!done) {
        await workbench.evaluate(()=>{void chrome.runtime.sendMessage({type:'PROCESS_DESKTOP_BROWSER_WORKFLOW'}).catch(()=>{});});
        await delay(80);
      }
      const result = await request;
      assert.equal(result.isError,undefined,result.content?.[0]?.text);
      return result;
    } finally { await request.catch(()=>{}); }
  };
  const verification = await invoke('buyer_check_platforms',{});
  assert.deepEqual(verification.structuredContent.platforms.map(({platform,status})=>[platform,status]),
    [['wsy','login_required'],['zwd','signed_in'],['qcc','login_required'],['e3hui','not_open'],['taobao','unverified']]);
  const viewed = await invoke('buyer_inspect_link',{link:regional,group:'details'});
  assert.equal(viewed.structuredContent.status,'viewed');
  assert.equal(viewed.structuredContent.title,'弯刀裤');
  assert.equal(viewed.structuredContent.price,53);
  assert.equal(viewed.structuredContent.articleNo,'34510');
  assert.equal(viewed.structuredContent.imageCounts.details,1);
  assert.deepEqual(downloads,[detail]);
  const blocks = viewed.content.filter(row=>row.type==='image');
  assert.equal(blocks.length,1);
  assert.equal(blocks[0].mimeType,'image/jpeg');
  assert.deepEqual(Buffer.from(blocks[0].data,'base64'),image);
  assert.equal(writes,0);
  assert.deepEqual(bridge.snapshot().browserCommands,[]);
});
