'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { atomicJson } = require('./accounts');
const { batchSize, maxRules, checkId, normalizeRule, normalizeChange, normalizeItem } = require('../maishou-service/agent-memory-contract');

const endpoint = 'https://wsfile.cn/maishou/api/agent-memory/me';
const maxPending = maxRules * 3;
const key = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const order = (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);

function normalizedItems(items) {
  if (!Array.isArray(items) || items.length > maxRules) throw new Error('记忆列表无效');
  const result = items.map(normalizeItem).sort(order);
  if (new Set(result.map(item => item.id)).size !== result.length) throw new Error('记忆列表有重复编号');
  return result;
}

function localItems(state) {
  const items = new Map(state.items.map(item => [item.id, item]));
  for (const change of state.pending) {
    if (change.op === 'remove') items.delete(change.id);
    else items.set(change.id, { id: change.id, revision: change.baseRevision + 1, updatedAt: change.updatedAt, ...change.value });
  }
  return [...items.values()].sort(order);
}

function storedChange(value) {
  if (typeof value?.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt))) throw new Error('记忆修改时间无效');
  return { ...normalizeChange(value), updatedAt: value.updatedAt };
}

class BuyerMemory {
  constructor({ dataDir, storage, authToken, signal, transport = (...args) => fetch(...args) }) {
    this.file = path.join(dataDir, 'buyer-memory.json');
    this.storage = storage;
    this.authToken = authToken;
    this.signal = signal;
    this.transport = transport;
    this.state = { enabled: false, items: [], pending: [], conflicts: [] };
    this.queue = Promise.resolve();
    this.flight = null;
    this.request = null;
    this.nextSyncAt = 0;
    this.syncError = '';
    this.storageError = '';
    this.lastSyncAt = '';
    this.revision = 0;
    this.closed = false;
  }

  close() {
    this.closed = true;
    this.request?.abort();
    return this.queue;
  }

  async load() {
    try {
      const sealed = JSON.parse(await fs.readFile(this.file, 'utf8'));
      const saved = JSON.parse(this.storage.decrypt(sealed.encrypted));
      if (saved?.version !== 1 || typeof saved.enabled !== 'boolean' || !Array.isArray(saved.pending) || saved.pending.length > maxPending
        || !Array.isArray(saved.conflicts) || saved.conflicts.length > maxPending) throw new Error('记忆文件格式无效');
      const conflicts = saved.conflicts.map(change => ({
        ...storedChange(change), reason: change.reason === 'limit' ? 'limit' : 'conflict'
      }));
      this.state = { enabled: saved.enabled, items: normalizedItems(saved.items), pending: saved.pending.map(storedChange), conflicts };
    } catch (error) {
      if (error.code !== 'ENOENT') this.storageError = '本机记忆无法读取，请检查当前 Windows 用户的安全存储。';
    }
  }

  status() {
    return {
      enabled: this.state.enabled && !this.closed, revision: this.revision, syncing: !!this.flight,
      pending: new Set(this.state.pending.map(change => change.id)).size,
      conflicts: this.state.conflicts.length, lastSyncAt: this.lastSyncAt, error: this.storageError || this.syncError
    };
  }

  list() {
    const status = this.status();
    if (!status.enabled) return { ...status, items: [], drafts: [] };
    const pending = new Set(this.state.pending.map(change => change.id));
    const items = localItems(this.state).map(item => ({ ...item, pending: pending.has(item.id) }));
    const cloud = new Map(this.state.items.map(item => [item.id, item]));
    const drafts = this.state.conflicts.map(({ id, op, value, reason }) => ({ id, op, value, reason, cloud: cloud.get(id) || null }));
    return { ...status, items, drafts };
  }

  write(update) {
    const operation = this.queue.then(async () => {
      this.signal?.throwIfAborted();
      if (this.closed) throw new Error('当前填写记忆会话已结束');
      if (this.storageError) throw new Error(this.storageError);
      const state = structuredClone(this.state);
      const result = update(state);
      if (JSON.stringify(state) !== JSON.stringify(this.state)) {
        await atomicJson(this.file, { encrypted: this.storage.encrypt(JSON.stringify({ version: 1, ...state })) });
        this.state = state;
        this.revision++;
      }
      return result;
    });
    this.queue = operation.catch(() => {});
    return operation;
  }

  async setEnabled(enabled) {
    if (typeof enabled !== 'boolean') throw new Error('请选择是否启用填写记忆');
    await this.write(state => { state.enabled = enabled; });
    if (!enabled) {
      this.request?.abort();
      this.syncError = '';
    } else {
      if (this.request?.signal.aborted) await this.flight;
      void this.sync(true);
    }
    return this.status();
  }

