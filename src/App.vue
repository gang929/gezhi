<script setup>
// 应用外壳：顶栏 + 工具栏 + 公式栏 + 网格 + 工作表标签 + 状态栏，外加全局轻提示
import { onMounted } from 'vue';
import TopBar from './components/TopBar.vue';
import Toolbar from './components/Toolbar.vue';
import FormulaBar from './components/FormulaBar.vue';
import Grid from './components/Grid.vue';
import SheetTabs from './components/SheetTabs.vue';
import StatusBar from './components/StatusBar.vue';
import { ui } from './stores/workbook.js';
import { focusGrid } from './core/bridge.js';

onMounted(() => {
  // 子组件先挂载，Grid 已在这里登记好聚焦方法
  focusGrid();
});
</script>

<template>
  <div class="app-shell">
    <TopBar />
    <Toolbar />
    <FormulaBar />
    <Grid />
    <SheetTabs />
    <StatusBar />

    <Transition name="toast">
      <div v-if="ui.toast" class="toast" role="status" aria-live="polite">{{ ui.toast }}</div>
    </Transition>
  </div>
</template>
