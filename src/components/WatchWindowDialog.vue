<script setup>
// 「监视窗口」：非模态浮窗（固定在右下角），不入遮罩、不打断编辑。
// 列出被监视单元格的地址、当前值和公式；点地址跳转，点 × 删除，「添加监视」把当前活动单元格加进来。
import { ui, watchRows, addWatch, removeWatch, gotoWatch, closeWatchWindow } from '../stores/workbook.js';
import { focusGrid } from '../core/bridge.js';

function onAdd() {
  addWatch();
}
function onClose() {
  closeWatchWindow();
}
function onGoto(id) {
  gotoWatch(id);
  focusGrid();
}
function onKeydown(e) {
  // 避免在监视窗口里按键时触发网格 / 全局快捷键
  e.stopPropagation();
}
</script>

<template>
  <div v-if="ui.watchDialog" class="watch-win" role="region" aria-label="监视窗口" tabindex="-1" @keydown="onKeydown">
    <div class="watch-head">
      <span class="watch-title">监视窗口</span>
      <span class="watch-count">{{ watchRows.length }} 个</span>
      <button type="button" class="watch-add" title="把当前单元格加入监视" @click="onAdd">添加监视</button>
      <button type="button" class="watch-close" title="关闭监视窗口" aria-label="关闭监视窗口" @click="onClose">×</button>
    </div>
    <div class="watch-table" role="table" aria-label="被监视的单元格">
      <div class="watch-th" role="row">
        <span class="watch-col-addr">地址</span>
        <span class="watch-col-val">值</span>
        <span class="watch-col-form">公式</span>
        <span class="watch-col-del"></span>
      </div>
      <div v-if="!watchRows.length" class="watch-empty">还没有监视的单元格。选中单元格后点「添加监视」。</div>
      <div v-for="w in watchRows" :key="w.id" class="watch-row" role="row">
        <button
          type="button"
          class="watch-addr"
          :title="'跳转到 ' + w.sheetName + '!' + w.addr"
          @click="onGoto(w.id)"
        >{{ w.addr }}</button>
        <span class="watch-val" :class="{ 'is-err': w.error }" :title="w.text">{{ w.text }}</span>
        <span class="watch-formula" :title="w.raw">{{ w.raw }}</span>
        <button type="button" class="watch-del" title="删除此监视" aria-label="删除此监视" @click="removeWatch(w.id)">×</button>
      </div>
    </div>
  </div>
</template>
