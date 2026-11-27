const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createServer,ErpMappingStore}=require('../server');
const {startFetchSafeServer}=require('../../test/http-fixture');
test('遗留加密设置及测试开关不能改变真实代理的正式目标',async t=>{
 const calls=[],erpMappings={load:async()=>{},getSettings:()=>({erpBaseUrl:'http://legacy.fixture:88/prod-api/admin-api',erpTenantId:'1',erpClientId:'client',erpClientSecret:'secret'}),get:()=>({username:'buyer',password:'password',enabled:true})};
 const service=createServer({erpMappings,env:{ERP_TEST_MODE:'true',ERP_BASE_URL:'http://legacy.fixture:88/prod-api/admin-api',FORMAL_ERP_BASE_URL:'http://legacy.fixture:88',ERP_HTTP_TEST_ORIGIN:'http://legacy.fixture:88'},fetchImpl:async(url)=>{
  if(String(url).includes('/auth/me'))return Response.json({user:{id:'buyer',username:'buyer'}});
  calls.push(String(url));return Response.json({code:0,data:String(url).endsWith('/token')?{access_token:'access',refresh_token:'refresh',expires_in:3600}:null});
 }});t.after(()=>service.close());const origin=await startFetchSafeServer({server:service.server,start:()=>service.listen(0,'127.0.0.1')});
 const response=await fetch(`${origin}/taobao/product-crawler/get?id=1073221934071`,{headers:{Authorization:'Bearer test'}});
 assert.equal(response.status,200);assert.deepEqual(calls,['http://8.148.144.131/prod-api/admin-api/system/oauth2/token','http://8.148.144.131/prod-api/admin-api/taobao/product-crawler/get?id=1073221934071']);
});
test('生产默认连接固定正式互拓地址，不读取遗留测试地址',async t=>{
 const service=createServer({env:{},fetchImpl:async(url)=>String(url).includes('/auth/me')?Response.json({user:{id:'admin',username:'admin',isAdmin:true}}):Response.json({code:0,data:[]})});t.after(()=>service.close());
 const address=await service.listen(0,'127.0.0.1');const response=await fetch(`http://127.0.0.1:${address.port}/erp-config/settings`,{headers:{Authorization:'Bearer admin'}});const body=await response.json();
 assert.equal(response.status,200);assert.equal(body.settings.erpBaseUrl,'http://8.148.144.131/prod-api/admin-api');
});
test('直接保存待审核须明确启用，只开放新增接口而非审核或上架',async t=>{
 let posts=0;
 const start=async enabled=>{
  const service=createServer({env:{ERP_DIRECT_SAVE_CONFIRMED:enabled?'true':'false',ERP_TENANT_ID:'1',ERP_CLIENT_ID:'client',ERP_CLIENT_SECRET:'secret'},erpMappings:{rememberUser:async()=>{},get:()=>({username:'buyer',password:'password',enabled:true})},fetchImpl:async(url)=>{
   if(String(url).includes('/auth/me'))return Response.json({user:{id:'buyer',username:'buyer'}});
   if(String(url).endsWith('/token'))return Response.json({code:0,data:{access_token:'access',refresh_token:'refresh',expires_in:1800}});
   posts++;return Response.json({code:0,data:0});
  }});t.after(()=>service.close());return startFetchSafeServer({server:service.server,start:()=>service.listen(0,'127.0.0.1')});
 };
 const headers={Authorization:'Bearer fixture','Content-Type':'application/json'},disabled=await start(false),enabled=await start(true);
 assert.equal((await fetch(disabled+'/erp/product-addition/add',{method:'POST',headers,body:'{}'})).status,403);assert.equal(posts,0);
 assert.equal((await(await fetch(enabled+'/erp-config/me',{headers})).json()).config.canSavePending,true);
 assert.equal((await fetch(enabled+'/erp/product-addition/add',{method:'POST',headers,body:'{}'})).status,200);assert.equal(posts,1);
 assert.equal((await fetch(enabled+'/erp/product-addition/publish',{method:'POST',headers,body:'{}'})).status,404);assert.equal(posts,1);
});
test('账号密码云端保存、无公司映射、权限隔离、正式 ERP 地址约束和真实代理请求头',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'erp-cloud-'));let service;
 t.after(async()=>{await service?.close();await fs.rm(dir,{recursive:true,force:true});});
 const file=path.join(dir,'map.json'),store=new ErpMappingStore(file,Buffer.alloc(32,7).toString('hex'));await store.load();const calls=[];
 service=createServer({erpMappings:store,env:{ERP_TEST_MODE:'true',ERP_BASE_URL:'http://legacy.fixture:88/prod-api/admin-api',ERP_HTTP_TEST_ORIGIN:'http://legacy.fixture:88'},fetchImpl:async(url,options={})=>{
  if(String(url).includes('/auth/me')){const token=options.headers.Authorization;if(token==='Bearer expired')return Response.json({},{status:401});const id=token==='Bearer admin'?'admin':token==='Bearer other'?'other':'buyer';return Response.json({user:{id,username:id,isAdmin:id==='admin'}});}
  calls.push({url:String(url),options});if(String(url).endsWith('/system/oauth2/token'))return Response.json({code:0,data:{access_token:'hidden-access',refresh_token:'hidden-refresh',expires_in:3600}});
  return Response.json({code:0,data:String(url).includes('/get-permission-info')?{user:{nickname:'买手'}}:[{value:'fixture'}]});
 }});const address=await service.listen(0,'127.0.0.1'),origin=`http://127.0.0.1:${address.port}`;
 const api=async(route,token='buyer',method='GET',body)=>{const response=await fetch(origin+route,{method,headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});return{status:response.status,body:await response.json()};};
 assert.equal((await api('/erp-config/me','expired')).status,401);
 assert.equal((await api('/erp-config/settings','buyer')).status,403);
 assert.equal((await api('/erp-config/me','buyer','PUT',{username:'my-erp',password:'private-password',erpBaseUrl:'http://evil.fixture'})).status,400);
 assert.equal((await api('/erp-config/me','buyer','PUT',{username:'my-erp',password:'private-password'})).status,200);
 const config={erpBaseUrl:'http://8.148.144.131/prod-api/admin-api',erpTenantId:'1',erpClientId:'default',erpClientSecret:'private-secret'};
 assert.equal((await api('/erp-config/settings','admin','PUT',{...config,erpBaseUrl:'http://evil.fixture/api'})).status,400);
 const settings=await api('/erp-config/settings','admin','PUT',config);assert.equal(settings.status,200);assert.equal(settings.body.serviceReady,true);assert.equal(JSON.stringify(settings.body).includes('private-secret'),false);
 const mine=(await api('/erp-config/me')).body;assert.equal(mine.ready,true);assert.equal(mine.config.baseUrl,'https://wsfile.cn/maishou/api');assert.equal(mine.account.username,'my-erp');assert.equal(JSON.stringify(mine).includes('private-password'),false);
 assert.equal((await api('/erp-config/me','other')).body.ready,false);assert.equal((await api('/erp-config/accounts/buyer','other','DELETE')).status,403);
 assert.equal((await api('/erp-config/settings','admin','PUT',{...config,erpBaseUrl:'http://legacy.fixture:88/prod-api/admin-api'})).status,400);
 const checked=await api('/erp-config/test','buyer','POST');assert.equal(checked.status,200);assert.equal(checked.body.dictionaries,1);
 assert.equal((await api('/system/dict-data/list-all-simple')).status,200);
 assert.equal((await api('/system/auth/get-permission-info')).status,200);
 assert.ok(calls.length>0);assert.ok(calls.every(item=>item.url.startsWith('http://8.148.144.131/prod-api/admin-api/')));
 const grant=calls.find(item=>item.url.endsWith('/token'));assert.equal(grant.options.headers['tenant-id'],'1');assert.equal(grant.options.redirect,'error');assert.equal(new URLSearchParams(grant.options.body).get('username'),'my-erp');
 assert.equal((await api('/erp-config/accounts/buyer/test','admin','POST')).body.ok,true);
 assert.equal((await api('/erp-config/accounts/buyer','admin','PUT',{username:'changed',password:''})).status,400);
 assert.equal((await api('/erp-config/accounts/buyer','admin','PUT',{username:'my-erp',password:'',company:'x'})).status,400);
 assert.equal((await api('/erp-config/accounts/buyer','admin','PUT',{username:'my-erp',password:''})).status,200);
 const encrypted=await fs.readFile(file,'utf8');assert.equal(encrypted.includes('private-password'),false);assert.equal(encrypted.includes('private-secret'),false);
 assert.equal((await api('/erp-config/me','buyer','DELETE')).status,200);assert.equal((await api('/erp-config/me')).body.ready,false);
});

