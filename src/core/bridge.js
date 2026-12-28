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
