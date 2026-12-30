// @vitest-environment happy-dom
// 组件级测试：真实挂载 Vue 组件（happy-dom 提供 DOM），验证点击 / 输入 / 焦点等交互。
// 每个用例开始前换一份内存版 localStorage 并重新初始化 store，相当于刷新一次页面。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import * as S from '../src/stores/workbook.js';
import FormulaBar from '../src/components/FormulaBar.vue';
import Grid from '../src/components/Grid.vue';
import Toolbar from '../src/components/Toolbar.vue';
import TopBar from '../src/components/TopBar.vue';
import SheetTabs from '../src/components/SheetTabs.vue';
import Icon from '../src/components/Icon.vue';
import { iconPaths } from '../src/core/icons.js';
import fs from 'node:fs';
import { resolve } from 'node:path';

function makeStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
  };
}

const mounted = [];

function mountComp(comp, saved) {
  const storage = makeStorage();
  for (const [k, v] of Object.entries(saved || {})) storage.setItem(k, v);
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  S.initWorkbook();
  const wrapper = mount(comp, { attachTo: document.body });
  mounted.push(wrapper);
  return { wrapper, storage };
}

beforeEach(() => {
  document.body.innerHTML = '';
  // happy-dom 的布局尺寸都是 0，网格挂载时会按 0×0 只渲染 2 列；
  // 这里给滚动容器一个固定视口（800×500），让可见区域与真实浏览器接近。
  for (const [prop, value] of [
    ['clientWidth', 800],
    ['clientHeight', 500],
  ]) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
  }
});

afterEach(() => {
  while (mounted.length) mounted.pop().unmount();
  document.body.innerHTML = '';
});

describe('组件：公式栏', () => {
  it('点 fx 按钮：光标进入公式栏输入框并开始编辑，光标落在末尾', async () => {
    const { wrapper } = mountComp(FormulaBar);
    const btn = wrapper.find('button.fx-mark');
    expect(btn.exists()).toBe(true);
    expect(btn.attributes('type')).toBe('button');
    await btn.trigger('click');
    await nextTick();
    const input = wrapper.find('input.formula-input').element;
    expect(document.activeElement).toBe(input);
    expect(S.ui.editing).toMatchObject({ r: 0, c: 0, draft: '项目', focus: false });
    expect(input.selectionStart).toBe(input.value.length);
    expect(input.selectionEnd).toBe(input.value.length);
  });

  it('公式栏里输入公式并回车：写入结果、选区下移、焦点回到网格', async () => {
    const { wrapper } = mountComp(FormulaBar);
    S.selectCell(19, 5); // F20
    await nextTick();
    const input = wrapper.find('input.formula-input');
    expect(input.element.value).toBe('');
    await input.setValue('=1+2');
    expect(S.ui.editing).toMatchObject({ r: 19, c: 5, draft: '=1+2' });
    await input.trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(S.state.cells.F20).toEqual({ raw: '=1+2' });
    expect(S.results.value.F20).toEqual({ value: 3 });
    expect(S.ui.anchor).toEqual({ r: 20, c: 5 });
    expect(S.ui.editing).toBeNull();
  });

  it('公式栏里按 Esc 取消编辑，不写入草稿', async () => {
    const { wrapper } = mountComp(FormulaBar);
    S.selectCell(0, 0);
    await nextTick();
    const input = wrapper.find('input.formula-input');
    await input.setValue('改坏了');
    await input.trigger('keydown', { key: 'Escape' });
    await nextTick();
    expect(S.state.cells.A1.raw).toBe('项目');
    expect(S.ui.editing).toBeNull();
  });
});