test('验证互拓新密码后仅更新目标账号，错误、越权和过期修改不会覆盖凭据', { timeout: 10000 }, async t => {
  const temp = await fs.realpath(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(temp, 'erp-credential-update-'));
  const file = path.join(dir, 'mapping.json');
  const key = Buffer.alloc(32, 6).toString('hex');
  const store = new ErpMappingStore(file, key);
  const grants = [];
  let awaitValidation, releaseValidation;
  const started = new Promise(resolve => { awaitValidation = resolve; });
  const blocked = new Promise(resolve => { releaseValidation = resolve; });
  const service = createServer({
    erpMappings: store,
    env: { ERP_TENANT_ID: '1', ERP_CLIENT_ID: 'fixture-app', ERP_CLIENT_SECRET: 'fixture-client-secret' },
    fetchImpl: async (url, options) => {
      if (url.endsWith('/auth/me')) {
        const token = options.headers.Authorization.slice(7);
        const id = token === 'buyer-device-2' ? 'buyer' : token;
        return Response.json({ user: { id, username: id, isAdmin: id === 'admin' } });
      }
      assert.equal(url, 'http://8.148.144.131/prod-api/admin-api/system/oauth2/token');
      const form = new URLSearchParams(options.body);
      assert.equal(form.get('grant_type'), 'password');
      const password = form.get('password');
      grants.push(form.get('username'));
      if (password === 'fixture-rejected') return Response.json({ code: 1002000000, msg: password });
      if (password === 'fixture-slow') {
        awaitValidation();
        await blocked;
      }
      return Response.json({ code: 0, data: { access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 3600 } });
    }
  });
  t.after(async () => {
    releaseValidation();
    if (service.server.listening) await service.close();
    const target = await fs.realpath(dir);
    assert.equal(path.dirname(target), temp);
    assert.ok(path.basename(target).startsWith('erp-credential-update-'));
    await fs.rm(target, { recursive: true, force: true });
  });
  for (const id of ['buyer', 'other']) {
    await store.rememberUser({ id, username: id, displayName: id });
    await store.set(id, { username: `erp-${id}`, password: `fixture-old-${id}` });
  }
  const address = await service.listen(0, '127.0.0.1');
  const api = async (route, token, input) => {
    const reply = await fetch(`http://127.0.0.1:${address.port}/erp-config/${route}`, {
      method: input ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: input ? JSON.stringify(input) : undefined
    });
    return { status: reply.status, body: await reply.json() };
  };
  const original = store.get('buyer');
  const target = 'accounts/buyer/credentials';
  const input = { username: original.username, updatedAt: original.updatedAt, password: 'fixture-rejected' };
  const before = await fs.readFile(file, 'utf8');
  assert.equal((await api(target, 'other', input)).status, 403);
  assert.equal((await api('me/credentials', 'buyer', { ...input, password: '' })).status, 400);
  assert.deepEqual(grants, []);
  const rejected = await api(target, 'admin', input);
  assert.equal(rejected.status, 403);
  assert.equal(rejected.body.code, 'ERP_CREDENTIALS_REJECTED');
  assert.equal(JSON.stringify(rejected).includes(input.password), false);
  assert.equal(await fs.readFile(file, 'utf8'), before);

  const late = api(target, 'admin', { ...input, password: 'fixture-slow' });
  try {
    await started;
    const accepted = await api('me/credentials', 'buyer-device-2', { ...input, password: 'fixture-new' });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.account.username, original.username);
    assert.equal(Object.hasOwn(accepted.body.account, 'password'), false);
  } finally {
    releaseValidation();
  }
  assert.equal((await late).status, 409);
  assert.equal((await api(target, 'admin', { ...input, password: 'fixture-newer' })).status, 409);
  assert.deepEqual(grants, ['erp-buyer', 'erp-buyer', 'erp-buyer']);

  const persisted = new ErpMappingStore(file, key);
  await persisted.load();
  assert.equal(persisted.get('buyer').password, 'fixture-new');
  assert.equal(persisted.get('other').password, 'fixture-old-other');
  assert.equal((await fs.readFile(file, 'utf8')).includes('fixture-new'), false);
  const version = (await api('me', 'buyer')).body.account.updatedAt;
  assert.equal(version, persisted.get('buyer').updatedAt);
});