  addChange(state, { id, op, value, revision }) {
    if (!state.enabled) throw new Error('填写记忆已关闭');
    if (state.pending.length + state.conflicts.length >= maxPending) throw new Error('请先同步记忆或处理已有冲突');
    const change = normalizeChange({ id, op, value, mutationId: randomUUID(), baseRevision: revision });
    state.pending.push({ ...change, updatedAt: new Date().toISOString() });
  }

  async save(input) {
    const value = normalizeRule(input);
    const supplied = input.id !== undefined;
    if (supplied !== (input.revision !== undefined)) throw new Error('编辑已有规则需要当前规则编号和版本');
    const id = supplied ? checkId(input.id) : randomUUID();
    const savedId = await this.write(state => {
      if (!state.enabled) throw new Error('填写记忆已关闭');
      const items = localItems(state);
      const current = items.find(item => item.id === id);
      if (supplied && (!current || input.revision !== current.revision)) throw new Error('记忆已更新，请重新打开后编辑');
      if (state.conflicts.some(change => change.id === id)) throw new Error('请先处理这条记忆的同步冲突');
      if (!supplied) {
        const identical = items.find(item => JSON.stringify(normalizeRule(item)) === JSON.stringify(value));
        if (identical) return identical.id;
        if (items.length >= maxRules) throw new Error('已达到 100 条填写规则，请先删除一条');
      }
      if (!current || JSON.stringify(normalizeRule(current)) !== JSON.stringify(value)) {
        this.addChange(state, { id, op: 'save', value, revision: current?.revision || 0 });
      }
      return id;
    });
    void this.sync(true);
    return { ...this.status(), item: this.list().items.find(item => item.id === savedId) || null };
  }

  async remove(id, revision) {
    checkId(id);
    await this.write(state => {
      if (state.conflicts.some(change => change.id === id)) throw new Error('请先处理这条记忆的同步冲突');
      const current = localItems(state).find(item => item.id === id);
      if (!current || current.revision !== revision) throw new Error('记忆已更新，请刷新后重试');
      this.addChange(state, { id, op: 'remove', revision });
    });
    void this.sync(true);
    return this.status();
  }

  async resolve(id, cloudRevision, choice) {
    checkId(id);
    if (!['cloud', 'local'].includes(choice)) throw new Error('请选择采用的版本');
    await this.write(state => {
      if (!state.enabled) throw new Error('填写记忆已关闭');
      const draft = state.conflicts.find(change => change.id === id);
      const cloud = state.items.find(item => item.id === id);
      if (!draft || (cloud?.revision || 0) !== cloudRevision) throw new Error('记忆已更新，请刷新后重新比较');
      state.conflicts = state.conflicts.filter(change => change.id !== id);
      if (choice === 'local') {
        if (draft.op === 'remove') {
          if (cloud) this.addChange(state, { id, op: 'remove', revision: cloud.revision });
        } else {
          if (!cloud && localItems(state).length >= maxRules) throw new Error('已达到 100 条填写规则，请先删除一条');
          this.addChange(state, { id: cloud ? id : randomUUID(), op: 'save', value: draft.value, revision: cloud?.revision || 0 });
        }
      }
    });
    void this.sync(true);
    return this.status();
  }

  sync(force = false) {
    if (!this.state.enabled || this.storageError || this.closed || this.signal?.aborted) return Promise.resolve(this.status());
    if (this.flight) return this.flight;
    if (!force && Date.now() < this.nextSyncAt) return Promise.resolve(this.status());
    const request = new AbortController();
    this.request = request;
    this.nextSyncAt = Date.now() + 60000;
    return this.flight = this.transfer(request.signal).catch(error => {
      if (request.signal.aborted || this.signal?.aborted) return;
      this.syncError = error.status === 401 ? '登录已失效，重新登录后同步。' : '云端暂时不可用，保留本机规则和待同步修改。';
    }).finally(() => {
      this.flight = null;
      this.request = null;
    }).then(() => this.status());
  }

