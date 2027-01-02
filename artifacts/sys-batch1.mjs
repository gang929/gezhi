// 批次 1（6 项）真实浏览器系统测试：冻结 / 合并 / 条件格式 / 拖动移动 / 查找替换增强 / 导入导出补全
import fs from 'node:fs';
import * as h from './pw-helpers.mjs';

const { cell, textAt, setCell, selectRange, selectAddr, addSheet, nameBox } = h;

export const tests = [
  {
    id: 'B1-01',
    name: '冻结窗格',
    fn: async ({ page, t }) => {
      await addSheet(page);
      await setCell(page, 0, 0, '表头');
      await setCell(page, 0, 1, '列B');
      await setCell(page, 1, 1, '值');

      await selectRange(page, 1, 1);
      await h.openPanel(page, '.freeze-toggle');
      const atBtn = page.locator('.tb-panel .fmt-item', { hasText: '冻结上方 1 行与左侧 1 列' });
      t.check('选中 B2 时面板出现「冻结上方 1 行与左侧 1 列」', (await atBtn.count()) === 1 && (await atBtn.isEnabled()));
      await atBtn.click();
      await page.waitForTimeout(120);
      t.check('冻结后出现横竖两条冻结分隔线', (await page.locator('.freeze-line-h').count()) === 1 && (await page.locator('.freeze-line-v').count()) === 1);

      const gs = await page.locator('.grid-scroll').boundingBox();
      await page.locator('.grid-scroll').evaluate((el) => {
        el.scrollTop = 700;
        el.scrollLeft = 500;
        el.dispatchEvent(new Event('scroll'));
      });
      await page.waitForTimeout(220);
      const a1 = await cell(page, 0, 0).boundingBox();
      t.check('滚动后 A1 仍固定在视口左上角', !!a1 && Math.abs(a1.x - gs.x) < 3 && Math.abs(a1.y - gs.y) < 3, JSON.stringify({ gs, a1 }));
      t.check('冻结格带 is-frozen 类', (await page.locator('.grid-scroll .cell.is-frozen').count()) > 0);

      await selectAddr(page, 'D30');
      await page.waitForTimeout(150);
      t.check('名称框定位 D30 生效', (await nameBox(page)) === 'D30');
      const d30 = await cell(page, 29, 3).boundingBox();
      t.check('定位后 D30 可见且不在冻结区内', !!d30 && d30.x > gs.x + 96 - 1 && d30.y > gs.y + 28 - 1 && d30.x < gs.x + gs.width && d30.y < gs.y + gs.height, JSON.stringify(d30));

      // 跨冻结区选区：A1（冻结）→ D30（滚动区）。用坐标点击，保持滚动位置不变
      await h.mouseClickCell(page, 0, 0);
      t.check('点击冻结格 A1 不重置滚动位置', (await page.locator('.grid-scroll').evaluate((el) => el.scrollTop > 0 && el.scrollLeft > 0)));
      t.check('点击冻结格后名称框为 A1', (await nameBox(page)) === 'A1');
      await h.mouseClickCell(page, 29, 3, { shift: true });
      t.check('跨冻结区选区名称框显示 A1:D30', (await nameBox(page)) === 'A1:D30', await nameBox(page));
      t.check('跨冻结区选区渲染边框', (await page.locator('.sel-box').count()) >= 1 && (await page.locator('.active-box').count()) >= 1);

      await setCell(page, 0, 0, '新表头');
      t.check('冻结格内可编辑', (await textAt(page, 0, 0)) === '新表头');

      await h.openPanel(page, '.freeze-toggle');
      await page.locator('.tb-panel .fmt-item', { hasText: '取消冻结窗格' }).click();
      await page.waitForTimeout(120);
      t.check('取消冻结后分隔线消失', (await page.locator('.freeze-line-h').count()) === 0 && (await page.locator('.freeze-line-v').count()) === 0);

      await h.undo(page);
      t.check('撤销恢复冻结（两条分隔线）', (await page.locator('.freeze-line-h').count()) === 1 && (await page.locator('.freeze-line-v').count()) === 1);

      await page.waitForTimeout(800);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForTimeout(250);
      t.check('刷新后冻结与数据保留', (await page.locator('.freeze-line-h').count()) === 1 && (await page.locator('.freeze-line-v').count()) === 1 && (await textAt(page, 0, 0)) === '新表头');
    },
  },

  {
    id: 'B1-02',
    name: '合并单元格',
    fn: async ({ page, t }) => {
      await addSheet(page);
      await setCell(page, 0, 0, '合并标题');
      await setCell(page, 1, 1, 'B2');
      await setCell(page, 0, 3, 'Z');

      await selectRange(page, 0, 0, 1, 2); // A1:C2
      await h.openPanel(page, '.merge-toggle');
      await page.locator('.merge-center').click();
      await page.waitForTimeout(120);
      const anchor = cell(page, 0, 0);
      const box = await anchor.boundingBox();
      t.check('合并后锚点带 is-merged 且居中', (await anchor.getAttribute('class')).includes('is-merged') && (await h.computed(page, 0, 0, 'justifyContent')) === 'center', await h.computed(page, 0, 0, 'justifyContent'));
      t.check('合并区覆盖整块宽高（3 列 × 2 行）', !!box && Math.abs(box.width - 288) <= 2 && Math.abs(box.height - 56) <= 2, JSON.stringify(box));
      t.check('被覆盖格 B2 不再渲染', (await cell(page, 1, 1).count()) === 0);

      // 点选合并区内部 → 落在锚点
      await page.mouse.click(box.x + box.width - 12, box.y + box.height - 10);
      await page.waitForTimeout(80);
      t.check('点选合并区内部落在锚点 A1', (await nameBox(page)) === 'A1');
      await page.keyboard.press('ArrowDown');
      t.check('方向键向下落入合并区仍落在锚点 A1', (await nameBox(page)) === 'A1', await nameBox(page));
      await page.keyboard.down('Shift');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.up('Shift');
      const sb = await page.locator('.sel-box').first().boundingBox();
      t.check('Shift+方向键向下扩展落进合并区时落到底边缘（A1:A2），叠加层按整块合并区扩展', (await nameBox(page)) === 'A1:A2' && !!sb && Math.abs(sb.width - 288) <= 2 && Math.abs(sb.height - 56) <= 2, `${await nameBox(page)} ${JSON.stringify(sb)}`);
      await page.keyboard.press('Escape');
      await cell(page, 0, 0).click();
      await page.waitForTimeout(60);
      await selectAddr(page, 'A3');
      await page.keyboard.press('ArrowUp');
      t.check('方向键从 A3 向上进入合并区落在锚点 A1', (await nameBox(page)) === 'A1', await nameBox(page));

      await setCell(page, 0, 0, '新标题');
      const box2 = await anchor.boundingBox();
      t.check('编辑合并格后仍保持整块显示', (await textAt(page, 0, 0)) === '新标题' && !!box2 && Math.abs(box2.width - 288) <= 2 && Math.abs(box2.height - 56) <= 2);

      // 行标题右键 → 在上方插入行：合并区整体下移一行
      await page.locator('.row-head').first().click({ button: 'right' });
      await page.locator('.ctx-item', { hasText: '在上方插入行' }).click();
      await page.waitForTimeout(120);
      const moved = cell(page, 1, 0);
      t.check('在合并区上方插入行后合并区整体下移（A2:C3）', (await moved.count()) === 1 && (await moved.getAttribute('class')).includes('is-merged') && (await textAt(page, 0, 0)) === '');
      await h.undo(page);
      t.check('撤销插行恢复合并区回到 A1:C2', (await cell(page, 0, 0).getAttribute('class')).includes('is-merged') && (await cell(page, 1, 0).count()) === 0);

      // 复制单格粘贴覆盖合并区 → 自动取消合并
      await cell(page, 0, 3).click();
      await page.keyboard.press('Control+c');
      await cell(page, 0, 0).click();
      await page.keyboard.press('Control+v');
      await page.waitForTimeout(150);
      t.check('粘贴覆盖合并区后取消合并（B1 恢复渲染）且写入内容', (await cell(page, 0, 1).count()) === 1 && (await textAt(page, 0, 0)) === 'Z' && !(await cell(page, 0, 0).getAttribute('class')).includes('is-merged'));
      await h.undo(page);
      t.check('撤销粘贴恢复合并区与标题', (await cell(page, 0, 0).getAttribute('class')).includes('is-merged') && (await textAt(page, 0, 0)) === '新标题' && (await cell(page, 0, 1).count()) === 0);
    },
  },

  {
    id: 'B1-03',
    name: '条件格式（首版）',
    fn: async ({ page, t }) => {
      await addSheet(page);
      await setCell(page, 0, 0, '5');
      await setCell(page, 1, 0, '15');
      await setCell(page, 2, 0, '25');
      await setCell(page, 3, 0, '文本');
      await selectRange(page, 0, 0, 3, 0); // A1:A4
      await h.openPanel(page, '.cf-toggle');

      // 添加规则成功后条件格式面板会自动收起，检查列表 / 继续添加前先重新打开
      const reopenCf = async () => {
        await page.locator('.cf-toggle').click();
        await page.waitForTimeout(100);
      };

      // 规则 1：单元格值 大于 10，填充 #fdf3d8
      await page.locator('#cf-v1').fill('10');
      await page.locator('.cf-add').click();
      await page.waitForTimeout(120);
      const fill1 = await h.cellStyleBg(page, 1, 0);
      const fill3 = await h.cellStyleBg(page, 2, 0);
      t.check('「大于 10」命中 15 与 25 的填充色', fill1 === 'rgb(253, 243, 216)' && fill3 === 'rgb(253, 243, 216)', `${fill1} / ${fill3}`);
      t.check('「大于 10」不命中 5 与文本', (await h.cellStyleBg(page, 0, 0)) === 'rgb(255, 255, 255)' && (await h.cellStyleBg(page, 3, 0)) === 'rgb(255, 255, 255)');
      await reopenCf();
      const rule1 = (await page.locator('.cf-rule').first().innerText()).replace(/\s+/g, ' ');
      t.check('规则列表摘要显示范围与条件', rule1.includes('A1:A4') && rule1.includes('大于 10'), rule1);

      // 规则 2：单元格值 小于 20，文字色红 + 停止如果为真
      await page.locator('#cf-op').selectOption('lt');
      await page.locator('#cf-v1').fill('20');
      await page.locator('.cf-color').selectOption('#b42318');
      // 填色默认沿用上一条的 #fdf3d8，这里只想要文字色：再点一次已选中的色块清空填色
      await page.locator('.cf-fill[aria-pressed="true"]').first().click();
      await page.locator('.cf-stop').check();
      await page.locator('.cf-add').click();
      await page.waitForTimeout(120);
      await reopenCf();
      t.check('两条规则且第二条带「（停止）」', (await page.locator('.cf-rule').count()) === 2 && (await page.locator('.cf-rule').nth(1).innerText()).includes('（停止）'));
      t.check('「小于 20」给 15 设红色文字，25 不受影响', (await h.computed(page, 1, 0, 'color')) === 'rgb(180, 35, 24)' && (await h.computed(page, 2, 0, 'color')) !== 'rgb(180, 35, 24)');

      // 优先级：把第二条上移到首位，A2 先命中「停止」规则 → 不再获得后续填充
      await page.locator('.cf-rule').nth(1).locator('.cf-up').click();
      await page.waitForTimeout(120);
      t.check('提高「停止」规则到首位后 A2 只保留文字色、不获得后续填充', (await h.cellStyleBg(page, 1, 0)) === 'rgb(255, 255, 255)' && (await h.computed(page, 1, 0, 'color')) === 'rgb(180, 35, 24)', await h.cellStyleBg(page, 1, 0));
      t.check('A3（25）仍命中「大于 10」填充', (await h.cellStyleBg(page, 2, 0)) === 'rgb(253, 243, 216)');
      await page.locator('.cf-rule').first().locator('.cf-down').click();
      await page.waitForTimeout(120);
      t.check('把规则移回后 A2 重新获得填充', (await h.cellStyleBg(page, 1, 0)) === 'rgb(253, 243, 216)');

      // 规则 3：文本包含「文」+ 填充 #dbeafe + 加粗（关闭「停止」与文字色）
      await page.locator('#cf-type').selectOption('text');
      await page.waitForTimeout(60);
      await page.locator('#cf-text').fill('文');
      await page.locator('.cf-stop').uncheck();
      await page.locator('.cf-color').selectOption('');
      await page.locator('.cf-fill[aria-label="填充 #dbeafe"]').click();
      await page.locator('.cf-bold').check();
      await page.locator('.cf-add').click();
      await page.waitForTimeout(120);
      t.check('文本包含规则命中 A4（蓝底 + 加粗）', (await h.cellStyleBg(page, 3, 0)) === 'rgb(219, 234, 254)' && (await h.computed(page, 3, 0, 'fontWeight')) === '700');

      // 规则 4：重复值 + 加粗（无填充）——放在独立的 B 列，避免与 A 列「停止」规则抢优先级
      await setCell(page, 0, 1, '7');
      await setCell(page, 1, 1, '7');
      await setCell(page, 2, 1, '9');
      await selectRange(page, 0, 1, 2, 1); // B1:B3
      await reopenCf();
      await page.locator('#cf-type').selectOption('duplicate');
      await page.waitForTimeout(60);
      await page.locator('.cf-bold').check();
      const onFill = page.locator('.cf-fill[aria-pressed="true"]');
      if (await onFill.count()) await onFill.first().click();
      await page.locator('.cf-add').click();
      await page.waitForTimeout(120);
      t.check('重复值规则让重复的 B1/B2 加粗（B3 不加粗）', (await h.computed(page, 0, 1, 'fontWeight')) === '700' && (await h.computed(page, 1, 1, 'fontWeight')) === '700' && (await h.computed(page, 2, 1, 'fontWeight')) !== '700');

      // 规则 5：公式 =C1>3 → 文字色蓝，随行相对平移（独立 C 列）
      await setCell(page, 0, 2, '5');
      await setCell(page, 1, 2, '2');
      await setCell(page, 2, 2, '8');
      await setCell(page, 3, 2, '1');
      await selectRange(page, 0, 2, 3, 2); // C1:C4
      await reopenCf();
      await page.locator('#cf-type').selectOption('formula');
      await page.waitForTimeout(60);
      await page.locator('#cf-formula').fill('=C1>3');
      await page.locator('.cf-color').selectOption('#1d4ed8');
      await page.locator('.cf-bold').uncheck();
      await page.locator('.cf-add').click();
      await page.waitForTimeout(120);
      t.check('公式规则 =C1>3 命中 C1（5）与 C3（8）为蓝字', (await h.computed(page, 0, 2, 'color')) === 'rgb(29, 78, 216)' && (await h.computed(page, 2, 2, 'color')) === 'rgb(29, 78, 216)', `${await h.computed(page, 0, 2, 'color')} / ${await h.computed(page, 2, 2, 'color')}`);
      t.check('公式规则不命中 C2（2）与 C4（1）', (await h.computed(page, 1, 2, 'color')) !== 'rgb(29, 78, 216)' && (await h.computed(page, 3, 2, 'color')) !== 'rgb(29, 78, 216)', `${await h.computed(page, 1, 2, 'color')} / ${await h.computed(page, 3, 2, 'color')}`);
      await reopenCf();
      t.check('共 5 条规则', (await page.locator('.cf-rule').count()) === 5, String(await page.locator('.cf-rule').count()));
      await page.locator('.cf-toggle').click(); // 收起面板，避免影响后续点击单元格
      await page.waitForTimeout(80);

      // 改单元格数值：实时重算
      await setCell(page, 2, 0, '8'); // A3: 不再大于 10
      await page.waitForTimeout(100);
      t.check('把 A3 改成 8 后「大于 10」填充实时移除（A2 仍保留）', (await h.cellStyleBg(page, 2, 0)) === 'rgb(255, 255, 255)' && (await h.cellStyleBg(page, 1, 0)) === 'rgb(253, 243, 216)', await h.cellStyleBg(page, 2, 0));
      await setCell(page, 2, 1, '7'); // B3 改成 7：与 B1/B2 重复
      await page.waitForTimeout(100);
      t.check('把 B3 改成 7 后重复值规则实时加粗', (await h.computed(page, 2, 1, 'fontWeight')) === '700');

      // 清除全部 + 撤销
      await page.locator('.cf-toggle').click();
      await page.waitForTimeout(100);
      await page.locator('.cf-clear').click();
      await page.waitForTimeout(120);
      t.check('清除全部条件格式后样式消失', (await h.cellStyleBg(page, 1, 0)) === 'rgb(255, 255, 255)' && (await h.computed(page, 3, 0, 'fontWeight')) !== '700' && (await h.computed(page, 0, 2, 'color')) !== 'rgb(29, 78, 216)');
      await h.undo(page);
      t.check('撤销清除后条件格式恢复', (await h.cellStyleBg(page, 1, 0)) === 'rgb(253, 243, 216)' && (await h.cellStyleBg(page, 3, 0)) === 'rgb(219, 234, 254)' && (await h.computed(page, 0, 2, 'color')) === 'rgb(29, 78, 216)');

      await page.waitForTimeout(800);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForTimeout(250);
      t.check('刷新后条件格式规则与样式保留', (await h.cellStyleBg(page, 1, 0)) === 'rgb(253, 243, 216)' && (await h.cellStyleBg(page, 3, 0)) === 'rgb(219, 234, 254)' && (await h.computed(page, 0, 2, 'color')) === 'rgb(29, 78, 216)' && (await h.computed(page, 1, 1, 'fontWeight')) === '700');
    },
  },

  {
    id: 'B1-04',
    name: '拖动移动单元格区域',
    fn: async ({ page, t }) => {
      await addSheet(page);
      await setCell(page, 0, 0, 'A');
      await setCell(page, 1, 0, 'B');
      await setCell(page, 0, 1, 'C');
      await setCell(page, 1, 1, '=A1');
      await setCell(page, 2, 1, '=A1');
      t.check('准备数据：B2 与 B3 公式显示 A', (await textAt(page, 1, 1)) === 'A' && (await textAt(page, 2, 1)) === 'A');

      await selectRange(page, 0, 0, 1, 1); // A1:B2
      const handle = page.locator('.move-handle');
      t.check('选区左上角出现移动手柄', (await handle.count()) === 1 && (await handle.isVisible()));
      const hb = await handle.boundingBox();
      const target = await cell(page, 3, 3).boundingBox(); // D4
      await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 });
      await page.waitForTimeout(80);
      t.check('拖动过程中显示虚线预览框', (await page.locator('.move-preview').count()) === 1);
      await page.mouse.up();
      await page.waitForTimeout(200);

      t.check('移动后目标区 D4:E5 内容正确', (await textAt(page, 3, 3)) === 'A' && (await textAt(page, 3, 4)) === 'C' && (await textAt(page, 4, 3)) === 'B' && (await textAt(page, 4, 4)) === 'A');
      t.check('移动后源区 A1:B2 清空', (await textAt(page, 0, 0)) === '' && (await textAt(page, 1, 0)) === '' && (await textAt(page, 0, 1)) === '' && (await textAt(page, 1, 1)) === '');
      t.check('选区跟随到 D4:E5', (await nameBox(page)) === 'D4:E5', await nameBox(page));

      await cell(page, 2, 1).click();
      t.check('源区外公式 B3 引用跟随（=A1 → =D4）并显示 A', (await page.locator('.formula-input').inputValue()) === '=D4' && (await textAt(page, 2, 1)) === 'A', await page.locator('.formula-input').inputValue());
      await cell(page, 4, 4).click();
      t.check('被移动格公式按偏移平移（B2 → E5: =A1 → =D4）', (await page.locator('.formula-input').inputValue()) === '=D4', await page.locator('.formula-input').inputValue());

      await h.undo(page);
      t.check('一步撤销恢复原位与公式引用', (await textAt(page, 0, 0)) === 'A' && (await textAt(page, 1, 0)) === 'B' && (await textAt(page, 0, 1)) === 'C' && (await textAt(page, 1, 1)) === 'A' && (await textAt(page, 3, 3)) === '');
      await cell(page, 2, 1).click();
      t.check('撤销后 B3 公式恢复为 =A1', (await page.locator('.formula-input').inputValue()) === '=A1', await page.locator('.formula-input').inputValue());
    },
  },

  {
    id: 'B1-05',
    name: '查找与替换增强',
    fn: async ({ page, t }) => {
      await addSheet(page); // 工作表2
      await setCell(page, 0, 0, 'apple');
      await setCell(page, 1, 0, 'APPLE pie');
      await setCell(page, 2, 0, 'banana');
      await setCell(page, 0, 1, '=A1');
      await setCell(page, 1, 1, 'apple');
      await addSheet(page); // 工作表3
      await setCell(page, 0, 0, 'apple');
      await page.locator('.sheet-tab-btn', { hasText: /^工作表2$/ }).click();
      await page.waitForTimeout(150);
      await page.locator('.grid-scroll').focus();

      await page.keyboard.press('Control+f');
      await page.locator('.find-bar').waitFor({ state: 'visible' });
      const fb = await page.locator('.find-bar').boundingBox();
      const gridWrap = await page.locator('.grid-wrap').boundingBox();
      t.check('查找栏出现在公式栏与网格之间且不遮挡网格', !!fb && fb.y + fb.height <= gridWrap.y + 1, JSON.stringify({ fb, gridWrap }));

      const status = async () => (await page.locator('.find-status').innerText()).trim();
      await page.locator('#find-query').fill('app');
      await page.waitForTimeout(120);
      t.check('默认字面量查找常量：共 3 个单元格（不含公式）', (await status()) === '共 3 个单元格', await status());
      await page.locator('.find-next').click();
      await page.waitForTimeout(80);
      t.check('点「下一个」后显示「第 k / 3 个」', /^第 [123] \/ 3 个$/.test(await status()), await status());

      // 通配符 + 整格匹配
      await page.locator('.find-whole').check();
      await page.locator('.find-wildcard').click();
      await page.locator('#find-query').fill('appl?');
      await page.waitForTimeout(120);
      t.check('通配符 appl? + 整格匹配命中 2 个（apple 两次，不含 APPLE pie）', (await status()) === '共 2 个单元格' && (await page.locator('.find-wildcard').getAttribute('class')).includes('is-on'), await status());

      // 正则（与通配符互斥）
      await page.locator('.find-regex').click();
      await page.waitForTimeout(60);
      t.check('切到正则模式后通配符自动关闭', !(await page.locator('.find-wildcard').getAttribute('class')).includes('is-on') && (await page.locator('.find-regex').getAttribute('class')).includes('is-on'));
      await page.locator('#find-query').fill('^app\\w+e$');
      await page.waitForTimeout(120);
      t.check('正则 ^app\\w+e$ 命中 apple 2 个', (await status()) === '共 2 个单元格', await status());
      await page.locator('#find-query').fill('[');
      await page.waitForTimeout(120);
      t.check('非法正则按无匹配处理（未找到匹配项，不抛错）', (await status()) === '未找到匹配项', await status());

      // 内容：公式原文
      await page.locator('.find-content-select').selectOption('formulas');
      await page.locator('#find-query').fill('=A1');
      await page.waitForTimeout(120);
      t.check('公式原文查找 =A1 命中 1 个', (await status()) === '共 1 个单元格', await status());

      // 内容：结果内容
      await page.locator('.find-content-select').selectOption('results');
      await page.locator('#find-query').fill('apple');
      await page.waitForTimeout(120);
      t.check('结果内容查找 apple（整格）命中 A1 + B1 结果 + B2 共 3 个', (await status()) === '共 3 个单元格', await status());

      // 结果列表 + 历史
      await page.locator('.find-content-select').selectOption('values');
      await page.locator('.find-whole').uncheck();
      await page.locator('#find-query').fill('apple');
      await page.waitForTimeout(120);
      t.check('恢复值内容 + 非整格：命中 3 个', (await status()) === '共 3 个单元格', await status());
      await page.locator('.find-list-toggle').click();
      await page.waitForTimeout(100);
      t.check('结果列表列出 3 项', (await page.locator('.find-result').count()) === 3, String(await page.locator('.find-result').count()));
      await page.locator('.find-result').nth(1).click();
      await page.waitForTimeout(120);
      t.check('点击第 2 个结果定位到 A2 并高亮当前项', (await page.locator('.find-result.is-current').count()) === 1 && (await nameBox(page)) === 'A2' && (await status()).startsWith('第 2 / 3 个'), `${await nameBox(page)} ${await status()}`);
      t.check('网格命中高亮渲染', (await page.locator('.is-find-hit').count()) >= 2 && (await page.locator('.is-find-current').count()) === 1, `${await page.locator('.is-find-hit').count()} / ${await page.locator('.is-find-current').count()}`);
      await page.locator('.find-history-toggle').click();
      await page.waitForTimeout(100);
      t.check('查找历史记录查询词', (await page.locator('.find-history-item').count()) >= 1 && (await page.locator('.find-history-item').first().innerText()).includes('app'), await page.locator('.find-history-item').first().innerText().catch(() => '无历史项'));

      // 所选范围快照
      await selectAddr(page, 'A1:A3');
      await page.locator('.find-scope-select').selectOption('selection');
      await page.waitForTimeout(120);
      t.check('范围切到 A1:A3 后只命中 2 个', (await status()) === '共 2 个单元格' && (await page.locator('.find-scope').innerText()).includes('A1:A3'), `${await status()} / ${await page.locator('.find-scope').innerText()}`);

      // 整个工作簿
      await page.locator('.find-scope-select').selectOption('workbook');
      await page.waitForTimeout(120);
      t.check('整个工作簿查找 apple 共 4 个（跨 2 张表）', (await status()).startsWith('共 4 个单元格') && (await status()).includes('跨 2 张表'), await status());
      await page.locator('.find-result', { hasText: '工作表3!A1' }).click();
      await page.waitForTimeout(180);
      t.check('点击跨表结果自动切到工作表3 并定位 A1', (await page.locator('.sheet-tab.is-active').innerText()).includes('工作表3') && (await nameBox(page)) === 'A1', await page.locator('.sheet-tab.is-active').innerText());

      // 回到工作表2，替换全部 + 撤销
      await page.locator('.sheet-tab-btn', { hasText: /^工作表2$/ }).click();
      await page.waitForTimeout(150);
      await page.locator('.find-scope-select').selectOption('sheet');
      await page.locator('#find-query').fill('apple');
      await page.locator('.find-mode-toggle').click();
      await page.locator('#find-replace').fill('pear');
      await page.locator('.find-replace-all').click();
      await page.waitForTimeout(150);
      t.check('全部替换 apple→pear 命中 A1/A2/B2（共 3 格）', (await textAt(page, 0, 0)) === 'pear' && (await textAt(page, 1, 0)) === 'pear pie' && (await textAt(page, 1, 1)) === 'pear' && (await textAt(page, 0, 1)) === 'pear', `${await textAt(page, 0, 0)} | ${await textAt(page, 1, 0)} | ${await textAt(page, 1, 1)}`);
      t.check('全部替换反馈包含替换数量', (await status()).includes('已替换 3 个单元格'), await status());
      await h.undo(page);
      t.check('一次撤销恢复替换前原文', (await textAt(page, 0, 0)) === 'apple' && (await textAt(page, 1, 0)) === 'APPLE pie' && (await textAt(page, 1, 1)) === 'apple');
      await page.locator('.find-close').click();
      await page.waitForTimeout(100);
      t.check('关闭查找栏后不再渲染', (await page.locator('.find-bar').count()) === 0);
    },
  },

  {
    id: 'B1-06',
    name: '导入导出补全（CSV / xlsx 读写与往返）',
    fn: async ({ page, t, artifactsDir }) => {
      await addSheet(page); // 工作表2
      await setCell(page, 0, 0, '名字');
      await setCell(page, 0, 1, '数量');
      await setCell(page, 0, 2, '总额');
      await setCell(page, 1, 0, '苹果');
      await setCell(page, 1, 1, '2');
      await setCell(page, 1, 2, '=B2*3');
      await setCell(page, 2, 0, '香蕉');
      await setCell(page, 2, 1, '4');
      await setCell(page, 2, 2, '=B3*3');
      t.check('准备数据：公式显示 6 / 12', (await textAt(page, 1, 2)) === '6' && (await textAt(page, 2, 2)) === '12');

      // 冻结首行
      await cell(page, 1, 0).click();
      await h.openPanel(page, '.freeze-toggle');
      await page.locator('.tb-panel .fmt-item', { hasText: '冻结首行' }).click();
      await page.waitForTimeout(100); // 关闭面板
      // 合并 D1:E1
      await selectRange(page, 0, 3, 0, 4);
      await h.openPanel(page, '.merge-toggle');
      await page.locator('.merge-center').click();
      await page.waitForTimeout(100);
      // 条件格式 C2:C3 大于 10
      await selectRange(page, 1, 2, 2, 2);
      await h.openPanel(page, '.cf-toggle');
      await page.locator('#cf-v1').fill('10');
      await page.locator('.cf-add').click();
      await page.waitForTimeout(100);
      await page.locator('.cf-toggle').click();
      // 日期格式
      await setCell(page, 4, 0, '46386');
      await cell(page, 4, 0).click();
      await page.locator('button[title="数字格式"]').click();
      await page.locator('.tb-panel .fmt-item:has(span:text-is("日期"))').click();
      await page.waitForTimeout(100);
      // 会计专用
      await setCell(page, 5, 0, '1234.5');
      await cell(page, 5, 0).click();
      await page.locator('button[title="数字格式"]').click();
      await page.locator('.tb-panel .fmt-item', { hasText: '会计专用' }).click();
      await page.waitForTimeout(100);
      // 字体（A2 宋体 18 加粗）
      await cell(page, 1, 0).click();
      await h.openPanel(page, '.tb-font-btn');
      await page.locator('.tb-font-item', { hasText: /^宋体$/ }).click();
      await page.locator('.tb-font-size', { hasText: /^18$/ }).click();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(60);
      await cell(page, 1, 0).click();
      await page.locator('button[aria-label="加粗"]').click();
      // 边框 A2:B2 全部边框
      await selectRange(page, 1, 0, 1, 1);
      await h.openPanel(page, '.tb-border-btn');
      await page.locator('.tb-border-all').click();
      await page.waitForTimeout(100);
      await page.keyboard.press('Escape');
      // 布局：A7 自动换行 + 行高 60
      await setCell(page, 6, 0, '一段很长的文字用于自动换行测试');
      await cell(page, 6, 0).click();
      await h.openPanel(page, '.tb-layout-btn');
      await page.locator('.tb-wrap').click();
      await page.locator('#tb-row-h').fill('60');
      await page.locator('.tb-row-h-apply').click();
      await page.waitForTimeout(120);
      await page.keyboard.press('Escape');
      // 数据验证 F1:F3 序列
      await selectRange(page, 0, 5, 2, 5);
      await page.locator('.tb-dv-btn').click();
      await page.locator('.dv-dialog').waitFor({ state: 'visible' });
      await page.locator('.dv-type').selectOption('list');
      await page.waitForTimeout(60);
      await page.locator('.dv-list').fill('红,黄,绿');
      await page.locator('.dv-ok').click();
      await page.waitForTimeout(150);
      t.check('页面内样式准备完成（日期 / 会计显示）', (await textAt(page, 4, 0)) === '2026/12/30' && (await textAt(page, 5, 0)) === '¥ 1,234.50', `${await textAt(page, 4, 0)} / ${await textAt(page, 5, 0)}`);

      await page.waitForTimeout(300);

      // 导出 xlsx
      const [dlXlsx] = await Promise.all([
        page.waitForEvent('download', { timeout: 10000 }),
        (async () => {
          await page.locator('.file-btn').click();
          await page.locator('.top-panel .fmt-item', { hasText: '导出工作簿 .xlsx' }).click();
        })(),
      ]);
      const xlsxName = dlXlsx.suggestedFilename();
      const xlsxPath = `${artifactsDir}/tmp-export.xlsx`;
      await dlXlsx.saveAs(xlsxPath);
      t.check('导出 .xlsx 下载文件名与文件存在', xlsxName.endsWith('.xlsx') && fs.existsSync(xlsxPath) && fs.statSync(xlsxPath).size > 500, `${xlsxName} ${fs.existsSync(xlsxPath) ? fs.statSync(xlsxPath).size : 0}`);
      await page.waitForTimeout(150);

      // 导出 CSV
      const [dlCsv] = await Promise.all([
        page.waitForEvent('download', { timeout: 10000 }),
        (async () => {
          await page.locator('.file-btn').click();
          await page.locator('.top-panel .fmt-item', { hasText: '导出当前工作表 CSV' }).click();
        })(),
      ]);
      const csvPath = `${artifactsDir}/tmp-export.csv`;
      await dlCsv.saveAs(csvPath);
      const csvBuf = fs.readFileSync(csvPath);
      const csvText = csvBuf.toString('utf8');
      t.check('导出 CSV 文件名以「工作表2.csv」结尾且带 UTF-8 BOM', dlCsv.suggestedFilename().endsWith('工作表2.csv') && csvBuf[0] === 0xef && csvBuf[1] === 0xbb && csvBuf[2] === 0xbf, dlCsv.suggestedFilename());
      t.check('CSV 内容是显示值（中文与公式结果 6）', csvText.includes('苹果') && csvText.includes('6') && csvText.includes('2026/12/30'), csvText.slice(0, 120).replace(/\r?\n/g, ' / '));

      // 导入 CSV（带逗号、引号和公式）
      await page.locator('[data-testid="csv-input"]').setInputFiles(csvPath);
      await page.waitForTimeout(350);
      t.check('导入 CSV 新建并切换到「tmp-export」工作表', (await page.locator('.sheet-tab.is-active').innerText()).includes('tmp-export') && (await page.locator('.sheet-tab-btn').count()) === 3, await page.locator('.sheet-tab.is-active').innerText());
      t.check('导入 CSV 后数据与公式还原', (await textAt(page, 0, 0)) === '名字' && (await textAt(page, 1, 0)) === '苹果' && (await textAt(page, 1, 2)) === '6' && (await textAt(page, 2, 2)) === '12');
      await h.undo(page);
      await page.waitForTimeout(120);
      t.check('撤销整次 CSV 导入移除新表并回到工作表2', (await page.locator('.sheet-tab-btn').count()) === 2 && (await page.locator('.sheet-tab.is-active').innerText()).includes('工作表2'));

      // 导入刚导出的 xlsx
      await page.locator('[data-testid="xlsx-input"]').setInputFiles(xlsxPath);
      await page.waitForTimeout(600);
      const tabCount = await page.locator('.sheet-tab-btn').count();
      t.check('导入 .xlsx 追加工作簿内全部工作表（共 4 张）并切到第一张导入表', tabCount === 4 && (await page.locator('.sheet-tab.is-active').innerText()).includes('工作表1 (2)'), `${tabCount} / ${await page.locator('.sheet-tab.is-active').innerText()}`);
      await page.locator('.sheet-tab-btn', { hasText: /^工作表2 \(2\)$/ }).click();
      await page.waitForTimeout(250);

      t.check('xlsx 往返：文本与公式结果保留', (await textAt(page, 0, 0)) === '名字' && (await textAt(page, 1, 0)) === '苹果' && (await textAt(page, 1, 2)) === '6' && (await textAt(page, 2, 2)) === '12', `${await textAt(page, 0, 0)} ${await textAt(page, 1, 2)} ${await textAt(page, 2, 2)}`);
      const dB1 = await cell(page, 0, 3).boundingBox();
      t.check('xlsx 往返：合并单元格 D1:E1 保留', (await cell(page, 0, 3).getAttribute('class')).includes('is-merged') && !!dB1 && Math.abs(dB1.width - 192) <= 2, JSON.stringify(dB1));
      t.check('xlsx 往返：冻结首行保留', (await page.locator('.freeze-line-h').count()) === 1 && (await page.locator('.freeze-line-v').count()) === 0);
      t.check('xlsx 往返：条件格式填充保留（C3 有填充、C2 无）', (await h.cellStyleBg(page, 2, 2)) === 'rgb(253, 243, 216)' && (await h.cellStyleBg(page, 1, 2)) !== 'rgb(253, 243, 216)', `${await h.cellStyleBg(page, 2, 2)} / ${await h.cellStyleBg(page, 1, 2)}`);
      t.check('xlsx 往返：日期与会计专用显示格式保留', (await textAt(page, 4, 0)) === '2026/12/30' && (await textAt(page, 5, 0)) === '¥ 1,234.50', `${await textAt(page, 4, 0)} / ${await textAt(page, 5, 0)}`);
      const font = await cell(page, 1, 0).evaluate((el) => {
        const cs = getComputedStyle(el);
        return { family: cs.fontFamily, size: cs.fontSize, weight: cs.fontWeight, borderW: cs.borderTopWidth, borderS: cs.borderTopStyle };
      });
      t.check('xlsx 往返：字体（宋体 18px 加粗）与边框保留', font.family.includes('宋体') && font.size === '18px' && font.weight === '700' && font.borderW !== '0px' && font.borderS !== 'none', JSON.stringify(font));
      const a7 = await cell(page, 6, 0).boundingBox();
      t.check('xlsx 往返：自动换行与行高 60 保留', (await cell(page, 6, 0).getAttribute('class')).includes('is-wrap') && !!a7 && Math.abs(a7.height - 60) <= 2, JSON.stringify(a7));

      await cell(page, 0, 5).click();
      await page.waitForTimeout(120);
      const dvOk = (await page.locator('.dv-list-btn').count()) === 1;
      t.check('xlsx 往返：数据验证规则保留（F1 出现序列下拉按钮）', dvOk);
      if (!dvOk) {
        await page.locator('.tb-dv-btn').click();
        await page.waitForTimeout(100);
        t.check('xlsx 往返：F1:F3 数据验证规则可重新打开（补充诊断）', (await page.locator('.dv-dialog').count()) === 1 && (await page.locator('.dv-range-text').innerText()).includes('F1:F3'), await page.locator('.dv-range-text').innerText().catch(() => 'no dialog'));
        await page.keyboard.press('Escape').catch(() => {});
      }

      await h.undo(page);
      await page.waitForTimeout(150);
      t.check('撤销整次 xlsx 导入移除新增表并回到工作表2', (await page.locator('.sheet-tab-btn').count()) === 2 && (await page.locator('.sheet-tab.is-active').innerText()).includes('工作表2'));
    },
  },
];
