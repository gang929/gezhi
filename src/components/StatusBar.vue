<script setup>
// 状态栏：左侧选区地址与操作提示，右侧选区统计与表格尺寸
import { computed } from 'vue';
import { state, selStats, selBounds, filterHiddenRows, circularInfo, ROWS, COLS } from '../stores/workbook.js';
import { keyOf } from '../core/utils.js';

const ADDR_ROWS = ROWS;
const ADDR_COLS = COLS;

const addr = computed(() => {
  const b = selBounds.value;
  return b.r1 === b.r2 && b.c1 === b.c2 ? keyOf(b.r1, b.c1) : `${keyOf(b.r1, b.c1)}:${keyOf(b.r2, b.c2)}`;
});

const statFmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 6 });
const fmt = (v) => (v === null || v === undefined ? '—' : statFmt.format(v));

const stats = selStats;

// 筛选状态：自动筛选 / 高级筛选生效时显示「筛选 可见/总数」
const filterInfo = computed(() => {
  const f = state.filter;
  if (!f || f.kind !== 'auto') return null;
  if (!f.criteria || !Object.keys(f.criteria).length) return null;
  const hidden = filterHiddenRows.value || {};
  let total = 0;
  let shown = 0;
  for (let r = f.r1 + 1; r <= f.r2; r++) {
    total++;
    if (!hidden[r]) shown++;
  }
  return { shown, total };
});
</script>

<template>
  <footer class="statusbar">
    <div class="flex items-center gap-10px min-w-0">
      <span class="status-addr" title="当前选区">{{ addr }}</span>
      <span class="status-hint hidden lg:inline">双击单元格或按 F2 开始编辑，以 = 开头输入公式</span>
    </div>

    <div class="flex items-center gap-14px shrink-0 tabular-nums">
      <template v-if="stats.numeric">
        <span class="stat" title="选区内数值单元格的结果之和"><i>求和</i><b>{{ fmt(stats.sum) }}</b></span>
        <span class="stat hidden sm:inline-flex" title="选区内数值单元格的平均值"><i>平均值</i><b>{{ fmt(stats.avg) }}</b></span>
        <span class="stat hidden sm:inline-flex" title="选区内计算结果为数值的单元格个数（不是数值本身）"><i>计数</i><b>{{ stats.numeric }}</b></span>
      </template>
      <span v-else-if="stats.count" class="stat" title="选区内有内容的单元格个数（含文本、逻辑值、错误值）"><i>计数</i><b>{{ stats.count }}</b></span>
      <span v-if="filterInfo" class="stat status-filter"><i>筛选</i><b>{{ filterInfo.shown }}/{{ filterInfo.total }}</b></span>
      <span v-if="state.calc.mode === 'manual'" class="stat status-calc" title="手动计算：按 F9 或「开始计算」刷新结果"><i>计算</i><b>手动</b></span>
      <span v-if="circularInfo" class="stat status-circ" title="当前工作表存在循环引用（可在「计算选项」中启用迭代计算）"><i>循环引用</i><b>{{ circularInfo }}</b></span>
      <span class="status-dims hidden md:inline">{{ ADDR_ROWS }} 行 × {{ ADDR_COLS }} 列</span>
    </div>
  </footer>
</template>
