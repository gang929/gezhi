<script setup>
// 通用图标：按名称从图标库取路径，颜色跟随文字颜色
import { computed } from 'vue';
import { iconPaths } from '../core/icons.js';

const props = defineProps({
  name: { type: String, required: true },
  size: { type: [Number, String], default: 18 },
  stroke: { type: [Number, String], default: 1.8 },
  // 默认 24×24 线性图标；彩色图标（如 formatPainter）可用 32×32 等原始视窗
  viewBox: { type: String, default: '0 0 24 24' },
});

const inner = computed(() => iconPaths[props.name] || '');
</script>

<template>
  <svg
    :width="size"
    :height="size"
    :viewBox="viewBox"
    fill="none"
    stroke="currentColor"
    :stroke-width="stroke"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    v-html="inner"
  />
</template>