test('互拓连接测试始终使用输入的密码，测试令牌与已保存授权隔离', async t => {
  const erpBase = 'http://8.148.144.131/prod-api/admin-api';
  const reads = [], grants = [];
  const saved = { username: 'erp-buyer', password: 'saved-password', updatedAt:'2026-11-24T00:00:00.000Z', enabled: true };
  const selectedUsers = { buyer: saved, other: { ...saved, username: 'other-saved' } };
  const service = createServer({
    env: { ERP_TENANT_ID: '1', ERP_CLIENT_ID: 'fixture', ERP_CLIENT_SECRET: 'fixture-secret' },
    erpMappings: {
      get: id => selectedUsers[id] ? { ...selectedUsers[id] } : null,
      listUsers: () => Object.keys(selectedUsers).map(id => ({ id }))
    },
    fetchImpl: async (url, options) => {
      if (url.endsWith('/auth/me')) {
        const identity = options.headers.Authorization.slice(7);
        return Response.json({ user: { id: identity === 'admin' ? 'admin' : 'buyer', isAdmin: identity === 'admin' } });
      }
      assert.ok(url.startsWith(erpBase + '/'));
      assert.equal(options.headers['tenant-id'], '1');
      assert.equal(options.redirect, 'error');
      if (url === erpBase + '/system/oauth2/token') {
        assert.equal(options.method, 'POST');
        const form = new URLSearchParams(options.body);
        assert.ok(['erp-buyer','other-saved'].includes(form.get('username')));
        assert.equal(form.get('grant_type'), 'password');
        const password = form.get('password');
        grants.push({ username:form.get('username'),password });
        if (password === 'wrong-password') return Response.json({ code: 1002000000, msg: password });
        return Response.json({ code: 0, data: { access_token: 'token-' + password, refresh_token: 'fixture-refresh', expires_in: 3600 } });
      }
      assert.equal(options.method, 'GET');
      const authorization = options.headers.Authorization;
      reads.push({ route: url.slice(erpBase.length), authorization });
      if (authorization === 'Bearer token-limited-password') return Response.json({ code: 403, msg: 'fixture denied' });
      return Response.json({ code: 0, data: ['private-erp-data'] });
    }
  });
  t.after(() => service.close());
  const origin = await startFetchSafeServer({ server: service.server, start: () => service.listen(0, '127.0.0.1') });
  const inputPath = '/erp-config/me/credentials/test';
  const submit = async (route, body, identity = 'buyer') => {
    const response = await fetch(origin + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(identity ? { Authorization: 'Bearer ' + identity } : {}) },
      body: JSON.stringify(body)
    });
    return { status: response.status, body: await response.json() };
  };

  assert.equal((await submit(inputPath, saved, '')).status, 401);
  assert.equal((await submit(inputPath, { username: saved.username, password: '', updatedAt: saved.updatedAt })).status, 400);
  assert.deepEqual(grants, []);
  assert.equal((await submit('/erp-config/test', {})).status, 200);
  assert.deepEqual(grants, [{username:'erp-buyer',password:'saved-password'}]);
  assert.equal(reads.length, 3);

  const refused = await submit(inputPath, { username: saved.username, password: 'wrong-password', updatedAt: saved.updatedAt });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, 'ERP_CREDENTIALS_REJECTED');
  assert.equal(JSON.stringify(refused).includes('wrong-password'), false);
  assert.equal(reads.length, 3);
  const inputTest = await submit(inputPath, { username: saved.username, password: 'new-input-password', updatedAt: saved.updatedAt });
  assert.equal(inputTest.status, 200);
  assert.deepEqual(inputTest.body, { ok: true, permissions: 1, dictionaries: 1, categories: 1 });
  assert.equal(selectedUsers.buyer.username, saved.username);
  assert.equal(selectedUsers.buyer.password, saved.password);
  assert.equal(selectedUsers.buyer.updatedAt, saved.updatedAt);
  assert.equal(reads.length, 6);
  const limited = await submit(inputPath, { username: saved.username, password: 'limited-password', updatedAt: saved.updatedAt });
  assert.equal(limited.status, 502);
  assert.equal(limited.body.code, 'ERP_CREDENTIAL_TEST_READ_FAILED');
  assert.match(limited.body.error, /互拓登录成功/);

  const adminInput = { username: 'other-saved', password: ' test-password ', updatedAt: saved.updatedAt };
  const adminRoute = '/erp-config/accounts/buyer/credentials/test';
  assert.equal((await submit('/erp-config/accounts/missing/credentials/test', adminInput, 'admin')).status, 404);
  assert.equal((await submit(adminRoute, adminInput, 'buyer')).status, 403);
  const successful = await submit(adminRoute, adminInput, 'admin');
  assert.equal(successful.status, 200);
  assert.deepEqual(successful.body, { ok: true, permissions: 1, dictionaries: 1, categories: 1 });
  assert.deepEqual(reads.slice(-3), [
    { route: '/system/auth/get-permission-info', authorization: 'Bearer token- test-password ' },
    { route: '/system/dict-data/list-all-simple', authorization: 'Bearer token- test-password ' },
    { route: '/erp/category/list', authorization: 'Bearer token- test-password ' }
  ]);
  assert.equal((await submit('/erp-config/test', {})).status, 200);
  assert.deepEqual(grants, [
    {username:'erp-buyer',password:'saved-password'},
    {username:'erp-buyer',password:'wrong-password'},
    {username:'erp-buyer',password:'new-input-password'},
    {username:'erp-buyer',password:'limited-password'},
    {username:'other-saved',password:' test-password '}
  ]);
  assert.equal(reads.filter(row=>row.authorization==='Bearer token- test-password ').length,3);
  assert.ok(reads.slice(-3).every(call => call.authorization === 'Bearer token-saved-password'));
  assert.equal(saved.username,'erp-buyer');
  assert.equal(saved.password,'saved-password');
});