describe('组件：网格', () => {
  // 在 happy-dom 里触发指针事件（部分版本没有 PointerEvent 构造函数，手动补属性）
  function firePointer(el, type, props = {}) {
    const ev = new Event(type, { bubbles: true, cancelable: true });
    for (const [k, v] of Object.entries({ button: 0, pointerType: 'mouse', clientX: 20, clientY: 20, ...props })) {
      Object.defineProperty(ev, k, { value: v });
    }
    el.dispatchEvent(ev);
    return ev;
  }

  it('空白单元格也渲染在 DOM 中，并且可以点选', async () => {
    const { wrapper } = mountComp(Grid);
    await nextTick(); // 等 onMounted 里的 measure() 触发重渲染完成
    const cells = wrapper.findAll('.cell');
    expect(cells.length).toBeGreaterThan(0);
    const empty = wrapper.findAll('.cell.cell-empty').find((w) => !w.text());
    expect(empty).toBeTruthy();
    const r = Number(empty.attributes('data-r'));
    const c = Number(empty.attributes('data-c'));
    const { colName } = await import('../src/core/utils.js');
    expect(S.state.cells[colName(c) + (r + 1)]).toBeUndefined();
    firePointer(empty.element, 'pointerdown');
    window.dispatchEvent(new Event('pointerup'));
    await nextTick();
    expect(S.ui.anchor).toEqual({ r, c });
    expect(S.ui.focus).toEqual({ r, c });
  });

  it('双击空白单元格进入行内编辑，输入后回车写入并下移', async () => {
    const { wrapper } = mountComp(Grid);
    await nextTick();
    // 选一个可见的空单元格（示例表 G1，即第 0 行第 6 列）
    const target = wrapper.find('.cell[data-r="0"][data-c="6"]');
    expect(target.exists()).toBe(true);
    const r = Number(target.attributes('data-r'));
    const c = Number(target.attributes('data-c'));
    S.selectCell(r, c);
    await nextTick();
    // 双击：click 事件的 detail 为 2
    target.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }));
    await nextTick();
    expect(S.ui.editing).toMatchObject({ r, c, draft: '', focus: true });
    const editor = wrapper.find('.cell-editor');
    expect(editor.exists()).toBe(true);
    await editor.setValue('你好');
    await editor.trigger('keydown', { key: 'Enter' });
    await nextTick();
    const { colName } = await import('../src/core/utils.js');
    const key = colName(c) + (r + 1);
    expect(S.state.cells[key]).toEqual({ raw: '你好' });
    expect(S.ui.editing).toBeNull();
  });

  it('点击非活动单元格会切换选区；编辑区已打开时点击别处先提交草稿', async () => {
    const { wrapper } = mountComp(Grid);
    await nextTick();
    const b2 = wrapper.find('.cell[data-r="1"][data-c="1"]');
    firePointer(b2.element, 'pointerdown');
    window.dispatchEvent(new Event('pointerup'));
    await nextTick();
    expect(S.ui.anchor).toEqual({ r: 1, c: 1 });
    // 开始行内编辑并改草稿，再点别的格子
    S.startEditing(1, 1, '9999', true);
    await nextTick();
    const a3 = wrapper.find('.cell[data-r="2"][data-c="0"]');
    firePointer(a3.element, 'pointerdown');
    window.dispatchEvent(new Event('pointerup'));
    await nextTick();
    expect(S.state.cells.B2.raw).toBe('9999');
    expect(S.ui.anchor).toEqual({ r: 2, c: 0 });
  });

  it('填充柄：拖动手柄出现预览框，松手完成填充并把选区扩为并集；编辑时隐藏手柄', async () => {
    const { wrapper } = mountComp(Grid);
    await nextTick();
    S.addSheet('填充');
    S.setRaw(0, 0, '1');
    S.setRaw(1, 0, '2');
    S.selectCell(0, 0);
    S.moveSelection(1, 0, true);
    await nextTick();
    const handle = wrapper.find('.fill-handle');
    expect(handle.exists()).toBe(true);
    // 选区 A1:A2 右下角：默认列宽 96、行高 28 → 手柄定位在 (96, 56)
    expect(handle.element.style.left).toBe('96px');
    expect(handle.element.style.top).toBe('56px');

    // happy-dom 的 getBoundingClientRect 全是 0，给滚动容器一个固定位置来换算指针坐标
    const scroller = wrapper.find('.grid-scroll').element;
    scroller.getBoundingClientRect = () => ({ left: 100, top: 50, right: 900, bottom: 550, width: 800, height: 500, x: 100, y: 50 });
    firePointer(handle.element, 'pointerdown', { clientX: 196, clientY: 106 });
    await nextTick();
    expect(wrapper.find('.fill-handle').exists()).toBe(false); // 拖动中隐藏手柄
    // 拖到第 4 行（索引 3，A4）：x=30、y=90 → clientX=130、clientY=140，避开自动滚动边缘
    firePointer(window, 'pointermove', { clientX: 130, clientY: 140 });
    await nextTick();
    const preview = wrapper.find('.fill-preview');
    expect(preview.exists()).toBe(true);
    expect(preview.element.style.width).toBe('96px');
    expect(preview.element.style.height).toBe('112px'); // 4 行 × 28

    firePointer(window, 'pointerup', { clientX: 130, clientY: 140 });
    await nextTick();
    expect(S.state.cells.A3.raw).toBe('3'); // 1、2 → 等差序列 3、4
    expect(S.state.cells.A4.raw).toBe('4');
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 });
    expect(S.ui.focus).toEqual({ r: 3, c: 0 });
    expect(wrapper.find('.fill-preview').exists()).toBe(false);
    expect(wrapper.find('.fill-handle').exists()).toBe(true);
    expect(wrapper.find('.fill-handle').element.style.top).toBe('112px'); // 填充后移到新选区右下角

    // 正在行内编辑时不显示手柄
    S.startEditing(0, 0, 'x', true);
    await nextTick();
    expect(wrapper.find('.fill-handle').exists()).toBe(false);
  });
});

