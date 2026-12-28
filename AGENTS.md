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
  - `tests/`：`utils.test.js`（16）、`engine.test.js`（45）、`workbook.test.js`（32）。`workbook.test.js` 用内存 `localStorage` 垫片 + `vi.resetModules()` 每个用例重载干净 store。
  - `docs/`：`FEATURES.md`、`PLAN.md`、`TEST_PLAN.md`；`scripts/restore-git.{sh,cmd}`；`git-history/`（`gezhi.bundle`、`history.txt`、`repo.tgz`、构建脚本）。
- 数据：单元格 `{ raw, style? }`，`raw` 是用户输入原文（`=` 开头为公式），稀疏存于 `state.cells`；默认 `ROWS=2000`、`COLS=52`；列宽 `colWidths` 只记与 96px 不同的列；存档键 `gezhi.workbook.v1`（`{ version:1, title, cells, colWidths, updatedAt }`）。
- 视觉：墨绿 `#0e5c46` 主色 + 琥珀 `#f2b84b`；令牌在 `uno.config.js` 的 `theme` 与 `main.css` 的 `:root`（CSS 变量）两处都有，改色两边同步。`ROW_H=28`、`COL_HEADER_H=28`、`ROW_HEADER_W=48`、`DEFAULT_COL_W=96` 与 `main.css` 的 `--row-h` / `--col-head-h` / `--row-head-w` 对应，改一处要同步另一处。
- 容易踩坑的不变量：
  - `ui.editing = { r, c, draft, focus }`；`focus=true` 只用于表格内编辑器自动聚焦，公式栏传 `false`。
  - 粘贴：`pasteInternal` 仅「单格复制且多格选区」填满选区；公式偏移用源原点 `data.r1 / data.c1`；剪切、粘贴各记一步撤销。
  - Tab / Enter / 方向键在区域选区上先收拢为单格再移动（没有选区循环）。
  - 样式只写到已有内容或已有样式的单元格；清空内容保留样式，样式清空后整格删除。
  - 撤销用 `transact()` 快照比较，无变化不记历史，上限 `HISTORY_LIMIT=100`。
  - 示例数据：`A11 = IF(D7<0,"本月超支","本月有结余")`，`F2:F4` 为预算使用率演示（`F3 = C7/B7` 百分比、`F4 = COUNT(B2:B6)`），`D2:D7` 为货币格式，`colWidths = {0:88,1:112,2:112,3:112,4:28,5:120}`，共 35 个单元格。
  - `SUM/AVERAGE/...`：区域里只取数字；直接参数里的数字文本与布尔会转换（`SUM(1,2,"3",TRUE)=7`）。
- 构建：`npm run build` → `public/index.html`、`public/assets/app.js`、`public/assets/style.css`（样式文件名是 `style.css`，不是 `app.css`）。`public/` 是构建产物，在 `.gitignore` 中不入库，不要手改 `public/` 里的文件（下次构建会覆盖）。
- Git 历史：工作区不能持久化 `.git`，历史在 `git-history/gezhi.bundle`，本地用 `scripts/restore-git.sh`（或 `.cmd`）恢复；历史由 `git-history/build-history.py` 在 Linux 中从工作树按 13 个阶段生成，改了源码若需重建历史，按同样阶段更新该脚本再跑一次。不要提交 `node_modules/`、`public/`、`coverage/`、`git-history/repo.tgz`。
- 环境：`shell` 工具（just-bash）里没有 node/npm/git，测试、构建、Git 操作要用 `compute` 的 Linux job（90 秒上限，`node_modules` 不跨 job 保留，每次先 `npm install --no-audit --no-fund`，约 8 秒 / 117 个包）。它偶发 `"unknown"` 临时失败，重试一次即可。
- 第一版刻意未做：多工作表、`.xlsx` 导入导出、行列插入删除、填充柄、条件格式、云端保存与协作。
