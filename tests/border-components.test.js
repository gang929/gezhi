// @vitest-environment happy-dom
// 单元格边框组件交互（回归）：网格绘制边框拖拽时按 A1 地址提交，store 才能命中单元格。
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import Grid from '../src/components/Grid.vue';
import * as S from '../src/stores/workbook.js';

const mounted = [];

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

function loadStore() {
  Object.defineProperty(globalThis, 'localStorage', { value: makeStorage(), configurable: true, writable: true });
  S.initWorkbook();
  S.addSheet('边框绘制');
}

// 在 happy-dom 里触发指针事件（部分版本没有 PointerEvent 构造函数，手动补属性）
function firePointer(el, type, props = {}) {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  for (const [k, v] of Object.entries({ button: 0, pointerType: 'mouse', clientX: 20, clientY: 20, ...props })) {
    Object.defineProperty(ev, k, { value: v });
  }
  el.dispatchEvent(ev);
  return ev;
}

beforeEach(() => {
  document.body.innerHTML = '';
  // happy-dom 的布局尺寸都是 0，给滚动容器一个固定视口（800×500）
  for (const [prop, value] of [['clientWidth', 800], ['clientHeight', 500]]) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
  }
});

afterEach(() => {
  while (mounted.length) mounted.pop().unmount();
  document.body.innerHTML = '';
});

describe('组件：绘制边框', () => {
  it('拖拽经过 C7:D8：四格都加上四边边框，一步撤销，绘制模式保持', async () => {
    loadStore();
    for (const [r, c, v] of [[6, 2, 'p'], [6, 3, 'q'], [7, 2, 'r'], [7, 3, 's'], [5, 2, 'x']]) S.setRaw(r, c, v);
    const wrapper = mount(Grid, { attachTo: document.body });
    mounted.push(wrapper);
    await nextTick();

    const scroll = wrapper.find('.grid-scroll').element;
    scroll.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 500, width: 800, height: 500, x: 0, y: 0, toJSON: () => ({}) });
    const cellEl = (r, c) => wrapper.findAll('.cell').find((w) => Number(w.attributes('data-r')) === r && Number(w.attributes('data-c')) === c).element;

    S.ui.borderPaint = { s: 'dashed', c: '#b42318' };
    await nextTick();
    // 默认列宽 96、行高 28：C7 中心 (240, 182)，依次经过 D7 / C8 / D8
    firePointer(cellEl(6, 2), 'pointerdown', { clientX: 240, clientY: 182 });
    firePointer(window, 'pointermove', { clientX: 336, clientY: 182 });
    firePointer(window, 'pointermove', { clientX: 240, clientY: 210 });
    firePointer(window, 'pointermove', { clientX: 336, clientY: 210 });
    firePointer(window, 'pointerup', { clientX: 336, clientY: 210 });
    await nextTick();

    const side = { s: 'dashed', c: '#b42318' };
    for (const k of ['C7', 'D7', 'C8', 'D8']) {
      expect(S.state.cells[k].style.border).toEqual({ t: side, r: side, b: side, l: side });
    }
    expect(S.state.cells.C6.style).toBeUndefined();
    expect(S.ui.borderPaint).toEqual({ s: 'dashed', c: '#b42318' });

    expect(S.undo()).toBe(true);
    for (const k of ['C7', 'D7', 'C8', 'D8']) expect(S.state.cells[k].style).toBeUndefined();
    expect(S.state.cells.C7.raw).toBe('p');
  });
});
