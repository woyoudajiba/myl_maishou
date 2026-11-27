const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {atomicJson} = require('./accounts');
const tools = require('./buyer-agent-tools');

const modes = ['off', 'read', 'operate'];
const host = '127.0.0.1';
const route = '/buyer-tools';

function connectionConfig(command, script, file) {
  const args = [script, file];
  const env = {ELECTRON_RUN_AS_NODE:'1'};
  const toml = value => JSON.stringify(value);
  return {
    workbuddy: JSON.stringify({mcpServers:{find_product:{type:'stdio',command,args,env}}},null,2),
    codex: ['[mcp_servers.find_product]', 'command = '+toml(command),
      'args = ['+args.map(toml).join(', ')+']', 'startup_timeout_sec = 20', 'tool_timeout_sec = 90',
      '', '[mcp_servers.find_product.env]', 'ELECTRON_RUN_AS_NODE = "1"'].join('\n')
  };
}
async function readBody(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 96 * 1024) throw new Error('工具参数超过大小限制');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Error('工具参数不是有效的 JSON'); }
}
function send(response, code, body) {
  if (response.destroyed) return;
  response.writeHead(code, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  response.end(JSON.stringify(body));
}
function message(error) {
  if (error?.code && typeof error.code === 'string' && /^E[A-Z]+$/.test(error.code)) return '本地服务暂时不可用，请查看当前任务后继续';
  return String(error?.message || '找商品工具暂时不可用')
    .replace(/\b(?:https?:\/\/[^\s]+|Bearer\s+[^\s]+|sk-[A-Za-z0-9_-]{12,})/gi,'[已省略]')
    .slice(0,400);
}

class BuyerAgentConnection {
  constructor({dataDir, command, script, canAccess, call, serial}) {
    this.file = path.join(dataDir, 'buyer-agent-connection.json');
    this.preferences = path.join(dataDir, 'buyer-agent-settings.json');
    this.config = connectionConfig(command, script, this.file);
    this.canAccess = canAccess;
    this.call = call;
    this.serial = serial;
    this.mode = 'off';
    this.server = null;
    this.error = '';
  }
  snapshot() {
    return {mode:this.mode, ready:!!this.server?.listening, error:this.error};
  }
  async restore() {
    try {
      const saved = JSON.parse(await fs.readFile(this.preferences,'utf8'));
      if (!modes.includes(saved.mode)) throw new Error('买手 MCP 设置无效');
      this.mode = saved.mode;
      await this.open();
    } catch (error) {
      if (error.code !== 'ENOENT') this.error = message(error);
    }
  }
  async setMode(mode) {
    if (!modes.includes(mode)) throw new Error('请选择买手 MCP 权限');
    // Close and rotate before enabling a different set of tools.
    await this.close();
    this.error = '';
    this.mode = 'off';
    await atomicJson(this.preferences,{mode});
    this.mode = mode;
    try { await this.open(); }
    catch (error) { this.error = message(error); throw new Error(this.error); }
    return this.snapshot();
  }
  async open() {
    if (this.mode === 'off' || this.server) return;
    const token = crypto.randomBytes(32).toString('hex');
    const expected = Buffer.from('Bearer '+token);
    const server = http.createServer({requestTimeout:10000,headersTimeout:5000}, async (request,response) => {
      const connectionActive = () => this.server === server && this.canAccess();
      const port = server.address()?.port;
      if (request.method !== 'POST' || request.url !== route || request.headers.origin || request.headers.host !== host+':'+port) {
        return send(response,404,{error:'找商品本机工具入口无效'});
      }
      const authorization = Buffer.from(String(request.headers.authorization || ''));
      if (!connectionActive() || authorization.length !== expected.length || !crypto.timingSafeEqual(authorization,expected)) {
        return send(response,401,{error:'买手 MCP 授权已失效，请检查本机找商品登录状态'});
      }
      if (request.headers['content-type'] !== 'application/json') return send(response,415,{error:'请使用 JSON 工具参数'});
      const controller = new AbortController();
      response.once('close',()=>controller.abort());
      try {
        const body = await readBody(request);
        const tool = body && typeof body.name === 'string' && Object.hasOwn(tools,body.name) ? tools[body.name] : null;
        if (!tool) return send(response,400,{error:'找商品 MCP 工具不存在'});
        if (!tool.readOnly && this.mode !== 'operate') return send(response,403,{error:'当前为只读权限，请在找商品设置中允许推进买手任务'});
        const invoke = async () => {
          if (!connectionActive() || controller.signal.aborted) throw new Error('当前买手 MCP 会话已结束');
          return this.call(body.name,body.arguments,controller.signal);
        };
        const result = await (tool.readOnly ? invoke() : this.serial(invoke));
        if (connectionActive()) send(response,200,result);
        else send(response,401,{error:'当前买手 MCP 会话已结束'});
      } catch (error) { send(response,400,{error:message(error)}); }
    });
    server.maxConnections = 20;
    this.server = server;
    try {
      await new Promise((resolve,reject)=>{
        server.once('error',reject);
        server.listen(0,host,()=>{
          server.removeListener('error',reject);
          resolve();
        });
      });
      await atomicJson(this.file,{version:1,port:server.address().port,token});
    } catch (error) {
      await this.close();
      throw error;
    }
  }
  async close() {
    const server = this.server;
    this.server = null;
    if (server) {
      const closed = new Promise(resolve=>server.close(resolve));
      server.closeAllConnections();
      await closed;
    }
    // Remove only this profile's descriptor, which contains a session-scoped secret.
    await fs.rm(this.file,{force:true});
  }
}

module.exports = {BuyerAgentConnection, connectionConfig};
