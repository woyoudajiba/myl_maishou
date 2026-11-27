const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {Client} = require('../desktop/node_modules/@modelcontextprotocol/sdk/dist/cjs/client/index.js');
const {StdioClientTransport} = require('../desktop/node_modules/@modelcontextprotocol/sdk/dist/cjs/client/stdio.js');
const {BuyerAgentConnection} = require('../desktop/buyer-agent-connection');
const {createBuyerAgent} = require('../desktop/buyer-agent');

test('买手 MCP 标准协议、只读限制、权限转换和账号退出',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'find-product-mcp-'));
  const script=path.resolve(__dirname,'../desktop/buyer-mcp.cjs');
  let allowed=true;
  const used=[];
  const gateway=new BuyerAgentConnection({
    dataDir:dir,command:process.execPath,script,canAccess:()=>allowed,serial:action=>action(),
    call:async(name,args)=>{used.push(name);return{data:{name,...args}};}
  });
  const client=new Client({name:'buyer-qa',version:'1.0.0'});
  t.after(async()=>{
    await client.close();
    await gateway.close();
    await fs.rm(dir,{recursive:true,force:true});
  });
  await client.connect(new StdioClientTransport({command:process.execPath,args:[script,gateway.file]}));
  assert.match(client.getInstructions(), /填写记忆默认关闭.*设置 → Agent 填写记忆.*保持关闭/);
  const {tools}=await client.listTools();
  assert.ok(tools.find(tool=>tool.name==='buyer_get_task').annotations.readOnlyHint);
  assert.equal(tools.find(tool=>tool.name==='buyer_submit_link').annotations.readOnlyHint,false);
  assert.equal(tools.find(tool=>tool.name==='buyer_list_memory').annotations.readOnlyHint,true);
  assert.equal(tools.find(tool=>tool.name==='buyer_save_memory').annotations.readOnlyHint,false);
  assert.equal((await client.callTool({name:'buyer_status',arguments:{}})).isError,true);
  assert.deepEqual(gateway.snapshot(),{mode:'off',ready:false,error:''});

  await gateway.setMode('read');
  const saved=JSON.parse(await fs.readFile(gateway.file,'utf8'));
  assert.equal(gateway.server.address().address,'127.0.0.1');
  const authConfig=JSON.parse(gateway.config.workbuddy).mcpServers.find_product;
  assert.equal(authConfig.type,'stdio');
  assert.equal(authConfig.args[1],gateway.file);
  assert.ok(!gateway.config.workbuddy.includes(saved.token));
  assert.ok(!gateway.config.codex.includes(saved.token));
  const call=()=>client.callTool({name:'buyer_submit_link',arguments:{link:'https://item.taobao.com/item.htm?id=12345678'}});
  assert.deepEqual((await client.callTool({name:'buyer_status',arguments:{}})).structuredContent,{name:'buyer_status'});
  assert.equal((await call()).isError,true);
  assert.deepEqual(used,['buyer_status']);
  const reply=await fetch('http://127.0.0.1:'+saved.port+'/buyer-tools',{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+saved.token,Origin:'https://example.invalid'},
    body:JSON.stringify({name:'buyer_status',arguments:{}})
  });
  assert.equal(reply.status,404);
  assert.deepEqual(used,['buyer_status']);
  assert.equal((await client.callTool({name:'buyer_save_memory',arguments:{productType:'工装裤',style:'休闲',confirmed:true}})).isError,true);
  assert.deepEqual(used,['buyer_status']);

  await gateway.setMode('operate');
  assert.notEqual(JSON.parse(await fs.readFile(gateway.file,'utf8')).token,saved.token);
  assert.equal((await call()).structuredContent.name,'buyer_submit_link');
  allowed=false;
  assert.equal((await call()).isError,true);
  assert.equal(used.length,2);
  await gateway.close();
  await assert.rejects(fs.access(gateway.file),{code:'ENOENT'});
});

test('买手 MCP 在检查与用户确认后才启动，并沿用同一任务和所选网站',async()=>{
  const {randomUUID}=require('node:crypto');
  const calls=[];
  const taskId=randomUUID();
  const sourceUrl='https://item.taobao.com/item.htm?id=12345678';
  const workflow={state:{tasks:[],automationPaused:false},task:id=>workflow.state.tasks.find(task=>task.id===id)};
  const engine={
    busy:new Set(),singleTasks:new Set(),supplierChangeInfo:()=>({allowed:false}),
    start:async(ids,options)=>{
      calls.push({ids,options});
      workflow.task(taskId).automation.enabled=true;
    },
    retrySupplierSearch:async(id,platforms)=>calls.push({id,platforms})
  };
  let wsyStatus='login_required';
  const bridge={inspectBrowser:async ({platforms})=>({platforms:platforms.map(platform=>({
    platform,status:platform==='wsy'?wsyStatus:'signed_in',page:'https://www.wsy.com/new/search/image?token=fixture-query'
  }))})};
  const providers={enabledSupplierPlatforms:()=>['wsy','zwd'],supplierRestriction:()=>null};
  const call=createBuyerAgent({workflow,engine,providers,bridge,settings:{configured:()=>true},canUseModel:()=>true,
    addLink:async()=>{
      if (workflow.task(taskId)) return {taskId,duplicate:true};
      workflow.state.tasks.push({id:taskId,sourceType:'taobao',sourceUrl,automation:{state:'queued',step:'source'}});
      return {taskId,duplicate:false};
    }});
  const submit=async input=>(await call('buyer_submit_link',{link:sourceUrl,...input})).data;

  assert.equal((await submit({})).preflightRequired,true);
  assert.equal(workflow.state.tasks.length,0);
  const report=(await call('buyer_check_platforms',{})).data;
  assert.equal(report.platforms[0].status,'login_required');
  assert.doesNotMatch(JSON.stringify(report),/fixture-query/);
  assert.equal((await submit({preflightId:report.preflightId,confirmed:true})).preflightRequired,true);
  assert.equal((await submit({preflightId:report.preflightId,platforms:['zwd']})).preflightRequired,true);
  assert.equal(workflow.state.tasks.length,0);

  const accepted=await submit({preflightId:report.preflightId,platforms:['zwd'],confirmed:true});
  assert.equal(accepted.taskId,taskId);
  assert.deepEqual(calls,[{ids:[taskId],options:{searchMode:undefined,platforms:['zwd'],scope:'single'}}]);
  assert.equal((await submit({})).duplicate,true);
  assert.equal(workflow.state.tasks.length,1);
  const task=workflow.task(taskId);
  Object.assign(task.automation,{state:'attention',step:'supplier_search'});
  const {revision}=(await call('buyer_get_task',{taskId})).data;
  const input={taskId,revision,platforms:['wsy'],confirmed:true};
  assert.equal((await call('buyer_retry_platforms',{...input,preflightId:report.preflightId})).data.preflightRequired,true);
  wsyStatus='signed_in';
  const rechecked=(await call('buyer_check_platforms',{platforms:['wsy']})).data;
  assert.equal((await call('buyer_retry_platforms',{...input,preflightId:report.preflightId})).data.preflightRequired,true);
  await call('buyer_retry_platforms',{...input,preflightId:rechecked.preflightId});
  assert.deepEqual(calls.at(-1),{id:taskId,platforms:['wsy']});
});
