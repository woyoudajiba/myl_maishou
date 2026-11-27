'use strict';

const batchSize = 40;
const maxRules = 100;
const maxLabel = 80;
const maxAges = 8;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const credentials = /\bBearer\s+[\w./=+-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{12,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+|(?:密码|令牌|密钥|authorization|cookies?|password|(?:api|access|refresh|client)[ _-]?(?:key|token|secret))\s*[:=：]\s*\S/iu;

function invalid(message = '记忆数据格式无效') {
  return Object.assign(new Error(message), { status: 400 });
}

function checkId(id) {
  if (typeof id !== 'string' || !uuid.test(id)) throw invalid('记忆编号无效');
  return id;
}

function cleanLabel(value) {
  if (typeof value !== 'string') throw invalid();
  const clean = value.trim();
  if (clean.length > maxLabel || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(clean)) {
    throw invalid('记忆包含无效字符或超过长度限制');
  }
  if (credentials.test(clean)) throw invalid('请先移除密码、令牌或密钥');
  if (/\b(?:https?:\/\/|file:\/\/|data:)/iu.test(clean)) throw invalid('填写规则应使用款型或字典名称');
  return clean;
}

function normalizeRule(value) {
  if (!value || typeof value !== 'object') throw invalid();
  const productType = cleanLabel(value.productType ?? '');
  const categoryName = cleanLabel(value.categoryName ?? '');
  const style = cleanLabel(value.style ?? '');
  const values = value.ageState ?? [];
  if (!Array.isArray(values) || values.length > maxAges) throw invalid('推荐年龄选项过多或格式无效');
  const ageState = [...new Set(values.map(cleanLabel).filter(Boolean))];
  if (!productType && !categoryName) throw invalid('请填写款型关键词或互拓类目');
  if (!style && !ageState.length) throw invalid('请填写风格或推荐年龄');
  return { productType, categoryName, style, ageState };
}

function normalizeChange(input) {
  const { id, mutationId, baseRevision, op, value } = input || {};
  checkId(id);
  checkId(mutationId);
  if (!Number.isSafeInteger(baseRevision) || baseRevision < 0 || !['save', 'remove'].includes(op) || (op === 'remove' && !baseRevision)) throw invalid();
  return { id, mutationId, baseRevision, op, ...(op === 'save' ? { value: normalizeRule(value) } : {}) };
}

function normalizeItem(item) {
  const { id, revision, updatedAt } = item || {};
  checkId(id);
  if (!Number.isSafeInteger(revision) || revision < 1 || typeof updatedAt !== 'string' || !Number.isFinite(Date.parse(updatedAt))) throw invalid();
  return { id, revision, updatedAt, ...normalizeRule(item) };
}

module.exports = { batchSize, maxRules, maxLabel, maxAges, invalid, checkId, normalizeRule, normalizeChange, normalizeItem };
