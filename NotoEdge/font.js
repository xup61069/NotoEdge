(() => {
  const key = 'site:' + location.hostname;
  const fontKey = 'font:' + location.hostname;
  const perplexity = /^(?:www\.)?perplexity\.ai$/.test(location.hostname);
  const keys = [key, fontKey, 'font', 'paused', 'bold', 'cjkOnly'];
  const cjk =
    'U+1100-11FF,U+2E80-9FFF,U+A960-A97F,U+AC00-D7FF,U+F900-FAFF,U+FE30-FE4F,U+FF01-FFEF,U+1B000-1B16F,U+20000-323AF';
  let font;
  const fixed =
    /mono|courier|consolas|menlo|mingliu|songti|simsun|明體|宋体|宋體|楷|仿宋|serif|icon|awesome|symbol|emoji|math/i;
  const eastern =
    /jhenghei|yahei|heiti|simhei|pingfang|hiragino|meiryo|gothic|dengxian|source han sans|noto sans (?:cjk|tc|hk|jp|kr)|wenquanyi|黑體|黑体|微軟|微软|思源黑|苹方|正黑|冬青|蘋方|等线|圓體|圆体|繁黑|翩翩|儷黑/i;
  const generic = /^(?:sans-serif|serif|monospace|cursive|fantasy|inherit|initial|revert|unset)$/i;
  const system = /^(?:system-ui|ui-sans-serif)$/i;
  const han = /[\u3400-\u9fff\uf900-\ufaff]/;
  let faces = [],
    sheet,
    state,
    revision = 0;

  // Only sample a bounded number of text runs. Never enumerate the entire DOM.
  function inspect() {
    const stacks = new Set();
    const body = document.body;
    if (!body) return { names: [], useCSS: false };
    stacks.add(getComputedStyle(body).fontFamily);
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    let samples = 0;
    for (let i = 0; i < 320 && samples < 16; i++) {
      const text = walker.nextNode();
      if (!text) break;
      const el = text.parentElement;
      if (
        !el ||
        /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION)$/.test(el.tagName) ||
        !han.test(text.data.slice(0, 160)) ||
        el.closest('pre,code,kbd,samp,svg,[contenteditable]')
      )
        continue;
      stacks.add(getComputedStyle(el).fontFamily);
      samples++;
    }
    const names = new Set();
    let useCSS = false;
    for (const stack of stacks) {
      for (const part of stack.split(',')) {
        const name = part.trim().replace(/^["']|["']$/g, '');
        if (
          name.toLowerCase() === font.toLowerCase() ||
          (font === 'Noto Sans SC Regular' && /^noto sans sc$/i.test(name)) ||
          generic.test(name)
        )
          break;
        // Alias named leading families so nested and late content using the
        // same stack follows automatically without touching individual nodes.
        if (/^(-apple-system-body|-apple-system|blinkmacsystemfont)$/i.test(name)) {
          names.add(name);
          break;
        }
        if (system.test(name)) {
          useCSS = true;
          break;
        }
        if (fixed.test(name)) break;
        if (eastern.test(name) || han.test(name) || /^Noto Sans SC(?: Regular)?$/i.test(name)) {
          names.add(name);
          break;
        }
        // A western family such as Arial usually falls through for Han glyphs.
      }
    }
    return { names: [...names], useCSS };
  }

  function clear() {
    for (const face of faces) document.fonts.delete(face);
    faces = [];
    if (sheet) {
      const index = document.adoptedStyleSheets.indexOf(sheet);
      if (index >= 0) document.adoptedStyleSheets.splice(index, 1);
      sheet = null;
    }
  }

  function report(next) {
    state = next;
    chrome.runtime.sendMessage({ state: next, font }).catch(() => {});
  }

  function override(force, bold) {
    // A session can start on the home screen and stream answers later.
    // Match answer content in CSS without observing updates or scanning nodes.
    const tags = force
      ? 'body,div,main,section,article,aside,header,footer,nav,p,span,a,li,ul,ol,dl,dt,dd,table,th,td,label,button,input,textarea,select,option,h1,h2,h3,h4,h5,h6,strong,b,small,em,blockquote,figcaption,summary,time'
      : perplexity
        ? 'body,main,article,.prose,.markdown,.font-sans,.font-sans-default,.font-sans-body,:is(main,article,[role="main"],.prose,.markdown) :is(p,div,span,a,li,th,td,dt,dd,h1,h2,h3,h4,h5,h6,strong,b,em,blockquote,summary,figcaption,small,sup,sub,mark)'
        : 'body';
    const fallback = getComputedStyle(document.body).fontFamily || 'sans-serif';
    sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      :root :is(${tags}):not(:where(
        pre,code,samp,kbd,pre *,code *,samp *,kbd *,svg *,[contenteditable],[contenteditable] *,
        .font-mono,.font-mono *,.katex,.katex *,math,math *,mjx-container,mjx-container *,
        [class*="icon" i],[class*="material-symbols"],[class^="fa-"],[class*=" fa-"],
        [aria-hidden="true"],[role="img"],[style*="monospace" i]
      )) {
        font-family: "NotoEdgeLocalSC", ${fallback} !important;
        ${bold ? '' : 'font-synthesis-weight:none !important;'}
      }
    `);
    document.adoptedStyleSheets.push(sheet);
  }

  async function refresh() {
    const token = ++revision;
    const options = await chrome.storage.local.get(keys);
    if (revision !== token) return;
    font = options[fontKey] || options.font || 'Noto Sans SC Regular';
    clear();
    if (options.paused) return report('paused');
    if (options[key] === 'off') return report('off');
    const force = options[key] === 'on';
    const { names, useCSS } = force || perplexity ? { names: [], useCSS: true } : inspect();
    if (useCSS) names.push('NotoEdgeLocalSC');
    if (!names.length) return report('idle');
    try {
      const loaded = await Promise.all(
        names.map((name) =>
          new FontFace(name, notoSource(font), {
            ...(options.cjkOnly ? { unicodeRange: cjk } : {}),
            weight: options.bold ? '400' : '100 900',
          }).load(),
        ),
      );
      if (revision !== token) return;
      faces = loaded;
      for (const face of faces) document.fonts.add(face);
      if (useCSS) override(force, options.bold);
      report(force ? 'on' : 'active');
    } catch {
      if (revision !== token) return;
      clear();
      report('missing');
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message === 'status')
      respond({ key, paused: state === 'paused', active: state === 'on' || state === 'active' });
  });
  chrome.storage.local.onChanged.addListener((changes) => {
    if (keys.some((k) => k in changes)) refresh();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) refresh();
  });
  refresh();
})();
