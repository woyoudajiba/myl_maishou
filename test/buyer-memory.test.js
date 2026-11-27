'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createServer } = require('../maishou-service/server');
const { BuyerMemory, preferredMappingFields } = require('../desktop/buyer-memory');
const { createBuyerAgent } = require('../desktop/buyer-agent');

const workwear = { productType: '工装裤', categoryName: '休闲裤', style: '青春活力', ageState: ['青年人'] };
const formalwear = { productType: '商务西裤', categoryName: '西裤', style: '商务', ageState: ['中年'] };
const storage = {
  encrypt: value => Buffer.from(value, 'utf8').toString('base64'),
  decrypt: value => Buffer.from(value, 'base64').toString('utf8')
};

async function fixture(t) {
  const root = await fs.realpath(os.tmpdir());
  const dir = await fs.mkdtemp(path.join(root, 'buyer-memory-'));
  const clients = [];
  const file = path.join(dir, 'agent-memory.sqlite');
  let service, origin;
  t.after(async () => {
    await Promise.all(clients.map(client => client.close()));
    await service?.close();
    const target = await fs.realpath(dir);
    assert.equal(path.dirname(target), root);
    assert.ok(path.basename(target).startsWith('buyer-memory-'));
    await fs.rm(target, { recursive: true, force: true });
  });

  async function start(key = Buffer.alloc(32, 7).toString('hex')) {
    await service?.close();
    service = createServer({
      env: { AGENT_MEMORY_KEY: key, AGENT_MEMORY_FILE: file, TDL_AUTH_URL: 'https://tdl.test/me' },
      fetchImpl: async (url, options) => {
        assert.equal(url, 'https://tdl.test/me');
        const session = options.headers.Authorization;
        if (session === 'Bearer desktop-a' || session === 'Bearer desktop-b') return Response.json({ user: { id: 'same-tdl-user' } });
        if (session === 'Bearer admin') return Response.json({ user: { id: 'another-tdl-user', isAdmin: true } });
        return Response.json({}, { status: 401 });
      }
    });
    const address = await service.listen(0, '127.0.0.1');
    origin = 'http://127.0.0.1:' + address.port;
  }

  const request = options => fetch(origin + '/agent-memory/me', options);
  async function device(name, authToken, transport) {
    const client = new BuyerMemory({
      dataDir: path.join(dir, name), storage, authToken,
      transport: (url, options) => {
        assert.equal(url, 'https://wsfile.cn/maishou/api/agent-memory/me');
        return transport ? transport(options, request) : request(options);
      }
    });
    clients.push(client);
    await client.load();
    return client;
  }
  await start();
  return { device, request, start, file };
}

test('Agent 写入需确认，关闭时不联网，同一 TDL 账号从另一台电脑读回规则', async t => {
  const { device, request, start, file } = await fixture(t);
  let requests = 0, dropReply = false;
  const first = await device('first', 'desktop-a', async (options, send) => {
    requests++;
    const response = await send(options);
    if (dropReply && options.method === 'POST') {
      await response.arrayBuffer();
      throw new Error('连接在服务端提交后中断');
    }
    return response;
  });
  const id = randomUUID();
  const completed = {
    id, automation: { step: 'completed', state: 'completed', result: { productId: '123', productNo: 'CS-KZ-1', productState: 0 },
      mapped: { mapping: { productTypeName: '休闲裤', style: '青春活力', ageState: ['青年'] } } }
  };
  const call = createBuyerAgent({
    memory: first, workflow: { task: () => completed, state: {} }, providers: { supplierRestriction: () => null },
    engine: { busy: new Set() }
  });
  async function tool(name, input) { return (await call(name, input)).data; }
  assert.equal((await tool('buyer_list_memory', {})).enabled, false);
  assert.equal((await tool('buyer_save_memory', { ...workwear, confirmed: true })).saved, false);
  assert.equal((await first.sync(true)).enabled, false);
  assert.equal(requests, 0);

  await first.setEnabled(true);
  await first.sync(true);
  await assert.rejects(tool('buyer_save_memory', workwear), /工具参数无效/);
  assert.deepEqual((await tool('buyer_get_task', { taskId: id })).filledFields,
    { categoryName: '休闲裤', style: '青春活力', ageState: ['青年'] });
  assert.equal(first.list().items.length, 0);

  dropReply = true;
  const saved = await tool('buyer_save_memory', { ...workwear, confirmed: true });
  assert.equal(saved.saved, true);
  assert.equal((await first.sync(true)).pending, 1);
  dropReply = false;
  assert.equal((await first.sync(true)).pending, 0);
  assert.equal(first.list().items[0].revision, 1);
  assert.equal((await tool('buyer_save_memory', { ...workwear, confirmed: true })).item.id, saved.item.id);

  await start();
  const second = await device('second', 'desktop-b');
  assert.equal(second.status().enabled, false);
  await second.setEnabled(true);
  await second.sync(true);
  const found = await second.lookup('春季宽松工装裤');
  assert.equal(found.items.length, 1);
  assert.equal(found.items[0].id, saved.item.id);
  assert.equal(found.items[0].style, workwear.style);
  assert.deepEqual(found.items[0].ageState, workwear.ageState);
  assert.equal((await fs.readFile(file)).includes(Buffer.from(workwear.style)), false);

  const admin = await device('other', 'admin');
  await admin.setEnabled(true);
  await admin.sync(true);
  assert.deepEqual(admin.list().items, []);
  assert.equal((await request()).status, 401);
  await first.setEnabled(false);
  const count = requests;
  assert.deepEqual((await tool('buyer_list_memory', {})).items, []);
  assert.equal(requests, count);

  await start(Buffer.alloc(32, 9).toString('hex'));
  assert.equal((await request({ headers: { Authorization: 'Bearer desktop-a' } })).status, 500);
});

