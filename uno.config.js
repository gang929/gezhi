import { defineConfig, presetWind3 } from 'unocss';

// 设计令牌：墨绿主色 + 琥珀点缀的“账簿纸”配色，组件里直接用 UnoCSS 工具类书写样式。
export default defineConfig({
  presets: [presetWind3()],
  theme: {
    colors: {
      ink: { DEFAULT: '#1b2a23', 2: '#56655c', 3: '#8b978f' },
      paper: { DEFAULT: '#ffffff', 2: '#f3f5f1', 3: '#e9ede7' },
      line: { DEFAULT: '#e1e6de', strong: '#cfd6cc' },
      accent: { DEFAULT: '#0e5c46', 2: '#14795c', soft: '#e3efe8' },
      header: { DEFAULT: '#f1f4ef', active: '#d5e8de' },
      danger: '#b42318',
      amber: '#f2b84b',
    },
    fontFamily: {
      ui: '"Inter", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, -apple-system, "Segoe UI", sans-serif',
      display: '"Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, serif',
      mono: '"JetBrains Mono", "SFMono-Regular", "Cascadia Mono", Consolas, "Liberation Mono", Menlo, monospace',
    },
  },
  shortcuts: {
    'icon-btn':
      'inline-flex items-center justify-center w-8 h-8 rounded-7px text-ink-2 relative cursor-pointer transition-colors duration-150 hover:bg-paper-3 hover:text-ink disabled:opacity-30 disabled:cursor-default',
    'icon-btn-on': 'bg-accent-soft text-accent hover:bg-accent-soft hover:text-accent',
    'tb-sep': 'w-1px h-20px mx-7px bg-line shrink-0',
    // w-max：面板宽度取内容最大宽度，不依赖绝对定位的 shrink-to-fit，菜单项始终单行
    'tb-panel':
      'absolute top-[calc(100%+8px)] left-0 z-60 grid w-max gap-6px p-9px bg-white border border-line rounded-12px shadow-[0_12px_32px_rgba(20,40,30,0.16),0_2px_6px_rgba(20,40,30,0.08)]',
    'top-panel':
      'absolute top-[calc(100%+8px)] right-0 z-60 grid w-max gap-6px p-9px bg-white border border-line rounded-12px shadow-[0_12px_32px_rgba(20,40,30,0.16),0_2px_6px_rgba(20,40,30,0.08)]',
    swatch:
      'w-26px h-26px flex items-center justify-center border border-[rgba(20,40,30,0.14)] rounded-7px text-white cursor-pointer transition duration-100 hover:-translate-y-1px hover:shadow-[0_3px_8px_rgba(20,40,30,0.2)]',
  },
});
