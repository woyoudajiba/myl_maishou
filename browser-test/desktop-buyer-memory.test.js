'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright');
const electron = require('../desktop/node_modules/electron');
const { createServer } = require('../maishou-service/server');

const mainFile = path.resolve(__dirname, '../desktop/main.js');

test('填写记忆默认关闭，同账号可同步规则，关闭后本机不再调用记忆接口', { timeout: 60000 }, async t => {
  const temp = await fs.realpath(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(temp, 'pc-memory-ui-'));
  const user = { id: 'shared-memory-test', username: 'buyer', displayName: '买手' };
  const tokens = ['device-first', 'device-second'];
  const service = createServer({
    env: { AGENT_MEMORY_KEY: Buffer.alloc(32, 7).toString('hex'), AGENT_MEMORY_FILE: path.join(dir, 'memory.sqlite'), TDL_AUTH_URL: 'https://tdl.test/me' },
    fetchImpl: async (_url, { headers }) => tokens.some(token => headers.Authorization === `Bearer ${token}`)
      ? Response.json({ user }) : Response.json({}, { status: 401 })
  });
  let app;
  t.after(async () => {
    await app?.close();
    await service.close();
    const target = await fs.realpath(dir);
    assert.equal(path.dirname(target), temp);
    assert.ok(path.basename(target).startsWith('pc-memory-ui-'));
    await fs.rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const address = await service.listen(0, '127.0.0.1');
  const memoryUrl = `http://127.0.0.1:${address.port}/agent-memory/me`;
  const errors = [];

  async function openDevice(index, login = true) {
    const profile = path.join(dir, `profile-${index}`);
    await fs.mkdir(profile, { recursive: true });
    const bootstrap = path.join(dir, `device-${index}.cjs`);
    await fs.writeFile(bootstrap, `
      const { app } = require('electron');
      app.setPath('userData', ${JSON.stringify(profile)});
      const user = ${JSON.stringify(user)};
      const token = ${JSON.stringify(tokens[index])};
      const realFetch = globalThis.fetch;
      globalThis.memoryFixture = { requests: [], offline: false };
      globalThis.fetch = async (url, options) => {
        const target = String(url);
        if (target.startsWith('https://wsfile.cn/myladmin/api/auth/')) {
          const session = { token, user, expiresAt: new Date(Date.now() + 3600000).toISOString() };
          return Response.json(target.endsWith('/login') ? session : { user });
        }
        if (target.endsWith('/erp-config/me')) return Response.json({ ready: false, config: null });
        if (target.includes('/online-table/')) return Response.json({ tables: [] });
        if (target === 'https://wsfile.cn/maishou/api/agent-memory/me') {
          memoryFixture.requests.push(options.method);
          if (memoryFixture.offline) throw new Error('测试断网');
          return realFetch(${JSON.stringify(memoryUrl)}, options);
        }
        throw new Error('测试仅允许访问本机网关');
      };
      require(${JSON.stringify(mainFile)});
    `);
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.PC_QA_LOCAL_ERP;
    app = await _electron.launch({ executablePath: electron, args: [bootstrap], env });
    const page = await app.firstWindow();
    page.on('pageerror', error => errors.push(error.message));
    if (login) {
      await page.locator('#username').fill(user.username);
      await page.locator('#password').fill('fixture-password');
      await page.locator('#loginButton').click();
    }
    await page.locator('#appShell').waitFor({ state: 'visible' });
    await page.locator('#navSettings').click();
    return page;
  }

  async function assertDisabled(page) {
    assert.equal(await page.locator('#buyerMemoryEnabled').isChecked(), false);
    assert.equal(await page.locator('#buyerMemoryState').textContent(), '已关闭');
    assert.equal(await page.locator('#buyerMemoryBody').isVisible(), false);
    assert.deepEqual(await app.evaluate(() => memoryFixture.requests), []);
  }

  async function waitForSync(page) {
    await page.waitForFunction(() => {
      const state = document.getElementById('buyerMemoryState').textContent;
      return state.includes('最近同步') && !/正在同步|待同步|云端暂时不可用/.test(state);
    });
  }

  const first = await openDevice(0);
  await assertDisabled(first);
  await first.locator('#viewBuyerMcpGuide').click();
  const guide = first.locator('#buyerMcpGuideDialog');
  await guide.getByRole('heading', { name: '可选的填写记忆' }).waitFor();
  assert.match(await guide.textContent(), /填写记忆默认关闭.*设置 → Agent 填写记忆.*保持关闭/);
  await first.locator('#closeBuyerMcpGuide').click();

  await first.locator('#buyerMemoryEnabled').check();
  await waitForSync(first);
  await app.evaluate(() => { memoryFixture.offline = true; });
  await first.locator('#addBuyerMemory').click();
  const editor = first.locator('#buyerMemoryEditor');
  await editor.getByLabel('款型关键词').fill('工装裤');
  await editor.getByLabel('互拓类目').fill('休闲裤');
  await editor.getByLabel('风格').fill('休闲');
  await editor.getByLabel('推荐年龄').fill('青年');
  await editor.getByRole('button', { name: '保存规则' }).click();
  await editor.waitFor({ state: 'hidden' });
  const original = first.locator('#buyerMemoryRules .buyer-memory-rule').filter({ hasText: '工装裤' });
  await original.getByText('待同步', { exact: true }).waitFor();
  await app.evaluate(() => { memoryFixture.offline = false; });
  await first.locator('#syncBuyerMemory').click();
  await waitForSync(first);
  await original.getByRole('button', { name: '编辑' }).click();
  await editor.getByLabel('风格').fill('青春活力');
  await editor.getByRole('button', { name: '保存规则' }).click();
  await editor.waitFor({ state: 'hidden' });
  await original.getByText('风格 青春活力 · 推荐年龄 青年', { exact: true }).waitFor();
  await waitForSync(first);
  await app.close();

  const second = await openDevice(1);
  await assertDisabled(second);
  await second.locator('#buyerMemoryEnabled').check();
  const synced = second.locator('#buyerMemoryRules .buyer-memory-rule').filter({ hasText: '工装裤' });
  await synced.getByText('风格 青春活力 · 推荐年龄 青年', { exact: true }).waitFor();
  await waitForSync(second);
  await synced.getByRole('button', { name: '删除' }).click();
  await second.locator('#confirmBuyerMemoryDelete').click();
  await second.getByText('暂无填写规则', { exact: true }).waitFor();
  await waitForSync(second);
  await second.locator('#buyerMemoryEnabled').uncheck();
  await second.locator('#buyerMemoryState').getByText('已关闭', { exact: true }).waitFor();
  await app.close();

  const reopened = await openDevice(1, false);
  await assertDisabled(reopened);
  await reopened.locator('#buyerMemoryEnabled').check();
  await waitForSync(reopened);
  await reopened.getByText('暂无填写规则', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
});
