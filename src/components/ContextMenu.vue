<script setup>
// 通用右键上下文菜单：视口内定位（不超出右 / 下边缘）、键盘可达（↑↓ Home End Enter Space Esc Tab），
// 点菜单外、页面滚动、窗口失焦或尺寸变化时关闭。
// 菜单项可带 icon（左侧 16px 图标位）；items 里放 { column: true } 可把后续项排到下一列（多列并排，缩短菜单高度）。
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue';
import Icon from './Icon.vue';

const props = defineProps({
  x: { type: Number, default: 0 },
  y: { type: Number, default: 0 },
  items: { type: Array, default: () => [] },
  label: { type: String, default: '上下文菜单' },
});
const emit = defineEmits(['select', 'close']);

const rootEl = ref(null);
const active = ref(-1);

const MENU_W = 224; // 单列估算宽度，用于夹在视口内
const COL_GAP = 11; // 多列时列间分隔线占位（左右各 5px + 1px 线）
const ITEM_H = 30;
const SEP_H = 9;
const PAD = 8;
const MARGIN = 6;

// 按 { column: true } 拆成若干列，每项带上它在 items 里的原始下标（键盘高亮按 DOM 顺序即列优先）
const columns = computed(() => {
  const out = [[]];
  props.items.forEach((it, i) => {
    if (it && it.column) {
      if (out[out.length - 1].length) out.push([]);
      return;
    }
    out[out.length - 1].push({ it, i });
  });
  return out;
});

const estimatedH = computed(() => {
  const colH = (col) => col.reduce((n, { it }) => n + (it.separator ? SEP_H : ITEM_H), 0);
  return PAD + Math.max(0, ...columns.value.map(colH));
});

const menuStyle = computed(() => {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const n = columns.value.length;
  const wantW = n * MENU_W + (n - 1) * COL_GAP;
  const w = Math.min(wantW, Math.max(160, vw - MARGIN * 2));
  const h = Math.min(estimatedH.value, vh - MARGIN * 2);
  const left = Math.max(MARGIN, Math.min(props.x, vw - w - MARGIN));
  const top = Math.max(MARGIN, Math.min(props.y, vh - h - MARGIN));
  return { left: left + 'px', top: top + 'px', width: w + 'px', maxHeight: Math.max(120, vh - MARGIN * 2) + 'px' };
});

// 可跳过的项（非分隔线且未禁用）的下标
const enabledIdx = computed(() =>
  props.items.map((it, i) => (!it.separator && !it.column && !it.disabled ? i : -1)).filter((i) => i >= 0)
);

function moveActive(step) {
  const list = enabledIdx.value;
  if (!list.length) return;
  const cur = list.indexOf(active.value);
  const next = cur < 0 ? (step > 0 ? 0 : list.length - 1) : (cur + step + list.length) % list.length;
  active.value = list[next];
}

function choose(it) {
  if (!it || it.separator || it.column || it.disabled) return;
  emit('select', it.id);
}

function onKeydown(e) {
  const key = e.key;
  if (key === 'ArrowDown') {
    e.preventDefault();
    moveActive(1);
  } else if (key === 'ArrowUp') {
    e.preventDefault();
    moveActive(-1);
  } else if (key === 'Home') {
    e.preventDefault();
    active.value = enabledIdx.value[0] ?? -1;
  } else if (key === 'End') {
    e.preventDefault();
    const list = enabledIdx.value;
    active.value = list.length ? list[list.length - 1] : -1;
  } else if (key === 'Enter' || key === ' ') {
    e.preventDefault();
    if (active.value >= 0) choose(props.items[active.value]);
  } else if (key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    emit('close');
  } else if (key === 'Tab') {
    e.preventDefault();
    emit('close');
  }
}

function inMenu(target) {
  const el = rootEl.value;
  return !!(el && target && (target === el || el.contains(target)));
}
function onPointerDown(e) {
  if (inMenu(e.target)) return;
  emit('close');
}
function onScroll(e) {
  if (inMenu(e.target)) return;
  emit('close');
}
function onWindowBlur() {
  emit('close');
}
function onResize() {
  emit('close');
}

onMounted(() => {
  nextTick(() => {
    if (rootEl.value) rootEl.value.focus({ preventScroll: true });
  });
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('resize', onResize);
});

onUnmounted(() => {
  window.removeEventListener('pointerdown', onPointerDown, true);
  window.removeEventListener('scroll', onScroll, true);
  window.removeEventListener('blur', onWindowBlur);
  window.removeEventListener('resize', onResize);
});
</script>

<template>
  <div
    ref="rootEl"
    class="ctx-menu"
    :class="{ 'is-cols': columns.length > 1 }"
    :style="menuStyle"
    tabindex="-1"
    role="menu"
    :aria-label="label"
    @keydown="onKeydown"
    @contextmenu.prevent
  >
    <div v-for="(col, ci) in columns" :key="ci" class="ctx-col">
      <template v-for="{ it, i } in col" :key="i">
        <div v-if="it.separator" class="ctx-sep" role="separator"></div>
        <button
          v-else
          type="button"
          class="ctx-item"
          :class="{ 'is-active': active === i, 'is-danger': it.danger, 'is-checked': it.checked === true }"
          :role="it.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'"
          :aria-checked="it.checked !== undefined ? (it.checked ? 'true' : 'false') : undefined"
          :aria-disabled="it.disabled ? 'true' : undefined"
          :disabled="!!it.disabled"
          tabindex="-1"
          @mouseenter="!it.disabled && (active = i)"
          @click="choose(it)"
        >
          <span class="ctx-icon" aria-hidden="true">
            <Icon v-if="it.icon" :name="it.icon" :size="16" />
          </span>
          <span class="ctx-label">{{ it.label }}</span>
          <span v-if="it.checked !== undefined" class="ctx-check" aria-hidden="true">
            <Icon v-if="it.checked" name="check" :size="13" :stroke="2.6" />
          </span>
          <span v-if="it.shortcut" class="ctx-shortcut">{{ it.shortcut }}</span>
        </button>
      </template>
    </div>
  </div>
</template>
