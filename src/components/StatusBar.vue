<script setup>
// 状态栏：左侧选区地址与操作提示，右侧选区统计与表格尺寸
import { computed } from 'vue';
import { selStats, selBounds, ROWS, COLS } from '../stores/workbook.js';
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
</script>

<template>
  <footer class="statusbar">
    <div class="flex items-center gap-10px min-w-0">
      <span class="status-addr" title="当前选区">{{ addr }}</span>
      <span class="status-hint hidden lg:inline">双击单元格或按 F2 开始编辑，以 = 开头输入公式</span>
    </div>

    <div class="flex items-center gap-14px shrink-0 tabular-nums">
      <template v-if="stats.numeric">
        <span class="stat"><i>求和</i><b>{{ fmt(stats.sum) }}</b></span>
        <span class="stat hidden sm:inline-flex"><i>平均值</i><b>{{ fmt(stats.avg) }}</b></span>
        <span class="stat hidden sm:inline-flex"><i>数值</i><b>{{ stats.numeric }}</b></span>
      </template>
      <span v-else-if="stats.count" class="stat"><i>计数</i><b>{{ stats.count }}</b></span>
      <span class="status-dims hidden md:inline">{{ ADDR_ROWS }} 行 × {{ ADDR_COLS }} 列</span>
    </div>
  </footer>
</template>
