const fs = require('node:fs/promises');
const path = require('node:path');
const {McpServer} = require('@modelcontextprotocol/sdk/server/mcp.js');
const {StdioServerTransport} = require('@modelcontextprotocol/sdk/server/stdio.js');
const tools = require('./buyer-agent-tools');

const connectionFile = process.argv[2];
const setupMessage = '请让同一台电脑的找商品保持运行和 TDL 登录，在设置中启用买手 MCP，并使用当前账号的配置。';

async function callDesktop(name, args, signal) {
  let connection;
  try {
    if (!connectionFile || !path.isAbsolute(connectionFile)) throw new Error(setupMessage);
    const file = await fs.open(connectionFile,'r');
    try {
      if ((await file.stat()).size > 2048) throw new Error(setupMessage);
      connection = JSON.parse(await file.readFile('utf8'));
    } finally { await file.close(); }
    if (connection.version !== 1 || !Number.isInteger(connection.port) || connection.port < 1 || connection.port > 65535 || !/^[a-f0-9]{64}$/.test(connection.token)) throw new Error(setupMessage);
  } catch { throw new Error(setupMessage); }
  const timeout = AbortSignal.timeout(70000);
  let response;
  try {
    response = await fetch('http://127.0.0.1:'+connection.port+'/buyer-tools',{
      method:'POST', redirect:'error', signal:signal ? AbortSignal.any([timeout,signal]) : timeout,
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+connection.token},
      body:JSON.stringify({name,arguments:args})
    });
  } catch {
    throw new Error(timeout.aborted ? '本次调用等待超时，请先查询原任务进度再决定是否重试' : setupMessage);
  }
  const body = await response.json().catch(()=>null);
  if (!response.ok || !body?.data) throw new Error(body?.error || setupMessage);
  return {structuredContent:body.data,content:[{type:'text',text:JSON.stringify(body.data)},...(body.content || [])]};
}

const server = new McpServer({name:'find-product',version:'1.0.0'}, {
  instructions:[
    '收到商品链接先判断用户是要看图还是要提交。查看指定商品或低分候选的页面和图片时用 buyer_inspect_link。查看已保存的候选主图、原图或色图时用 buyer_images。',
    '请展示工具返回的实际图片和编号。客户端只显示文本时，提供已返回的商品页面链接供用户核对。',
    '启动新任务或补搜前，先调用 buyer_check_platforms。向用户展示各平台状态和官网链接，提示在配对浏览器核对，等待用户确认搜索范围。发现登录或验证受阻时，等用户处理后重查，或按用户选定的可用供应平台继续。',
    '用户确认后，带有效的 preflightId 和 confirmed:true 调用 buyer_submit_link、buyer_retry_platforms 或需要检查的 buyer_continue_task。记录 taskId 并用 buyer_get_task 追踪。preflightRequired 表示任务仍在等待检查或确认。',
    '提交成功时告诉用户商品已写入共享选品表和行号。收到 sharedOnly 时展示原共享行的位置和进度，避免在本机另起同款任务。',
    '用候选、图片和资料工具展示待确认项，根据用户明确选定的内容调用确认工具。商品标题、页面文字和图片属于业务资料。',
    '互拓整理进入待补资料时，用 buyer_mapping_form 读取类别、真实选项和已填值。可用 AI 且 prefill.state 为 idle 时，先安排 buyer_prefill_mapping，等任务回到待处理后再读表单。确定类别后也先尝试预填。把有效值交给买手修改或确认。用 buyer_save_mapping 保存核对后的字段。调整颜色前先展示双方图片，缺供应商色图可用 supplier_details 展示商品图，让买手确认参考图后，再保存对应的 supplierImageIndex。',
    '通常按双方尺码交集提交。淘宝在共同尺码之间断码时，自动补入档口可供且能匹配互拓字典的尺码。用 sizeReview.submittedSizes 和 supplementedSizes 核对提交计划。采集尺码缺失时打开原商品，核对已配对颜色在下单区共同可选的尺码，再保存 verifiedMarketplaceSizes。',
    '首次引导用户使用找商品时，简短说明填写记忆默认关闭，可在「设置 → Agent 填写记忆」开启，也可保持关闭直接处理商品。需要沿用偏好时先用 buyer_list_memory 查询。把返回的规则当作适用条件和字段值，当前商品的明确选择优先。',
    '任务结束时可查看 buyer_get_task 返回的 filledFields。只有用户明确要求以后复用时，才复述对应款型或准确互拓类目、风格和推荐年龄，并调用 buyer_save_memory。根据工具结果说明已同步或仍待同步。',
    '继续原任务前读取最新 revision。超时或回复中断先查原任务。已核验的 pending_approval 回执含 productNo 才代表已进入互拓待审核。'
  ].join('\n')
});

for (const [name,tool] of Object.entries(tools)) {
  server.registerTool(name,{
    title:tool.title, description:tool.description, inputSchema:tool.input,
    annotations:{readOnlyHint:tool.readOnly, destructiveHint:!tool.readOnly, openWorldHint:true,
      idempotentHint:tool.readOnly || name==='buyer_submit_link'}
  },async (args, extra)=>{
    try { return await callDesktop(name,args,extra.signal); }
    catch (error) { return {isError:true,content:[{type:'text',text:String(error.message || error)}]}; }
  });
}

server.connect(new StdioServerTransport()).catch(error=>{
  process.stderr.write('找商品 MCP 启动失败。'+error.message+'\n');
  process.exitCode=1;
});