test('离线修改重启后可恢复，并发修改提示冲突，旧设备无法复活已删规则', async t => {
  const { device, request } = await fixture(t);
  const first = await device('first', 'desktop-a');
  let offline = false;
  const transport = (options, send) => {
    if (offline) throw new Error('离线');
    return send(options);
  };
  let second = await device('second', 'desktop-b', transport);
  await first.setEnabled(true);
  await first.sync(true);
  const initial = (await first.save(workwear)).item;
  await first.sync(true);
  await second.setEnabled(true);
  await second.sync(true);

  offline = true;
  const previous = (await second.save({ ...workwear, id: initial.id, revision: initial.revision, style: '运动' })).item;
  await second.save({ ...workwear, id: initial.id, revision: previous.revision, style: '潮流' });
  await second.sync(true);
  await second.close();
  second = await device('second', 'desktop-b', transport);
  assert.equal(second.status().pending, 1);
  assert.equal(second.list().items[0].style, '潮流');

  await first.save({ ...workwear, id: initial.id, revision: initial.revision, style: '休闲' });
  await first.sync(true);
  offline = false;
  await second.sync(true);
  const { drafts, items } = second.list();
  assert.equal(items[0].style, '休闲');
  assert.equal(drafts[0].value.style, '潮流');
  await second.resolve(initial.id, drafts[0].cloud.revision, 'local');
  await second.sync(true);
  await first.sync(true);
  assert.equal(first.list().items[0].style, '潮流');
  assert.equal(second.status().conflicts, 0);

  offline = true;
  const current = second.list().items[0];
  await second.save({ ...formalwear, id: current.id, revision: current.revision });
  await second.sync(true);
  await first.remove(current.id, current.revision);
  await first.sync(true);
  offline = false;
  await second.sync(true);
  assert.deepEqual(second.list().items, []);
  assert.equal(second.list().drafts[0].cloud, null);
  await second.resolve(current.id, 0, 'cloud');
  await second.sync(true);
  assert.equal(second.status().conflicts, 0);
  assert.deepEqual((await second.lookup()).items, []);

  const invalid = { id: randomUUID(), mutationId: randomUUID(), op: 'save', baseRevision: 0,
    value: { ...formalwear, style: 'password=fixture-only' } };
  const rejected = await request({ method: 'POST', headers: { Authorization: 'Bearer desktop-a', 'Content-Type': 'application/json' },
    body: JSON.stringify({ changes: [invalid] }) });
  assert.equal(rejected.status, 400);
});

test('填写规则按款型和类目匹配，只用有效字典值且当前人工选项优先', () => {
  const dictionaries = [
    ['product_style', '商务', 'business'], ['product_style', '青春活力', 'youthful'], ['ages', '青年', 'young'], ['ages', '中年', 'middle']
  ].map(([dictType, label, value]) => ({ dictType, label, value }));
  const catalog = { categoryName: '休闲裤', productTitles: ['灰色宽松工装裤'], dictionaries };
  const general = { productType: '', categoryName: '休闲裤', style: '商务', ageState: ['中年'] };
  assert.deepEqual(preferredMappingFields([general, workwear, formalwear], catalog), { style: '青春活力', ageState: ['青年'] });
  assert.deepEqual(preferredMappingFields([workwear], { ...catalog, manualFields: { style: '商务' } }), { ageState: ['青年'] });
  assert.deepEqual(preferredMappingFields([workwear], { ...catalog, productTitles: ['运动短裤'] }), {});
  assert.deepEqual(preferredMappingFields([workwear], { ...catalog, categoryName: '西裤' }), {});
  assert.deepEqual(preferredMappingFields([workwear, { ...workwear, style: '商务' }], catalog), { ageState: ['青年'] });
  assert.deepEqual(preferredMappingFields([workwear], { ...catalog, dictionaries: dictionaries.slice(2) }), { ageState: ['青年'] });
});
