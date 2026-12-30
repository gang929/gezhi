import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import UnoCSS from 'unocss/vite';

// 构建产物直接输出到 public/：Worker（wrangler.jsonc 的 assets）原样提供这个目录。
// 文件名固定（assets/app.js、assets/style.css、index.html），方便预览环境和脚本引用。
// base 用相对路径 './'，这样同一份产物挂在根路径或子路径（如 GitHub Pages 的 /gezhi/）都能加载。
export default defineConfig({
  base: './',
  publicDir: false,
  plugins: [vue(), UnoCSS()],
  server: { host: '0.0.0.0', port: 5173 },
  build: {
    outDir: 'public',
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/app.js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
