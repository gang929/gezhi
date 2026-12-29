// 网格与外部（顶栏、公式栏、名称框、工具栏）之间的一个小桥：
// Grid.vue 挂载时登记“聚焦网格”“把单元格滚入视野”两个方法，其他组件通过这里调用，
// 省去一层层传递事件和模板引用。
export const gridBridge = {
  focus: null, // () => void
  reveal: null, // (r, c) => void
};

export function focusGrid() {
  if (gridBridge.focus) gridBridge.focus();
}

export function revealCell(r, c) {
  if (gridBridge.reveal) gridBridge.reveal(r, c);
}

// 名称框（定位）聚焦登记：FormulaBar 挂载时登记，Ctrl+G 通过这里把焦点送到名称框并全选。
export const nameBoxBridge = { focus: null };

export function focusNameBox() {
  if (typeof nameBoxBridge.focus === 'function') return nameBoxBridge.focus() !== false;
  return false;
}

// 浮层面板（工具栏下拉、顶栏文件菜单）的“互相收起”登记处：
// 面板挂载时用 registerPanelCloser(fn) 登记关闭回调（返回注销函数），
// 打开查找栏之前调用 dismissPanels() 把它们全部收起；返回是否确实收起了某个面板。
const panelClosers = new Set();

export function registerPanelCloser(fn) {
  if (typeof fn !== 'function') return () => {};
  panelClosers.add(fn);
  return () => {
    panelClosers.delete(fn);
  };
}

export function dismissPanels() {
  let closed = false;
  for (const close of Array.from(panelClosers)) {
    try {
      if (close() === true) closed = true;
    } catch {
      /* 单个面板出错不影响其它面板与查找栏 */
    }
  }
  return closed;
}
