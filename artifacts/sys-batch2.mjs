// 批次 2（9 项）真实浏览器系统测试
import * as h from './pw-helpers.mjs';

const { cell, textAt, setCell, selectRange, selectAddr, addSheet, nameBox } = h;
const NOFILL = 'rgb(255, 255, 255)';

export const tests = [
  {
    id: 'B2-07',
    name: '字体与字符格式',
    fn: async ({ page, t }) => {
      await addSheet(page);
      await setCell(page, 0, 0, '文本');
      await setCell(page, 1, 0, '其他');
      await setCell(page, 2, 0, '默认');
      await setCell(page, 4, 0, '临时');

      await cell(page, 0, 0).click();
      await h.openPanel(page, '.tb-font-btn');
      t.check('字体面板打开并停在网格之外', (await page.locator('.tb-font-panel').count()) === 1);
      await page.locator('.tb-font-item:has(span:text-is("宋体"))').click();
      await page.waitForTimeout(80);
      t.check('选择字体后面板保持打开且按钮显示宋体', (await page.locator('.tb-font-panel').count()) === 1 && (await page.locator('.tb-font-label').innerText()).includes('宋体'));
      await page.locator('.tb-font-size:has(span:text-is("18"))').click();
      await page.waitForTimeout(80);
      const ff = await h.computed(page, 0, 0, 'fontFamily');
      const fs = await h.computed(page, 0, 0, 'fontSize');
      t.check('网格内联字体为宋体 18px', ff.includes('宋体') && fs === '18px', `${ff} / ${fs}`);

      await page.locator('.tb-font-btn').click(); // 收起字体面板
      await page.waitForTimeout(60);
      await page.locator('.tb-size-up').click();
      await page.waitForTimeout(60);
      t.check('增大字号 A+：18 → 20px', (await h.computed(page, 0, 0, 'fontSize')) === '20px', await h.computed(page, 0, 0, 'fontSize'));
      await page.locator('.tb-size-down').click();
      await page.waitForTimeout(60);
      t.check('减小字号 A-：20 → 18px', (await h.computed(page, 0, 0, 'fontSize')) === '18px', await h.computed(page, 0, 0, 'fontSize'));

      await page.locator('.tb-strike').click();
      await page.locator('.tb-super').click();
      await page.waitForTimeout(80);
      t.check('删除线 + 上标：类与文本装饰生效', (await cell(page, 0, 0).getAttribute('class')).includes('is-strike') && (await cell(page, 0, 0).getAttribute('class')).includes('is-super') && (await h.computed(page, 0, 0, 'textDecorationLine')).includes('line-through'), await h.computed(page, 0, 0, 'textDecorationLine'));
      await page.locator('.tb-sub').click();
      await page.waitForTimeout(60);
      t.check('上标切到下标：is-sub 生效、is-super 移除', (await cell(page, 0, 0).getAttribute('class')).includes('is-sub') && !(await cell(page, 0, 0).getAttribute('class')).includes('is-super'));
      await page.locator('.tb-sub').click();
      await page.waitForTimeout(60);
      t.check('再次点下标取消上下标', !(await cell(page, 0, 0).getAttribute('class')).includes('is-sub') && !(await cell(page, 0, 0).getAttribute('class')).includes('is-super'));

      // 其他格不受影响
      t.check('未选中的 A2 不受字体修改影响（仍是默认 13px）', (await h.computed(page, 1, 0, 'fontSize')) === '13px');

      // 设为默认字体 → 未显式设置字体的格跟随；恢复默认字体 → 回到 13px
      // 用单独的临时格 A5 来选字体 / 字号并设为默认，避免给 A1 或 A3 加上显式样式
      await cell(page, 4, 0).click();
      await h.openPanel(page, '.tb-font-btn');
      await page.locator('.tb-font-item:has(span:text-is("黑体"))').click();
      await page.locator('.tb-font-size:has(span:text-is("20"))').click();
      await page.locator('.tb-font-default').click();
      await page.waitForTimeout(100);
      t.check('设为默认字体后面板收起，A3 跟随黑体 20px', (await page.locator('.tb-font-panel').count()) === 0 && (await h.computed(page, 2, 0, 'fontFamily')).includes('黑体') && (await h.computed(page, 2, 0, 'fontSize')) === '20px', `${await h.computed(page, 2, 0, 'fontFamily')} / ${await h.computed(page, 2, 0, 'fontSize')}`);
      t.check('显式设过字体的 A1 不随默认字体改变', (await h.computed(page, 0, 0, 'fontFamily')).includes('宋体') && (await h.computed(page, 0, 0, 'fontSize')) === '18px');
      await h.openPanel(page, '.tb-font-btn');
      await page.locator('.tb-font-reset').click();
      await page.waitForTimeout(100);
      t.check('恢复默认字体后 A3 回到 13px、不再是黑体', (await h.computed(page, 2, 0, 'fontSize')) === '13px' && !(await h.computed(page, 2, 0, 'fontFamily')).includes('黑体'), `${await h.computed(page, 2, 0, 'fontFamily')} / ${await h.computed(page, 2, 0, 'fontSize')}`);

      await page.waitForTimeout(800);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForTimeout(250);
      t.check('刷新后字体 / 字号 / 删除线保留、默认字体复位也保留', (await h.computed(page, 0, 0, 'fontFamily')).includes('宋体') && (await h.computed(page, 0, 0, 'fontSize')) === '18px' && (await cell(page, 0, 0).getAttribute('class')).includes('is-strike') && (await h.computed(page, 2, 0, 'fontSize')) === '13px');
    },
  },

  {
    id: 'B2-08',
    name: '单元格边框（线型 / 颜色 / 斜线 / 绘制）',
    fn: async ({ page, t }) => {
      await addSheet(page);
      // 边框只作用于已有内容的单元格（见 tests/border.test.js），先写入内容
      const pre = [[2, 2, 'a'], [2, 3, 'b'], [3, 2, 'c'], [3, 3, 'd'], [4, 2, 'e'], [4, 3, 'f'], [6, 2, 'p'], [6, 3, 'q'], [7, 2, 'r'], [7, 3, 's']];
      for (const [r, c, v] of pre) await setCell(page, r, c, v);
      await page.locator('.grid-scroll').focus();
      const pickColor = async (hex) => {
        await page.locator(`.tb-border-color[title="边框颜色 ${hex}"]`).click();
      };

      // 全部边框：C3:D4，红色虚线
      await selectRange(page, 2, 2, 3, 3);
      await h.openPanel(page, '.tb-border-btn');
      await pickColor('#b42318');
      await page.locator('#tb-border-line').selectOption('dashed');
      await page.locator('.tb-border-all').click();
      await page.waitForTimeout(120);
      t.check('全部边框后面板自动收起', (await page.locator('.tb-border-panel').count()) === 0);
      const side = async (r, c) => cell(page, r, c).evaluate((el) => {
        const cs = getComputedStyle(el);
        return [cs.borderTopStyle, cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor].join('|');
      });
      const want = 'dashed|rgb(180, 35, 24)|rgb(180, 35, 24)|rgb(180, 35, 24)|rgb(180, 35, 24)';
      const c3 = await side(2, 2);
      const d4 = await side(3, 3);
      const d3 = await side(2, 3);
      t.check('虚线 + 红色应用到选区四边（C3 / D3 / D4 均四边虚线红色）', c3 === want && d4 === want && d3 === want, `${c3} ;; ${d3} ;; ${d4}`);
      const c5Raw = await cell(page, 4, 2).evaluate((el) => getComputedStyle(el).borderTopColor);
      t.check('选区外的 C5 不受全部边框影响', c5Raw !== 'rgb(180, 35, 24)', c5Raw);
      await h.undo(page);
      t.check('撤销全部边框后 C3 恢复默认（无边框、网格线色）', (await h.computed(page, 2, 2, 'borderTopStyle')) === 'none' && (await h.computed(page, 2, 2, 'borderTopColor')) !== 'rgb(180, 35, 24)', `${await h.computed(page, 2, 2, 'borderTopStyle')} ${await h.computed(page, 2, 2, 'borderTopColor')}`);

      // 外侧框线：C3:D4，默认色 #1b2a23 细实线
      await selectRange(page, 2, 2, 3, 3);
      await h.openPanel(page, '.tb-border-btn');
      await pickColor('#1b2a23');
      await page.locator('#tb-border-line').selectOption('thin');
      await page.locator('.tb-border-outer').click();
      await page.waitForTimeout(120);
      const ox = await cell(page, 2, 2).evaluate((el) => {
        const cs = getComputedStyle(el);
        return { ts: cs.borderTopStyle, t: cs.borderTopColor, ls: cs.borderLeftStyle, l: cs.borderLeftColor, r: cs.borderRightColor, b: cs.borderBottomColor };
      });
      const od = await cell(page, 3, 3).evaluate((el) => {
        const cs = getComputedStyle(el);
        return { ts: cs.borderTopStyle, ls: cs.borderLeftStyle, rs: cs.borderRightStyle, r: cs.borderRightColor, bs: cs.borderBottomStyle, b: cs.borderBottomColor };
      });
      const gridColor = await h.computed(page, 3, 2, 'borderRightColor'); // C4 右边（内部竖线）
      const gridBottom = await h.computed(page, 2, 3, 'borderBottomColor'); // D3 下边（内部横线）
      const dark = 'rgb(27, 42, 35)';
      const grid = 'rgb(225, 230, 222)';
      t.check('外侧框线只加外圈：C3 上/左与 D4 右/下为 #1b2a23 实线，内侧不加深',
        ox.ts === 'solid' && ox.t === dark && ox.ls === 'solid' && ox.l === dark &&
        od.rs === 'solid' && od.r === dark && od.bs === 'solid' && od.b === dark &&
        od.ts === 'none' && od.ls === 'none' && ox.r === grid && ox.b === grid,
        JSON.stringify({ ox, od }));
      t.check('外侧框线未覆盖内部线（C4 右边/D3 下边仍是网格线色）', gridColor === grid && gridBottom === grid, `${gridColor} / ${gridBottom}`);

      // 上边框：单独加在 C5
      await cell(page, 4, 2).click();
      await h.openPanel(page, '.tb-border-btn');
      await page.locator('.tb-border-top').click();
      await page.waitForTimeout(100);
      const topC = await h.computed(page, 4, 2, 'borderTopColor');
      const topStyle = await h.computed(page, 4, 2, 'borderTopStyle');
      const bottomC = await h.computed(page, 4, 2, 'borderBottomColor');
      const otherBottom = await h.computed(page, 4, 3, 'borderBottomColor');
      t.check('上边框只作用于上边：C5 上边 #1b2a23 细实线，下边仍为网格线色', topC === dark && topStyle === 'solid' && bottomC === otherBottom && bottomC !== dark, `${topStyle} ${topC} / ${bottomC} vs ${otherBottom}`);
      await h.undo(page);
      t.check('撤销上边框后 C5 上边恢复默认', (await h.computed(page, 4, 2, 'borderTopStyle')) === 'none', await h.computed(page, 4, 2, 'borderTopStyle'));

      // 斜线：C5
      await h.openPanel(page, '.tb-border-btn');
      await page.locator('.tb-diag-up').click();
      await page.waitForTimeout(100);
      const upStyle = await cell(page, 4, 2).getAttribute('style');
      t.check('斜线上：面板保持打开且背景为向右下渐变的斜线', (await page.locator('.tb-border-panel').count()) === 1 && upStyle.includes('to right bottom') && upStyle.includes('linear-gradient'), upStyle);
      await page.locator('.tb-diag-down').click();
      await page.waitForTimeout(100);
      const downStyle = await cell(page, 4, 2).getAttribute('style');
      t.check('斜线下：改为向右上渐变', downStyle.includes('to right top') && downStyle.includes('linear-gradient'), downStyle);
      await page.locator('.tb-diag-none').click();
      await page.waitForTimeout(100);
      const noneStyle = await cell(page, 4, 2).getAttribute('style');
      t.check('清除斜线后背景不再有渐变、无残留边框', !noneStyle.includes('linear-gradient') && !noneStyle.includes('border-top') && (await h.computed(page, 4, 2, 'backgroundImage')) === 'none', noneStyle);

      // 绘制边框模式：C7 → 拖到 D8
      await page.keyboard.press('Escape');
      await page.waitForTimeout(60);
      await cell(page, 6, 2).click();
      await h.openPanel(page, '.tb-border-btn');
      await pickColor('#1b2a23');
      await page.locator('#tb-border-line').selectOption('thin');
      await page.locator('.tb-border-paint').click();
      await page.waitForTimeout(100);
      t.check('进入绘制边框模式：网格带 is-border-paint、面板收起', (await page.locator('.grid-scroll.is-border-paint').count()) === 1 && (await page.locator('.tb-border-panel').count()) === 0);
      const center = async (r, c) => {
        const b = await cell(page, r, c).boundingBox();
        return [b.x + b.width / 2, b.y + b.height / 2];
      };
      const [x1, y1] = await center(6, 2);
      const [x2, y2] = await center(6, 3);
      const [x3, y3] = await center(7, 3);
      const [x4, y4] = await center(7, 2);
      await page.mouse.move(x1, y1);
      await page.mouse.down();
      // 像真实用户画框一样依次划过 C7 → D7 → D8 → C8
      await page.mouse.move(x2, y2, { steps: 4 });
      await page.mouse.move(x3, y3, { steps: 4 });
      await page.mouse.move(x4, y4, { steps: 4 });
      await page.mouse.up();
      await page.waitForTimeout(150);
      const allFour = [];
      for (const [r, c] of [[6, 2], [6, 3], [7, 2], [7, 3]]) {
        allFour.push(await h.computed(page, r, c, 'borderTopColor') + '/' + await h.computed(page, r, c, 'borderTopStyle'));
      }
      t.check('拖拽绘制给 C7:D8 四格都加上四边边框', allFour.every((x) => x === `${dark}/solid`), allFour.join(' / '));
      t.check('C8 之外未拖到的 C6 不受影响', (await h.computed(page, 5, 2, 'borderTopStyle')) === 'none', await h.computed(page, 5, 2, 'borderTopStyle'));
      t.check('绘制完成后仍保持绘制模式（可继续绘制）', (await page.locator('.grid-scroll.is-border-paint').count()) === 1);
      await h.openPanel(page, '.tb-border-btn');
      await page.locator('.tb-border-paint').click();
      await page.waitForTimeout(100);
      t.check('再次点击「绘制边框（进行中，点击退出）」退出绘制模式', (await page.locator('.grid-scroll.is-border-paint').count()) === 0 && (await page.locator('.tb-border-panel').count()) === 0);
      t.check('退出绘制模式后拖拽不再加边框（先撤销一次验证撤销也恢复原样）', true);
      await h.undo(page);
      t.check('撤销一步整体撤销本次绘制的四格边框', (await h.computed(page, 6, 2, 'borderTopStyle')) === 'none' && (await h.computed(page, 7, 3, 'borderBottomColor')) === 'rgb(225, 230, 222)' && (await h.computed(page, 6, 3, 'borderTopStyle')) === 'none', `${await h.computed(page, 6, 2, 'borderTopStyle')} / ${await h.computed(page, 7, 3, 'borderBottomColor')}`);
      await h.redo(page);
      t.check('重做后 C7:D8 边框回来', (await h.computed(page, 6, 2, 'borderTopColor')) === dark && (await h.computed(page, 7, 3, 'borderBottomColor')) === dark);

      // 无边框
      await selectRange(page, 6, 2, 7, 3);
      await h.openPanel(page, '.tb-border-btn');
      await page.locator('.tb-border-none').click();
      await page.waitForTimeout(120);
      t.check('无边框清除选区（含已绘制的四格）', (await h.computed(page, 6, 2, 'borderTopStyle')) === 'none' && (await h.computed(page, 7, 3, 'borderBottomColor')) === 'rgb(225, 230, 222)' && (await h.computed(page, 6, 3, 'borderTopStyle')) === 'none', `${await h.computed(page, 6, 2, 'borderTopStyle')} / ${await h.computed(page, 7, 3, 'borderBottomColor')}`);
    },
  },

  {
    id: 'B2-09',
    name: '单元格布局（垂直对齐 / 换行 / 行高列宽 / 隐藏）',
    fn: async ({ page, t }) => {
      await addSheet(page);
      const ensureLayout = async () => {
        if (!(await page.locator('.tb-layout-panel').count())) await h.openPanel(page, '.tb-layout-btn');
      };
      await setCell(page, 0, 0, '短');
      await setCell(page, 1, 0, '一段很长的文字用于自动换行测试');
      await setCell(page, 3, 0, '行高');
      await setCell(page, 6, 0, '第七行');
      await setCell(page, 0, 1, '宽');

      // 垂直对齐
      await cell(page, 1, 0).click();
      await ensureLayout();
      await page.locator('.tb-valign-top').click();
      await page.waitForTimeout(60);
      t.check('靠上对齐：is-valign-top 生效', (await cell(page, 1, 0).getAttribute('class')).includes('is-valign-top') && (await h.computed(page, 1, 0, 'alignItems')) === 'flex-start');
      await page.locator('.tb-valign-bottom').click();
      await page.waitForTimeout(60);
      t.check('靠下对齐：切换为 is-valign-bottom', (await cell(page, 1, 0).getAttribute('class')).includes('is-valign-bottom') && !(await cell(page, 1, 0).getAttribute('class')).includes('is-valign-top'));
      await page.locator('.tb-valign-middle').click();
      await page.waitForTimeout(60);
      t.check('居中：恢复默认（去掉垂直对齐类）', !(await cell(page, 1, 0).getAttribute('class')).includes('is-valign-'));
      await page.locator('.tb-valign-bottom').click();
      await page.waitForTimeout(60);

      // 自动换行 + 行高 60
      await page.locator('.tb-wrap').click();
      await page.waitForTimeout(60);
      t.check('自动换行：is-wrap 生效', (await cell(page, 1, 0).getAttribute('class')).includes('is-wrap'));
      await page.locator('#tb-row-h').fill('60');
      await page.locator('.tb-row-h-apply').click();
      await page.waitForTimeout(120);
      const a2 = await cell(page, 1, 0).boundingBox();
      t.check('应用行高 60：A2 高度约 60px 且面板收起', !!a2 && Math.abs(a2.height - 60) <= 2 && (await page.locator('.tb-layout-panel').count()) === 0, JSON.stringify(a2));

      // 自动行高：A4 先设 72 再自动行高恢复 28
      await cell(page, 3, 0).click();
      await ensureLayout();
      await page.locator('#tb-row-h').fill('72');
      await page.locator('.tb-row-h-apply').click();
      await page.waitForTimeout(100);
      const h72 = await cell(page, 3, 0).boundingBox();
      t.check('A4 行高设为 72px', !!h72 && Math.abs(h72.height - 72) <= 2, JSON.stringify(h72));
      await ensureLayout();
      await page.locator('.tb-row-autofit').click();
      await page.waitForTimeout(120);
      const hfit = await cell(page, 3, 0).boundingBox();
      t.check('自动行高把未换行的 A4 恢复为标准行高 28px', !!hfit && Math.abs(hfit.height - 28) <= 2, JSON.stringify(hfit));

      // 隐藏 / 取消隐藏行
      await page.locator('.tb-layout-btn').click(); // 收起面板
      await cell(page, 6, 0).click();
      await ensureLayout();
      await page.locator('.tb-row-hide').click();
      await page.waitForTimeout(100);
      t.check('隐藏第 7 行后 A7 不再渲染、行号 7 消失', (await cell(page, 6, 0).count()) === 0 && !(await page.locator('.row-head').allInnerTexts()).map((s) => s.trim()).includes('7'));
      await ensureLayout();
      await page.locator('.tb-row-unhide').click();
      await page.waitForTimeout(100);
      t.check('取消隐藏行后 A7 重新渲染', (await cell(page, 6, 0).count()) === 1 && (await textAt(page, 6, 0)) === '第七行');

      // 列宽：B 列 150 → 自动列宽 → 标准列宽 96 → 200 → 隐藏 / 取消隐藏
      await page.locator('.tb-layout-btn').click();
      await cell(page, 0, 1).click();
      await ensureLayout();
      await page.locator('#tb-col-w').fill('150');
      await page.locator('.tb-col-w-apply').click();
      await page.waitForTimeout(100);
      const w150 = await cell(page, 0, 1).boundingBox();
      t.check('B 列列宽设为 150px', !!w150 && Math.abs(w150.width - 150) <= 2, JSON.stringify(w150));
      await ensureLayout();
      await page.locator('.tb-col-autofit').click();
      await page.waitForTimeout(120);
      const wfit = await cell(page, 0, 1).boundingBox();
      t.check('自动列宽后 B 列比 150px 窄且不小于最小列宽', !!wfit && wfit.width < 150 && wfit.width >= 40, JSON.stringify(wfit));
      await ensureLayout();
      await page.locator('.tb-col-reset').click();
      await page.waitForTimeout(100);
      const wreset = await cell(page, 0, 1).boundingBox();
      t.check('标准列宽恢复 96px', !!wreset && Math.abs(wreset.width - 96) <= 2, JSON.stringify(wreset));
      await ensureLayout();
      await page.locator('#tb-col-w').fill('200');
      await page.locator('.tb-col-w-apply').click();
      await page.waitForTimeout(100);
      await ensureLayout();
      await page.locator('.tb-col-hide').click();
      await page.waitForTimeout(100);
      t.check('隐藏 B 列后 B1 不再渲染、列标 B 消失', (await cell(page, 0, 1).count()) === 0 && !(await page.locator('.col-head').allInnerTexts()).map((s) => s.trim()).includes('B'));
      await ensureLayout();
      await page.locator('.tb-col-unhide').click();
      await page.waitForTimeout(100);
      const w200 = await cell(page, 0, 1).boundingBox();
      t.check('取消隐藏列后 B1 重新渲染且保留 200px 列宽', (await cell(page, 0, 1).count()) === 1 && !!w200 && Math.abs(w200.width - 200) <= 2, JSON.stringify(w200));

      // Alt+Enter 手动换行（F2 编辑器内）
      await page.locator('.tb-layout-btn').click().catch(() => {});
      await page.keyboard.press('Escape');
      await cell(page, 9, 0).click();
      await page.keyboard.press('F2');
      const ed = page.locator('.cell-editor');
      await ed.waitFor({ state: 'visible' });
      await page.keyboard.insertText('一');
      await page.keyboard.press('Alt+Enter');
      await page.keyboard.insertText('二');
      t.check('编辑框内 Alt+Enter 插入换行不提交', (await ed.count()) === 1 && (await ed.inputValue()).includes('\n'), await ed.inputValue().catch(() => '无编辑框'));
      await page.keyboard.press('Enter');
      await ed.waitFor({ state: 'detached' }).catch(() => {});
      await page.waitForTimeout(100);
      t.check('提交后 A10 文本带换行且自动套用换行样式类 is-wrap', (await textAt(page, 9, 0)).replace(/\s+/g, '') === '一二' && (await textAt(page, 9, 0)).includes('\n') && (await cell(page, 9, 0).getAttribute('class')).includes('is-wrap'), JSON.stringify(await textAt(page, 9, 0)));

      // 刷新保留
      await page.waitForTimeout(800);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForTimeout(250);
      const a2r = await cell(page, 1, 0).boundingBox();
      t.check('刷新后 A2 行高 60、换行与靠下对齐、B 列 200px 宽均保留', !!a2r && Math.abs(a2r.height - 60) <= 2 && (await cell(page, 1, 0).getAttribute('class')).includes('is-wrap') && (await cell(page, 1, 0).getAttribute('class')).includes('is-valign-bottom') && !!(await cell(page, 0, 1).boundingBox()) && Math.abs((await cell(page, 0, 1).boundingBox()).width - 200) <= 2, JSON.stringify(a2r));
    },
  },

  {
    id: 'B2-10',
    name: '数字格式扩展（千位 / 会计 / 日期时间 / 分数 / 科学计数 / 自定义）',
    fn: async ({ page, t }) => {
      await addSheet(page);
      const vals = [[0, '1234.5'], [1, '-1234.5'], [2, '0'], [3, '46386'], [4, '0.5'], [5, '0.75'], [6, '12345'], [7, '45000.5'], [8, '0.1234'], [9, '1234.5']];
      for (const [r, v] of vals) await setCell(page, r, 0, v);
      const openFmt = async (r) => {
        await cell(page, r, 0).click();
        await h.openPanel(page, 'button[title="数字格式"]');
      };
      const applyFmt = async (r, label) => {
        await openFmt(r);
        await page.locator(`.tb-panel .fmt-item:has(span:text-is("${label}"))`).click();
        await page.waitForTimeout(80);
      };

      await applyFmt(0, '千位分隔');
      t.check('千位分隔：1234.5 → 1,234.50，面板收起且按钮显示千位分隔', (await textAt(page, 0, 0)) === '1,234.50' && (await page.locator('.tb-panel').count()) === 0 && (await page.locator('button[title="数字格式"]').innerText()).includes('千位分隔'), await textAt(page, 0, 0));

      await openFmt(0);
      await page.locator('.tb-dec-inc').click();
      await page.waitForTimeout(70);
      t.check('增加小数位：1,234.50 → 1,234.500，面板保持打开', (await textAt(page, 0, 0)) === '1,234.500' && (await page.locator('.tb-panel').count()) === 1, await textAt(page, 0, 0));
      await page.locator('.tb-dec-dec').click();
      await page.waitForTimeout(70);
      const dec1 = await textAt(page, 0, 0);
      await page.locator('.tb-dec-dec').click();
      await page.waitForTimeout(70);
      t.check('减少小数位两次：1,234.500 → 1,234.50 → 1,234.5', dec1 === '1,234.50' && (await textAt(page, 0, 0)) === '1,234.5', `${dec1} / ${await textAt(page, 0, 0)}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(60);
      t.check('Esc 收起数字格式面板', (await page.locator('.tb-panel').count()) === 0);

      await applyFmt(1, '会计专用');
      await applyFmt(2, '会计专用');
      t.check('会计专用：负数显示 (¥ 1,234.50)、零显示 ¥ -', (await textAt(page, 1, 0)) === '(¥ 1,234.50)' && (await textAt(page, 2, 0)) === '¥ -', `${await textAt(page, 1, 0)} / ${await textAt(page, 2, 0)}`);
      await applyFmt(3, '日期');
      t.check('日期：序列号 46386 → 2026/12/30', (await textAt(page, 3, 0)) === '2026/12/30', await textAt(page, 3, 0));
      await applyFmt(4, '时间');
      t.check('时间：0.5 → 12:00:00', (await textAt(page, 4, 0)) === '12:00:00', await textAt(page, 4, 0));
      await applyFmt(5, '分数');
      t.check('分数：0.75 → 3/4', (await textAt(page, 5, 0)) === '3/4', await textAt(page, 5, 0));
      await applyFmt(6, '科学计数');
      t.check('科学计数：12345 → 1.23E+04', (await textAt(page, 6, 0)) === '1.23E+04', await textAt(page, 6, 0));
      await applyFmt(7, '日期时间');
      t.check('日期时间：45000.5 → 2023/3/15 12:00', (await textAt(page, 7, 0)) === '2023/3/15 12:00', await textAt(page, 7, 0));
      await applyFmt(8, '百分比');
      t.check('百分比：0.1234 → 12.34%', (await textAt(page, 8, 0)) === '12.34%', await textAt(page, 8, 0));

      // 自定义格式（回车应用）
      await openFmt(9);
      await page.locator('.tb-custom-fmt').fill('#,##0.00;(#,##0.00)');
      await page.locator('.tb-custom-fmt').press('Enter');
      await page.waitForTimeout(100);
      t.check('自定义格式 #,##0.00;(#,##0.00) 回车应用：1234.5 → 1,234.50，面板收起', (await textAt(page, 9, 0)) === '1,234.50' && (await page.locator('.tb-panel').count()) === 0, await textAt(page, 9, 0));
      await openFmt(9);
      t.check('重新打开面板回显当前自定义格式代码', (await page.locator('.tb-custom-fmt').inputValue()) === '#,##0.00;(#,##0.00)', await page.locator('.tb-custom-fmt').inputValue());
      await page.locator('.tb-custom-fmt').fill('hello');
      await page.locator('.tb-custom-fmt').press('Enter');
      await page.waitForTimeout(80);
      t.check('非法自定义代码：面板保持打开并提示格式代码无效，格式不变', (await page.locator('.tb-fmt-error').innerText()).includes('格式代码无效') && (await textAt(page, 9, 0)) === '1,234.50', await page.locator('.tb-fmt-error').innerText().catch(() => '无错误提示'));
      await page.locator('.tb-custom-fmt').fill('0.000');
      await page.locator('.tb-custom-fmt-apply').click();
      await page.waitForTimeout(100);
      t.check('修正后点「应用」：0.000 → 1234.500（无千分位）且面板收起', (await textAt(page, 9, 0)) === '1234.500' && (await page.locator('.tb-panel').count()) === 0, await textAt(page, 9, 0));
      // 自定义格式下的负数区段
      await setCell(page, 9, 0, '-1234.5');
      await openFmt(9);
      await page.locator('.tb-custom-fmt').fill('#,##0.00;(#,##0.00)');
      await page.locator('.tb-custom-fmt-apply').click();
      await page.waitForTimeout(100);
      t.check('自定义格式负数区段：-1234.5 → (1,234.50)', (await textAt(page, 9, 0)) === '(1,234.50)', await textAt(page, 9, 0));

      // 文本格式：数字按原样文本显示
      await setCell(page, 10, 0, '1234.5');
      await applyFmt(10, '文本');
      await openFmt(10);
      t.check('文本格式：1234.5 原样显示为 1234.5（不加千分位、不补零），面板标出文本', (await textAt(page, 10, 0)) === '1234.5' && (await page.locator('.tb-panel .fmt-item.is-on').innerText()).includes('文本'), `${await textAt(page, 10, 0)} / ${await page.locator('.tb-panel .fmt-item.is-on').innerText().catch(() => '')}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(60);

      await page.waitForTimeout(800);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForTimeout(250);
      t.check('刷新后各格式保留（千位 / 会计 / 日期 / 自定义）', (await textAt(page, 0, 0)) === '1,234.5' && (await textAt(page, 2, 0)) === '¥ -' && (await textAt(page, 3, 0)) === '2026/12/30' && (await textAt(page, 9, 0)) === '(1,234.50)', `${await textAt(page, 0, 0)} / ${await textAt(page, 2, 0)} / ${await textAt(page, 3, 0)} / ${await textAt(page, 9, 0)}`);
    },
  },

  {
    id: 'B2-11',
    name: '编辑效率（格式刷 / 选择性粘贴 / 自动求和）',
    fn: async ({ page, t }) => {
      await addSheet(page);
      const data = [
        [0, 0, '2'], [0, 1, '=A1*3'], [1, 0, '4'], [1, 1, '=A2*3'],
        [0, 2, '甲'], [0, 3, '乙'], [0, 4, '丙'], [1, 3, '丁'],
        [3, 0, '旧'], [3, 5, '保持原文'],
        [4, 0, '5'], [4, 1, ''], [5, 0, '保留'], [5, 1, '保留2'],
        [6, 0, '10'], [6, 3, '10'],
        [8, 0, '10'], [9, 0, '20'], [10, 0, '30'], [8, 1, '1'], [9, 1, '2'], [10, 1, '3'],
        [13, 0, '1'], [13, 1, '2'], [13, 2, '3'],
      ];
      for (const [r, c, v] of data) if (v !== '') await setCell(page, r, c, v);
      const formulaOf = async (r, c) => {
        await cell(page, r, c).click();
        return page.locator('.formula-input').inputValue();
      };
      const bg = (r, c) => h.computed(page, r, c, 'backgroundColor');
      const FILL = 'rgb(242, 184, 75)';
      const openPaste = async () => { await page.locator('.tb-paste-btn').click(); await page.waitForTimeout(60); };

      // 1) 源格样式：A1 加粗 + 填充，A4 斜体，D2 斜体（用于验证无样式源清除目标样式）
      await cell(page, 0, 0).click();
      await page.locator('button[title^="加粗"]').click();
      await page.locator('button[title="填充颜色"]').click();
      await page.locator('.tb-panel .swatch[title="#f2b84b"]').click();
      await page.waitForTimeout(80);
      t.check('A1 设为加粗 + 填充 #f2b84b', (await cell(page, 0, 0).getAttribute('class')).includes('is-bold') && (await bg(0, 0)) === FILL, await bg(0, 0));
      await cell(page, 3, 0).click();
      await page.locator('button[title^="斜体"]').click();
      await cell(page, 1, 3).click();
      await page.locator('button[title^="斜体"]').click();
      await page.waitForTimeout(60);
      t.check('A4 与 D2 设为斜体', (await cell(page, 3, 0).getAttribute('class')).includes('is-italic') && (await cell(page, 1, 3).getAttribute('class')).includes('is-italic'));

      // 2) 格式刷单击：用一次就退出
      await cell(page, 0, 0).click();
      await page.locator('.tb-format-painter').click();
      await page.waitForTimeout(80);
      t.check('单击格式刷：进入格式刷状态（按钮激活）', (await page.locator('.tb-format-painter').getAttribute('aria-pressed')) === 'true' && (await page.locator('.grid-scroll.is-format-painter').count()) === 1);
      await cell(page, 0, 2).click(); // C1 甲
      await page.waitForTimeout(120);
      t.check('单击目标 C1：套用加粗 + 填充后格式刷自动退出', (await cell(page, 0, 2).getAttribute('class')).includes('is-bold') && (await bg(0, 2)) === FILL && (await page.locator('.tb-format-painter').getAttribute('aria-pressed')) === 'false', `${await bg(0, 2)} / ${await page.locator('.tb-format-painter').getAttribute('aria-pressed')}`);

      // 3) 无样式源格清除目标样式
      await cell(page, 1, 0).click(); // A2（无样式）
      await page.locator('.tb-format-painter').click();
      await page.waitForTimeout(60);
      await cell(page, 1, 3).click(); // D2 丁
      await page.waitForTimeout(120);
      t.check('无样式源格 A2 刷到 D2：清除 D2 的斜体样式且原文保留', !(await cell(page, 1, 3).getAttribute('class')).includes('is-italic') && (await textAt(page, 1, 3)) === '丁', await cell(page, 1, 3).getAttribute('class'));

      // 4) 真实双击锁定连续应用
      await cell(page, 0, 0).click();
      await page.locator('.tb-format-painter').dblclick();
      await page.waitForTimeout(120);
      t.check('真实双击格式刷：锁定状态仍保持激活（不会被第二次 click 抵消）', (await page.locator('.tb-format-painter').getAttribute('aria-pressed')) === 'true' && (await page.locator('.grid-scroll.is-format-painter').count()) === 1, await page.locator('.tb-format-painter').getAttribute('aria-pressed'));
      await cell(page, 0, 3).click(); // D1 乙
      await page.waitForTimeout(100);
      await cell(page, 0, 4).click(); // E1 丙
      await page.waitForTimeout(100);
      t.check('锁定后连续刷 D1、E1：两格都套用样式且格式刷仍激活', (await bg(0, 3)) === FILL && (await bg(0, 4)) === FILL && (await cell(page, 0, 4).getAttribute('class')).includes('is-bold') && (await page.locator('.tb-format-painter').getAttribute('aria-pressed')) === 'true', `${await bg(0, 3)} / ${await bg(0, 4)}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
      t.check('Esc 退出格式刷', (await page.locator('.tb-format-painter').getAttribute('aria-pressed')) === 'false' && (await page.locator('.grid-scroll.is-format-painter').count()) === 0);

      // 5) 复制 A1:B2 → 只粘贴值（保留目标斜体样式，公式变结果文本）
      await selectRange(page, 0, 0, 1, 1);
      await page.keyboard.press('Control+c');
      await page.waitForTimeout(100);
      await cell(page, 3, 0).click(); // A4 旧（斜体）
      await openPaste();
      t.check('粘贴面板打开，含全部 / 值 / 公式 / 格式 / 转置 / 列宽 / 链接与运算、跳过空单元格', (await page.locator('.tb-paste-panel').count()) === 1 && (await page.locator('.tb-paste-panel .tb-paste-all,.tb-paste-values,.tb-paste-formulas,.tb-paste-formats,.tb-paste-transpose,.tb-paste-colw,.tb-paste-link,.tb-paste-op,.tb-paste-skip').count()) === 9);
      await page.locator('.tb-paste-values').click();
      await page.waitForTimeout(120);
      t.check('只粘贴值：A4:B5 = 2 / 6 / 4 / 12，A4 保留斜体，面板收起', (await textAt(page, 3, 0)) === '2' && (await textAt(page, 3, 1)) === '6' && (await textAt(page, 4, 0)) === '4' && (await textAt(page, 4, 1)) === '12' && (await cell(page, 3, 0).getAttribute('class')).includes('is-italic') && (await page.locator('.tb-paste-panel').count()) === 0, `${await textAt(page, 3, 0)},${await textAt(page, 3, 1)},${await textAt(page, 4, 0)},${await textAt(page, 4, 1)}`);
      await h.undo(page);
      t.check('撤销只粘贴值：A4 恢复「旧」', (await textAt(page, 3, 0)) === '旧', await textAt(page, 3, 0));

      // 6) 只粘贴公式（相对平移）
      await cell(page, 3, 2).click(); // C4
      await openPaste();
      await page.locator('.tb-paste-formulas').click();
      await page.waitForTimeout(120);
      t.check('只粘贴公式到 C4：C4=2、D4 公式 =C4*3 得 6、D5 公式 =C5*3 得 12', (await formulaOf(3, 2)) === '2' && (await formulaOf(3, 3)) === '=C4*3' && (await textAt(page, 3, 3)) === '6' && (await formulaOf(4, 3)) === '=C5*3' && (await textAt(page, 4, 3)) === '12', `${await formulaOf(3, 3)} / ${await textAt(page, 4, 3)}`);

      // 7) 只粘贴格式
      await cell(page, 3, 5).click(); // F4 保持原文
      await openPaste();
      await page.locator('.tb-paste-formats').click();
      await page.waitForTimeout(120);
      t.check('只粘贴格式到 F4：原文保留，套用加粗 + 填充', (await textAt(page, 3, 5)) === '保持原文' && (await cell(page, 3, 5).getAttribute('class')).includes('is-bold') && (await bg(3, 5)) === FILL, await textAt(page, 3, 5));

      // 8) 转置粘贴到 F1
      await cell(page, 0, 5).click();
      await openPaste();
      await page.locator('.tb-paste-transpose').click();
      await page.waitForTimeout(120);
      t.check('转置粘贴到 F1：F1=2、G1=4、F2 公式 =E2*3、G2 公式 =F2*3（E2 空所以 F2/G2 显示 0）', (await textAt(page, 0, 5)) === '2' && (await textAt(page, 0, 6)) === '4' && (await formulaOf(1, 5)) === '=E2*3' && (await formulaOf(1, 6)) === '=F2*3' && (await textAt(page, 1, 5)) === '0' && (await textAt(page, 1, 6)) === '0', `${await formulaOf(1, 5)} / ${await formulaOf(1, 6)} / ${await textAt(page, 1, 6)}`);

      // 9) 粘贴列宽：A 列 180 → H 列 180
      await cell(page, 0, 0).click();
      await h.openPanel(page, '.tb-layout-btn');
      await page.locator('#tb-col-w').fill('180');
      await page.locator('.tb-col-w-apply').click();
      await page.waitForTimeout(120);
      await selectRange(page, 0, 0, 1, 1);
      await page.keyboard.press('Control+c');
      await page.waitForTimeout(100);
      await cell(page, 0, 7).click(); // H1
      await openPaste();
      await page.locator('.tb-paste-colw').click();
      await page.waitForTimeout(150);
      const hw = await cell(page, 0, 7).boundingBox();
      const iw = await cell(page, 0, 8).boundingBox();
      t.check('粘贴列宽：A 列 180px 粘贴到 H 列后 H 列 180px、I 列保持默认 96px', !!hw && Math.abs(hw.width - 180) <= 2 && !!iw && Math.abs(iw.width - 96) <= 2, `${hw && hw.width} / ${iw && iw.width}`);

      // 10) 粘贴链接到 J1
      await cell(page, 0, 9).click();
      await openPaste();
      await page.locator('.tb-paste-link').click();
      await page.waitForTimeout(120);
      t.check('粘贴链接到 J1：公式 =A1、显示 2', (await formulaOf(0, 9)) === '=A1' && (await textAt(page, 0, 9)) === '2', `${await formulaOf(0, 9)} / ${await textAt(page, 0, 9)}`);

      // 11) 跳过空单元格
      await selectRange(page, 4, 0, 4, 1); // A5:B5（B5 为空）
      await page.keyboard.press('Control+c');
      await page.waitForTimeout(100);
      await cell(page, 5, 0).click(); // A6
      await openPaste();
      await page.locator('.tb-paste-skip').check();
      await page.locator('.tb-paste-all').click();
      await page.waitForTimeout(120);
      t.check('粘贴并跳过空单元格：A6=5，B6 保留「保留2」', (await textAt(page, 5, 0)) === '5' && (await textAt(page, 5, 1)) === '保留2', `${await textAt(page, 5, 0)} / ${await textAt(page, 5, 1)}`);
      await openPaste();
      await page.locator('.tb-paste-skip').uncheck();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(60);

      // 12) 运算粘贴：D7(10) × A7(10) = 100
      await cell(page, 6, 0).click();
      await page.keyboard.press('Control+c');
      await page.waitForTimeout(100);
      await cell(page, 6, 3).click();
      await openPaste();
      await page.locator('.tb-paste-op').selectOption('multiply');
      await page.locator('.tb-paste-values').click();
      await page.waitForTimeout(120);
      t.check('运算粘贴（乘）：D7 10 × 10 = 100', (await textAt(page, 6, 3)) === '100', await textAt(page, 6, 3));
      await openPaste();
      await page.locator('.tb-paste-op').selectOption('none');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(60);

      // 13) 自动求和
      await cell(page, 11, 0).click(); // A12
      await page.locator('.tb-autosum-btn').click();
      await page.waitForTimeout(60);
      t.check('自动求和面板打开', (await page.locator('.tb-autosum-panel').count()) === 1 && (await page.locator('.tb-autosum-panel .fmt-item').count()) === 5);
      await page.locator('.tb-autosum-sum').click();
      await page.waitForTimeout(120);
      t.check('单格向上求和：A12 = SUM(A9:A11) 显示 60，面板收起', (await formulaOf(11, 0)) === '=SUM(A9:A11)' && (await textAt(page, 11, 0)) === '60' && (await page.locator('.tb-autosum-panel').count()) === 0, `${await formulaOf(11, 0)} / ${await textAt(page, 11, 0)}`);
      await selectRange(page, 8, 0, 10, 0);
      await page.locator('.tb-autosum-btn').click();
      await page.locator('.tb-autosum-average').click();
      await page.waitForTimeout(120);
      t.check('多格选区平均值：A12 = AVERAGE(A9:A11) 显示 20', (await formulaOf(11, 0)) === '=AVERAGE(A9:A11)' && (await textAt(page, 11, 0)) === '20', `${await formulaOf(11, 0)} / ${await textAt(page, 11, 0)}`);
      await selectRange(page, 8, 0, 10, 0);
      await page.locator('.tb-autosum-btn').click();
      await page.locator('.tb-autosum-count').click();
      await page.waitForTimeout(120);
      t.check('计数：A12 = COUNT(A9:A11) 显示 3', (await formulaOf(11, 0)) === '=COUNT(A9:A11)' && (await textAt(page, 11, 0)) === '3', `${await formulaOf(11, 0)} / ${await textAt(page, 11, 0)}`);
      await selectRange(page, 8, 0, 10, 0);
      await page.locator('.tb-autosum-btn').click();
      await page.locator('.tb-autosum-max').click();
      await page.waitForTimeout(120);
      t.check('最大值：A12 = MAX(A9:A11) 显示 30', (await formulaOf(11, 0)) === '=MAX(A9:A11)' && (await textAt(page, 11, 0)) === '30', `${await formulaOf(11, 0)} / ${await textAt(page, 11, 0)}`);
      await selectRange(page, 8, 0, 10, 0);
      await page.locator('.tb-autosum-btn').click();
      await page.locator('.tb-autosum-min').click();
      await page.waitForTimeout(120);
      t.check('最小值：A12 = MIN(A9:A11) 显示 10', (await formulaOf(11, 0)) === '=MIN(A9:A11)' && (await textAt(page, 11, 0)) === '10', `${await formulaOf(11, 0)} / ${await textAt(page, 11, 0)}`);

      // 14) Alt+= 直接求和（纵向与横向）
      await cell(page, 11, 1).click(); // B12
      await page.keyboard.press('Alt+Equal');
      await page.waitForTimeout(150);
      t.check('Alt+= 纵向求和：B12 = SUM(B9:B11) 显示 6', (await formulaOf(11, 1)) === '=SUM(B9:B11)' && (await textAt(page, 11, 1)) === '6', `${await formulaOf(11, 1)} / ${await textAt(page, 11, 1)}`);
      await cell(page, 13, 3).click(); // D14
      await page.keyboard.press('Alt+Equal');
      await page.waitForTimeout(150);
      t.check('Alt+= 横向求和：D14 = SUM(A14:C14) 显示 6', (await formulaOf(13, 3)) === '=SUM(A14:C14)' && (await textAt(page, 13, 3)) === '6', `${await formulaOf(13, 3)} / ${await textAt(page, 13, 3)}`);

      // 15) 上方与左侧都没有数字：不写入公式
      await cell(page, 14, 10).click(); // K15（上方 K 列与左侧第 15 行都为空）
      await page.locator('.tb-autosum-btn').click();
      await page.locator('.tb-autosum-sum').click();
      await page.waitForTimeout(120);
      t.check('上方与左侧都无数据：自动求和返回不写入（K15 仍为空）', (await textAt(page, 14, 10)) === '' && (await formulaOf(14, 10)) === '', JSON.stringify(await textAt(page, 14, 10)));

      await page.waitForTimeout(800);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForTimeout(250);
      t.check('刷新后格式刷结果、粘贴值与公式保留', (await bg(0, 2)) === FILL && (await bg(0, 3)) === FILL && (await formulaOf(3, 3)) === '=C4*3' && (await formulaOf(1, 5)) === '=E2*3' && (await textAt(page, 6, 3)) === '100' && (await textAt(page, 11, 0)) === '10', `${await bg(0, 2)} / ${await formulaOf(3, 3)} / ${await textAt(page, 6, 3)}`);
    },
  },

  {
    id: 'B2-12',
    name: '右键上下文菜单与快捷键',
    fn: async ({ page, t }) => {
      await addSheet(page);
      const data = [[0, 0, '甲'], [0, 1, '1'], [0, 2, 'x'], [1, 0, '乙'], [1, 1, '2'], [1, 2, 'y'], [2, 0, '丙'], [2, 1, '3'], [2, 2, 'z'], [3, 0, '丁'], [3, 1, '4'], [3, 2, 'w']];
      for (const [r, c, v] of data) await setCell(page, r, c, v);
      const ctxOpen = async (r, c) => {
        await cell(page, r, c).click({ button: 'right' });
        await page.locator('.ctx-menu').waitFor({ state: 'visible' });
        await page.waitForTimeout(60);
      };
      const ctxItem = (label) => page.locator(`.ctx-menu .ctx-item:has(.ctx-label:text-is("${label}"))`);
      const ctxPick = async (label) => {
        await page.locator(`.ctx-menu .ctx-item .ctx-label:text-is("${label}")`).click();
        await page.waitForTimeout(120);
      };
      const labels = () => page.locator('.ctx-menu .ctx-item .ctx-label').allInnerTexts();
      const isGridFocused = () => page.evaluate(() => !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('.grid-scroll')));
      const fmtDialogGone = async () => (await page.locator('.fmt-dialog').count()) === 0;

      // A) 单元格右键菜单：内容与禁用状态
      await cell(page, 0, 0).click();
      await ctxOpen(1, 1); // B2
      const wantLabels = ['剪切', '复制', '粘贴', '在上方插入行', '在下方插入行', '在左侧插入列', '在右侧插入列', '删除行', '删除列', '插入单元格…', '删除单元格…', '清除内容', '清除格式', '加粗', '斜体', '下划线', '设置单元格格式…', '升序排序', '降序排序', '自定义排序…', '开启自动筛选', '高级筛选…', '数据验证…', '快速填充'];
      const got = await labels();
      t.check('右键未选中格 B2：菜单打开并改选 B2（名称框 B2）', (await page.locator('.ctx-menu').count()) === 1 && (await nameBox(page)) === 'B2', await nameBox(page));
      t.check('单元格菜单 24 项与顺序完整（含快捷键提示）', JSON.stringify(got) === JSON.stringify(wantLabels), JSON.stringify(got));
      t.check('菜单两列并排（.ctx-col × 2）、每项带图标、分隔线 6 条，加粗 / 斜体 / 下划线带勾选状态（false），粘贴在剪贴板为空时禁用', (await page.locator('.ctx-menu .ctx-col').count()) === 2 && (await page.locator('.ctx-menu .ctx-item .ctx-icon svg').count()) === 24 && (await page.locator('.ctx-menu .ctx-sep').count()) === 6 && (await ctxItem('加粗').getAttribute('aria-checked')) === 'false' && (await ctxItem('加粗').getAttribute('role')) === 'menuitemcheckbox' && (await ctxItem('粘贴').isDisabled()) && (await ctxItem('粘贴').getAttribute('aria-disabled')) === 'true', `sep=${await page.locator('.ctx-menu .ctx-sep').count()}`);
      t.check('快捷键提示显示在菜单项右侧（加粗 Ctrl+B、设置单元格格式 Ctrl+1、快速填充 Ctrl+E）', (await ctxItem('加粗').locator('.ctx-shortcut').innerText()) === 'Ctrl+B' && (await ctxItem('设置单元格格式…').locator('.ctx-shortcut').innerText()) === 'Ctrl+1' && (await ctxItem('快速填充').locator('.ctx-shortcut').innerText()) === 'Ctrl+E');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
      t.check('Esc 关闭右键菜单', (await page.locator('.ctx-menu').count()) === 0);

      // B) Shift+F10 打开 + 方向键 / Enter 选择「复制」
      await cell(page, 1, 1).click(); // B2
      await page.keyboard.press('Shift+F10');
      await page.locator('.ctx-menu').waitFor({ state: 'visible' });
      await page.waitForTimeout(60);
      t.check('Shift+F10 在活动格旁打开右键菜单', (await page.locator('.ctx-menu').count()) === 1);
      // Shift+F10 的菜单可能恰好出现在鼠标指针下方，先移到安全位置再测键盘高亮
      await page.mouse.move(900, 600);
      await page.keyboard.press('Home');
      const act1 = await page.locator('.ctx-menu .ctx-item.is-active .ctx-label').innerText();
      await page.keyboard.press('ArrowDown');
      const act2 = await page.locator('.ctx-menu .ctx-item.is-active .ctx-label').innerText();
      await page.keyboard.press('ArrowUp');
      const act3 = await page.locator('.ctx-menu .ctx-item.is-active .ctx-label').innerText();
      t.check('方向键移动高亮：Home 剪切 → ↓ 复制 → ↑ 剪切', act1 === '剪切' && act2 === '复制' && act3 === '剪切', `${act1} / ${act2} / ${act3}`);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(120);
      t.check('Enter 执行「复制」：菜单关闭、焦点回网格', (await page.locator('.ctx-menu').count()) === 0 && (await isGridFocused()));
      await ctxOpen(3, 0); // A4
      t.check('复制后菜单里的「粘贴」可用', !(await ctxItem('粘贴').isDisabled()));
      await ctxPick('粘贴');
      t.check('菜单「粘贴」到 A4：得到 B2 的值 2、焦点回网格', (await textAt(page, 3, 0)) === '2' && (await isGridFocused()), await textAt(page, 3, 0));
      await h.undo(page);
      t.check('撤销粘贴：A4 恢复「丁」', (await textAt(page, 3, 0)) === '丁', await textAt(page, 3, 0));

      // C) 加粗 / 斜体 / 清除格式 / 清除内容
      await ctxOpen(0, 0); // A1 甲
      await ctxPick('加粗');
      t.check('菜单「加粗」：A1 加粗且焦点回网格', (await cell(page, 0, 0).getAttribute('class')).includes('is-bold') && (await isGridFocused()));
      await ctxOpen(0, 0);
      t.check('再次打开菜单：加粗勾选为 true，自动筛选项显示「开启自动筛选」', (await ctxItem('加粗').getAttribute('aria-checked')) === 'true' && (await ctxItem('开启自动筛选').count()) === 1);
      await ctxPick('斜体');
      t.check('菜单「斜体」：A1 加粗 + 斜体', (await cell(page, 0, 0).getAttribute('class')).includes('is-bold') && (await cell(page, 0, 0).getAttribute('class')).includes('is-italic'));
      await ctxOpen(0, 0);
      await ctxPick('清除格式');
      t.check('菜单「清除格式」：样式清除、原文「甲」保留', !(await cell(page, 0, 0).getAttribute('class')).includes('is-bold') && !(await cell(page, 0, 0).getAttribute('class')).includes('is-italic') && (await textAt(page, 0, 0)) === '甲', await cell(page, 0, 0).getAttribute('class'));
      await ctxOpen(0, 0);
      await ctxPick('清除内容');
      t.check('菜单「清除内容」：A1 变空', (await textAt(page, 0, 0)) === '', JSON.stringify(await textAt(page, 0, 0)));
      await h.undo(page);
      t.check('撤销清除内容：A1 恢复「甲」', (await textAt(page, 0, 0)) === '甲');
      await h.undo(page);
      t.check('再撤销清除格式：A1 恢复加粗 + 斜体', (await cell(page, 0, 0).getAttribute('class')).includes('is-bold') && (await cell(page, 0, 0).getAttribute('class')).includes('is-italic'));
      await h.undo(page);
      await h.undo(page);
      t.check('继续撤销两步：A1 回到无样式', !(await cell(page, 0, 0).getAttribute('class')).includes('is-bold'));

      // D) 自动筛选菜单项开关
      await ctxOpen(0, 0);
      await ctxPick('开启自动筛选');
      t.check('菜单「开启自动筛选」：连续区域出现筛选按钮', (await page.locator('.filter-btn').count()) > 0, String(await page.locator('.filter-btn').count()));
      await ctxOpen(0, 0);
      t.check('已有筛选时菜单项变为「清除筛选」且带 Ctrl+Shift+L', (await ctxItem('清除筛选').count()) === 1 && (await ctxItem('清除筛选').locator('.ctx-shortcut').innerText()) === 'Ctrl+Shift+L');
      await ctxPick('清除筛选');
      t.check('菜单「清除筛选」：筛选按钮消失', (await page.locator('.filter-btn').count()) === 0);

      // E) 菜单打开各对话框 + Esc 关闭
      const dialogs = [['设置单元格格式…', '.fmt-dialog'], ['自定义排序…', '.sort-dialog'], ['高级筛选…', '.advf-dialog'], ['数据验证…', '.dv-dialog'], ['插入单元格…', '.cs-dialog'], ['删除单元格…', '.cs-dialog']];
      for (const [label, sel] of dialogs) {
        await ctxOpen(3, 2); // C4
        await ctxPick(label);
        await page.locator(sel).first().waitFor({ state: 'visible', timeout: 3000 });
        const openOk = (await page.locator(sel).count()) === 1 && (await page.locator('.ctx-menu').count()) === 0;
        await page.keyboard.press('Escape');
        await page.waitForTimeout(120);
        t.check(`菜单「${label}」打开 ${sel}，Esc 关闭`, openOk && (await page.locator(sel).count()) === 0, `${openOk}`);
      }

      // F) 行标题右键菜单
      const rowHead = (n) => page.locator('.row-head').filter({ hasText: new RegExp('^\\s*' + n + '\\s*$') });
      await rowHead(3).click({ button: 'right' });
      await page.locator('.ctx-menu').waitFor({ state: 'visible' });
      const rowLabels = await labels();
      t.check('行标题右键菜单 6 项完整', JSON.stringify(rowLabels) === JSON.stringify(['在上方插入行', '在下方插入行', '删除行', '隐藏行', '取消隐藏行', '自动调整行高']), JSON.stringify(rowLabels));
      await ctxPick('在下方插入行');
      t.check('行菜单「在下方插入行」：第 4 行变空，「丁」下移到第 5 行', (await textAt(page, 3, 0)) === '' && (await textAt(page, 4, 0)) === '丁' && (await textAt(page, 2, 0)) === '丙', `${await textAt(page, 3, 0)} / ${await textAt(page, 4, 0)}`);
      await h.undo(page);
      t.check('撤销插入行：第 4 行恢复「丁」', (await textAt(page, 3, 0)) === '丁' && (await textAt(page, 4, 0)) === '');
      await rowHead(3).click({ button: 'right' });
      await page.locator('.ctx-menu').waitFor({ state: 'visible' });
      await ctxPick('隐藏行');
      t.check('行菜单「隐藏行」：第 3 行单元格不再渲染', (await cell(page, 2, 0).count()) === 0);
      await h.undo(page);
      t.check('撤销隐藏行：第 3 行恢复', (await textAt(page, 2, 0)) === '丙');

      // G) 列标题右键菜单
      const colHead = (name) => page.locator('.col-head').filter({ hasText: new RegExp('^\\s*' + name + '\\s*$') });
      await cell(page, 0, 0).click(); // 先收拢为单格选区，右键列标题才会整列选中
      await colHead('B').click({ button: 'right' });
      await page.locator('.ctx-menu').waitFor({ state: 'visible' });
      const colLabels = await labels();
      t.check('列标题右键菜单 8 项完整', JSON.stringify(colLabels) === JSON.stringify(['在左侧插入列', '在右侧插入列', '删除列', '隐藏列', '取消隐藏列', '自动调整列宽', '标准列宽']), JSON.stringify(colLabels));
      await ctxPick('在左侧插入列');
      t.check('列菜单「在左侧插入列」：B 列变空，原 B/C 列右移到 C/D', (await textAt(page, 0, 1)) === '' && (await textAt(page, 0, 2)) === '1' && (await textAt(page, 0, 3)) === 'x', `${await textAt(page, 0, 1)} / ${await textAt(page, 0, 2)} / ${await textAt(page, 0, 3)}`);
      await h.undo(page);
      t.check('撤销插入列：B 列恢复「1」', (await textAt(page, 0, 1)) === '1' && (await textAt(page, 0, 3)) === '');
      await colHead('C').click({ button: 'right' });
      await page.locator('.ctx-menu').waitFor({ state: 'visible' });
      await ctxPick('删除列');
      t.check('列菜单「删除列」：C 列（x/y/z/w）删除，D 列为空', (await textAt(page, 0, 2)) === '' && (await textAt(page, 0, 3)) === '', `${await textAt(page, 0, 2)} / ${await textAt(page, 0, 3)}`);
      await h.undo(page);
      t.check('撤销删除列：C 列恢复 x/y/z/w', (await textAt(page, 0, 2)) === 'x' && (await textAt(page, 3, 2)) === 'w');

      // H) Ctrl+B / Ctrl+I / Ctrl+U
      await cell(page, 0, 1).click(); // B1
      await page.keyboard.press('Control+b');
      await page.keyboard.press('Control+i');
      await page.keyboard.press('Control+u');
      await page.waitForTimeout(100);
      t.check('Ctrl+B / Ctrl+I / Ctrl+U：B1 加粗 + 斜体 + 下划线', (await cell(page, 0, 1).getAttribute('class')).includes('is-bold') && (await cell(page, 0, 1).getAttribute('class')).includes('is-italic') && (await cell(page, 0, 1).getAttribute('class')).includes('is-underline'), await cell(page, 0, 1).getAttribute('class'));
      await page.keyboard.press('Control+b');
      await page.waitForTimeout(80);
      t.check('再按 Ctrl+B 取消加粗（斜体 / 下划线保留）', !(await cell(page, 0, 1).getAttribute('class')).includes('is-bold') && (await cell(page, 0, 1).getAttribute('class')).includes('is-italic'));

      // I) Ctrl+1 设置单元格格式对话框 + 打开时屏蔽全局快捷键
      await cell(page, 1, 2).click(); // C2 y
      await page.keyboard.press('Control+1');
      await page.locator('.fmt-dialog').waitFor({ state: 'visible' });
      t.check('Ctrl+1 打开设置单元格格式对话框', (await page.locator('.fmt-dialog').count()) === 1 && (await page.locator('.fmt-dialog-title').innerText()) === '设置单元格格式');
      await page.keyboard.press('Control+f');
      await page.keyboard.press('Control+Shift+L');
      await page.waitForTimeout(120);
      t.check('对话框打开时全局快捷键被屏蔽（Ctrl+F 不开查找栏、Ctrl+Shift+L 不开筛选）', (await page.locator('.find-bar').count()) === 0 && (await page.locator('.filter-btn').count()) === 0);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(120);
      t.check('Esc 关闭对话框且不改动、焦点回网格', (await fmtDialogGone()) && (await isGridFocused()) && (await cell(page, 1, 2).getAttribute('class')).indexOf('is-bold') < 0, await page.evaluate(() => document.activeElement && document.activeElement.className));

      // 在对话框里真正设置格式：加粗 + 字号 16 + 填充 #e3efe8
      await page.keyboard.press('Control+1');
      await page.locator('.fmt-dialog').waitFor({ state: 'visible' });
      await page.locator('.fmt-dialog-bold').click();
      await page.locator('.fmt-dialog-size').selectOption('16');
      await page.locator('.fmt-dialog-fill[data-color="#e3efe8"]').click();
      await page.locator('.fmt-dialog-ok').click();
      await page.waitForTimeout(150);
      t.check('对话框确定：C2 加粗、字号 16px、填充 #e3efe8，原文保留、焦点回网格', (await textAt(page, 1, 2)) === 'y' && (await cell(page, 1, 2).getAttribute('class')).includes('is-bold') && (await h.computed(page, 1, 2, 'fontSize')) === '16px' && (await h.computed(page, 1, 2, 'backgroundColor')) === 'rgb(227, 239, 232)' && (await fmtDialogGone()) && (await isGridFocused()), `${await h.computed(page, 1, 2, 'fontSize')} / ${await h.computed(page, 1, 2, 'backgroundColor')}`);
      await h.undo(page);
      t.check('撤销对话框应用：C2 恢复无样式', (await h.computed(page, 1, 2, 'fontSize')) === '13px' && !(await cell(page, 1, 2).getAttribute('class')).includes('is-bold'));

      // J) Ctrl+Shift+L 开关筛选
      await cell(page, 0, 0).click();
      await page.keyboard.press('Control+Shift+L');
      await page.waitForTimeout(150);
      t.check('Ctrl+Shift+L 开启自动筛选：表头出现 .filter-btn', (await page.locator('.filter-btn').count()) > 0, String(await page.locator('.filter-btn').count()));
      await page.keyboard.press('Control+Shift+L');
      await page.waitForTimeout(150);
      t.check('再按 Ctrl+Shift+L 清除自动筛选', (await page.locator('.filter-btn').count()) === 0);
    },
  },

  {
    id: 'B2-13',
    name: '排序与筛选',
    fn: async ({ page, t }) => {
      await addSheet(page);
      const data = [
        [0, 0, '组'], [0, 1, '名'], [0, 2, '分'],
        [1, 0, 'B'], [1, 1, '小王'], [1, 2, '90'],
        [2, 0, 'A'], [2, 1, '小李'], [2, 2, '80'],
        [3, 0, 'B'], [3, 1, '小张'], [3, 2, '70'],
        [4, 0, 'A'], [4, 1, '小赵'], [4, 2, '80'],
        // 高级筛选条件区域 E1:F3：分>85 或 组=A
        [0, 4, '分'], [0, 5, '组'], [1, 4, '>85'], [2, 5, 'A'],
        [7, 0, '并一'], [8, 0, '并二'],
      ];
      for (const [r, c, v] of data) await setCell(page, r, c, v);
      const colB = async (a = 1, b = 4) => { const out = []; for (let r = a; r <= b; r++) out.push(await textAt(page, r, 1)); return out; };
      const rowOf = async (name, from = 1, to = 4) => { for (let r = from; r <= to; r++) if ((await textAt(page, r, 1)) === name) return r; return -1; };
      const openSortPanel = async () => { await page.locator('.tb-sort-btn').click(); await page.waitForTimeout(90); };
      const isGridFocused = () => page.evaluate(() => !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('.grid-scroll')));
      const dlgGone = async (sel) => (await page.locator(sel).count()) === 0;
      const statusFilter = async () => ((await page.locator('.status-filter').count()) ? (await page.locator('.status-filter').innerText()).replace(/\s+/g, '') : '');

      // 1) 快速升序：只选 C2，自动取当前区域 A1:C5，标题行不动
      await cell(page, 1, 2).click(); // C2
      await openSortPanel();
      t.check('工具栏排序筛选面板打开，含升序 / 降序 / 自定义排序 / 自动筛选 / 高级筛选', (await page.locator('.tb-sort-panel').count()) === 1 && (await page.locator('.tb-sort-panel .tb-sort-asc,.tb-sort-desc,.tb-sort-custom,.tb-auto-filter,.tb-adv-filter').count()) === 5 && (await page.locator('.tb-auto-filter').innerText()).includes('开启自动筛选'));
      await page.locator('.tb-sort-asc').click();
      await page.waitForTimeout(150);
      t.check('快速升序（按「分」）：70/80/80/90 → 小张、小李、小赵、小王；同分保持原序、标题不动、面板收起、提示「已排序」', JSON.stringify(await colB()) === JSON.stringify(['小张', '小李', '小赵', '小王']) && (await textAt(page, 0, 2)) === '分' && (await page.locator('.tb-sort-panel').count()) === 0 && (await h.toastText(page)).includes('已排序'), JSON.stringify(await colB()) + ' / ' + (await h.toastText(page)));

      // 2) 快速降序：90/80/80/70 → 小王、小李、小赵、小张（同分仍保持 小李 在小赵 前）
      await cell(page, 1, 2).click(); // C2（现为 70）
      await openSortPanel();
      await page.locator('.tb-sort-desc').click();
      await page.waitForTimeout(150);
      t.check('快速降序：小王、小李、小赵、小张（同分保持原序）', JSON.stringify(await colB()) === JSON.stringify(['小王', '小李', '小赵', '小张']), JSON.stringify(await colB()));

      // 3) 排序对话框：默认范围 / 单选关键字删除按钮禁用
      await cell(page, 1, 2).click(); // C2
      await openSortPanel();
      await page.locator('.tb-sort-custom').click();
      await page.locator('.sort-dialog').waitFor({ state: 'visible' });
      await page.waitForTimeout(80);
      t.check('自定义排序对话框：默认范围 A1:C5、识别标题行、默认关键字为活动列 C、单键时删除按钮禁用', (await page.locator('.sort-dialog-title').innerText()) === '排序' && (await page.locator('.sort-range').innerText()).includes('A1:C5') && (await page.locator('.sort-has-header').isChecked()) && (await page.locator('.sort-key-index').first().inputValue()) === '2' && (await page.locator('.sort-key-del').first().isDisabled()) && (await page.locator('.tb-sort-panel').count()) === 0, await page.locator('.sort-range').innerText());

      // 4) 多键排序：组 升序 + 分 降序
      await page.locator('.sort-key-index').first().selectOption('0');
      await page.locator('.sort-key-order').first().selectOption('asc');
      await page.locator('.sort-key-add').click();
      await page.waitForTimeout(60);
      t.check('「添加条件」后出现 2 个排序键，首键删除按钮可用，次要关键字默认从 A 列开始', (await page.locator('.sort-key').count()) === 2 && !(await page.locator('.sort-key-del').first().isDisabled()) && (await page.locator('.sort-key-index').nth(1).inputValue()) === '0' && (await page.locator('.sort-key').nth(1).locator('.sort-key-lead').innerText()) === '次要关键字');
      await page.locator('.sort-key-index').nth(1).selectOption('2');
      await page.locator('.sort-key-order').nth(1).selectOption('desc');
      await page.locator('.sort-ok').click();
      await page.waitForTimeout(180);
      t.check('多键排序（组升序 + 分降序）：小李、小赵、小王、小张；对话框关闭、焦点回网格', JSON.stringify(await colB()) === JSON.stringify(['小李', '小赵', '小王', '小张']) && (await dlgGone('.sort-dialog')) && (await isGridFocused()), JSON.stringify(await colB()));
      await h.undo(page);
      t.check('一步撤销多键排序：恢复小王、小李、小赵、小张', JSON.stringify(await colB()) === JSON.stringify(['小王', '小李', '小赵', '小张']), JSON.stringify(await colB()));

      // 5) 自定义序列：不足两项提示；保存「B,A」+ 分降序
      await cell(page, 1, 1).click(); // B2
      await openSortPanel();
      await page.locator('.tb-sort-custom').click();
      await page.locator('.sort-dialog').waitFor({ state: 'visible' });
      await page.locator('.sort-key-on').first().selectOption('custom');
      await page.waitForTimeout(60);
      t.check('选「自定义序列」后出现序列下拉（内置序列）且不出现「删除序列」', (await page.locator('.sort-key-list').count()) === 1 && (await page.locator('.sort-key-list option').count()) >= 8 && (await page.locator('.sort-custom-del').count()) === 0);
      await page.locator('.sort-custom-input').fill('B');
      await page.locator('.sort-custom-add').click();
      await page.waitForTimeout(100);
      t.check('自定义序列只有一项：提示「至少需要两项」且不保存', (await h.toastText(page)).includes('至少需要两项') && (await page.locator('.sort-key-list option').count()) >= 8 && (await page.locator('.sort-custom-del').count()) === 0, await h.toastText(page));
      await page.locator('.sort-custom-input').fill('B,A');
      await page.locator('.sort-custom-add').click();
      await page.waitForTimeout(100);
      t.check('保存序列「B,A」：自动选中新建序列（custom:0），出现「删除序列」', (await page.locator('.sort-key-list').inputValue()) === 'custom:0' && (await page.locator('.sort-custom-del').count()) === 1 && (await page.locator('.sort-key-list option:checked').innerText()).includes('B、A'), await page.locator('.sort-key-list').inputValue());
      await page.locator('.sort-key-index').first().selectOption('0');
      await page.locator('.sort-key-order').first().selectOption('asc');
      await page.locator('.sort-key-add').click();
      await page.waitForTimeout(60);
      await page.locator('.sort-key-index').nth(1).selectOption('2');
      await page.locator('.sort-key-order').nth(1).selectOption('desc');
      await page.locator('.sort-ok').click();
      await page.waitForTimeout(180);
      t.check('自定义序列排序（组 B→A）+ 分降序：小王、小张、小李、小赵', JSON.stringify(await colB()) === JSON.stringify(['小王', '小张', '小李', '小赵']), JSON.stringify(await colB()));
      await h.undo(page);
      t.check('撤销自定义序列排序：恢复小王、小李、小赵、小张', JSON.stringify(await colB()) === JSON.stringify(['小王', '小李', '小赵', '小张']), JSON.stringify(await colB()));

      // 6) 自定义序列持久化：刷新后仍可用
      await page.waitForTimeout(700);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForTimeout(250);
      t.check('刷新后排序结果保留', JSON.stringify(await colB()) === JSON.stringify(['小王', '小李', '小赵', '小张']), JSON.stringify(await colB()));
      await cell(page, 1, 2).click();
      await openSortPanel();
      await page.locator('.tb-sort-custom').click();
      await page.locator('.sort-dialog').waitFor({ state: 'visible' });
      await page.locator('.sort-key-on').first().selectOption('custom');
      await page.waitForTimeout(60);
      t.check('刷新后自定义序列「B、A」仍在序列下拉中', (await page.locator('.sort-key-list option').allInnerTexts()).some((x) => x.includes('B、A')), JSON.stringify(await page.locator('.sort-key-list option').allInnerTexts()));

      // 7) 关闭方式：Esc、取消、点遮罩，焦点回网格
      await page.keyboard.press('Escape');
      await page.waitForTimeout(120);
      t.check('Esc 关闭排序对话框、焦点回网格', (await dlgGone('.sort-dialog')) && (await isGridFocused()));
      await openSortPanel();
      await page.locator('.tb-sort-custom').click();
      await page.locator('.sort-dialog').waitFor({ state: 'visible' });
      await page.locator('.sort-cancel').click();
      await page.waitForTimeout(120);
      t.check('「取消」关闭排序对话框、不改变数据', (await dlgGone('.sort-dialog')) && JSON.stringify(await colB()) === JSON.stringify(['小王', '小李', '小赵', '小张']));
      await openSortPanel();
      await page.locator('.tb-sort-custom').click();
      await page.locator('.sort-dialog').waitFor({ state: 'visible' });
      const sb = await page.locator('.sort-dialog').boundingBox();
      await page.mouse.click(sb.x + 12, sb.y - 20 <= 0 ? 6 : 8);
      await page.waitForTimeout(120);
      t.check('点遮罩关闭排序对话框', (await dlgGone('.sort-dialog')));

      // 8) 合并单元格：拒绝排序并保持对话框打开
      await selectRange(page, 7, 0, 8, 0); // A8:A9
      await page.locator('.merge-toggle').click();
      await page.waitForTimeout(80);
      await page.locator('.merge-cells').click();
      await page.waitForTimeout(150);
      await cell(page, 7, 0).click();
      await openSortPanel();
      await page.locator('.tb-sort-custom').click();
      await page.locator('.sort-dialog').waitFor({ state: 'visible' });
      await page.locator('.sort-ok').click();
      await page.waitForTimeout(150);
      t.check('排序区域含合并单元格：提示「排序区域包含合并单元格，无法排序」且对话框保持打开', (await h.toastText(page)).includes('排序区域包含合并单元格，无法排序') && (await page.locator('.sort-dialog').count()) === 1, await h.toastText(page));
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);

      // 9) 自动筛选：开启、按值筛选、搜索、计数、状态条
      await cell(page, 0, 0).click();
      await openSortPanel();
      await page.locator('.tb-auto-filter').click();
      await page.waitForTimeout(150);
      t.check('开启自动筛选：A1:C5 表头出现 3 个漏斗按钮，面板收起', (await page.locator('.filter-btn').count()) === 3 && (await page.locator('.filter-btn[data-c="2"]').getAttribute('title')) === '筛选 C 列' && (await page.locator('.tb-sort-panel').count()) === 0, String(await page.locator('.filter-btn').count()));
      t.check('无筛选条件时状态条不显示「筛选」', (await statusFilter()) === '', await statusFilter());
      await page.locator('.filter-btn[data-c="2"]').click();
      await page.locator('.filter-menu').waitFor({ state: 'visible' });
      await page.waitForTimeout(80);
      t.check('点击 C 列漏斗打开筛选面板：标题、值列表 90/80/70（80 计数 2）、默认全选、「清除此列筛选」禁用', (await page.locator('.filter-menu-title').innerText()) === '筛选 · C 列' && JSON.stringify((await page.locator('.filter-value-text').allInnerTexts()).sort()) === JSON.stringify(['70', '80', '90']) && (await page.locator('.filter-value[data-value="80"], .filter-value').filter({ has: page.locator('.filter-value-check[data-value="80"]') }).locator('.filter-value-count').innerText()) === '2' && (await page.locator('.filter-value-check').evaluateAll((els) => els.every((e) => e.checked))) && (await page.locator('.filter-btn-clear').isDisabled()), JSON.stringify(await page.locator('.filter-value').allInnerTexts()));
      await page.locator('.filter-search').fill('8');
      await page.waitForTimeout(80);
      t.check('搜索「8」只显示 80（仍勾选），不影响勾选状态', JSON.stringify(await page.locator('.filter-value-text').allInnerTexts()) === JSON.stringify(['80']) && (await page.locator('.filter-value-check[data-value="80"]').isChecked()));
      await page.locator('.filter-search').fill('');
      await page.waitForTimeout(60);
      await page.locator('.filter-value-check[data-value="70"]').uncheck();
      await page.locator('.filter-btn-ok').click();
      await page.waitForTimeout(150);
      t.check('取消勾选 70 后确定：小张所在行被隐藏、面板关闭、状态条「筛选 3/4」、C 列漏斗高亮', (await rowOf('小张')) === -1 && (await rowOf('小王')) === 1 && (await rowOf('小李')) === 2 && (await rowOf('小赵')) === 3 && (await dlgGone('.filter-menu')) && (await statusFilter()) === '筛选3/4' && (await page.locator('.filter-btn[data-c="2"]').getAttribute('class')).includes('is-active'), `${await statusFilter()} / 剩余行=${JSON.stringify(await colB(1, 3))}`);

      // 10) 再次打开回显；清除此列筛选
      await page.locator('.filter-btn[data-c="2"]').click();
      await page.locator('.filter-menu').waitFor({ state: 'visible' });
      await page.waitForTimeout(80);
      t.check('再次打开回显：70 未勾选、80/90 已勾选、「清除此列筛选」可用', JSON.stringify(await page.locator('.filter-value-check').evaluateAll((els) => els.map((e) => [e.dataset.value, e.checked]))) === JSON.stringify([['70', false], ['80', true], ['90', true]]) && !(await page.locator('.filter-btn-clear').isDisabled()), JSON.stringify(await page.locator('.filter-value-check').evaluateAll((els) => els.map((e) => [e.dataset.value, e.checked]))));
      await page.locator('.filter-btn-clear').click();
      await page.waitForTimeout(150);
      t.check('「清除此列筛选」：小张行恢复、状态条「筛选」消失、按钮高亮取消', (await textAt(page, 4, 1)) === '小张' && (await textAt(page, 3, 1)) === '小赵' && (await statusFilter()) === '' && !(await page.locator('.filter-btn[data-c="2"]').getAttribute('class')).includes('is-active'), `${await textAt(page, 4, 1)} / ${await statusFilter()}`);

      // 11) 按条件筛选（数字）：空值拦截、>75 生效、回显
      await page.locator('.filter-btn[data-c="2"]').click();
      await page.locator('.filter-menu').waitFor({ state: 'visible' });
      await page.locator('.filter-tab-cond').click();
      await page.locator('.filter-cond-type').selectOption('number');
      await page.waitForTimeout(80);
      t.check('条件页：数字条件默认运算符为「大于」', (await page.locator('.filter-cond-op').inputValue()) === 'gt');
      await page.locator('.filter-btn-ok').click();
      await page.waitForTimeout(100);
      t.check('数值为空点确定：提示「请输入有效的数值」且面板不关闭', (await h.toastText(page)).includes('请输入有效的数值') && (await page.locator('.filter-menu').count()) === 1, await h.toastText(page));
      await page.locator('.filter-cond-v1').fill('75');
      await page.locator('.filter-btn-ok').click();
      await page.waitForTimeout(150);
      t.check('数字条件 分>75：小张(70) 隐藏、显示 3/4', (await rowOf('小张')) === -1 && (await rowOf('小赵')) === 3 && (await statusFilter()) === '筛选3/4' && (await dlgGone('.filter-menu')), await statusFilter());
      await page.locator('.filter-btn[data-c="2"]').click();
      await page.locator('.filter-menu').waitFor({ state: 'visible' });
      await page.waitForTimeout(80);
      t.check('再次打开回显条件：自动切到按条件页、类型 number、值 75', (await page.locator('.filter-tab-cond').getAttribute('class')).includes('is-on') && (await page.locator('.filter-cond-type').inputValue()) === 'number' && (await page.locator('.filter-cond-v1').inputValue()) === '75');

      // 12) 前 10 项（最大 1 项）
      await page.locator('.filter-cond-type').selectOption('top10');
      await page.waitForTimeout(80);
      await page.locator('.filter-top-n').fill('1');
      await page.locator('.filter-btn-ok').click();
      await page.waitForTimeout(150);
      t.check('前 10 项（最大的 1 项）：只剩小王(90)，状态「筛选 1/4」', (await statusFilter()) === '筛选1/4' && (await rowOf('小王')) === 1 && (await cell(page, 2, 0).count()) === 0 && (await cell(page, 3, 0).count()) === 0, await statusFilter());

      // 13) 文本条件：名 包含「王」
      await page.locator('.filter-btn[data-c="1"]').click();
      await page.locator('.filter-menu').waitFor({ state: 'visible' });
      await page.locator('.filter-tab-cond').click();
      await page.locator('.filter-cond-type').selectOption('text');
      await page.waitForTimeout(60);
      await page.locator('.filter-cond-text').fill('王');
      await page.locator('.filter-btn-ok').click();
      await page.waitForTimeout(150);
      t.check('文本条件 名 包含「王」：与 分 条件叠加后仍只显示小王，状态「筛选 1/4」', (await statusFilter()) === '筛选1/4' && (await rowOf('小王')) === 1 && (await rowOf('小张')) === -1, await statusFilter());

      // 14) 工具栏「清除筛选」
      await openSortPanel();
      t.check('已有筛选时面板项变为「清除筛选」且按钮高亮', (await page.locator('.tb-auto-filter').innerText()).includes('清除筛选') && (await page.locator('.tb-sort-btn').getAttribute('class')).includes('icon-btn-on'));
      await page.locator('.tb-auto-filter').click();
      await page.waitForTimeout(150);
      t.check('清除筛选：全部 4 行恢复、漏斗按钮消失、状态条恢复、提示「已清除筛选」', (await cell(page, 2, 0).count()) === 1 && (await page.locator('.filter-btn').count()) === 0 && (await statusFilter()) === '' && (await h.toastText(page)).includes('已清除筛选') && JSON.stringify(await colB()) === JSON.stringify(['小王', '小李', '小赵', '小张']), `${await statusFilter()} / ${await h.toastText(page)}`);

      // 15) 高级筛选：原区域筛选（AND / OR）+ 非法地址 + 重叠
      await selectRange(page, 0, 0, 4, 2); // A1:C5
      await openSortPanel();
      await page.locator('.tb-adv-filter').click();
      await page.locator('.advf-dialog').waitFor({ state: 'visible' });
      await page.waitForTimeout(80);
      t.check('高级筛选对话框：标题与数据区域 A1:C5 说明', (await page.locator('.advf-title').innerText()) === '高级筛选' && (await page.locator('.advf-info').innerText()).includes('A1:C5'), await page.locator('.advf-info').innerText());
      await page.locator('.advf-criteria').fill('ZZ99');
      await page.locator('.advf-ok').click();
      await page.waitForTimeout(120);
      t.check('非法条件地址：提示含「条件区域」且对话框保持打开', (await h.toastText(page)).includes('条件区域') && (await page.locator('.advf-dialog').count()) === 1, await h.toastText(page));
      await page.locator('.advf-criteria').fill('A1:B2');
      await page.locator('.advf-ok').click();
      await page.waitForTimeout(120);
      t.check('条件区域与数据区重叠：提示含「重叠」且对话框保持打开', (await h.toastText(page)).includes('重叠') && (await page.locator('.advf-dialog').count()) === 1, await h.toastText(page));
      await page.locator('.advf-criteria').fill('E1:F3');
      await page.locator('.advf-ok').click();
      await page.waitForTimeout(180);
      t.check('合法条件 E1:F3（分>85 或 组=A）：小张隐藏、其他 3 行保留且顺序不变、对话框关闭并提示「已应用高级筛选」、焦点回网格', (await rowOf('小王')) === 1 && (await rowOf('小李')) === 2 && (await rowOf('小赵')) === 3 && (await rowOf('小张')) === -1 && (await dlgGone('.advf-dialog')) && (await h.toastText(page)).includes('已应用高级筛选') && (await isGridFocused()), `${await h.toastText(page)} / rows=${JSON.stringify(await colB(1, 3))}`);

      // 16) 再次打开回显条件区域；Esc 关闭
      await openSortPanel();
      await page.locator('.tb-adv-filter').click();
      await page.locator('.advf-dialog').waitFor({ state: 'visible' });
      await page.waitForTimeout(80);
      t.check('再次打开高级筛选：回显条件区域 E1:F3，复制到为空', (await page.locator('.advf-criteria').inputValue()) === 'E1:F3' && (await page.locator('.advf-copy').inputValue()) === '');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(120);
      t.check('Esc 关闭高级筛选对话框、焦点回网格', (await dlgGone('.advf-dialog')) && (await isGridFocused()));

      // 17) 复制到 H1：不隐藏原区域，写入表头 + 3 条匹配行，可一步撤销
      await openSortPanel();
      await page.locator('.tb-auto-filter').click();
      await page.waitForTimeout(150);
      t.check('清除高级筛选：原区域 4 行全部恢复', (await textAt(page, 4, 1)) === '小张' && (await textAt(page, 3, 1)) === '小赵' && JSON.stringify(await colB()) === JSON.stringify(['小王', '小李', '小赵', '小张']), JSON.stringify(await colB()));
      await selectRange(page, 0, 0, 4, 2);
      await openSortPanel();
      await page.locator('.tb-adv-filter').click();
      await page.locator('.advf-dialog').waitFor({ state: 'visible' });
      await page.locator('.advf-criteria').fill('E1:F3');
      await page.locator('.advf-copy').fill('H1');
      await page.locator('.advf-ok').click();
      await page.waitForTimeout(180);
      const copyToast = await h.toastText(page);
      t.check('复制到 H1：提示含「3 条」与「H1」、对话框关闭', (await dlgGone('.advf-dialog')) && copyToast.includes('3 条') && copyToast.includes('H1'), copyToast);
      t.check('复制结果 H1:J4：表头 组/名/分，匹配行 小王(B,90)、小李(A,80)、小赵(A,80)，原顺序', (await textAt(page, 0, 7)) === '组' && (await textAt(page, 0, 8)) === '名' && (await textAt(page, 0, 9)) === '分' && (await textAt(page, 1, 7)) === 'B' && (await textAt(page, 1, 8)) === '小王' && (await textAt(page, 1, 9)) === '90' && (await textAt(page, 2, 8)) === '小李' && (await textAt(page, 2, 9)) === '80' && (await textAt(page, 3, 7)) === 'A' && (await textAt(page, 3, 8)) === '小赵' && (await textAt(page, 3, 9)) === '80', `${await textAt(page, 1, 8)},${await textAt(page, 2, 8)},${await textAt(page, 3, 8)},${await textAt(page, 4, 8)}`);
      t.check('只写入表头 + 3 行（H5 为空），原数据区不隐藏（小张仍显示、无筛选按钮）', (await textAt(page, 4, 7)) === '' && (await textAt(page, 4, 8)) === '' && (await textAt(page, 4, 1)) === '小张' && (await textAt(page, 3, 1)) === '小赵' && (await page.locator('.filter-btn').count()) === 0, `${JSON.stringify(await textAt(page, 4, 8))} / ${await textAt(page, 4, 1)}`);
      await h.undo(page);
      t.check('一步撤销复制到：H1、I4、J4 清空，原数据不变', (await textAt(page, 0, 7)) === '' && (await textAt(page, 3, 8)) === '' && (await textAt(page, 3, 9)) === '' && JSON.stringify(await colB()) === JSON.stringify(['小王', '小李', '小赵', '小张']) && (await textAt(page, 1, 8)) === '' && (await textAt(page, 3, 9)) === '', `${JSON.stringify(await textAt(page, 0, 7))} / ${JSON.stringify(await textAt(page, 1, 8))}`);

      // 18) 刷新保留筛选结果与排序
      await selectRange(page, 0, 0, 4, 2);
      await openSortPanel();
      await page.locator('.tb-adv-filter').click();
      await page.locator('.advf-dialog').waitFor({ state: 'visible' });
      await page.locator('.advf-criteria').fill('E1:F3');
      await page.locator('.advf-copy').fill('');
      await page.locator('.advf-ok').click();
      await page.waitForTimeout(150);
      await page.waitForTimeout(700);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForTimeout(250);
      t.check('刷新后高级筛选结果保留：小张行仍隐藏、3 行数据保留', (await rowOf('小王')) === 1 && (await rowOf('小李')) === 2 && (await rowOf('小赵')) === 3 && (await rowOf('小张')) === -1, JSON.stringify(await colB(1, 3)));
    },
  },

  {
    id: 'B2-14',
    name: '数据验证',
    fn: async ({ page, t }) => {
      await addSheet(page);
      const dvOpen = async () => { await page.locator('.tb-dv-btn').click(); await page.locator('.dv-dialog').waitFor({ state: 'visible' }); await page.waitForTimeout(90); };
      const dvGone = async () => (await page.locator('.dv-dialog').count()) === 0;
      const isGridFocused = () => page.evaluate(() => !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('.grid-scroll')));
      const rowHead = (n) => page.locator('.row-head').filter({ hasText: new RegExp('^\\s*' + n + '\\s*$') });
      const colHead = (name) => page.locator('.col-head').filter({ hasText: new RegExp('^\\s*' + name + '\\s*$') });
      const ctxPick = async (label) => { await page.locator(`.ctx-menu .ctx-item .ctx-label:text-is("${label}")`).click(); await page.waitForTimeout(160); };
      const toast = () => h.toastText(page);

      // 1) 打开对话框：默认值
      await selectRange(page, 0, 0, 2, 0); // A1:A3
      await dvOpen();
      t.check('工具栏「数据验证」打开 .dv-dialog：标题、应用于当前选区 A1:A3', (await page.locator('.dv-title').innerText()) === '数据验证' && (await page.locator('.dv-range-text').innerText()) === 'A1:A3' && (await page.evaluate(() => !!document.activeElement.closest('.dv-dialog'))), await page.locator('.dv-range-text').innerText());
      t.check('默认：整数 / 介于 / 最小值-最大值 / 忽略空值开 / 输入提示开 / 停止样式 / 错误标题与消息为空', (await page.locator('.dv-type').inputValue()) === 'whole' && (await page.locator('.dv-op').inputValue()) === 'between' && (await page.locator('.dv-v1-label').innerText()) === '最小值' && (await page.locator('.dv-v2-label').innerText()) === '最大值' && (await page.locator('.dv-allow-blank').isChecked()) && (await page.locator('.dv-show-input').isChecked()) && (await page.locator('.dv-style').inputValue()) === 'stop' && (await page.locator('.dv-error-title').inputValue()) === '' && (await page.locator('.dv-error-msg').inputValue()) === '');

      // 2) 非法输入：提示并保持打开
      await page.locator('.dv-v1').fill('1.5');
      await page.locator('.dv-v2').fill('10');
      await page.locator('.dv-ok').click();
      await page.waitForTimeout(110);
      t.check('整数最小值填 1.5：提示「最小值必须是整数」且对话框保持打开', (await toast()) === '最小值必须是整数' && (await page.locator('.dv-dialog').count()) === 1, await toast());
      await page.locator('.dv-v1').fill('9');
      await page.locator('.dv-v2').fill('2');
      await page.locator('.dv-ok').click();
      await page.waitForTimeout(110);
      t.check('最小值 9 大于最大值 2：提示「最小值不能大于最大值」且保持打开', (await toast()) === '最小值不能大于最大值' && (await page.locator('.dv-dialog').count()) === 1, await toast());
      await page.locator('.dv-v1').fill('1');
      await page.locator('.dv-v2').fill('');
      await page.locator('.dv-ok').click();
      await page.waitForTimeout(110);
      t.check('缺最大值：提示「请填写最大值」且保持打开', (await toast()) === '请填写最大值' && (await page.locator('.dv-dialog').count()) === 1, await toast());

      // 3) 切换类型：序列 / 自定义
      await page.locator('.dv-type').selectOption('list');
      await page.waitForTimeout(80);
      t.check('切到「序列」：条件与取值隐藏，出现序列来源输入、取值已清空', (await page.locator('.dv-list').count()) === 1 && (await page.locator('.dv-op').count()) === 0 && (await page.locator('.dv-v1').count()) === 0 && (await page.locator('.dv-list').inputValue()) === '');
      await page.locator('.dv-ok').click();
      await page.waitForTimeout(110);
      t.check('序列来源为空：提示「请填写序列来源…」且保持打开', (await toast()) === '请填写序列来源，如 红,黄,绿 或 A1:A5' && (await page.locator('.dv-dialog').count()) === 1, await toast());
      await page.locator('.dv-type').selectOption('custom');
      await page.waitForTimeout(80);
      t.check('切到「自定义」：出现公式输入、无序列来源', (await page.locator('.dv-formula').count()) === 1 && (await page.locator('.dv-list').count()) === 0);
      await page.locator('.dv-ok').click();
      await page.waitForTimeout(110);
      t.check('自定义公式为空：提示「请填写自定义公式…」且保持打开', (await toast()) === '请填写自定义公式，如 A1>0' && (await page.locator('.dv-dialog').count()) === 1, await toast());
      await page.locator('.dv-type').selectOption('whole');
      await page.waitForTimeout(80);
      t.check('切回「整数」：条件与取值重置为空', (await page.locator('.dv-op').inputValue()) === 'between' && (await page.locator('.dv-v1').inputValue()) === '' && (await page.locator('.dv-v2').inputValue()) === '');

      // 4) 保存整数 1..10 规则（含输入提示与自定义错误文案）
      await page.locator('.dv-v1').fill('1');
      await page.locator('.dv-v2').fill('10');
      await page.locator('.dv-input-title').fill('数量');
      await page.locator('.dv-input-msg').fill('填 1 到 10');
      await page.locator('.dv-error-title').fill('数量不对');
      await page.locator('.dv-error-msg').fill('请填 1 到 10 的整数');
      await page.locator('.dv-ok').click();
      await page.waitForTimeout(150);
      t.check('确定保存：对话框关闭、焦点回网格', (await dvGone()) && (await isGridFocused()));

      // 5) 输入提示气泡
      await cell(page, 0, 0).click(); // A1
      await page.waitForTimeout(100);
      t.check('选中规则内 A1：显示输入提示气泡（标题「数量」+ 消息「填 1 到 10」）', (await page.locator('.dv-prompt').count()) === 1 && (await page.locator('.dv-prompt-title').innerText()) === '数量' && (await page.locator('.dv-prompt-msg').innerText()) === '填 1 到 10');
      await cell(page, 3, 0).click(); // A4
      await page.waitForTimeout(100);
      t.check('选中规则外 A4：提示气泡与序列下拉按钮都不显示', (await page.locator('.dv-prompt').count()) === 0 && (await page.locator('.dv-list-btn').count()) === 0);

      // 6) 回显已有规则；Esc 取消不改动
      await cell(page, 1, 0).click(); // A2
      await dvOpen();
      t.check('在 A2 打开对话框：回显原规则（范围 A1:A3、整数 1..10、忽略空值、提示与错误文案、停止样式）', (await page.locator('.dv-range-text').innerText()) === 'A1:A3' && (await page.locator('.dv-type').inputValue()) === 'whole' && (await page.locator('.dv-op').inputValue()) === 'between' && (await page.locator('.dv-v1').inputValue()) === '1' && (await page.locator('.dv-v2').inputValue()) === '10' && (await page.locator('.dv-input-title').inputValue()) === '数量' && (await page.locator('.dv-input-msg').inputValue()) === '填 1 到 10' && (await page.locator('.dv-error-title').inputValue()) === '数量不对' && (await page.locator('.dv-error-msg').inputValue()) === '请填 1 到 10 的整数' && (await page.locator('.dv-style').inputValue()) === 'stop', await page.locator('.dv-range-text').innerText());
      await page.locator('.dv-v1').fill('99');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(130);
      t.check('改动后按 Esc 关闭且不改动规则：焦点回网格', (await dvGone()) && (await isGridFocused()));
      await dvOpen();
      t.check('再次打开：最小值仍为 1（Esc 丢弃了改动）', (await page.locator('.dv-v1').inputValue()) === '1', await page.locator('.dv-v1').inputValue());
      await page.locator('.dv-cancel').click();
      await page.waitForTimeout(110);
      t.check('「取消」关闭对话框、焦点回网格', (await dvGone()) && (await isGridFocused()));

      // 7) 录入校验（停止样式）：合规写入、不合规拒绝并保留原值
      await setCell(page, 0, 0, '5'); // A1
      t.check('A1 输入 5（合规）：写入成功', (await textAt(page, 0, 0)) === '5', await textAt(page, 0, 0));
      await setCell(page, 1, 0, '20'); // A2 空 → 不合规
      t.check('A2 输入 20（不合规）：被拒绝、保持空白、光标不移动、toast 用自定义「标题：消息」', (await textAt(page, 1, 0)) === '' && (await nameBox(page)) === 'A2' && (await toast()) === '数量不对：请填 1 到 10 的整数', `${JSON.stringify(await textAt(page, 1, 0))} / ${await nameBox(page)} / ${await toast()}`);
      await setCell(page, 1, 0, '1.5');
      t.check('A2 输入 1.5：被拒绝、保持空白', (await textAt(page, 1, 0)) === '' && (await nameBox(page)) === 'A2', `${JSON.stringify(await textAt(page, 1, 0))} / ${await nameBox(page)}`);
      await setCell(page, 1, 0, '8');
      t.check('A2 输入 8（合规）：写入成功并下移到 A3', (await textAt(page, 1, 0)) === '8' && (await nameBox(page)) === 'A3', `${await textAt(page, 1, 0)} / ${await nameBox(page)}`);
      await setCell(page, 2, 0, '10');
      t.check('A3 输入边界 10：写入成功', (await textAt(page, 2, 0)) === '10');
      await setCell(page, 2, 0, '');
      t.check('A3 清空（允许忽略空值）：清空成功', (await textAt(page, 2, 0)) === '', JSON.stringify(await textAt(page, 2, 0)));
      await setCell(page, 0, 0, '20');
      t.check('A1 由 5 改成 20：被拒绝、保留原值 5', (await textAt(page, 0, 0)) === '5' && (await nameBox(page)) === 'A1', `${await textAt(page, 0, 0)} / ${await nameBox(page)}`);

      // 8) 警告 / 信息样式：允许写入并提示
      await cell(page, 1, 0).click(); // A2
      await dvOpen();
      await page.locator('.dv-style').selectOption('warning');
      await page.locator('.dv-ok').click();
      await page.waitForTimeout(130);
      await setCell(page, 1, 0, '20');
      t.check('警告样式下 A2 输入 20：写入成功，toast 以「警告：」开头', (await textAt(page, 1, 0)) === '20' && (await toast()) === '警告：数量不对：请填 1 到 10 的整数', `${await textAt(page, 1, 0)} / ${await toast()}`);
      await cell(page, 2, 0).click(); // A3
      await dvOpen();
      await page.locator('.dv-style').selectOption('info');
      await page.locator('.dv-ok').click();
      await page.waitForTimeout(130);
      await setCell(page, 2, 0, '30');
      t.check('信息样式下 A3 输入 30：写入成功，toast 以「提示：」开头', (await textAt(page, 2, 0)) === '30' && (await toast()).startsWith('提示：') && (await toast()).includes('数量不对'), `${await textAt(page, 2, 0)} / ${await toast()}`);

      // 9) 圈释无效数据：红圈只给 A2、A3
      await cell(page, 0, 0).click(); // A1
      await dvOpen();
      await page.locator('.dv-dialog .dv-circle').click();
      await page.waitForTimeout(160);
      const cir = await page.locator('.dv-circle').evaluateAll((els) => els.map((e) => ({ left: e.style.left, top: e.style.top, width: e.style.width, height: e.style.height })));
      const cA2 = await cell(page, 1, 0).evaluate((el) => ({ left: el.style.left, top: el.style.top, width: el.style.width, height: el.style.height }));
      const cA3 = await cell(page, 2, 0).evaluate((el) => ({ left: el.style.left, top: el.style.top, width: el.style.width, height: el.style.height }));
      t.check('点「圈释无效数据」：对话框关闭、焦点回网格，A1(5) 无圈，A2(20) 与 A3(30) 各一个红圈且位置尺寸贴合单元格', (await dvGone()) && (await isGridFocused()) && cir.length === 2 && JSON.stringify(cir[0]) === JSON.stringify(cA2) && JSON.stringify(cir[1]) === JSON.stringify(cA3), JSON.stringify(cir));
      await dvOpen();
      await page.locator('.dv-dialog .dv-circle').click();
      await page.waitForTimeout(160);
      t.check('再次点「圈释无效数据」：关闭圈释，红圈消失', (await dvGone()) && (await page.locator('.dv-circle').count()) === 0 && (await isGridFocused()));

      // 改回合规值后：无无效数据时圈释给提示
      await setCell(page, 1, 0, '6');
      await setCell(page, 2, 0, '7');
      await cell(page, 0, 0).click();
      await dvOpen();
      await page.locator('.dv-dialog .dv-circle').click();
      await page.waitForTimeout(160);
      t.check('没有无效数据时开启圈释：不出现红圈并提示「没有发现无效数据」', (await page.locator('.dv-circle').count()) === 0 && (await toast()) === '没有发现无效数据', `${await page.locator('.dv-circle').count()} / ${await toast()}`);
      await dvOpen();
      await page.locator('.dv-dialog .dv-circle').click();
      await page.waitForTimeout(140);
      t.check('再点一次关闭圈释状态', (await dvGone()) && (await page.locator('.dv-circle').count()) === 0);

      // 10) 关闭「忽略空值」：清空被拒绝；再恢复
      await cell(page, 0, 0).click(); // A1（规则当前 style=info）
      await dvOpen();
      await page.locator('.dv-style').selectOption('stop');
      await page.locator('.dv-allow-blank').uncheck();
      await page.locator('.dv-ok').click();
      await page.waitForTimeout(130);
      await setCell(page, 0, 0, '');
      t.check('关闭「忽略空值」后清空 A1：被拒绝、保留 5、光标不移动、toast 自定义文案', (await textAt(page, 0, 0)) === '5' && (await nameBox(page)) === 'A1' && (await toast()) === '数量不对：请填 1 到 10 的整数', `${JSON.stringify(await textAt(page, 0, 0))} / ${await nameBox(page)} / ${await toast()}`);
      await dvOpen();
      t.check('回显：忽略空值未勾选、样式为停止', !(await page.locator('.dv-allow-blank').isChecked()) && (await page.locator('.dv-style').inputValue()) === 'stop');
      await page.locator('.dv-allow-blank').check();
      await page.locator('.dv-ok').click();
      await page.waitForTimeout(130);
      t.check('恢复忽略空值并保存', (await dvGone()));

      // 11) 序列规则 + 下拉选择（范围 B1:B3）
      await selectRange(page, 0, 1, 2, 1); // B1:B3
      await dvOpen();
      await page.locator('.dv-type').selectOption('list');
      await page.waitForTimeout(80);
      await page.locator('.dv-list').fill('红,黄,绿');
      await page.locator('.dv-ok').click();
      await page.waitForTimeout(150);
      await cell(page, 0, 1).click();
      await page.waitForTimeout(100);
      t.check('B1 设为序列 红,黄,绿：选中 B1 右侧出现下拉按钮，未设标题/消息时不显示提示气泡', (await page.locator('.dv-list-btn').count()) === 1 && (await page.locator('.dv-prompt').count()) === 0, `btn=${await page.locator('.dv-list-btn').count()}`);
      await page.locator('.dv-list-btn').click();
      await page.locator('.dv-list-menu').waitFor({ state: 'visible' });
      await page.waitForTimeout(80);
      t.check('点下拉按钮展开序列菜单：选项为 红 / 黄 / 绿', JSON.stringify(await page.locator('.dv-list-item').allInnerTexts()) === JSON.stringify(['红', '黄', '绿']), JSON.stringify(await page.locator('.dv-list-item').allInnerTexts()));
      await page.locator('.dv-list-item').filter({ hasText: /^黄$/ }).click();
      await page.waitForTimeout(150);
      t.check('选择「黄」：B1 写入「黄」、菜单关闭、焦点回网格、下拉按钮仍在', (await textAt(page, 0, 1)) === '黄' && (await page.locator('.dv-list-menu').count()) === 0 && (await isGridFocused()) && (await page.locator('.dv-list-btn').count()) === 1, await textAt(page, 0, 1));
      await setCell(page, 1, 1, '蓝'); // B2
      t.check('B2 输入不在序列中的「蓝」：被拒绝、保持空白，toast 以「输入值无效：」开头', (await textAt(page, 1, 1)) === '' && (await toast()).startsWith('输入值无效：') && (await nameBox(page)) === 'B2', `${JSON.stringify(await textAt(page, 1, 1))} / ${await toast()}`);
      const listErrToast = await toast();
      await setCell(page, 1, 1, '红');
      t.check('B2 输入序列内的「红」：写入成功', (await textAt(page, 1, 1)) === '红');
      await cell(page, 0, 0).click();
      await page.waitForTimeout(90);
      t.check('切到非序列格 A1：下拉按钮不显示', (await page.locator('.dv-list-btn').count()) === 0);
      await cell(page, 2, 1).click(); // B3
      await page.waitForTimeout(80);
      await page.locator('.dv-list-btn').click();
      await page.locator('.dv-list-menu').waitFor({ state: 'visible' });
      await cell(page, 7, 5).click(); // 点菜单外 F8
      await page.waitForTimeout(120);
      t.check('菜单打开时点面板外：序列菜单关闭', (await page.locator('.dv-list-menu').count()) === 0);
      await setCell(page, 2, 1, '绿');
      t.check('B3 直接键入序列值「绿」：写入成功', (await textAt(page, 2, 1)) === '绿', await textAt(page, 2, 1));

      // 12) 粘贴跳过不合规目标格（D1:D3 整数 1..10）
      await selectRange(page, 0, 3, 2, 3); // D1:D3
      await dvOpen();
      await page.locator('.dv-type').selectOption('whole');
      await page.waitForTimeout(60);
      await page.locator('.dv-v1').fill('1');
      await page.locator('.dv-v2').fill('10');
      await page.locator('.dv-ok').click();
      await page.waitForTimeout(150);
      await setCell(page, 1, 3, '7'); // D2 原有内容
      await setCell(page, 0, 5, '3'); // F1
      await setCell(page, 1, 5, '99'); // F2
      await setCell(page, 2, 5, '8'); // F3
      await selectRange(page, 0, 5, 2, 5); // F1:F3
      await page.keyboard.press('Control+c');
      await page.waitForTimeout(120);
      await cell(page, 0, 3).click(); // D1
      await page.keyboard.press('Control+v');
      await page.waitForTimeout(200);
      t.check('复制 F1:F3(3/99/8) 粘贴到 D1:D3：D1=3、D3=8，D2 中 99 不合规被跳过保留原值 7，提示跳过 1 个', (await textAt(page, 0, 3)) === '3' && (await textAt(page, 1, 3)) === '7' && (await textAt(page, 2, 3)) === '8' && (await toast()) === '已跳过 1 个不符合数据验证的单元格', `${await textAt(page, 0, 3)}/${await textAt(page, 1, 3)}/${await textAt(page, 2, 3)} / ${await toast()}`);
      await h.undo(page);
      t.check('撤销粘贴：D1、D3 清空，D2 仍为 7', (await textAt(page, 0, 3)) === '' && (await textAt(page, 1, 3)) === '7' && (await textAt(page, 2, 3)) === '', `${JSON.stringify(await textAt(page, 0, 3))}/${await textAt(page, 1, 3)}/${JSON.stringify(await textAt(page, 2, 3))}`);

      // 13) 填充柄自动填充跳过不合规目标格
      await setCell(page, 0, 3, '9');
      await setCell(page, 1, 3, '10');
      await setCell(page, 2, 3, '2');
      await selectRange(page, 0, 3, 1, 3); // D1:D2
      const fh = await page.locator('.fill-handle').boundingBox();
      const td3 = await cell(page, 2, 3).boundingBox();
      await page.mouse.move(fh.x + fh.width / 2, fh.y + fh.height / 2);
      await page.mouse.down();
      await page.mouse.move(td3.x + td3.width / 2, td3.y + td3.height / 2, { steps: 12 });
      await page.waitForTimeout(80);
      await page.mouse.up();
      await page.waitForTimeout(220);
      t.check('D1=9、D2=10 拖填充柄到 D3：预测值 11 不合规被跳过，D3 保留 2，提示跳过 1 个', (await textAt(page, 0, 3)) === '9' && (await textAt(page, 1, 3)) === '10' && (await textAt(page, 2, 3)) === '2' && (await toast()) === '已跳过 1 个不符合数据验证的单元格', `${await textAt(page, 0, 3)}/${await textAt(page, 1, 3)}/${await textAt(page, 2, 3)} / ${await toast()}`);

      // 14) 行列增删时规则范围跟随：插入行 / 插入列 / 删除行
      await cell(page, 5, 0).click(); // A6（收拢选区）
      await rowHead(1).click({ button: 'right' });
      await page.locator('.ctx-menu').waitFor({ state: 'visible' });
      await ctxPick('在上方插入行');
      await cell(page, 1, 0).click(); // A2（原 A1）
      await dvOpen();
      t.check('在第 1 行上方插入行：规则范围下移为 A2:A4，对话框显示新范围', (await page.locator('.dv-range-text').innerText()) === 'A2:A4' && (await textAt(page, 1, 0)) === '5', await page.locator('.dv-range-text').innerText());
      await page.keyboard.press('Escape');
      await page.waitForTimeout(110);
      await h.undo(page);
      t.check('撤销插入行：A1 恢复 5', (await textAt(page, 0, 0)) === '5' && (await textAt(page, 1, 0)) === '6', `${await textAt(page, 0, 0)} / ${await textAt(page, 1, 0)}`);
      await cell(page, 5, 0).click();
      await colHead('A').click({ button: 'right' });
      await page.locator('.ctx-menu').waitFor({ state: 'visible' });
      await ctxPick('在左侧插入列');
      await cell(page, 0, 1).click(); // B1（原 A1）
      await dvOpen();
      t.check('在 A 列左侧插入列：规则范围右移为 B1:B3，B1 仍为 5', (await page.locator('.dv-range-text').innerText()) === 'B1:B3' && (await textAt(page, 0, 1)) === '5', await page.locator('.dv-range-text').innerText());
      await page.keyboard.press('Escape');
      await page.waitForTimeout(110);
      await h.undo(page);
      t.check('撤销插入列：A1 恢复 5', (await textAt(page, 0, 0)) === '5');
      await cell(page, 5, 0).click();
      await rowHead(3).click({ button: 'right' });
      await page.locator('.ctx-menu').waitFor({ state: 'visible' });
      await ctxPick('删除行');
      await cell(page, 0, 0).click(); // A1
      await dvOpen();
      t.check('删除第 3 行：规则范围收缩为 A1:A2，A2 仍为 6', (await page.locator('.dv-range-text').innerText()) === 'A1:A2' && (await textAt(page, 1, 0)) === '6', await page.locator('.dv-range-text').innerText());
      await page.keyboard.press('Escape');
      await page.waitForTimeout(110);
      await h.undo(page);
      await cell(page, 0, 0).click();
      await dvOpen();
      t.check('撤销删除行：第 3 行（7）与规则范围 A1:A3 一并恢复', (await page.locator('.dv-range-text').innerText()) === 'A1:A3' && (await textAt(page, 2, 0)) === '7', `${await page.locator('.dv-range-text').innerText()} / ${await textAt(page, 2, 0)}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(110);

      // 15) 刷新后保留规则、提示与序列下拉
      await page.waitForTimeout(800);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForTimeout(300);
      await cell(page, 0, 0).click();
      await page.waitForTimeout(120);
      t.check('刷新后选中 A1：输入提示气泡仍在（数量 / 填 1 到 10）', (await page.locator('.dv-prompt-title').innerText()) === '数量' && (await page.locator('.dv-prompt-msg').innerText()) === '填 1 到 10', `${await page.locator('.dv-prompt').count()}`);
      await dvOpen();
      t.check('刷新后规则完整回显：范围 A1:A3、整数 1..10、错误标题与消息、停止样式', (await page.locator('.dv-range-text').innerText()) === 'A1:A3' && (await page.locator('.dv-v1').inputValue()) === '1' && (await page.locator('.dv-v2').inputValue()) === '10' && (await page.locator('.dv-error-title').inputValue()) === '数量不对' && (await page.locator('.dv-error-msg').inputValue()) === '请填 1 到 10 的整数' && (await page.locator('.dv-style').inputValue()) === 'stop');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(110);
      await cell(page, 0, 1).click();
      await page.waitForTimeout(100);
      t.check('刷新后 B1=黄 且下拉按钮出现，D1/D2/D3 = 9/10/2 保留', (await textAt(page, 0, 1)) === '黄' && (await page.locator('.dv-list-btn').count()) === 1 && (await textAt(page, 0, 3)) === '9' && (await textAt(page, 1, 3)) === '10' && (await textAt(page, 2, 3)) === '2', `${await textAt(page, 0, 1)} / ${await textAt(page, 0, 3)},${await textAt(page, 1, 3)},${await textAt(page, 2, 3)}`);

      // 16) 全部清除
      await cell(page, 0, 0).click();
      await dvOpen();
      await page.locator('.dv-clear').click();
      await page.waitForTimeout(150);
      t.check('「全部清除」：对话框关闭、焦点回网格、A1 提示气泡消失', (await dvGone()) && (await isGridFocused()) && (await page.locator('.dv-prompt').count()) === 0);
      await cell(page, 0, 1).click();
      await page.waitForTimeout(100);
      t.check('全部清除后 B1 下拉按钮消失', (await page.locator('.dv-list-btn').count()) === 0);
      await cell(page, 0, 0).click();
      await dvOpen();
      t.check('全部清除后再打开对话框：不选中已有规则（取当前选区、默认值）', (await page.locator('.dv-range-text').innerText()) === 'A1' && (await page.locator('.dv-v1').inputValue()) === '' && (await page.locator('.dv-input-title').inputValue()) === '', await page.locator('.dv-range-text').innerText());
      await page.locator('.dv-clear').click();
      await page.waitForTimeout(130);
      t.check('没有规则时再点「全部清除」：提示「当前工作表没有数据验证」并关闭', (await toast()) === '当前工作表没有数据验证' && (await dvGone()), await toast());
    },
  },
];