describe('组件：工具栏', () => {
  it('加粗按钮切换当前格样式，撤销 / 重做按钮启用状态随之变化', async () => {
    const { wrapper } = mountComp(Toolbar);
    S.selectCell(1, 0); // A2（示例表里 A1 表头本来就是粗体，选一个非粗体格）
    await nextTick();
    const bold = wrapper.find('button[title^="加粗"]');
    const undoBtn = wrapper.find('button[title^="撤销"]');
    const redoBtn = wrapper.find('button[title^="重做"]');
    expect(undoBtn.attributes('disabled')).toBeDefined();
    await bold.trigger('click');
    await nextTick();
    expect(S.state.cells.A2.style.bold).toBe(true);
    expect(undoBtn.attributes('disabled')).toBeUndefined();
    await undoBtn.trigger('click');
    await nextTick();
    expect(S.state.cells.A2).toEqual({ raw: '房租' });
    expect(redoBtn.attributes('disabled')).toBeUndefined();
  });

  it('数字格式面板：选择「百分比」写入样式并收起面板', async () => {
    const { wrapper } = mountComp(Toolbar);
    S.selectCell(2, 2); // C3
    await nextTick();
    await wrapper.find('button[title="数字格式"]').trigger('click');
    await nextTick();
    const items = wrapper.findAll('.fmt-item');
    const pct = items.find((b) => b.text().includes('百分比'));
    await pct.trigger('click');
    await nextTick();
    expect(S.state.cells.C3.style.fmt).toBe('percent');
    expect(wrapper.find('.tb-panel').exists()).toBe(false);
  });

  it('调色板：文字颜色 10 格、填充颜色 12 格，选项写入样式并收起面板', async () => {
    const { wrapper } = mountComp(Toolbar);
    S.selectCell(0, 1); // B1（表头，已有内容）
    await nextTick();
    await wrapper.find('button[title="文字颜色"]').trigger('click');
    await nextTick();
    const textPanel = wrapper.find('.tb-panel.swatch-panel');
    expect(textPanel.exists()).toBe(true);
    expect(textPanel.findAll('.swatch')).toHaveLength(10); // 9 色 + 默认颜色
    // 调色板布局：色块放在 .swatch-grid 网格里，默认颜色 / 无填充是底部整行按钮（不在网格里）
    expect(textPanel.findAll('.swatch-grid .swatch')).toHaveLength(9);
    expect(textPanel.find('.swatch-grid .swatch-none').exists()).toBe(false);
    expect(textPanel.find('.swatch-grid + .tb-panel-rule').exists()).toBe(true);
    expect(textPanel.find('.swatch-none').text()).toContain('默认颜色');
    await textPanel.find('button[aria-label="文字颜色 #b42318"]').trigger('click');
    await nextTick();
    expect(S.state.cells.B1.style.color).toBe('#b42318');
    expect(wrapper.find('.tb-panel').exists()).toBe(false);

    await wrapper.find('button[title="填充颜色"]').trigger('click');
    await nextTick();
    const fillPanel = wrapper.find('.tb-panel.swatch-panel');
    expect(fillPanel.exists()).toBe(true);
    expect(fillPanel.findAll('.swatch')).toHaveLength(12); // 11 色 + 无填充
    expect(fillPanel.findAll('.swatch-grid .swatch')).toHaveLength(11);
    expect(fillPanel.find('.swatch-none').text()).toContain('无填充');
    await fillPanel.find('button[aria-label="填充颜色 #f2b84b"]').trigger('click');
    await nextTick();
    expect(S.state.cells.B1.style.fill).toBe('#f2b84b');
    expect(wrapper.find('.tb-panel').exists()).toBe(false);
  });

  it('行列面板：按选区行数显示，在上方插入行后面板收起、数据下移、公式随之调整', async () => {
    const { wrapper } = mountComp(Toolbar);
    S.selectCell(1, 0); // A2
    S.moveSelection(1, 0, true); // 扩展到 A3，共 2 行
    await nextTick();
    const trigger = wrapper.find('button[title="插入或删除行列"]');
    expect(trigger.attributes('aria-expanded')).toBe('false');
    await trigger.trigger('click');
    await nextTick();
    expect(trigger.attributes('aria-expanded')).toBe('true');
    const panel = wrapper.find('.tb-panel');
    expect(panel.exists()).toBe(true);
    const items = panel.findAll('.fmt-item');
    expect(items.map((b) => b.text())).toEqual([
      '在上方插入 2 行',
      '在下方插入 2 行',
      '删除 2 行',
      '在左侧插入 1 列',
      '在右侧插入 1 列',
      '删除 1 列',
      '插入单元格…',
      '删除单元格…',
    ]);
    await items[0].trigger('click');
    await nextTick();
    expect(wrapper.find('.tb-panel').exists()).toBe(false);
    expect(S.state.cells.A2).toBeUndefined();
    expect(S.state.cells.A3).toBeUndefined();
    expect(S.state.cells.A4).toEqual({ raw: '房租' }); // 原 A2 → A4
    expect(S.state.cells.A5).toEqual({ raw: '餐饮' }); // 原 A3 → A5
    expect(S.state.cells.D6).toEqual({ raw: '=C6-B6', style: { fmt: 'currency' } }); // 原 D4 下移两行
    expect(S.state.cells.A13.raw).toBe('=IF(D9<0,"本月超支","本月有结余")'); // 原 A11 下移，引用 D7 → D9
    expect(S.results.value.B9).toEqual({ value: 5828 }); // 原 B7 合计 =SUM(B2:B6) → 区域扩大为 B4:B8
    expect(S.ui.anchor).toEqual({ r: 3, c: 0 }); // 选区跟着下移两行
    expect(S.ui.focus).toEqual({ r: 4, c: 0 });
  });

  it('行列面板：删除所选行；在左侧插入列时数据与列宽一起右移', async () => {
    const { wrapper } = mountComp(Toolbar);
    S.selectCell(1, 0); // A2
    await nextTick();
    await wrapper.find('button[title="插入或删除行列"]').trigger('click');
    await nextTick();
    await wrapper.findAll('.fmt-item').find((b) => b.text() === '删除 1 行').trigger('click');
    await nextTick();
    expect(S.state.cells.A2).toEqual({ raw: '餐饮' }); // 原 A3 上移
    expect(S.state.cells.B2).toEqual({ raw: '1800', style: { fmt: 'currency' } });
    expect(S.state.cells.D2).toEqual({ raw: '=C2-B2', style: { fmt: 'currency' } });
    expect(S.state.cells.B6).toEqual({ raw: '=SUM(B2:B5)', style: { fmt: 'currency', bold: true } });
    expect(S.results.value.B6).toEqual({ value: 2628 }); // 删掉房租 3200 后的合计
    expect(S.state.cells.A10.raw).toBe('=IF(D6<0,"本月超支","本月有结余")'); // 原 A11 上移，D7 → D6

    // 选中 E 列（默认列宽 28），在左侧插入一列：数据与列宽都右移
    S.selectCell(0, 4);
    await nextTick();
    await wrapper.find('button[title="插入或删除行列"]').trigger('click');
    await nextTick();
    await wrapper.findAll('.fmt-item').find((b) => b.text() === '在左侧插入 1 列').trigger('click');
    await nextTick();
    expect(S.state.cells.G2).toEqual({ raw: '=C6/B6', style: { fmt: 'percent' } }); // 原 F3 删行上移后，再随列插入搬到 G2
    expect(S.state.cells.F2).toBeUndefined();
    expect(S.results.value.G2.value).toBeCloseTo(2558 / 2628, 6); // 列插入不影响公式里的 C6、B6
    expect(S.state.cells.G3).toEqual({ raw: '=COUNT(B2:B5)', style: { fmt: 'integer' } }); // 原 F4：删行收缩 + 列右移
    expect(S.results.value.G3).toEqual({ value: 4 });
    expect(S.colWidthAt(5)).toBe(28); // 原 E 列宽 → F
    expect(S.colWidthAt(6)).toBe(120); // 原 F 列宽 → G
    expect(S.colWidthAt(4)).toBe(S.DEFAULT_COL_W);
  });

  it('工具栏采用 Excel 风格功能区：分组顺序、粘贴按钮、格式刷 / 合并 / 边框 / 填充图标', async () => {
    const { wrapper } = mountComp(Toolbar);
    await nextTick();
    const groups = wrapper.findAll('.toolbar > .ribbon-group');
    expect(groups.map((g) => g.attributes('aria-label'))).toEqual([
      '快速访问', '剪贴板', '字体', '对齐方式', '数字', '样式', '单元格', '编辑', '数据', '公式', '视图',
    ]);
    expect(wrapper.findAll('.ribbon-group-label')).toHaveLength(0);
    const clipboard = groups.find((g) => g.attributes('aria-label') === '剪贴板');
    const paste = clipboard.find('.tb-paste-btn');
    expect(paste.find('.tb-paste-glyph').exists()).toBe(true);
    expect(paste.find('.tb-paste-label').text()).toContain('粘贴');
    const iconOf = (sel) => wrapper.find(sel).findComponent(Icon).props('name');
    expect(iconOf('.tb-cut')).toBe('cut');
    expect(iconOf('.tb-copy')).toBe('copy');
    expect(wrapper.find('.tb-cut').attributes('title')).toBe('剪切 (Ctrl+X)');
    expect(wrapper.find('.tb-copy').attributes('title')).toBe('复制 (Ctrl+C)');
    expect(iconOf('.tb-format-painter')).toBe('formatPainter');
    // 剪贴板组顺序：粘贴 → 剪切 → 复制 → 格式刷 → 清除格式
    const clipBtns = clipboard.findAll('.icon-btn').map((b) => b.classes().find((c) => c.startsWith('tb-')));
    expect(clipBtns).toEqual(['tb-paste-btn', 'tb-cut', 'tb-copy', 'tb-format-painter', 'tb-clear-format']);
    expect(groups.find((g) => g.attributes('aria-label') === '编辑').find('.tb-clear-format').exists()).toBe(false);
    expect(iconOf('.tb-clear-format')).toBe('eraser');
    // 字体组：删除线 / 上标 / 下标 / 增大减小字号直接显示，不收起进菜单
    const fontGroup = groups.find((g) => g.attributes('aria-label') === '字体');
    for (const cls of ['.tb-strike', '.tb-super', '.tb-sub', '.tb-size-up', '.tb-size-down']) {
      expect(fontGroup.find(cls).exists()).toBe(true);
    }
    expect(iconOf('.tb-strike')).toBe('strike');
    expect(iconOf('.tb-super')).toBe('sup');
    expect(iconOf('.tb-sub')).toBe('sub');
    expect(iconOf('.merge-toggle')).toBe('merge');
    expect(iconOf('button[title="填充颜色"]')).toBe('bucket');
    expect(iconOf('.tb-border-btn')).toBe('borders');
    // 图标定义缺失时 <Icon> 会渲染成空白：逐个校验图标库里有对应路径
    for (const name of ['formatPainter', 'cut', 'copy', 'paste', 'pasteValues', 'pasteFormulas', 'pasteFormats', 'transpose', 'ruler', 'link', 'merge', 'mergeCenter', 'unmerge', 'freezeRow', 'freezeCol', 'freezePane', 'unfreeze', 'bucket', 'borders', 'sliders', 'numberFmt', 'sortAsc', 'validation', 'dataClean', 'dedupe', 'textToCols', 'series']) {
      expect(iconPaths[name], `icons.js 缺少 ${name}`).toBeTruthy();
    }
    // 格式刷图标缩到 16（32 视窗内容约 13px），与其它 18px 线性图标的可视高度一致
    expect(wrapper.find('.tb-format-painter').findComponent(Icon).props('size')).toBe(16);
    expect(wrapper.find('.tb-format-painter').findComponent(Icon).props('viewBox')).toBe('0 0 32 32');
    // 文字按钮也带图标：布局 / 数字格式 / 排序筛选 / 数据验证 / 数据整理
    for (const sel of ['.tb-layout-btn', '.tb-dv-btn', '.tb-sort-btn', '.tb-clean-btn', 'button[aria-haspopup="listbox"]']) {
      expect(wrapper.find(sel).find('svg').exists(), `${sel} 缺少图标`).toBe(true);
    }
    // 排序与筛选 / 数据整理下拉面板：菜单项都带图标槽
    await wrapper.find('.tb-sort-btn').trigger('click');
    await nextTick();
    let panel = wrapper.find('.tb-sort-panel');
    expect(panel.findAll('.fmt-item')).toHaveLength(5);
    expect(panel.findAll('.fmt-item .tb-menu-ico svg')).toHaveLength(5);
    expect(panel.find('.tb-auto-filter .tb-menu-ico').findComponent(Icon).props('name')).toBe('filter');
    await wrapper.find('.tb-sort-btn').trigger('click');
    await nextTick();
    await wrapper.find('.tb-clean-btn').trigger('click');
    await nextTick();
    panel = wrapper.find('.tb-clean-panel');
    expect(panel.findAll('.fmt-item')).toHaveLength(6);
    expect(panel.findAll('.fmt-item .tb-menu-ico svg')).toHaveLength(6);
    for (const [sel, name] of [['.tb-dup-btn', 'dedupe'], ['.tb-t2c-btn', 'textToCols'], ['.tb-flash-btn', 'flash'], ['.tb-series-btn', 'series'], ['.tb-ins-cells-btn', 'cellsInsert'], ['.tb-del-cells-btn', 'cellsDelete']]) {
      expect(panel.find(`${sel} .tb-menu-ico`).findComponent(Icon).props('name'), sel).toBe(name);
    }
  });

  it('粘贴下拉面板：7 个菜单项都带图标，名称与类名不变', async () => {
    const { wrapper } = mountComp(Toolbar);
    await nextTick();
    await wrapper.find('.tb-paste-btn').trigger('click');
    await nextTick();
    const panel = wrapper.find('.tb-paste-panel');
    expect(panel.exists()).toBe(true);
    expect(panel.findAll('.fmt-item')).toHaveLength(7);
    expect(panel.findAll('.tb-menu-ico svg')).toHaveLength(7);
    for (const [sel, name] of [
      ['.tb-paste-all', 'paste'],
      ['.tb-paste-values', 'pasteValues'],
      ['.tb-paste-formulas', 'pasteFormulas'],
      ['.tb-paste-formats', 'pasteFormats'],
      ['.tb-paste-transpose', 'transpose'],
      ['.tb-paste-colw', 'ruler'],
      ['.tb-paste-link', 'link'],
    ]) {
      expect(panel.find(`${sel} .tb-menu-ico`).findComponent(Icon).props('name'), sel).toBe(name);
    }
    // 运算与跳过空单元格两行保持原样，不进入菜单项
    expect(panel.find('.tb-paste-op').exists()).toBe(true);
    expect(panel.find('.tb-paste-skip').exists()).toBe(true);
  });

  it('合并单元格与冻结窗格下拉面板：菜单项都带图标，冻结当前方式在右侧打勾', async () => {
    const { wrapper } = mountComp(Toolbar);
    await nextTick();
    // 合并单元格面板：合并后居中 / 合并单元格 / 取消合并单元格
    await wrapper.find('.merge-toggle').trigger('click');
    await nextTick();
    let panel = wrapper.find('.tb-panel[aria-label="合并单元格"]');
    expect(panel.exists()).toBe(true);
    expect(panel.findAll('.fmt-item')).toHaveLength(3);
    for (const [sel, name] of [['.merge-center', 'mergeCenter'], ['.merge-cells', 'merge'], ['.merge-none', 'unmerge']]) {
      expect(panel.find(`${sel} .tb-menu-ico`).findComponent(Icon).props('name'), sel).toBe(name);
    }
    await wrapper.find('.merge-toggle').trigger('click');
    await nextTick();
    // 冻结窗格面板：冻结首行 / 冻结首列 / 按活动格 / 取消冻结
    S.freezeRows(1);
    await nextTick();
    await wrapper.find('.freeze-toggle').trigger('click');
    await nextTick();
    panel = wrapper.find('.tb-panel[aria-label="冻结窗格"]');
    expect(panel.exists()).toBe(true);
    const items = panel.findAll('.fmt-item');
    expect(items).toHaveLength(4);
    for (const [i, name] of [[0, 'freezeRow'], [1, 'freezeCol'], [2, 'freezePane'], [3, 'unfreeze']]) {
      expect(items[i].find('.tb-menu-ico').findComponent(Icon).props('name'), `第 ${i} 项`).toBe(name);
    }
    // 当前生效的「冻结首行」在文字右侧有勾选图标，其余项没有
    expect(items[0].find('.tb-item-check svg').exists()).toBe(true);
    expect(panel.findAll('.tb-item-check')).toHaveLength(1);
  });

  it('剪贴板组：复制写入内部剪贴板且不改内容，剪切清空源内容，粘贴可用', async () => {
    const { wrapper } = mountComp(Toolbar);
    await nextTick();
    S.setRaw(12, 0, '源一');
    S.setRaw(13, 0, '源二');
    // 复制：内部剪贴板拿到内容，原单元格不动，提示「已复制」
    S.selectCell(12, 0);
    await wrapper.find('.tb-copy').trigger('click');
    expect(S.ui.clipboardActive).toBe(true);
    expect(S.clip.data.cells[0][0].raw).toBe('源一');
    expect(S.state.cells.A13.raw).toBe('源一');
    expect(S.ui.toast).toBe('已复制 1×1');
    // 剪切：清空源单元格，提示「已剪切」，之后粘贴到别处拿到原内容
    S.selectCell(13, 0);
    await wrapper.find('.tb-cut').trigger('click');
    expect(S.ui.toast).toBe('已剪切 1×1');
    expect((S.state.cells.A14 || {}).raw || '').toBe('');
    S.pasteInternal(14, 0);
    expect(S.state.cells.A15.raw).toBe('源二');
    expect(wrapper.find('.tb-panel').exists()).toBe(false);
  });

  it('组件里用到的每个 Icon 名称都在图标库中有定义（防止图标空白）', () => {
    const dir = resolve(process.cwd(), 'src/components');
    const missing = [];
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.vue'))) {
      const src = fs.readFileSync(resolve(dir, f), 'utf8');
      for (const m of src.matchAll(/<Icon[^>]*?\sname="([A-Za-z0-9]+)"/g)) {
        if (!iconPaths[m[1]]) missing.push(`${f}: ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('边框下拉面板：线型 / 颜色在上，9 个边框预设为图标按钮，底部为清除斜线与绘制边框', async () => {
    const { wrapper } = mountComp(Toolbar);
    await nextTick();
    await wrapper.find('.tb-border-btn').trigger('click');
    await nextTick();
    const panel = wrapper.find('.tb-border-panel');
    expect(panel.exists()).toBe(true);
    expect(panel.find('#tb-border-line').exists()).toBe(true);
    expect(panel.findAll('.tb-border-color')).toHaveLength(6);
    const presets = panel.findAll('.tb-border-icon');
    expect(presets).toHaveLength(9);
    expect(presets.map((b) => b.attributes('title'))).toEqual([
      '全部边框', '外侧框线', '无边框', '上边框', '下边框', '左边框', '右边框', '斜线上', '斜线下',
    ]);
    expect(presets.map((b) => b.findComponent(Icon).props('name'))).toEqual([
      'borderAll', 'borderOuter', 'borderNone', 'borderTop', 'borderBottom', 'borderLeft', 'borderRight', 'borderDiagUp', 'borderDiagDown',
    ]);
    // 图标按钮不显示文字（文字只给读屏用），避免挤占宽度
    for (const b of presets) {
      for (const span of b.findAll('span')) expect(span.classes()).toContain('sr-only');
    }
    expect(panel.findAll('.tb-border-presets .fmt-item')).toHaveLength(0);
    expect(panel.find('.tb-border-footer .tb-diag-none').text()).toBe('清除斜线');
    expect(panel.find('.tb-border-footer .tb-border-paint').text()).toBe('绘制边框');
    // 点图标预设仍然生效并收起面板
    S.selectCell(0, 0);
    await presets[0].trigger('click');
    await nextTick();
    expect(wrapper.find('.tb-border-panel').exists()).toBe(false);
  });
});

describe('组件：工作表标签栏', () => {
  it('点「+」新增工作表并切换过去；点标签切换当前表', async () => {
    const { wrapper } = mountComp(SheetTabs);
    expect(wrapper.findAll('.sheet-tab')).toHaveLength(1);
    expect(wrapper.find('.sheet-tab.is-active').text()).toContain('工作表1');
    // 「+」紧跟在工作表名字后面：在横向滚动容器内，且是最后一个子元素
    const scroller = wrapper.find('.sheet-tabs-scroll');
    expect(scroller.find('.sheet-add').exists()).toBe(true);
    expect(scroller.element.lastElementChild.classList.contains('sheet-add')).toBe(true);
    await wrapper.find('.sheet-add').trigger('click');
    await nextTick();
    const tabs = wrapper.findAll('.sheet-tab');
    expect(tabs).toHaveLength(2);
    expect(wrapper.find('.sheet-tab.is-active').text()).toContain('工作表2');
    expect(S.state.activeSheetId).toBe(S.state.sheets[1].id);
    // 点第一个标签切回去
    await tabs[0].find('.sheet-tab-btn').trigger('click');
    await nextTick();
    expect(S.state.activeSheetId).toBe(S.state.sheets[0].id);
    expect(wrapper.find('.sheet-tab.is-active').text()).toContain('工作表1');
    // 只有当前表显示删除按钮
    expect(wrapper.findAll('.sheet-tab-del')).toHaveLength(1);
  });

  it('双击标签重命名：回车提交；改成已有名称会被拒绝并提示', async () => {
    const { wrapper } = mountComp(SheetTabs);
    S.addSheet('预算');
    await nextTick();
    const first = wrapper.findAll('.sheet-tab')[0];
    await first.find('.sheet-tab-btn').trigger('dblclick');
    await nextTick();
    await nextTick();
    const input = wrapper.find('.sheet-tab-input');
    expect(input.exists()).toBe(true);
    expect(input.element.value).toBe('工作表1');
    await input.setValue(' 总表 ');
    await input.trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(S.state.sheets[0].name).toBe('总表');
    expect(wrapper.find('.sheet-tab-input').exists()).toBe(false);

    // 再改名成已有名称「预算」→ 拒绝并保持原名
    await wrapper.findAll('.sheet-tab')[0].find('.sheet-tab-btn').trigger('dblclick');
    await nextTick();
    await nextTick();
    const input2 = wrapper.find('.sheet-tab-input');
    await input2.setValue('预算');
    await input2.trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(S.state.sheets[0].name).toBe('总表');
    expect(S.ui.toast).toContain('预算');
  });

  it('Esc 放弃重命名；点删除按钮删掉当前工作表', async () => {
    const { wrapper } = mountComp(SheetTabs);
    S.addSheet('第二张');
    await nextTick();
    const second = wrapper.findAll('.sheet-tab')[1];
    await second.find('.sheet-tab-btn').trigger('dblclick');
    await nextTick();
    await nextTick();
    const input = wrapper.find('.sheet-tab-input');
    await input.setValue('不要这个名字');
    await input.trigger('keydown', { key: 'Escape' });
    await nextTick();
    expect(S.state.sheets[1].name).toBe('第二张');
    expect(wrapper.find('.sheet-tab-input').exists()).toBe(false);

    await wrapper.find('.sheet-tab-del').trigger('click');
    await nextTick();
    expect(S.state.sheets).toHaveLength(1);
    expect(S.state.sheets[0].name).toBe('工作表1');
    expect(wrapper.findAll('.sheet-tab-del')).toHaveLength(0); // 只剩一张时不显示删除按钮
  });
});

describe('组件：顶栏', () => {
  it('改标题后回车提交；清空失焦恢复原名', async () => {
    const { wrapper } = mountComp(TopBar);
    const input = wrapper.find('input.title-input');
    await input.setValue('2026 家庭预算');
    input.element.focus(); // 真实场景里用户是在聚焦的输入框里按回车，回车后失焦提交
    await input.trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(S.state.title).toBe('2026 家庭预算');
    expect(input.element.value).toBe('2026 家庭预算');

    await input.setValue('   ');
    await input.trigger('blur');
    await nextTick();
    expect(S.state.title).toBe('2026 家庭预算');
    expect(input.element.value).toBe('2026 家庭预算');
  });

  it('保存状态胶囊显示「已保存到本机」', async () => {
    const { wrapper } = mountComp(TopBar);
    S.flushSave();
    await nextTick();
    const status = wrapper.find('.save-status');
    expect(status.exists()).toBe(true);
    expect(status.text()).toContain('已保存到本机');
  });

  it('文件菜单：展开显示导入导出项，Esc 与点外部收起；导出 CSV / .xlsx 触发下载', async () => {
    const downloads = [];
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob) => {
      downloads.push({ type: blob.type });
      return 'blob:test';
    });
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      downloads[downloads.length - 1].name = this.download;
    });
    try {
      const { wrapper } = mountComp(TopBar);
      const btn = wrapper.find('button.file-btn');
      expect(btn.exists()).toBe(true);
      expect(wrapper.find('.top-panel').exists()).toBe(false);
      await btn.trigger('click');
      expect(wrapper.find('.top-panel').exists()).toBe(true);
      const items = wrapper.findAll('.top-panel .fmt-item');
      expect(items.length).toBe(7);
      expect(items[0].text()).toContain('新建空白工作簿');
      expect(items[1].text()).toContain('重置为示例工作簿');
      expect(items[2].text()).toContain('打开工作簿 (.xlsx)');
      expect(items[3].text()).toContain('导入 CSV');
      expect(items[4].text()).toContain('导入 Excel');
      expect(items[5].text()).toContain('导出当前工作表 CSV');
      expect(items[6].text()).toContain('导出工作簿 .xlsx');

      // 导出当前工作表 CSV：触发下载、收起菜单、给出提示
      await items[5].trigger('click');
      await nextTick();
      expect(wrapper.find('.top-panel').exists()).toBe(false);
      expect(downloads[0].name).toBe('家庭预算 · 示例-工作表1.csv');
      expect(downloads[0].type).toContain('text/csv');
      expect(S.ui.toast).toContain('已导出');

      // 导出整个工作簿 .xlsx
      await btn.trigger('click');
      await wrapper.findAll('.top-panel .fmt-item')[6].trigger('click');
      await nextTick();
      expect(downloads[1].name).toBe('家庭预算 · 示例.xlsx');
      expect(downloads[1].type).toContain('spreadsheetml.sheet');
      expect(S.ui.toast).toContain('已导出');

      // Esc 收起
      await btn.trigger('click');
      expect(wrapper.find('.top-panel').exists()).toBe(true);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await nextTick();
      expect(wrapper.find('.top-panel').exists()).toBe(false);

      // 点菜单外部收起
      await btn.trigger('click');
      expect(wrapper.find('.top-panel').exists()).toBe(true);
      const outside = new Event('pointerdown', { bubbles: true });
      document.body.dispatchEvent(outside);
      await nextTick();
      expect(wrapper.find('.top-panel').exists()).toBe(false);
    } finally {
      clickSpy.mockRestore();
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('文件菜单：选择 CSV / .xlsx 文件后导入为新的工作表并切换过去', async () => {
    const { wrapper } = mountComp(TopBar);
    await wrapper.find('button.file-btn').trigger('click');
    const csvInput = wrapper.find('input[data-testid="csv-input"]');
    expect(csvInput.exists()).toBe(true);
    const csvFile = new File(['名称,数量\n苹果,3\n香蕉,=1+2\n'], '水果.csv', { type: 'text/csv' });
    Object.defineProperty(csvInput.element, 'files', { value: [csvFile], configurable: true });
    await csvInput.trigger('change');
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    expect(S.state.sheets.length).toBe(2);
    expect(S.state.sheets[1].name).toBe('水果');
    expect(S.state.activeSheetId).toBe(S.state.sheets[1].id);
    expect(S.state.cells.A2).toEqual({ raw: '苹果' });
    expect(S.results.value.B3).toEqual({ value: 3 });
    expect(S.ui.toast).toContain('已导入 CSV');

    // 再用导出的 .xlsx 走一遍导入：追加一张重名加后缀的工作表
    const xlsx = S.exportXLSX();
    const xlsxInput = wrapper.find('input[data-testid="xlsx-input"]');
    expect(xlsxInput.exists()).toBe(true);
    const before = S.state.sheets.length;
    const file = new File([xlsx.bytes], '回来.xlsx');
    Object.defineProperty(xlsxInput.element, 'files', { value: [file], configurable: true });
    await xlsxInput.trigger('change');
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    expect(S.state.sheets.length).toBe(before + 2);
    expect(S.state.sheets[before].name).toBe('工作表1 (2)');
    expect(S.state.activeSheetId).toBe(S.state.sheets[before].id);
    expect(S.ui.toast).toContain('已导入 2 张工作表');
  });
});
