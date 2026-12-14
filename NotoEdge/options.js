const $ = (id) => document.getElementById(id);
const storage = chrome.storage.local;
const standard = 'Noto Sans SC Regular';
const switches = ['paused', 'bold', 'cjkOnly'];
const modes = { on: '強制套用', off: '停用', auto: '自動' };
let saved = {},
  shown,
  previewID = 0,
  delay,
  noticeTimer;

function notify(message) {
  $('notice').textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($('notice').textContent = ''), 2200);
}

async function listFonts() {
  try {
    const all = await chrome.fontSettings.getFontList();
    const names = new Map([[standard, standard]]);
    for (const { fontId, displayName } of all) if (fontId) names.set(fontId, displayName || fontId);
    const fragment = document.createDocumentFragment();
    for (const [value, name] of names) fragment.append(new Option(name, value));
    $('fonts').replaceChildren(fragment);
    $('count').textContent =
      '可搜尋 ' + all.length + ' 種本機字型，或輸入字型全名。點選預覽區可試打文字。';
  } catch {
    $('count').textContent = '無法列出本機字型，請直接輸入完整字型名稱。';
  }
}

function load(name) {
  if (!name) throw new Error('Empty font');
  return new FontFace('LocalPreview', globalThis.notoSource(name)).load();
}

async function preview(save = false) {
  clearTimeout(delay);
  const ticket = ++previewID;
  const name = $('font').value.trim();
  let face;
  try {
    face = await load(name);
  } catch {}
  if (ticket !== previewID) return;
  if (shown) document.fonts.delete(shown);
  shown = face;
  $('check').classList.toggle('invalid', !face);
  if (!face) {
    $('sample').style.fontFamily = '';
    $('check').textContent = name ? '找不到此字型，尚未套用' : '請選擇字型';
    return;
  }
  document.fonts.add(face);
  $('sample').style.fontFamily = 'LocalPreview, sans-serif';
  if (save) {
    await storage.set({ font: name });
    saved.font = name;
    notify('已套用預設字型');
  }
  $('check').textContent = name === (saved.font || standard) ? '目前使用' : '可用，尚未套用';
}

$('font').oninput = () => {
  ++previewID;
  clearTimeout(delay);
  $('check').textContent = '';
  delay = setTimeout(() => preview(), 150);
};
$('defaults').onsubmit = (event) => {
  event.preventDefault();
  preview(true);
};
for (const id of switches) $(id).onchange = () => storage.set({ [id]: $(id).checked });

function button(label, fn) {
  const el = document.createElement('button');
  el.className = 'link';
  el.textContent = label;
  el.onclick = fn;
  return el;
}

function render() {
  const hosts = new Set(
    Object.keys(saved)
      .filter((key) => /^(site|font):/.test(key))
      .map((key) => key.slice(5)),
  );
  const box = $('rules');
  box.replaceChildren();
  if (!hosts.size) {
    const p = document.createElement('p');
    p.textContent = '尚無個別規則，所有網站皆採自動判斷。';
    box.append(p);
  }
  for (const host of Array.from(hosts).sort()) {
    const mode = saved['site:' + host] || 'auto';
    const font = saved['font:' + host] || '';
    const row = document.createElement('div');
    row.className = 'entry';
    const name = document.createElement('div');
    name.textContent = host;
    const note = document.createElement('span');
    note.textContent = modes[mode] + (mode === 'off' ? '' : ' · ' + (font || '沿用預設字型'));
    name.append(note);
    row.append(
      name,
      button('編輯', () => {
        $('error').textContent = '';
        $('host').value = host;
        $('mode').value = mode;
        $('siteFont').value = font;
        $('host').focus();
      }),
      button('移除', async () => {
        await storage.remove(['site:' + host, 'font:' + host]);
        if ($('host').value === host) $('rule').reset();
        notify('已移除網站規則');
      }),
    );
    box.append(row);
  }
}

$('rule').onsubmit = async (event) => {
  event.preventDefault();
  $('error').textContent = '';
  const input = $('host').value.trim();
  const mode = $('mode').value;
  const font = $('siteFont').value.trim();
  let host;
  try {
    const url = new URL(input.includes('://') ? input : 'https://' + input);
    if (
      !/^https?:$/.test(url.protocol) ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.hostname.includes('*')
    )
      throw new Error();
    host = url.hostname;
  } catch {
    $('error').textContent = '請輸入有效的網域或完整網址。';
    return;
  }
  if (font) {
    try {
      await load(font);
    } catch {
      $('error').textContent = '無法載入專用字型，請選擇其他字型或留空。';
      return;
    }
  }
  const set = {},
    remove = [];
  if (mode === 'auto') remove.push('site:' + host);
  else set['site:' + host] = mode;
  if (font) set['font:' + host] = font;
  else remove.push('font:' + host);
  if (remove.length) await storage.remove(remove);
  if (Object.keys(set).length) await storage.set(set);
  $('rule').reset();
  notify('已更新網站規則');
};

$('reset').onclick = async () => {
  if (!confirm('確定要移除所有網站規則並恢復預設字型與設定？')) return;
  await storage.remove(
    Object.keys(saved).filter((k) => switches.includes(k) || k === 'font' || /^(site|font):/.test(k)),
  );
  $('rule').reset();
  $('error').textContent = '';
  await init();
  notify('已恢復預設設定');
};

storage.onChanged.addListener((changes) => {
  for (const [key, change] of Object.entries(changes)) {
    if (change.newValue === undefined) delete saved[key];
    else saved[key] = change.newValue;
    if (switches.includes(key)) $(key).checked = Boolean(saved[key]);
    if (key === 'font') {
      $('font').value = saved.font || standard;
      preview();
    }
  }
  if (Object.keys(changes).some((k) => /^(site|font):/.test(k))) render();
});

async function init() {
  saved = await storage.get(null);
  for (const id of switches) $(id).checked = Boolean(saved[id]);
  $('font').value = saved.font || standard;
  preview();
  render();
}
init().then(() => {
  const host = decodeURIComponent(location.hash.slice(1));
  if (!host) return;
  $('host').value = host;
  $('mode').value = saved['site:' + host] || 'auto';
  $('siteFont').value = saved['font:' + host] || '';
});
listFonts();
