'use strict';

window.BuyerMemoryUI = (() => {
  const get = id => document.getElementById(id);
  const toggle = get('buyerMemoryEnabled');
  const editor = get('buyerMemoryEditor');
  const form = get('buyerMemoryForm');
  const deleteDialog = get('buyerMemoryDelete');
  const rules = get('buyerMemoryRules');
  const conflicts = get('buyerMemoryConflicts');
  const message = get('buyerMemoryMessage');
  const editorError = get('buyerMemoryEditorError');
  const deleteError = get('buyerMemoryDeleteError');
  let account, status, data, editing, removing, visible = false, reading, performing;

  const errorText = error => String(error?.message || error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  const scopeLabel = rule => [rule.productType, rule.categoryName].filter(Boolean).join(' · ');
  const fieldsLabel = rule => [
    rule.style ? '风格 ' + rule.style : '',
    rule.ageState.length ? '推荐年龄 ' + rule.ageState.join('、') : ''
  ].filter(Boolean).join(' · ');

  function element(name, content, className) {
    const node = document.createElement(name);
    if (content) node.textContent = content;
    if (className) node.className = className;
    return node;
  }

  function button(label, action, id, muted = true) {
    const node = element('button', label, muted ? 'secondary' : '');
    node.type = 'button';
    node.dataset.memoryAction = action;
    node.dataset.memoryId = id;
    return node;
  }

  function renderItems() {
    const list = data?.items || [];
    const drafts = data?.drafts || [];
    rules.replaceChildren(...list.map(rule => {
      const row = element('div', '', 'buyer-memory-rule');
      const info = element('div');
      info.append(element('strong', scopeLabel(rule)), element('p', fieldsLabel(rule), 'muted'));
      if (rule.pending) info.append(element('small', '待同步', 'muted'));
      const actions = element('div', '', 'buyer-memory-actions');
      actions.append(button('编辑', 'edit', rule.id), button('删除', 'remove', rule.id));
      row.append(info, actions);
      return row;
    }));
    if (data && !list.length) rules.append(element('p', '暂无填写规则', 'muted'));
    conflicts.replaceChildren(...drafts.map(draft => {
      const row = element('div', '', 'buyer-memory-rule');
      const info = element('div');
      info.append(element('strong', draft.reason === 'limit' ? '云端规则已满' : '这条规则有同步冲突'));
      info.append(element('p', draft.cloud ? '云端 · ' + scopeLabel(draft.cloud) + ' · ' + fieldsLabel(draft.cloud) : '云端 · 无此规则'));
      info.append(element('p', draft.value ? '本机修改 · ' + scopeLabel(draft.value) + ' · ' + fieldsLabel(draft.value) : '本机修改 · 删除规则'));
      const actions = element('div', '', 'buyer-memory-actions');
      actions.append(button('采用本机修改', 'local', draft.id, false),
        button(draft.cloud ? '保留云端版本' : '丢弃本机修改', 'cloud', draft.id));
      row.append(info, actions);
      return row;
    }));
    conflicts.hidden = !drafts.length;
  }

  function renderStatus() {
    const enabled = status?.enabled === true;
    if (!performing) toggle.checked = enabled;
    toggle.disabled = !account || !!performing;
    get('buyerMemoryBody').hidden = !enabled;
    get('addBuyerMemory').disabled = !!performing;
    get('syncBuyerMemory').disabled = !!performing || status?.syncing === true;
    form.querySelector('button[type="submit"]').disabled = !!performing;
    get('confirmBuyerMemoryDelete').disabled = !!performing;
    const activity = [
      status?.syncing ? '正在同步' : status?.lastSyncAt ? '最近同步 ' + new Date(status.lastSyncAt).toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
      }) : '',
      status?.pending ? status.pending + ' 条待同步' : '',
      status?.conflicts ? status.conflicts + ' 条待处理' : '',
      status?.error
    ].filter(Boolean);
    get('buyerMemoryState').textContent = enabled ? ['已启用', ...activity].join(' · ')
      : ['已关闭', status?.error].filter(Boolean).join(' · ');
  }

  async function loadRules() {
    if (!account || !status?.enabled || !visible || reading || data?.revision === status.revision) return;
    const request = {};
    reading = request;
    try {
      const reply = await window.desktop.listBuyerMemory();
      if (reading !== request || !status?.enabled || reply.revision < status.revision) return;
      data = reply;
      renderItems();
    } catch (error) {
      if (reading === request) message.textContent = errorText(error);
    } finally {
      if (reading === request) reading = null;
    }
  }

  function render(next, user) {
    if (account !== user) {
      account = user;
      status = data = editing = removing = reading = performing = null;
      editor.close();
      deleteDialog.close();
      form.reset();
      message.textContent = '';
      deleteError.textContent = '';
      editorError.textContent = '';
      get('buyerMemoryDeleteText').textContent = '';
      renderItems();
    }
    if (next && status && next.revision < status.revision) return;
    status = next;
    if (!status?.enabled && data) {
      data = null;
      reading = null;
      renderItems();
    }
    renderStatus();
    void loadRules();
  }

  async function perform(action, finish = () => {}, output = message) {
    if (!account || performing) return;
    const request = {}, user = account;
    performing = request;
    output.textContent = '';
    try {
      const pending = action();
      renderStatus();
      const result = await pending;
      if (performing !== request) return;
      finish(result);
      render(result, user);
    } catch (error) {
      if (performing === request) output.textContent = errorText(error);
    } finally {
      if (performing === request) {
        performing = null;
        renderStatus();
      }
    }
  }

  function openEditor(rule = null) {
    editing = rule;
    form.reset();
    for (const field of ['productType', 'categoryName', 'style']) form.elements.namedItem(field).value = rule?.[field] || '';
    form.elements.ages.value = rule?.ageState.join('、') || '';
    get('buyerMemoryEditorTitle').textContent = rule ? '编辑填写规则' : '新增填写规则';
    editorError.textContent = '';
    editor.showModal();
  }

  toggle.addEventListener('change', () => {
    const enabled = toggle.checked;
    void perform(() => window.desktop.setBuyerMemoryEnabled(enabled));
  });
  get('syncBuyerMemory').addEventListener('click', () => void perform(() => window.desktop.syncBuyerMemory()));
  get('addBuyerMemory').addEventListener('click', () => openEditor());
  get('cancelBuyerMemoryEdit').addEventListener('click', () => editor.close());
  form.addEventListener('submit', event => {
    event.preventDefault();
    const { productType, categoryName, style, ages } = Object.fromEntries(new FormData(form));
    const input = { productType, categoryName, style, ageState: ages.split(/[、，,]+/).map(age => age.trim()).filter(Boolean) };
    if (editing) Object.assign(input, { id: editing.id, revision: editing.revision });
    void perform(() => window.desktop.saveBuyerMemory(input), () => editor.close(), editorError);
  });
  rules.addEventListener('click', event => {
    if (performing) return;
    const target = event.target.closest('button[data-memory-action]');
    const rule = data?.items.find(item => item.id === target?.dataset.memoryId);
    if (!rule) return;
    if (target.dataset.memoryAction === 'edit') return openEditor(rule);
    removing = rule;
    get('buyerMemoryDeleteText').textContent = scopeLabel(rule) + ' · ' + fieldsLabel(rule);
    deleteError.textContent = '';
    deleteDialog.showModal();
  });
  get('cancelBuyerMemoryDelete').addEventListener('click', () => deleteDialog.close());
  get('confirmBuyerMemoryDelete').addEventListener('click', () => {
    if (removing) void perform(() => window.desktop.removeBuyerMemory(removing.id, removing.revision), () => deleteDialog.close(), deleteError);
  });
  conflicts.addEventListener('click', event => {
    const target = event.target.closest('button[data-memory-action]');
    const draft = data?.drafts.find(item => item.id === target?.dataset.memoryId);
    if (draft) void perform(() => window.desktop.resolveBuyerMemory(draft.id, draft.cloud?.revision || 0, target.dataset.memoryAction));
  });

  return { render, setVisible(value) { visible = value; void loadRules(); } };
})();
