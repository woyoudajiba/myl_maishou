'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { normalizeChange, batchSize, maxRules, invalid } = require('./agent-memory-contract');

class AgentMemoryStore {
  constructor(file, key, now = Date.now) {
    this.file = file;
    const derived = Buffer.from(crypto.hkdfSync('sha256', key, 'maishou', 'agent-memory-v1', 64));
    this.key = derived.subarray(0, 32);
    this.ownerKey = derived.subarray(32);
    this.now = now;
    this.db = null;
  }

  open() {
    if (this.db) return this.db;
    const { DatabaseSync } = require('node:sqlite');
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    fs.closeSync(fs.openSync(this.file, 'a', 0o600));
    const db = new DatabaseSync(this.file);
    try {
      db.exec(`
        PRAGMA busy_timeout = 3000;
        PRAGMA journal_mode = WAL;
        PRAGMA secure_delete = ON;
        CREATE TABLE IF NOT EXISTS agent_memory_key (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          fingerprint TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS agent_memories (
          owner TEXT NOT NULL,
          id TEXT NOT NULL,
          revision INTEGER NOT NULL,
          mutation_id TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          payload BLOB,
          PRIMARY KEY (owner, id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS agent_memories_live
          ON agent_memories (owner, updated_at DESC, id)
          WHERE payload IS NOT NULL;
      `);
      const fingerprint = crypto.createHash('sha256').update(this.key).digest('hex');
      db.prepare('INSERT OR IGNORE INTO agent_memory_key VALUES (1, ?)').run(fingerprint);
      if (db.prepare('SELECT fingerprint FROM agent_memory_key WHERE singleton = 1').get().fingerprint !== fingerprint) {
        throw new Error('填写记忆密钥与现有数据不匹配');
      }
    } catch (error) {
      db.close();
      throw error;
    }
    this.db = db;
    return db;
  }

  close() {
    this.db?.close();
    this.db = null;
  }

  seal(owner, id, revision, value) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(JSON.stringify([owner, id, revision])));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
  }

  item(owner, row) {
    const { id, revision, updated_at: updatedAt } = row;
    const payload = Buffer.from(row.payload);
    const cipher = crypto.createDecipheriv('aes-256-gcm', this.key, payload.subarray(0, 12));
    cipher.setAAD(Buffer.from(JSON.stringify([owner, id, revision])));
    cipher.setAuthTag(payload.subarray(12, 28));
    const value = JSON.parse(Buffer.concat([cipher.update(payload.subarray(28)), cipher.final()]).toString('utf8'));
    return { id, revision, updatedAt, ...value };
  }

  sync(userId, changes = []) {
    if (!Array.isArray(changes) || changes.length > batchSize) throw invalid('记忆同步批次无效');
    const requests = changes.map(normalizeChange);
    if (new Set(requests.map(change => change.id)).size !== requests.length) throw invalid('同一条记忆只能同步一次');
    const owner = crypto.createHmac('sha256', this.ownerKey).update(String(userId)).digest('hex');
    const db = this.open();
    const list = db.prepare('SELECT * FROM agent_memories WHERE owner = ? AND payload IS NOT NULL ORDER BY updated_at DESC, id');
    if (!requests.length) return { items: list.all(owner).map(row => this.item(owner, row)), results: [] };
    const find = db.prepare('SELECT * FROM agent_memories WHERE owner = ? AND id = ?');
    const save = db.prepare(`
      INSERT INTO agent_memories (owner, id, revision, mutation_id, updated_at, payload)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(owner,id) DO UPDATE SET revision=excluded.revision, mutation_id=excluded.mutation_id,
        updated_at=excluded.updated_at, payload=excluded.payload
    `);
    const count = db.prepare('SELECT count(*) AS total FROM agent_memories WHERE owner = ? AND payload IS NOT NULL');
    db.exec('BEGIN IMMEDIATE');
    try {
      const results = requests.map(change => {
        const { id, mutationId, baseRevision, op, value } = change;
        const current = find.get(owner, id);
        const reply = status => ({ id, mutationId, status });
        if (current?.mutation_id === mutationId) return reply('applied');
        // A tombstone fences saves from a device that has not seen the deletion.
        if (op === 'remove' && current && !current.payload) return reply('applied');
        if ((current?.revision || 0) !== baseRevision || (current && !current.payload)) return reply('conflict');
        if (op === 'save' && !current && count.get(owner).total >= maxRules) return reply('limit');

        const revision = (current?.revision || 0) + 1;
        const updatedAt = new Date(this.now()).toISOString();
        const content = op === 'save' ? this.seal(owner, id, revision, value) : null;
        save.run(owner, id, revision, mutationId, updatedAt, content);
        return reply('applied');
      });
      const items = list.all(owner).map(row => this.item(owner, row));
      db.exec('COMMIT');
      return { items, results };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

module.exports = { AgentMemoryStore };
