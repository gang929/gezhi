import * as h from './pw-helpers.mjs';
const browser = await h.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });
await page.goto(h.BASE);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForTimeout(400);
const dump = async (label) => {
  const info = await page.evaluate(() => ({
    status: document.querySelector('.find-status')?.textContent,
    content: document.querySelector('.find-content-select')?.value,
    alt: document.querySelector('.find-alt')?.textContent?.trim() || null,
    nameBox: document.querySelector('.name-box')?.value,
    hits: [...document.querySelectorAll('.cell.find-hit, .cell.find-current, .cell[data-find], [class*=find-]')].map((el) => el.className + '|' + (el.getAttribute('data-addr') || el.getAttribute('data-key') || '')).slice(0, 12),
    selected: document.querySelector('.cell.sel, .cell.selected, .cell.active')?.getAttribute('data-addr') || document.querySelector('.cell.sel, .cell.selected, .cell.active')?.getAttribute('data-key') || '',
  }));
  console.log(label, JSON.stringify(info));
};
await h.cell(page, 1, 1).click();
await page.keyboard.press('Control+f');
await page.waitForTimeout(150);
await page.locator('#find-query').fill('150');
await page.waitForTimeout(200);
await dump('typed 150');
const alt = page.locator('.find-alt');
console.log('alt visible/clickable', await alt.count(), await alt.isVisible().catch(() => false));
await alt.click();
await page.waitForTimeout(300);
await dump('after click alt');
await page.screenshot({ path: 'artifacts/tmp-find150.png' });
await browser.close();
