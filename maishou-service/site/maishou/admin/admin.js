'use strict';
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const TOKEN_KEY = 'maishou-tdl-token';
const ownUsername = $('own-erp-username'), ownPassword = $('own-erp-password');
const ownSave = $('own-erp-save'), ownTest = $('own-erp-test'), ownClear = $('own-erp-clear');
const ownTestInput = $('own-erp-test-input');
let ownErpAccount = null;
let ownErpBusy = false;

function renderOwnErpControls() {
  ownUsername.disabled = ownPassword.disabled = ownSave.disabled = ownErpBusy || !ownErpAccount;
  ownSave.textContent = ownErpAccount?.hasPassword ? '修改账号和密码' : '保存账号';
  ownTest.disabled = ownErpBusy || !ownErpAccount?.configured;
  ownTestInput.disabled = ownUsername.disabled || !ownUsername.value.trim() || !ownPassword.value;
  ownClear.disabled = ownErpBusy || !ownErpAccount?.hasPassword;
}
function renderOwnErp(result) {
  ownErpAccount = result.account;
  $('own-erp-status').textContent = result.ready ? '采集账号已配置' : result.error || '请保存互拓账号';
  ownUsername.value = ownErpAccount.username;
  ownPassword.value = '';
  renderOwnErpControls();
}
function ownErpMessage(text, error = false) {
  const message = $('own-erp-message');
  message.textContent = text;
  message.classList.toggle('error', error);
}
$('own-erp-form').addEventListener('input', () => {
  ownErpMessage('');
  renderOwnErpControls();
});
async function loadOwnErp() {
  const session = token();
  try {
    const result = await api('/maishou/api/erp-config/me');
    if (token() === session) {
      renderOwnErp(result);
      if (location.hash === '#own-erp-panel') $('own-erp-panel').scrollIntoView({ block: 'start' });
    }
  } catch (error) {
    if (token() === session) ownErpMessage(error.message, true);
  }
}
async function ownErpAction(progress, request, apply) {
  if (ownErpBusy || !ownErpAccount) return;
  const session = token();
  ownErpBusy = true;
  renderOwnErpControls();
  ownErpMessage(progress);
  try {
    const result = await request();
    if (token() === session) ownErpMessage(apply(result));
  } catch (error) {
    if (token() === session) ownErpMessage(error.message, true);
  } finally {
    if (token() === session) {
      ownErpBusy = false;
      renderOwnErpControls();
    }
  }
}
$('own-erp-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!ownErpAccount || ownErpBusy) return;
  const credentials = { username: ownUsername.value, password: ownPassword.value };
  ownPassword.value = '';
  if (!ownErpAccount.hasPassword) {
    void ownErpAction('正在保存账号…',
      () => api('/maishou/api/erp-config/me', { method: 'PUT', body: JSON.stringify(credentials) }),
      result => { renderOwnErp(result); return '账号已在服务器加密保存。'; });
    return;
  }
  void ownErpAction('正在验证互拓账号和密码…',
    () => api('/maishou/api/erp-config/me/credentials', {
      method: 'POST', body: JSON.stringify({ ...credentials, updatedAt: ownErpAccount.updatedAt })
    }),
    ({ account }) => {
      ownErpAccount = { ...ownErpAccount, username: account.username, updatedAt: account.updatedAt };
      ownUsername.value = account.username;
      return '互拓账号和密码已验证并更新。';
    });
});
ownTest.addEventListener('click', () => void ownErpAction('正在检查互拓连接…',
  () => api('/maishou/api/erp-config/test', { method: 'POST' }),
  result => `连接成功，已读取 ${result.dictionaries} 项字典和 ${result.categories} 个类别。`));
ownTestInput.addEventListener('click', () => {
  if (ownTestInput.disabled || !$('own-erp-form').reportValidity()) return;
  const credentials = { username: ownUsername.value, password: ownPassword.value };
  if (ownErpAccount.updatedAt) credentials.updatedAt = ownErpAccount.updatedAt;
  const body = JSON.stringify(credentials);
  void ownErpAction('正在测试输入的互拓账号和密码…',
    () => api('/maishou/api/erp-config/me/credentials/test', { method: 'POST', body }),
    result => {
      if (result.ok !== true) throw new Error('互拓连接测试结果无效，请重试。');
      return '测试通过，互拓登录和资料读取正常。可以保存。';
    });
});
ownClear.addEventListener('click', () => void ownErpAction('正在清除账号…',
  () => api('/maishou/api/erp-config/me', { method: 'DELETE' }),
  result => { renderOwnErp(result); return '当前账号凭据已清除。'; }));
