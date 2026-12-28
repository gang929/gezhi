# Project notes

freecode reads this file before every change. Add anything it should always remember about this project.

## 格纸 · 网页版 Excel（v2：Vite + Vue 3 SFC + UnoCSS）

- 技术栈：Vue 3（`<script setup>` SFC，纯 JavaScript，**不用 TypeScript**）+ Vite 8 + `@vitejs/plugin-vue` + UnoCSS（`presetWind3`，`uno.config.js`）+ Vitest 5（node 环境）。构建产物被 `public/` 下的文件直接提供，运行时不依赖打包库。
- 目录：
  - `index.html`（Vite 入口）→ `src/main.js`（先 `import './styles/main.css'` 再 `import 'virtual:uno.css'`；顺序反了工具类压不过组件样式）→ `src/App.vue`
  - `src/core/`：`utils.js`（地址 / 数字格式 / `displayOf` / TSV）、`bridge.js`（`gridBridge`、`focusGrid`、`revealCell`）、`icons.js`；`engine/`：`tokens.js`、`values.js`、`functions.js`（`FUNCTIONS` 表 + `collectNumbers`）、`index.js`（解析、求值、循环引用、`translateFormula`、`evaluateWorkbook`）。引擎纯 JS，不依赖 Vue 与 DOM。
  - `src/stores/workbook.js`：全部业务状态与动作（`state` / `ui` / `results` / `history` / `clip` / 编辑 / 选区 / 样式 / 列宽 / 标题 / 剪贴板）。模块底部自动调用 `initWorkbook()`，返回 `'restored' | 'seeded' | 'reset'`，并绑定 `pagehide` / `visibilitychange` 保存。
  - `src/components/`：`TopBar.vue`、`Toolbar.vue`、`FormulaBar.vue`、`Grid.vue`（最大，虚拟网格 + 键盘 + 行内编辑 + 拖选 / 列宽拖拽 / 触屏）、`StatusBar.vue`、`Icon.vue`。
  - `src/worker.js` + `wrangler.jsonc`：Worker 只用 `env.ASSETS` 返回 `./public`；后续云端保存接口（`/api/...` + D1）加在 `worker.js`。
  - `tests/`：`utils.test.js`（16）、`engine.test.js`（45）、`workbook.test.js`（33）。`workbook.test.js` 用内存 `localStorage` 垫片 + `vi.resetModules()` 每个用例重载干净 store。
  - `docs/`：`FEATURES.md`、`PLAN.md`、`TEST_PLAN.md`。
- 数据：单元格 `{ raw, style? }`，`raw` 是用户输入原文（`=` 开头为公式），稀疏存于 `state.cells`；默认 `ROWS=2000`、`COLS=52`；列宽 `colWidths` 只记与 96px 不同的列；存档键 `gezhi.workbook.v1`（`{ version:1, title, cells, colWidths, updatedAt }`）。
- 视觉：墨绿 `#0e5c46` 主色 + 琥珀 `#f2b84b`；令牌在 `uno.config.js` 的 `theme` 与 `main.css` 的 `:root`（CSS 变量）两处都有，改色两边同步。`ROW_H=28`、`COL_HEADER_H=28`、`ROW_HEADER_W=48`、`DEFAULT_COL_W=96` 与 `main.css` 的 `--row-h` / `--col-head-h` / `--row-head-w` 对应，改一处要同步另一处。
- 容易踩坑的不变量：
  - UnoCSS 的 `presetWind3` 不带 preflight：`main.css` 自己提供全局 `box-sizing: border-box` 与 `button` 重置，新增全局基础样式放那里。
  - 网格几何按 `ROW_H` / 列宽前缀和定位，单元格、行头、列头、选区框都依赖全局 `border-box`，不要改回 `content-box`。
  - 列宽拖拽：拖动中只调 `previewColumnWidth`（不记历史、不保存）；松手时先还原起点宽度，再 `setColumnWidth` 提交一次，整次拖动只留一条撤销记录。
  - 剪贴板：`clip.data` 是表内剪贴板，`clip.sysText` 是最近成功写入系统剪贴板的文本；`onPaste` 用 `clipboardData` 文本与 `sysText` 比对，一致（或读不到）才走 `pasteInternal`，否则按外部文本粘贴。
  - `ui.editing = { r, c, draft, focus }`；`focus=true` 只用于表格内编辑器自动聚焦，公式栏传 `false`。
  - 粘贴：`pasteInternal` 仅「单格复制且多格选区」填满选区；公式偏移用源原点 `data.r1 / data.c1`；剪切、粘贴各记一步撤销。
  - Tab / Enter / 方向键在区域选区上先收拢为单格再移动（没有选区循环）。
  - 样式只写到已有内容或已有样式的单元格；清空内容保留样式，样式清空后整格删除。
  - 撤销用 `transact()` 快照比较，无变化不记历史，上限 `HISTORY_LIMIT=100`。
  - 示例数据：`A11 = IF(D7<0,"本月超支","本月有结余")`，`F2:F4` 为预算使用率演示（`F3 = C7/B7` 百分比、`F4 = COUNT(B2:B6)`），`D2:D7` 为货币格式，`colWidths = {0:88,1:112,2:112,3:112,4:28,5:120}`，共 35 个单元格。
  - `SUM/AVERAGE/...`：区域里只取数字；直接参数里的数字文本与布尔会转换（`SUM(1,2,"3",TRUE)=7`）。
- 构建：`npm run build` → `public/index.html`、`public/assets/app.js`、`public/assets/style.css`（样式文件名是 `style.css`，不是 `app.css`）。`public/` 是构建产物，在 `.gitignore` 中不入库，不要手改 `public/` 里的文件（下次构建会覆盖）。
- Git：项目目录直接由 `.git` 管理（分支 `main`，13 个按功能划分的初始提交 + 后续文档 / 修复提交，`git log --stat --oneline` 查看；本地提交身份 `Freecode <dev@freecode.local>`）。`.git/info/exclude` 只在本地忽略工作区内部文件 `.freecode/`、`.freecode-source-ready`；不要提交 `node_modules/`、`public/`、`coverage/`。原 `git-history/` 交付物与 `scripts/`（恢复脚本）都已清理；没有 `.git` 时用 Git 自带命令传递历史：`git bundle create <file> --all` 导出，`git clone <file> <目录>` 载入。
- 环境：工作区的 shell 直接可用 git、node 24、npm、python3；`node_modules/` 已安装，可直接 `npm test`、`npm run build`；若 `node_modules` 缺失，先执行 `npm install --no-audit --no-fund`（约 8 秒 / 117 个包）。
- 第一版刻意未做：多工作表、`.xlsx` 导入导出、行列插入删除、填充柄、条件格式、云端保存与协作。
