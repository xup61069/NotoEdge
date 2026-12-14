const { chromium } = require('playwright-core'),
  assert = require('node:assert/strict');
const dir = require('node:path').resolve(__dirname, '../NotoEdge');
(async () => {
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'msedge',
    headless: true,
    ignoreHTTPSErrors: true,
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir],
  });
  try {
    const w = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 5000 }));
    console.log(w.url());
    async function test(url, expected, html) {
      const p = await ctx.newPage();
      if (html)
        p.on('pageerror', (e) => {
          throw e;
        });
      if (html)
        await p.route(url, (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
      await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
      const id = await w.evaluate(
        async (url) => (await chrome.tabs.query({ active: true }))[0].id,
        p.url(),
      );
      console.log(url, id);
      async function status(expect) {
        for (let i = 0; i < 60; i++) {
          let [badge, title] = await w.evaluate(
            async (tabId) => [
              await chrome.action.getBadgeText({ tabId }),
              await chrome.action.getTitle({ tabId }),
            ],
            id,
          );
          if (badge === expect && title.includes('字選｜') && !title.startsWith('字選｜點'))
            return console.log(title.split('\n')[0]);
          if (i === 59) assert.fail(title + ' expected ' + expect);
          await p.waitForTimeout(100);
        }
      }
      await status(expected);
      const c = await ctx.newCDPSession(p);
      await c.send('DOM.enable');
      await c.send('CSS.enable');
      const font = async () => {
        await p.evaluate(() => {
          let el = document.createElement('span');
          el.id = 'noto-test';
          el.textContent = '繁體中文測試';
          document.body.append(el);
          el.offsetWidth;
        });
        let { nodeId } = await c.send('DOM.querySelector', {
          nodeId: (await c.send('DOM.getDocument')).root.nodeId,
          selector: '#noto-test',
        });
        let { fonts } = await c.send('CSS.getPlatformFontsForNode', { nodeId });
        await p.evaluate(() => document.querySelector('#noto-test').remove());
        console.log(fonts.map((f) => f.postScriptName));
        return fonts.some((f) => f.postScriptName === 'NotoSansSCRegular');
      };
      if (expected) assert(await font());
      else
        assert.equal(
          await p.evaluate(
            () => Array.from(document.fonts).filter((f) => f.family === 'NotoEdgeLocalSC').length,
          ),
          0,
        );
      const click = (mode) => w.evaluate(([id, mode]) => change({ id }, mode), [id, mode]);
      await click('toggle');
      await status(expected ? '關' : '開');
      assert.equal(await font(), !expected);
      await click('auto');
      await status(expected);
      if (url.includes('test.example')) {
        const prefs = (values) => w.evaluate((values) => chrome.storage.local.set(values), values);
        const weights = () => p.evaluate(() => Array.from(document.fonts, (f) => f.weight));
        assert.deepEqual(await weights(), ['100 900']);
        await prefs({ paused: true });
        await status('Ⅱ');
        assert.equal(await font(), false);
        await prefs({ paused: false, bold: true });
        await status('自');
        assert.deepEqual(await weights(), ['400']);
        assert(await font());
        await prefs({ bold: false, paused: true });
        await status('Ⅱ');
        await prefs({ paused: false });
        await status('自');
        const result = await p.evaluate(async () => {
          let start = performance.now();
          let section = document.createElement('section');
          section.innerHTML = '<div>這是長頁面</div>'.repeat(20000);
          document.body.append(section);
          const insert = performance.now() - start;
          let record = [];
          const mo = new MutationObserver((rs) => record.push(rs.length));
          mo.observe(document.body, { attributes: true, subtree: true, childList: true });
          await new Promise((r) => setTimeout(r, 500));
          mo.disconnect();
          return { insert, record, faces: document.fonts.size };
        });
        console.log(result);
        assert.equal(result.record.length, 0);
        await click('toggle');
        await status('關');
        await p.reload();
        await status('關');
        await click('auto');
        await status('自');
      }
      await p.close();
    }
    await test('https://test.example/', '自', '<body style="font-family:微軟正黑體">測試</body>');
    await test('https://serif.example/', '', '<body style="font-family:serif">測試</body>');
    await test('https://sys.example/', '自', '<body style="font-family:system-ui">測試</body>');
    async function checkNested(live) {
      const page = await ctx.newPage();
      const url = live
        ? process.env.CHATGPT_SHARE_URL
        : 'https://nested.example/';
      if (!live)
        await page.route(url, (r) =>
          r.fulfill({
            contentType: 'text/html; charset=utf-8',
            body: '<style>body, p {font-family:-apple-system-body,ui-sans-serif,system-ui}</style><main></main>',
          }),
        );
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      if (!live)
        await page.evaluate(
          () => (document.querySelector('main').innerHTML = '<p><span>中文 ABC</span></p>'),
        );
      const selector = 'main p span';
      await page.waitForSelector(selector, { timeout: 20000 });
      const c = await ctx.newCDPSession(page);
      await c.send('DOM.enable');
      await c.send('CSS.enable');
      async function rendered() {
        const { nodeId } = await c.send('DOM.querySelector', {
          nodeId: (await c.send('DOM.getDocument')).root.nodeId,
          selector,
        });
        return (await c.send('CSS.getPlatformFontsForNode', { nodeId })).fonts.map(
          (f) => f.postScriptName,
        );
      }
      async function expectFace(pattern) {
        for (let i = 0; i < 40; i++) {
          const names = await rendered();
          if (names.some((n) => pattern.test(n))) {
            console.log(url, names);
            return names;
          }
          await page.waitForTimeout(100);
        }
        assert.fail(JSON.stringify(await rendered()));
      }
      await expectFace(/^NotoSansSCRegular$/);
      if (!live) {
        const settings = ctx.waitForEvent('page');
        await w.evaluate(async () => openSettings((await chrome.tabs.query({ active: true }))[0]));
        const o = await settings;
        await o.waitForFunction(() => document.querySelector('#host')?.value === 'nested.example');
        await o.waitForSelector('#fonts option', { state: 'attached' });
        await o.fill('#font', 'Noto Sans TC');
        await o.click('#defaults button');
        await expectFace(/Noto-?Sans-?TC/i);
        await o.fill('#siteFont', 'Noto Sans SC Regular');
        await o.click('#rule button');
        await expectFace(/^NotoSansSCRegular$/);
        await o.check('#cjkOnly');
        await o.waitForFunction(async () => (await chrome.storage.local.get('cjkOnly')).cjkOnly);
        await page.waitForFunction(() =>
          Array.from(document.fonts).some((f) => f.unicodeRange.toUpperCase().includes('2E80')),
        );
        assert((await rendered()).length > 1);
        await o.click('#rules button:last-child');
        await expectFace(/Noto-?Sans-?TC/i);
        await o.close();
        await w.evaluate(() => chrome.storage.local.clear());
      }
      await page.close();
    }
    await checkNested(false);
    // Local fixture only. The real session may require a signed-in profile.
    {
      const p = await ctx.newPage();
      const url = 'https://www.perplexity.ai/';
      await p.route(url, (r) =>
        r.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<style>body,.prose p span{font-family:Arial,sans-serif!important}code,.katex{font-family:monospace}</style><main></main>',
        }),
      );
      await p.goto(url);
      await p.waitForFunction(() =>
        getComputedStyle(document.body).fontFamily.includes('NotoEdgeLocalSC'),
      );
      await p.evaluate(() => {
        history.pushState({}, '', '/session/example');
        document.querySelector('main').innerHTML =
          '<div class="prose"><p><span>串流回答</span></p><code><span>code</span></code><div class="katex"><span>x</span></div></div>';
      });
      const c = await ctx.newCDPSession(p);
      await c.send('DOM.enable');
      await c.send('CSS.enable');
      const { nodeId } = await c.send('DOM.querySelector', {
        nodeId: (await c.send('DOM.getDocument')).root.nodeId,
        selector: 'p span',
      });
      const { fonts } = await c.send('CSS.getPlatformFontsForNode', { nodeId });
      console.log('Perplexity fixture', fonts);
      assert.equal(fonts[0].postScriptName, 'NotoSansSCRegular');
      assert.deepEqual(
        await p
          .locator('code span,.katex span')
          .evaluateAll((nodes) => nodes.map((n) => getComputedStyle(n).fontFamily)),
        ['monospace', 'monospace'],
      );
      await w.evaluate(() => chrome.storage.local.set({ 'site:www.perplexity.ai': 'off' }));
      await p.waitForFunction(() =>
        getComputedStyle(document.querySelector('p span')).fontFamily.startsWith('Arial'),
      );
      await w.evaluate(() => chrome.storage.local.remove('site:www.perplexity.ai'));
      await p.waitForFunction(() =>
        getComputedStyle(document.querySelector('p span')).fontFamily.includes('NotoEdgeLocalSC'),
      );
      await p.close();
    }
    if (process.argv.includes('--live')) {
      if (process.env.CHATGPT_SHARE_URL) await checkNested(true);
      await test('https://share.dmhy.org/', '');
      await test('https://www.society.taichung.gov.tw/', '自');
    }
  } finally {
    await ctx.close();
  }
})();