  async transfer(signal) {
    const signals = [signal, AbortSignal.timeout(4500)];
    if (this.signal) signals.push(this.signal);
    const requestSignal = AbortSignal.any(signals);
    // Each rule is sent in revision order. Reusing the mutation ID covers a lost reply.
    do {
      const next = new Map();
      for (const change of this.state.pending) {
        if (!next.has(change.id)) next.set(change.id, change);
        if (next.size === batchSize) break;
      }
      const changes = [...next.values()];
      const response = await this.transport(endpoint, {
        method: changes.length ? 'POST' : 'GET', redirect: 'error', cache: 'no-store', signal: requestSignal,
        headers: { Authorization: `Bearer ${this.authToken}`, Accept: 'application/json', ...(changes.length ? { 'Content-Type': 'application/json' } : {}) },
        ...(changes.length ? { body: JSON.stringify({ changes: changes.map(normalizeChange) }) } : {})
      });
      if (!response.ok) throw Object.assign(new Error('云端记忆请求失败'), { status: response.status });
      const reply = await response.json();
      if (reply?.version !== 1 || !Array.isArray(reply.results) || reply.results.length !== changes.length) throw new Error('记忆同步响应无效');
      const items = normalizedItems(reply.items);
      const results = new Map(reply.results.map(result => [result?.mutationId, result]));
      if (changes.some(change => {
        const result = results.get(change.mutationId);
        return result?.id !== change.id || !['applied', 'conflict', 'limit'].includes(result.status);
      })) throw new Error('记忆同步响应无效');
      await this.write(state => {
        if (signal.aborted || !state.enabled) return;
        state.items = items;
        for (const change of changes) {
          const { status } = results.get(change.mutationId);
          if (status === 'applied') {
            state.pending = state.pending.filter(item => item.mutationId !== change.mutationId);
          } else {
            const last = state.pending.findLast(item => item.id === change.id);
            state.pending = state.pending.filter(item => item.id !== change.id);
            if (last) state.conflicts.push({ ...last, reason: status });
          }
        }
      });
      if (signal.aborted || this.signal?.aborted || !this.state.enabled) return;
      this.lastSyncAt = new Date().toISOString();
      this.syncError = '';
    } while (this.state.pending.length && !requestSignal.aborted);
    if (this.state.pending.length) this.nextSyncAt = Date.now() + 5000;
  }

  async lookup(query = '', offset = 0, limit = 20) {
    await (this.flight || (this.state.pending.length ? undefined : this.sync()));
    const needle = key(query);
    const { enabled, items, lastSyncAt, pending, conflicts, error } = this.list();
    const filtered = items.filter(item => {
      if (!needle) return true;
      const types = [key(item.productType), key(item.categoryName)].filter(Boolean);
      return types.some(type => type.includes(needle) || needle.includes(type))
        || [item.style, ...item.ageState].some(value => key(value).includes(needle));
    });
    return { enabled, lastSyncAt, pending, conflicts, error, total: filtered.length,
      items: filtered.slice(offset, offset + limit), nextOffset: offset + limit < filtered.length ? offset + limit : null };
  }
}

function preferredMappingFields(rules, { categoryName, productTitles, dictionaries, manualFields = {} }) {
  const category = key(categoryName);
  const titles = productTitles.map(key);
  const matches = rules.flatMap(rule => {
    const categoryRule = key(rule.categoryName);
    const productRule = key(rule.productType);
    if ((categoryRule && categoryRule !== category) || (productRule && !titles.some(title => title.includes(productRule)))) return [];
    return [{ rule, priority: Number(!!categoryRule) + Number(!!productRule) * 2, length: productRule.length }];
  }).sort((a, b) => b.priority - a.priority || b.length - a.length);

  const fields = {};
  for (const [field, dictionary] of [['style', 'product_style'], ['ageState', 'ages']]) {
    if (Object.hasOwn(manualFields, field)) continue;
    const eligible = matches.filter(({ rule }) => rule[field].length > 0);
    if (!eligible.length) continue;
    const [first] = eligible;
    const options = dictionaries.filter(row => row.dictType === dictionary);
    const canonical = value => {
      const wanted = key(value);
      const exact = options.filter(row => key(row.label) === wanted || key(row.value) === wanted);
      const matching = exact.length || field === 'style' ? exact : options.filter(row =>
        key(row.label).replace(/人$/, '') === wanted.replace(/人$/, ''));
      const labels = [...new Set(matching.map(row => String(row.label || '').trim()).filter(Boolean))];
      return labels.length === 1 ? labels[0] : '';
    };
    const values = eligible.filter(row => row.priority === first.priority && row.length === first.length).map(({ rule }) => {
      if (field === 'style') return canonical(rule.style);
      const ages = rule.ageState.map(canonical);
      return ages.every(Boolean) ? [...new Set(ages)].sort() : null;
    });
    if (values[0] && new Set(values.map(value => JSON.stringify(value))).size === 1) fields[field] = values[0];
  }
  return fields;
}

module.exports = { BuyerMemory, preferredMappingFields };
