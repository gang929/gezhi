import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

// 纯逻辑测试跑在 node 环境（utils / engine / workbook / io）；
// 组件测试在文件顶部用 `// @vitest-environment happy-dom` 单独切到 DOM 环境。
export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    reporters: 'default',
  },
});
