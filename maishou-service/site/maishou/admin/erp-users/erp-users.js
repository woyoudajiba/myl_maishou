'use strict';
const $=id=>document.getElementById(id), tokenKey='maishou-tdl-token';
let users=[],accounts=[];
let credentialUpdate=null;
const credentialDialog=$('credential-update-dialog');
const credentialForm=$('credential-update-form');
const credentialUsername=$('credential-update-username');
const credentialPassword=$('credential-update-password');
const credentialMessage=$('credential-update-message');
const saveCredential=$('save-credential-update');
const cancelCredential=$('cancel-credential-update');
const testCredential=$('test-credential-update');
const mappingForm=$('mapping-form');
const mappingUsername=$('erp-username');
const mappingPassword=$('erp-password');
const testMappingInput=$('test-mapping-input');
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const token=()=>sessionStorage.getItem(tokenKey)||'';
async function api(url,options={}){const response=await fetch(url,{...options,cache:'no-store',headers:{Accept:'application/json',...(options.body?{'Content-Type':'application/json'}:{}),...(token()?{Authorization:`Bearer ${token()}`}:{})}});const body=await response.json().catch(()=>({}));if(!response.ok)throw Object.assign(new Error(body.error||`请求失败（HTTP ${response.status}）`),{status:response.status});return body;}
function message(text,error=false){$('mapping-message').textContent=text;$('mapping-message').classList.toggle('error',error);}
function selected(){const id=$('tdl-user').value;return users.find(user=>user.id===id)||null;}
function mapFor(id){return accounts.find(row=>row.accountId===id)||null;}

function enableCredentialTest(button, username, password) {
  button.disabled = !username.value.trim() || !password.value;
}
function credentialUpdateMessage(text, error = false) {
  credentialMessage.textContent = text;
  credentialMessage.classList.toggle('error', error);
}
function bindCredentialTest(button, form, username, password, showMessage,
  endpoint = () => '/maishou/api/erp-config/me/credentials/test', testContext = () => ({})) {
  const update = () => enableCredentialTest(button, username, password);
  for (const field of [username, password]) {
    field.addEventListener('input', () => {
      showMessage('');
      update();
    });
  }
  button.addEventListener('click', async () => {
    if (button.disabled || !username.reportValidity() || !password.reportValidity()) return;
    const body = JSON.stringify({ username: username.value, password: password.value, ...testContext() });
    const controls = [...new Set([...form.elements])];
    const previousDisabled = controls.map(control => [control, control.disabled]);
    for (const [control] of previousDisabled) control.disabled = true;
    showMessage('正在测试输入的互拓账号和密码…');
    try {
      const result = await api(endpoint(), { method: 'POST', body });
      if (result.ok !== true) throw new Error('互拓连接测试结果无效，请重试。');
      showMessage('测试通过，互拓登录和资料读取正常。可以保存。');
    } catch (error) {
      showMessage(error.message, true);
    } finally {
      for (const [control, wasDisabled] of previousDisabled) control.disabled = wasDisabled;
      update();
    }
  });
}

