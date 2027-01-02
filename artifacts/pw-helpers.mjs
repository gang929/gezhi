// Playwright 系统测试公共助手（临时脚本，不入库）
import { createRequire } from 'node:module';

const require = createRequire('/opt/freecode-tools/node_modules/');
export const { chromium } = require('playwright');
export const BASE = 'http://127.0.0.1:3000/';
export const EXE = '/usr/lib/chromium/chromium-headless-shell';

export async function launch() {
  return chromium.launch({ headless: true, executablePath: EXE, args: ['--no-sandbox'] });
}

export function cell(page, r, c) {
  return page.locator(`.grid-scroll [data-r="${r}"][data-c="${c}"]`);
}

export async function textAt(page, r, c) {
  const loc = cell(page, r, c);
  if ((await loc.count()) === 0) return null;
  return (await loc.locator('.cell-content').textContent()) || '';
}

export async function addSheet(page) {
  await page.locator('.sheet-add').click();
  await page.waitForTimeout(150);
  await page.locator('.grid-scroll').focus();
}

export async function setCell(page, r, c, v) {
  const loc = cell(page, r, c);
  await loc.scrollIntoViewIfNeeded().catch(() => {});
  await loc.click();
  await page.keyboard.press('F2');
  const ed = page.locator('.cell-editor');
  await ed.waitFor({ state: 'visible' });
  await ed.fill(String(v));
  await page.keyboard.press('Enter');
  await ed.waitFor({ state: 'detached' }).catch(() => {});
  await page.waitForTimeout(25);
}

// 按坐标点击（不触发 Playwright 的 scrollIntoViewIfNeeded，冻结格保持当前滚动位置）
export async function mouseClickCell(page, r, c, { shift = false } = {}) {
  const b = await cell(page, r, c).boundingBox();
  if (!b) throw new Error(`单元格 ${r},${c} 不在视口内`);
  if (shift) await page.keyboard.down('Shift');
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  if (shift) await page.keyboard.up('Shift');
  await page.waitForTimeout(50);
}

export async function selectRange(page, r1, c1, r2 = r1, c2 = c1) {
  await cell(page, r1, c1).click();
  if (r1 !== r2 || c1 !== c2) {
    await cell(page, r2, c2).click({ modifiers: ['Shift'] });
  }
  await page.waitForTimeout(40);
}

export async function selectAddr(page, addr) {
  const nb = page.locator('.name-box');
  await nb.click();
  await nb.fill(addr);
  await nb.press('Enter');
  await page.waitForTimeout(80);
}

export async function nameBox(page) {
  return (await page.locator('.name-box').inputValue()).trim();
}

export async function toastText(page) {
  const t = page.locator('.toast');
  if ((await t.count()) === 0) return '';
  return (await t.first().innerText()).trim();
}

export async function waitToast(page, timeout = 2000) {
  try {
    await page.locator('.toast').first().waitFor({ state: 'visible', timeout });
  } catch {
    return '';
  }
  await page.waitForTimeout(30);
  return toastText(page);
}

export async function undo(page) {
  await page.locator('.grid-scroll').focus();
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(90);
}

export async function redo(page) {
  await page.locator('.grid-scroll').focus();
  await page.keyboard.press('Control+y');
  await page.waitForTimeout(90);
}

export async function openPanel(page, btnSel) {
  await page.locator(btnSel).click();
  await page.waitForTimeout(80);
}

export async function closeDialogs(page) {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(60);
}

export async function sheetTabByName(page, name) {
  return page.locator('.sheet-tab-btn', { hasText: name }).first();
}

export async function cellStyleBg(page, r, c) {
  return cell(page, r, c).evaluate((el) => getComputedStyle(el).backgroundColor);
}

export async function computed(page, r, c, prop) {
  return cell(page, r, c).evaluate((el, p) => getComputedStyle(el)[p], prop);
}

export async function dialogOpen(page, sel) {
  return (await page.locator(sel).count()) > 0;
}

export async function fill(page, sel, value) {
  await page.locator(sel).fill(String(value));
}

export async function chooseSelect(page, sel, value) {
  await page.locator(sel).selectOption(String(value));
  await page.waitForTimeout(30);
}
