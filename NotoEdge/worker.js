const prefs = chrome.storage.local;
const action = chrome.action;

async function menus() {
  const options = await prefs.get({ paused: false, bold: false });
  await chrome.contextMenus.removeAll();
  for (const [id, title] of [
    ['auto', '本站・恢復自動判斷'],
    ['on', '本站・強制套用'],
    ['off', '本站・停用'],
    ['line'],
    ['bold', '保留粗體層次'],
    ['paused', '暫停所有網站'],
    ['settings', '字型與網站設定…'],
  ]) {
    const item = { id, contexts: ['action'] };
    if (!title) item.type = 'separator';
    else item.title = title;
    if (id in options) Object.assign(item, { type: 'checkbox', checked: options[id] });
    chrome.contextMenus.create(item);
  }
}
chrome.runtime.onInstalled.addListener(menus);

async function paint(tabId, text, title, color) {
  try {
    await Promise.all([
      action.setTitle({ tabId, title: '字選｜' + title + '\n點一下切換本站，右鍵調整設定' }),
      action.setBadgeBackgroundColor({ tabId, color }),
      action.setBadgeText({ tabId, text }),
    ]);
  } catch {
    /* The tab closed. */
  }
}

chrome.runtime.onMessage.addListener(({ state, font }, sender) => {
  if (!sender.tab || sender.frameId !== 0) return;
  const labels = {
    paused: ['Ⅱ', '已全面暫停，右鍵可恢復', '#586574'],
    missing: ['!', '無法載入本機字型 ' + font, '#ae421c'],
    off: ['關', '本站已停用', '#586574'],
    on: ['開', '本站強制套用 ' + font, '#185cab'],
    active: ['自', '自動套用 ' + font, '#06755a'],
    idle: ['', '自動判斷・沿用網站與 Edge 設定', '#586574'],
  };
  if (Object.hasOwn(labels, state)) return void paint(sender.tab.id, ...labels[state]);
});

async function change(tab, mode) {
  if (!tab?.id) return;
  try {
    const { key, active, paused } = await chrome.tabs.sendMessage(tab.id, 'status', { frameId: 0 });
    if (paused && mode === 'toggle') {
      return paint(tab.id, 'Ⅱ', '請先從右鍵選單取消「暫停所有網站」', '#586574');
    }
    if (mode === 'auto') return prefs.remove(key);
    await prefs.set({ [key]: mode === 'toggle' ? (active ? 'off' : 'on') : mode });
  } catch {
    await paint(tab.id, '?', '請重新整理網頁。Edge 內部頁面等受限制頁面無法使用', '#586574');
  }
}
action.onClicked.addListener((tab) => change(tab, 'toggle'));
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'auto') change(tab, 'auto');
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  const id = info.menuItemId;
  if (id === 'settings') return openSettings(tab);
  if (id === 'paused' || id === 'bold') prefs.set({ [id]: info.checked });
  else change(tab, id);
});

async function openSettings(tab) {
  const status =
    tab?.id && (await chrome.tabs.sendMessage(tab.id, 'status', { frameId: 0 }).catch(() => null));
  if (!status?.key) return chrome.runtime.openOptionsPage();
  const host = encodeURIComponent(status.key.slice(5));
  return chrome.tabs.create({ url: chrome.runtime.getURL('options.html#' + host) });
}

prefs.onChanged.addListener((changes) => {
  for (const id of ['paused', 'bold']) {
    if (id in changes)
      chrome.contextMenus.update(id, { checked: Boolean(changes[id].newValue) }).catch(() => {});
  }
});
