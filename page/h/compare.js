// Screenshot a page and the design-H reference copy at desktop and phone sizes, side by side.
// Usage: node page/h/compare.js <page path or URL> [screen ...]
//   screen: list, swipe, map (default: all three). The page gets ?screen=<name> added too.
// Output: out/compare/<screen>-desktop.png and <screen>-phone.png (left: page, right: reference).
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
const root = path.resolve(__dirname, '..', '..');
const toUrl = p => /^https?:|^file:/.test(p) ? p : 'file://' + path.resolve(p);
const withScreen = (u, s) => u + (u.includes('?') ? '&' : '?') + 'screen=' + s;
const [target, ...screens] = process.argv.slice(2);
if (!target) { console.error('usage: node page/h/compare.js <page> [list|swipe|map ...]'); process.exit(1); }
const ref = toUrl(path.join(__dirname, 'mock', 'ConceptH.html'));
const sizes = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
const outDir = path.join(root, 'out', 'compare');

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({
    args: ['--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults'],
  });
  for (const screen of screens.length ? screens : ['list', 'swipe', 'map']) {
    for (const [name, viewport] of Object.entries(sizes)) {
      const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, ignoreHTTPSErrors: true });
      const shot = async u => {
        const p = await ctx.newPage();
        await p.goto(withScreen(u, screen), { waitUntil: 'load' });
        await p.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
        await p.evaluate(() => document.fonts.ready);
        await p.waitForTimeout(600);
        const b = await p.screenshot({ type: 'png' }); await p.close(); return b.toString('base64');
      };
      const [a, b] = [await shot(toUrl(target)), await shot(ref)];
      const page = await ctx.newPage();
      await page.setViewportSize({ width: viewport.width * 2 + 24, height: viewport.height + 40 });
      await page.setContent(`<body style="margin:0;background:#333;font:14px sans-serif;color:#fff;display:flex;gap:24px">
        <div><div style="height:40px;line-height:40px;padding-left:8px">Page</div><img src="data:image/png;base64,${a}"></div>
        <div><div style="height:40px;line-height:40px;padding-left:8px">Reference (board H)</div><img src="data:image/png;base64,${b}"></div></body>`);
      const file = path.join(outDir, `${screen}-${name}.png`);
      await page.screenshot({ path: file, fullPage: true });
      console.log(file);
      await ctx.close();
    }
  }
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