function openCredentialUpdate(id){
  const user=users.find(row=>row.id===id),mapping=mapFor(id);
  if(!user||!mapping?.hasPassword||!mapping.enabled)return;
  credentialUpdate={id,updatedAt:mapping.updatedAt,name:user.displayName||user.username};
  $('credential-update-result').textContent='';
  $('credential-update-user').textContent=`${user.displayName||user.username} · ${user.username}`;
  credentialUsername.value=mapping.username;
  credentialPassword.value='';
  credentialUpdateMessage('');
  enableCredentialTest(testCredential, credentialUsername, credentialPassword);
  credentialDialog.showModal();
  credentialPassword.focus();
}
function render(){
  $('mapping-count').textContent=`${users.length} 个 TDL 用户 · ${accounts.length} 个互拓账号映射`;
  $('tdl-user').innerHTML='<option value="">选择已登录过桌面端的 TDL 用户</option>'+users.map(user=>`<option value="${esc(user.id)}">${esc(user.displayName||user.username)} · ${esc(user.username)}</option>`).join('');
  renderUsers();
}
function renderUsers(){
  $('user-table').innerHTML=users.map(user=>{
    const mapping=mapFor(user.id), id=esc(user.id);
    const lastSeen=user.lastSeenAt?new Date(user.lastSeenAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—';
    const update=mapping?.enabled&&mapping.hasPassword
      ? `<button class="row-password" type="button" data-update-credentials="${id}">修改账号和密码</button>` : '';
    return `<tr data-user="${id}">
      <td><span class="account-name">${esc(user.displayName||user.username)}</span><br><small>${esc(user.username)}</small></td>
      <td>${esc(mapping?.username||'未配置')}</td>
      <td><span class="status-tag ${mapping?.enabled?'ready':''}">${mapping?.enabled?'已关联':'待配置'}</span></td>
      <td>${esc(lastSeen)}</td>
      <td class="user-actions"><button class="row-edit" type="button" data-edit="${id}">${mapping?'编辑':'配置'}</button>${update}</td>
    </tr>`;
  }).join('');
  $('empty-users').hidden=users.length>0;
}
async function load(){message('');try{const data=await api('/maishou/api/erp-config/accounts');users=data.users||[];accounts=data.accounts||[];$('login-warning').hidden=true;$('mapping-view').hidden=false;const service=data.service||{};$('service-base').value=service.erpBaseUrl||'';$('service-tenant').value=service.erpTenantId||'';$('service-client').value=service.erpClientId||'';$('service-secret').value='';$('service-secret').placeholder=service.hasClientSecret?'已加密保存，留空保持':'首次配置必填';$('service-drafts').checked=service.draftApiConfirmed===true;$('service-convert').checked=service.draftConvertConfirmed===true;$('service-status').textContent=data.serviceReady?'服务器连接已就绪':'服务器连接尚未配置完成';render();}catch(error){if(error.status===401||error.status===403){$('mapping-view').hidden=true;$('login-warning').hidden=false;}else message(error.message,true);}}
function selectUser(id){$('tdl-user').value=id;const mapping=mapFor(id);mappingUsername.value=mapping?.username||'';mappingPassword.value='';mappingPassword.placeholder=mapping?.hasPassword?'已加密保存，留空保持':'新账号必填';$('disable-mapping').disabled=!mapping?.enabled;$('test-mapping').disabled=!mapping?.enabled;$('disable-mapping').dataset.id=id;enableCredentialTest(testMappingInput,mappingUsername,mappingPassword);message(mapping?'已读取映射。密码留空会保留原值。':id?'请为该 TDL 用户登记互拓账号。':'');}
$('refresh-users').addEventListener('click',()=>void load());
$('tdl-user').addEventListener('change',()=>selectUser(selected()?.id||''));
bindCredentialTest(testMappingInput,mappingForm,mappingUsername,mappingPassword,message,
  () => selected() ? `/maishou/api/erp-config/accounts/${encodeURIComponent(selected().id)}/credentials/test` : '',
  () => mapFor(selected()?.id)?.updatedAt ? { updatedAt: mapFor(selected().id).updatedAt } : {});
bindCredentialTest(testCredential,credentialForm,credentialUsername,credentialPassword,credentialUpdateMessage,
  () => credentialUpdate ? `/maishou/api/erp-config/accounts/${encodeURIComponent(credentialUpdate.id)}/credentials/test` : '',
  () => credentialUpdate?.updatedAt ? { updatedAt: credentialUpdate.updatedAt } : {});
$('user-table').addEventListener('click',event=>{
  const update=event.target.closest('[data-update-credentials]');
  if(update)return openCredentialUpdate(update.dataset.updateCredentials);
  const button=event.target.closest('[data-edit]');
  if(button)selectUser(button.dataset.edit);
});
cancelCredential.addEventListener('click',()=>credentialDialog.close());
credentialDialog.addEventListener('cancel',event=>{if(saveCredential.disabled)event.preventDefault();});
credentialDialog.addEventListener('close',()=>{
  if(credentialDialog.open)return;
  credentialForm.reset();
  credentialUpdate=null;
  enableCredentialTest(testCredential,credentialUsername,credentialPassword);
});
credentialForm.addEventListener('submit',async event=>{
  event.preventDefault();
  if(!credentialUpdate||saveCredential.disabled)return;
  const {id,updatedAt,name}=credentialUpdate;
  const body={username:credentialUsername.value,password:credentialPassword.value,updatedAt};
  const controls=[credentialUsername,credentialPassword,saveCredential,cancelCredential,testCredential];
  for(const control of controls)control.disabled=true;
  credentialMessage.classList.remove('error');
  credentialMessage.textContent='正在验证互拓账号和密码…';
  try{
    const {account}=await api(`/maishou/api/erp-config/accounts/${encodeURIComponent(id)}/credentials`,{
      method:'POST',body:JSON.stringify(body)
    });
    accounts=accounts.map(row=>row.accountId===id?{...row,...account}:row);
    credentialDialog.close();
    renderUsers();
    if(selected()?.id===id)selectUser(id);
    $('credential-update-result').textContent=`${name} 的互拓账号和密码已验证并更新。`;
    [...$('user-table').querySelectorAll('[data-update-credentials]')].find(button=>button.dataset.updateCredentials===id)?.focus();
  }catch(error){
    credentialMessage.textContent=error.message;
    credentialMessage.classList.add('error');
  }finally{
    for(const control of controls)control.disabled=false;
    credentialPassword.value='';
    enableCredentialTest(testCredential,credentialUsername,credentialPassword);
    if(credentialDialog.open)credentialPassword.focus();
  }
});
$('mapping-form').addEventListener('submit',event=>{event.preventDefault();const user=selected();if(!user)return message('请先选择 TDL 用户。',true);const button=event.submitter;button.disabled=true;message('正在保存加密映射…');void api(`/maishou/api/erp-config/accounts/${encodeURIComponent(user.id)}`,{method:'PUT',body:JSON.stringify({username:$('erp-username').value,password:$('erp-password').value})}).then(async()=>{await load();selectUser(user.id);$('erp-password').value='';message('映射已加密保存；该买手重新登录后会自动连接。');}).catch(error=>message(error.message,true)).finally(()=>{button.disabled=false;});});
$('disable-mapping').addEventListener('click',()=>{const id=$('disable-mapping').dataset.id;if(!id)return;const button=$('disable-mapping');button.disabled=true;void api(`/maishou/api/erp-config/accounts/${encodeURIComponent(id)}`,{method:'DELETE'}).then(async()=>{await load();selectUser(id);message('互拓映射已停用。');}).catch(error=>message(error.message,true)).finally(()=>{button.disabled=false;});});
if(token())void load();else{$('login-warning').hidden=false;}
$('service-form').addEventListener('submit',event=>{event.preventDefault();const button=event.submitter;button.disabled=true;$('service-message').textContent='正在加密保存服务连接…';void api('/maishou/api/erp-config/settings',{method:'PUT',body:JSON.stringify({erpBaseUrl:$('service-base').value,erpTenantId:$('service-tenant').value,erpClientId:$('service-client').value,erpClientSecret:$('service-secret').value,draftApiConfirmed:$('service-drafts').checked,draftConvertConfirmed:$('service-convert').checked})}).then(async()=>{const data=await api('/maishou/api/erp-config/accounts');const service=data.service||{};$('service-status').textContent=data.serviceReady?'服务器连接已就绪':'服务器连接尚未配置完成';$('service-secret').value='';$('service-secret').placeholder=service.hasClientSecret?'已加密保存，留空保持':'首次配置必填';$('service-message').textContent='服务器连接已加密保存。'}).catch(error=>{$('service-message').textContent=error.message;$('service-message').classList.add('error')}).finally(()=>{button.disabled=false;});});

$('test-mapping').addEventListener('click',event=>{const user=selected();if(!user)return;const button=event.currentTarget;button.disabled=true;message('正在检查登录、权限、字典和类别…');void api(`/maishou/api/erp-config/accounts/${encodeURIComponent(user.id)}/test`,{method:'POST'}).then(result=>message(`连接成功：${result.dictionaries} 项字典、${result.categories} 个类别。`)).catch(error=>message(error.message,true)).finally(()=>button.disabled=false);});
