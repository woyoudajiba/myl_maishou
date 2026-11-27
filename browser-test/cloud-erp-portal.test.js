'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const { createServer, ErpMappingStore } = require('../maishou-service/server');

test('测试输入的互拓账号密码通过后单独保存', { timeout: 35000 }, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cloud-erp-portal-'));
  const store = new ErpMappingStore(path.join(directory, 'mappings.json'), Buffer.alloc(32, 6).toString('hex'));
  await store.load();
  await store.rememberUser({ id: 'other', username: 'other', displayName: '另一位买手' });
  await store.set('other', { username: 'other-erp', password: 'fixture-other' });

  const validCredentials = new Set([
    'personal-erp\0fixture-buyer-password',
    'personal-erp-new\0fixture-buyer-new-password',
    'admin-input-erp\0fixture-admin-input-password',
    'personal-erp-final\0fixture-admin-final-password'
  ]);
  const service = createServer({
    erpMappings: store,
    env: { ERP_TENANT_ID: '1', ERP_CLIENT_ID: 'fixture-client', ERP_CLIENT_SECRET: 'fixture-secret' },
    fetchImpl: async (url, options = {}) => {
      if (String(url).includes('/auth/me')) {
        const isAdmin = options.headers.Authorization === 'Bearer admin';
        return Response.json({ user: { id: isAdmin ? 'admin' : 'buyer', username: isAdmin ? 'admin' : 'buyer',
          displayName: isAdmin ? '管理员' : '买手', isAdmin } });
      }
      if (String(url).endsWith('/token')) {
        const form = new URLSearchParams(options.body);
        return validCredentials.has(form.get('username') + '\0' + form.get('password'))
          ? Response.json({ code: 0, data: { access_token: 'valid-access', refresh_token: 'valid-refresh', expires_in: 3600 } })
          : Response.json({ code: 1002000000, msg: '登录失败，账号密码不正确' });
      }
      return Response.json({ code: 0, data: String(url).endsWith('/get-permission-info')
        ? { user: { nickname: '采购' } } : [{ label: 'fixture' }] });
    }
  });
  await service.listen(0, '127.0.0.1');
  const staticRoot = path.resolve(__dirname, '../maishou-service/site');
  const website = http.createServer(async (request, response) => {
    if (request.url.startsWith('/maishou/api/')) {
      request.url = request.url.slice('/maishou/api'.length);
      service.server.emit('request', request, response);
      return;
    }
    const requested = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const filename = path.join(staticRoot, requested + (requested.endsWith('/') ? 'index.html' : ''));
    if (!filename.startsWith(staticRoot + path.sep)) {
      response.writeHead(404);
      response.end();
      return;
    }
    try {
      const bytes = await fs.readFile(filename);
      response.writeHead(200, { 'Content-Type': filename.endsWith('.js') ? 'text/javascript'
        : filename.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8' });
      response.end(bytes);
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise(resolve => website.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + website.address().port;
  const browser = await chromium.launch({ headless: true, channel: 'chromium' });
  t.after(async () => {
    await browser.close();
    await new Promise(resolve => website.close(resolve));
    await service.close();
    await fs.rm(directory, { recursive: true, force: true });
  });

  const page = await browser.newPage();
  const errors = [];
  const credentialTests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', async response => {
    const path = new URL(response.url()).pathname;
    if (path.endsWith('/credentials/test')) credentialTests.push({ path, status: response.status() });
  });
  await page.goto(origin + '/maishou/admin/');
  await page.evaluate(() => sessionStorage.setItem('maishou-tdl-token', 'buyer'));
  await page.reload();
  await page.locator('#dashboard').waitFor({ state: 'visible' });

  const ownUsername = page.locator('#own-erp-username');
  const ownPassword = page.locator('#own-erp-password');
  const ownTest = page.getByRole('button', { name: '测试输入账号', exact: true });
  const ownSave = page.getByRole('button', { name: '保存账号', exact: true });
  const ownUpdate = page.getByRole('button', { name: '修改账号和密码', exact: true });
  const ownMessage = page.locator('#own-erp-message');
  assert.equal(await ownTest.isDisabled(), true);
  await ownUsername.fill('personal-erp');
  await ownPassword.fill('wrong-password');
  await ownTest.click();
  await ownMessage.getByText('互拓拒绝了输入的账号或密码，请检查后重试。').waitFor();
  assert.equal(store.get('buyer'), null);

  await ownPassword.fill('fixture-buyer-password');
  await ownTest.click();
  await ownMessage.getByText(/测试通过/).waitFor();
  assert.equal(store.get('buyer'), null);
  assert.equal(await ownPassword.inputValue(), 'fixture-buyer-password');
  await ownSave.click();
  await ownMessage.filter({ hasText: '加密保存' }).waitFor();
  assert.equal(store.get('buyer').username, 'personal-erp');

  await ownUsername.fill('personal-erp-new');
  await ownPassword.fill('fixture-buyer-new-password');
  await ownTest.click();
  await ownMessage.getByText(/测试通过/).waitFor();
  assert.equal(store.get('buyer').username, 'personal-erp');
  assert.equal(store.get('buyer').password, 'fixture-buyer-password');
  await ownUpdate.click();
  await ownMessage.filter({ hasText: '互拓账号和密码已验证并更新' }).waitFor();
  assert.equal(store.get('buyer').username, 'personal-erp-new');
  assert.equal(store.get('buyer').password, 'fixture-buyer-new-password');
  await page.locator('#own-erp-test').click();
  await ownMessage.filter({ hasText: '连接成功' }).waitFor();

  await page.goto(origin + '/maishou/admin/erp-users/');
  await page.locator('#login-warning').waitFor({ state: 'visible' });
  await page.evaluate(() => sessionStorage.setItem('maishou-tdl-token', 'admin'));
  await page.reload();
  await page.locator('#mapping-view').waitFor({ state: 'visible' });
  await page.locator('#tdl-user').selectOption('buyer');
  await page.locator('#test-mapping').click();
  await page.waitForFunction(() => document.querySelector('#mapping-message').textContent.includes('连接成功'));
  const mappingTest = page.getByRole('button', { name: '测试输入账号', exact: true });
  await page.locator('#erp-username').fill('admin-input-erp');
  await page.locator('#erp-password').fill('fixture-admin-input-password');
  await mappingTest.click();
  await page.waitForFunction(() => {
    const value=document.querySelector('#mapping-message').textContent;
    return value && !value.includes('正在测试');
  },undefined,{timeout:10000});
  assert.match(await page.locator('#mapping-message').textContent(), /测试通过/, JSON.stringify(credentialTests));
  assert.equal(store.get('buyer').username, 'personal-erp-new');
  assert.equal(store.get('buyer').password, 'fixture-buyer-new-password');

  const update = page.locator('tr[data-user="buyer"]').getByRole('button', { name: '修改账号和密码', exact: true });
  const dialog = page.getByRole('dialog', { name: '修改互拓账号和密码' });
  await update.click();
  const username = dialog.getByLabel('互拓账号（可修改）');
  const password = dialog.getByLabel('新互拓密码');
  const testDialog = dialog.getByRole('button', { name: '测试连接', exact: true });
  await username.fill('personal-erp-final');
  await password.fill('fixture-admin-final-password');
  await testDialog.click();
  await dialog.getByRole('status').filter({ hasText: '测试通过' }).waitFor();
  assert.equal(store.get('buyer').username, 'personal-erp-new');
  assert.equal(store.get('buyer').password, 'fixture-buyer-new-password');
  await dialog.getByRole('button', { name: '验证并保存' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.locator('#credential-update-result')
    .filter({ hasText: '买手 的互拓账号和密码已验证并更新' }).waitFor();
  assert.equal(store.get('buyer').username, 'personal-erp-final');
  assert.equal(store.get('buyer').password, 'fixture-admin-final-password');
  assert.equal(store.get('other').password, 'fixture-other');
  assert.deepEqual(errors, []);
});