let accountId = '';
let currentData = null;
const number = value => new Intl.NumberFormat('zh-CN').format(Number(value) || 0);
const when = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}) : '暂无';
function token(){return sessionStorage.getItem(TOKEN_KEY)||'';}
async function api(url, options={}){
  const response=await fetch(url,{...options,cache:'no-store',headers:{...(options.body?{'Content-Type':'application/json'}:{}),...(token()?{Authorization:`Bearer ${token()}`}:{}) ,...(options.headers||{})}});
  let payload={};try{payload=await response.json();}catch{}
  if(!response.ok)throw new Error(payload.error||`请求失败（HTTP ${response.status}）`);
  return payload;
}
function renderSummary(data){
  currentData=data;
  $('requests').textContent=number(data.totals.requests);
  $('success-line').textContent=`成功 ${number(data.totals.succeeded)} · 失败 ${number(data.totals.failed)}`;
  $('total-tokens').textContent=number(data.totals.totalTokens);
  $('token-line').textContent=`输入 ${number(data.totals.inputTokens)} · 输出 ${number(data.totals.outputTokens)}`;
  $('average-latency').textContent=`${data.totals.requests?((data.totals.latencyMs/data.totals.requests)/1000).toFixed(1):'0.0'} 秒`;
  $('last-used').textContent=`最近使用：${when(data.totals.lastUsedAt)}`;
  $('selected-account').textContent=data.user.displayName?`${data.user.displayName} · ${data.user.username||''}`:'';
  $('daily-table').innerHTML=data.daily.map(row=>`<tr><td>${esc(row.date)}</td><td>${number(row.requests)}</td><td>${number(row.succeeded)}</td><td>${number(row.failed)}</td><td>${number(row.inputTokens)}</td><td>${number(row.outputTokens)}</td><td>${number(row.totalTokens)}</td><td>${row.requests?((row.latencyMs/row.requests)/1000).toFixed(1):'0.0'} 秒</td></tr>`).join('');
  $('empty-state').hidden=!!data.daily.length;
  $('daily-title').textContent=accountId?'账号每日用量':'每日用量';
  $('back-to-all').hidden=!accountId;
  const accounts=data.accounts;
  $('accounts-panel').hidden=!accounts;
  $('erp-users-link').hidden=!accounts;
  $('scope-copy').textContent=data.scope==='all'?'TDL 管理员视图 · 当前范围内的账号汇总与每日记录':'个人视图 · 仅显示当前 TDL 账号的用量';
  $('account-badge').textContent=`${data.scope==='all'?'管理员':'账号'}：${data.user.displayName||data.user.username}`;
  $('account-badge').hidden=false;
  renderAccounts(accounts||[]);
}
function renderAccounts(accounts){
  const query=$('search-accounts').value.trim().toLowerCase();
  const rows=accounts.filter(row=>`${row.displayName} ${row.username} ${row.id}`.toLowerCase().includes(query));
  $('accounts-table').innerHTML=rows.map(row=>`<tr data-account="${esc(row.id)}"><td><span class="account-name">${esc(row.displayName||row.username||'TDL 用户')}</span><br><small>${esc(row.username)}</small></td><td>${number(row.counters.requests)}</td><td>${number(row.counters.succeeded)} / ${number(row.counters.failed)}</td><td>${number(row.counters.inputTokens)}</td><td>${number(row.counters.outputTokens)}</td><td>${esc(when(row.counters.lastUsedAt))}</td></tr>`).join('');
}
async function load(){
  $('page-error').textContent='';
  const days=$('range').value;
  const suffix=`?days=${encodeURIComponent(days)}${accountId?`&accountId=${encodeURIComponent(accountId)}`:''}`;
  const data=await api(`/maishou/api/usage${suffix}`);
  renderSummary(data);
}
function showDashboard(){ $('login-view').hidden=true; $('dashboard').hidden=false; void loadOwnErp(); }
function showLogin(){ $('login-view').hidden=false; $('dashboard').hidden=true; $('account-badge').hidden=true; sessionStorage.removeItem(TOKEN_KEY);ownErpBusy=false;ownErpAccount=null;ownPassword.value='';ownUsername.value='';$('own-erp-status').textContent='正在读取';ownErpMessage('');renderOwnErpControls(); }
$('login-form').addEventListener('submit',async event=>{
  event.preventDefault();const form=event.currentTarget;$('login-error').textContent='';
  const button=event.submitter;button.disabled=true;
  try{
    const values=Object.fromEntries(new FormData(form));
    const response=await fetch('/myladmin/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...values,clientLabel:'找商品模型用量'})});
    const payload=await response.json().catch(()=>({}));
    if(!response.ok||!payload.token)throw new Error(payload.message||'TDL 登录失败，请检查账号或密码。');
    sessionStorage.setItem(TOKEN_KEY,payload.token);form.reset();accountId='';showDashboard();await load();
  }catch(error){$('login-error').textContent=error.message;}
  finally{button.disabled=false;}
});
$('refresh').addEventListener('click',()=>void load().catch(error=>{$('page-error').textContent=error.message;}));
$('range').addEventListener('change',()=>{accountId='';void load().catch(error=>{$('page-error').textContent=error.message;});});
$('search-accounts').addEventListener('input',()=>renderAccounts(currentData?.accounts||[]));
$('accounts-table').addEventListener('click',event=>{const row=event.target.closest('[data-account]');if(!row)return;accountId=row.dataset.account;void load().catch(error=>{$('page-error').textContent=error.message;});});
$('back-to-all').addEventListener('click',()=>{accountId='';void load().catch(error=>{$('page-error').textContent=error.message;});});
$('logout').addEventListener('click',async()=>{try{await api('/myladmin/api/auth/logout',{method:'POST'});}catch{}showLogin();});
if(token()){showDashboard();void load().catch(error=>{showLogin();$('login-error').textContent=error.message;});}
