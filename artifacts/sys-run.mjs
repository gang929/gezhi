// Playwright 系统测试运行器（临时脚本，不入库）：每个用例用全新浏览器上下文（干净 localStorage）
import fs from 'node:fs';
import * as h from './pw-helpers.mjs';
import { tests as batch1 } from './sys-batch1.mjs';
import { tests as batch2 } from './sys-batch2.mjs';

const artifactsDir = new URL('.', import.meta.url).pathname;
const filter = process.argv[2] || '';
const all = [...batch1, ...batch2].filter((x) => !filter || x.id.includes(filter) || x.name.includes(filter));

const browser = await h.launch();
const report = [];
let failed = 0;
for (const def of all) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  const checks = [];
  const t = {
    check(label, cond, detail = '') {
      checks.push({ label, ok: !!cond, detail: cond ? '' : String(detail || '') });
    },
  };
  let thrown = null;
  try {
    await page.goto(h.BASE, { waitUntil: 'networkidle' });
    await page.locator('.grid-scroll').waitFor({ state: 'visible' });
    await page.waitForTimeout(200);
    await def.fn({ page, t, artifactsDir, ctx });
  } catch (e) {
    thrown = String(e && e.stack ? e.stack : e).split('\n').slice(0, 6).join('\n');
  }
  const bad = checks.filter((c) => !c.ok);
  const ok = !thrown && bad.length === 0 && pageErrors.length === 0;
  if (!ok) {
    failed += 1;
    await page.screenshot({ path: `${artifactsDir}/fail-${def.id}.png`, fullPage: false }).catch(() => {});
  }
  report.push({ id: def.id, name: def.name, ok, checks, thrown, pageErrors, consoleErrors });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${def.id} ${def.name}  (${checks.length - bad.length}/${checks.length}${thrown ? ', 异常' : ''}${pageErrors.length ? ', pageerror ' + pageErrors.length : ''})`);
  for (const c of bad) console.log(`   ✗ ${c.label}${c.detail ? ' — ' + c.detail : ''}`);
  if (thrown) console.log('   ! ' + thrown.split('\n').join('\n     '));
  if (pageErrors.length) console.log('   ! pageerror: ' + pageErrors.slice(0, 2).join(' | '));
  if (consoleErrors.length) console.log('   · console.error: ' + consoleErrors.slice(0, 2).join(' | '));
  await ctx.close();
}
await browser.close();
fs.writeFileSync(`${artifactsDir}/report.json`, JSON.stringify(report, null, 2));
const totalChecks = report.reduce((n, r) => n + r.checks.length, 0);
const passChecks = report.reduce((n, r) => n + r.checks.filter((c) => c.ok).length, 0);
console.log(`\nSUMMARY: ${report.length - failed}/${report.length} 用例通过；断言 ${passChecks}/${totalChecks} 通过`);
process.exit(failed ? 1 : 0);
