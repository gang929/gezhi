# Project notes

freecode reads this file before every change. Add anything it should always remember about this project.

## 格纸 · 网页版 Excel（v2：Vite + Vue 3 SFC + UnoCSS，多工作表 + 导入导出）

- 技术栈：Vue 3（`<script setup>` SFC，纯 JavaScript，**不用 TypeScript**）+ Vite 8 + `@vitejs/plugin-vue` + UnoCSS（`presetWind3`，`uno.config.js`）+ Vitest 5。`tests/components.test.js` 顶部 `// @vitest-environment happy-dom`，其余测试在 node 环境跑。运行时依赖 `fflate@0.8.4`（仅 `.xlsx` 读写用）；devDeps 含 `@vue/test-utils`、`happy-dom`；`engines.node >= 20.19.0`。
- 目录：
  - `index.html`（Vite 入口）→ `src/main.js`（先 `import './styles/main.css'` 再 `import 'virtual:uno.css'`；顺序反了工具类压不过组件样式）→ `src/App.vue`
  - `src/core/`：`utils.js`（地址 / 数字格式 / `displayOf` / TSV）、`csv.js`（`parseCSV/detectDelimiter/toCSV/withBOM/safeFileName/sheetNameFromFile`）、`xlsx.js`（`buildXLSX/readXLSX`，fflate 压缩 / 解压，正则解析无 DOM）、`download.js`（`downloadBlob`）、`bridge.js`（`gridBridge`、`focusGrid`、`revealCell`）、`icons.js`；`engine/`：`tokens.js`（`ref`/`colon` 带位置 `s/e`，识别错误字面量 `{t:'err'}`）、`values.js`、`functions.js`（`FUNCTIONS` 33 个普通函数 + 惰性 `IF`/`IFERROR`，共 35 个；`collectNumbers`、`formatTextPattern`）、`index.js`（解析、求值 `case 'err'` 抛 `FormulaError(node.v)`、循环引用、`translateFormula`、`shiftFormulaRefs`、`evaluateWorkbook`）。引擎纯 JS，不依赖 Vue 与 DOM。
  - `src/stores/workbook.js`：全部业务状态与动作（纯前端，唯一持久化是浏览器 `localStorage`；`state` / `ui` / `results` / `history` / `clip` / 编辑 / 选区 / 样式 / 列宽 / 标题 / 剪贴板 / 多工作表 / 插入删除行列 / 填充柄 / 导入导出：`exportCSV`、`exportXLSX`、`importCSV`、`importXLSX`、`appendImportedSheets`、`sheetDisplayMatrix`）。模块底部自动调用 `initWorkbook()`，返回 `'restored' | 'seeded' | 'reset'`，并绑定 `pagehide` / `visibilitychange` 保存。
  - `src/components/`：`TopBar.vue`（含「文件」菜单与隐藏的 CSV / xlsx 文件输入）、`Toolbar.vue`（含数字格式、`cells` 行列面板）、`FormulaBar.vue`、`Grid.vue`（最大：虚拟网格 + 键盘 + 行内编辑 + 拖选 / 列宽拖拽 / 填充柄 / 触屏）、`SheetTabs.vue`、`StatusBar.vue`、`Icon.vue`。
  - `src/worker.js` + `wrangler.jsonc`：Worker 只用 `env.ASSETS` 返回 `./public`，纯静态托管。项目定位**纯前端**（2026-12-29 用户确认把云端保存从计划中移除）：不要添加 `/api` 接口、D1、账号登录或协作功能。
  - `.github/workflows/ci.yml`（push main / PR：npm ci → npm test → npm run build → 检查三产物存在）、`release.yml`（`v*` 标签：测试构建 → `cd public && zip -qr ../gezhi-public.zip .` → `gh release create`）。
  - `tests/`：`utils.test.js`（16）、`engine.test.js`（62）、`workbook.test.js`（54）、`io.test.js`（14）、`components.test.js`（19，happy-dom），合计 165 项。纯逻辑 store 测试用内存 `localStorage` 垫片 + `vi.resetModules()` 重载干净 store；组件测试必须**静态 import** 同一份 Vue / store，不能 `vi.resetModules()`。
  - `docs/`：`FEATURES.md`、`PLAN.md`、`TEST_PLAN.md`。
- 数据与存档：
  - 单元格 `{ raw, style? }`，`raw` 是用户输入原文（`=` 开头为公式），稀疏存于每张工作表的 `cells`，键为 `A1` 地址；默认 `ROWS=2000`、`COLS=52`；每表 `colWidths` 只记与 96px 不同的列（范围 40–480）。
  - 多工作表：`state.sheets = [{ id, name, cells, colWidths }]` + `activeSheetId`；`state.cells` / `state.colWidths` 是当前表的读写 getter / setter，组件继续读写它们即可；`activeSheet()` 导出。`MAX_SHEETS=20`、`SHEET_NAME_MAX=31`，重名（不区分大小写）追加「 (2)」。
  - 存档 v2：键 `STORAGE_KEY='gezhi.workbook.v2'`，`{ version:2, title, activeSheetId, sheets, updatedAt }`。旧键 `LEGACY_V1_KEY='gezhi.workbook.v1'` 仅在 v2 缺失时迁移成单表「工作表1」并立即 `flushSave()`，v1 原样保留不再写；v2 键存在但损坏 → 回退示例，不读 v1。
  - 撤销快照含 `title / sheets / activeSheetId`；切换工作表不是历史步骤（切换前 `commitEditing(0)`、选区回 A1）。撤销别的表上的修改会自动切回那张表。
- 视觉：墨绿 `#0e5c46` 主色 + 琥珀 `#f2b84b`；令牌在 `uno.config.js` 的 `theme` 与 `main.css` 的 `:root`（CSS 变量）两处都有，改色两边同步。`ROW_H=28`、`COL_HEADER_H=28`、`ROW_HEADER_W=48`、`DEFAULT_COL_W=96` / `MIN_COL_W=40` / `MAX_COL_W=480` 与 `main.css` 的 `--row-h` / `--col-head-h` / `--row-head-w` 对应；`core/xlsx.js` 为避免与 store 循环依赖**内联了一份同样的行列 / 列宽常量**，改常量时三处同步（store、main.css、xlsx.js）。
- 容易踩坑的不变量：
  - UnoCSS 的 `presetWind3` 不带 preflight：`main.css` 自己提供全局 `box-sizing: border-box` 与 `button` 重置，新增全局基础样式放那里。
  - 网格几何按 `ROW_H` / 列宽前缀和定位，单元格、行头、列头、选区框都依赖全局 `border-box`，不要改回 `content-box`。
  - 可见区域内的空单元格也要渲染（`.cell.cell-empty`），否则空白处不能点选 / 拖选 / 双击；数据仍保持稀疏。
  - 列宽拖拽：拖动中只调 `previewColumnWidth`（不记历史、不保存）；松手时先还原起点宽度，再 `setColumnWidth` 提交一次，整次拖动只留一条撤销记录。`.col-resize` 带 `@click.stop`，点热区不选列。
  - 剪贴板：`clip.data` 是表内剪贴板，`clip.sysText` 是最近成功写入系统剪贴板的文本；`onPaste` 用 `clipboardData` 文本与 `sysText` 比对，一致（或读不到）才走 `pasteInternal`，否则按外部文本粘贴。
  - `ui.editing = { r, c, draft, focus }`；`focus=true` 只用于表格内编辑器自动聚焦，公式栏传 `false`。
  - 粘贴：`pasteInternal` 仅「单格复制且多格选区」填满选区；公式偏移用源原点 `data.r1 / data.c1`；剪切、粘贴各记一步撤销。
  - Tab / Enter / 方向键在区域选区上先收拢为单格再移动（没有选区循环）。
  - 样式只写到已有内容或已有样式的单元格；清空内容保留样式，样式清空后整格删除。
  - 撤销用 `transact()` 快照比较，无变化不记历史，上限 `HISTORY_LIMIT=100`。
  - 示例数据：`A11 = IF(D7<0,"本月超支","本月有结余")`，`F2` 是「预算使用率」标签，`F3 = C7/B7` 百分比、`F4 = COUNT(B2:B6)` 整数；`D2:D7` 为货币格式；`colWidths = {0:88,1:112,2:112,3:112,4:28,5:120}`；共 35 个单元格。
  - `SUM/AVERAGE/...`：区域里只取数字；直接参数里的数字文本与布尔会转换（`SUM(1,2,"3",TRUE)=7`）。
  - 插入 / 删除行列：4 个动作都走 `structuralEdit(axis, mode, at, count)` → 辅助 `shiftCells/shiftAllFormulas/shiftWidths/hasCellsAtOrBeyond`；先校验（插入溢出提示并返回 `false`）、再 `commitEditing(0)`、一次 `transact`；列操作同步搬 `colWidths`；插入时选区随行列移动，删除后收拢到 `min(at, total-1)`；空表无变化的插入不记历史。
  - 公式引用调整：`shiftFormulaRefs(formula, { axis, mode, at, count })` 在引擎 `index.js`；区域整段被删 → `#REF!`，删除时区间端点归一化排序；错误字面量 `{t:'err'}`（`#DIV/0!|#VALUE!|#REF!|#NAME?|#N/A|#NUM!|#CIRC!`，大小写不敏感）让 `#REF!` 可再次参与 shift。引擎测试里的「未知函数」示例用不存在的 `NOTAFUNC`，别再用 `SUMPRODUCT`。
  - 填充柄：`MAX_FILL_CELLS=20000`；`fillBoundsTo(r,c)`（`rowOver>=colOver` 取纵向；选区内 / 越界 / 非整数 / 超上限返回 `null`）；`autoFillTo(r,c)` 先 `commitEditing(0)`、一次 `transact`、选区设为填充后并集并滚入视野。复制模式按源平铺 + `translateFormula` + 样式克隆，源空格用 `delete` 清空目标；等差序列要求该列（纵向高 ≥2）或该行（横向宽 ≥2）全为纯数字 `/^[+-]?(?:\d+\.?\d*|\.\d+)$/`，`formatSeriesNumber` 用 `Number(n.toPrecision(12))`，向下 / 向右用最后两个数、向上 / 向左用最前两个数，样式取靠近填充方向源格；单数字按复制。`Grid.vue`：`showFillHandle` 在 `ui.editing || resize.on || fill.on` 或选区 ≥ 20000 时隐藏；手柄 `@pointerdown.stop.prevent`、`tabindex="-1"`；松手 `suppressClick=Date.now()`；柄身 6×6（`::after`，1px 白描边）+ 14×14 透明命中区，触屏 `@media (pointer: coarse)` 28px / 9px。
  - 顶栏「文件」按钮：`.icon-btn`（UnoCSS，后加载）带固定 `w-8`，所以 `.file-btn` 必须写成 `.topbar .icon-btn.file-btn` 提高优先级才能 `width: auto`，否则按钮只有 32px 宽、「文件」两字竖排换行；`.file-btn-label` 带 `white-space: nowrap`。
  - 下拉面板：`tb-panel` / `top-panel` 快捷类都带 `w-max`（宽度取内容最大宽度，菜单项不会折行）。调色板用 `.swatch-panel { grid-template-columns: repeat(5, 26px) }`（`main.css`）——**不要用 UnoCSS 的 `grid-cols-5`**（`repeat(5, minmax(0, 1fr))`），`fr` 列在绝对定位、宽度自适应的面板里会折叠成 0 宽，色块全叠在一起。
  - 文字颜色 / 填充颜色按钮用 `.glyph`（`main.css`）：固定 20×22 的纵向 flex（上 16×17 图标位 + 2px 间距 + 下 16×3 色条），整组在 32px 按钮里居中；不要再用负 margin 把色条往「A」上压。
  - `SheetTabs.vue` 的 `+` 新增按钮在 `.sheet-tabs-scroll` 内、紧跟最后一个标签（Excel 习惯），标签多时随标签一起横向滚动。
  - 新函数：`SUMPRODUCT`（全区域参数，维度不一致 `#VALUE!`，文本 / 布尔 / 空白按 0）、`INDEX`（单行时第二参为列号，否则为行号且列默认 1；越界 / 0 → `#REF!`；空白 → 0）、`MATCH`（区域必须单行或单列否则 `#N/A`；默认 mode 1；0 精确不区分大小写 + 通配符；1 升序最后一个 ≤；-1 降序最后一个 ≥）、`TEXT`（`formatTextPattern`；布尔 → TRUE/FALSE；非数字文本原样；数字文本转数字；空白 0；`@` 返回文本；未知格式回退 `String(num)`）。
  - 导入导出：存储层只产出文本 / 字节或解析回来，**不触发下载、不碰 DOM**；下载在 `TopBar.vue` 调 `downloadBlob`（Blob + `URL.createObjectURL` + 临时 `<a download>`，1500ms 后 revoke）。`exportCSV(sheetId?)` 用显示值（当前表取 `results.value`，其他表 `evaluateWorkbook`）、带 BOM、文件名 `标题-表名.csv`；`exportXLSX()` 全工作簿、文件名 `标题.xlsx`。导入统一走 `appendImportedSheets(items)`（先 `commitEditing(0)`，一次 `transact` 追加并切到首张导入表，选区 A1；`MAX_SHEETS` 截断时仅由它发一条 toast）。CSV 导入 `=` 开头按公式；xlsx 导入的共享 / 数组公式按缓存值导入，`t="e"` 转 `=#ERR` 字面量，列宽 `round(width*7+5)` 并 clamp 40–480（示例第 5 列 28px 导入后收拢为 40px，测试按 40 断言），带前导零数字保持文本。xlsx 导出：文本 `inlineStr`、公式带缓存值、内置数字格式 3 / 4 与自定义 164 `0.##%`、165 `"¥"#,##0.00`、`calcPr fullCalcOnLoad="1"`。
  - 组件测试注意事项（`tests/components.test.js`）：`beforeEach` 把 `HTMLElement.prototype.clientWidth / clientHeight` 覆写为 800 / 500；挂载后 `await nextTick()`；`mountComp` 换内存 `localStorage` 并 `S.initWorkbook()`；`TopBar` 回车依赖 blur 需先 `focus()`；双击用 `new MouseEvent('click', { bubbles:true, detail:2 })`；指针事件用 `firePointer` 手动补 `button / pointerType / clientX / clientY`；指针坐标换算要给 `.grid-scroll` stub `getBoundingClientRect`；导出测试用 `vi.spyOn(HTMLAnchorElement.prototype, 'click')` 与 stub `URL.createObjectURL/revokeObjectURL`；导入测试用 `new File(...)` + `Object.defineProperty(input.element, 'files', ...)` + `trigger('change')` 再等一个 `setTimeout 0`；`data-testid="csv-input"` / `"xlsx-input"` 是隐藏的文件输入。
- 构建：`npm run build` → `public/index.html`、`public/assets/app.js`（约 174 kB）、`public/assets/style.css`（约 23 kB；样式文件名是 `style.css`，不是 `app.css`）。`public/` 是**构建产物**（输出目录），在 `.gitignore` 中不入库，不要手改 `public/` 里的文件（下次构建会覆盖），源码都在 `src/`。预览直接托管 `public/`（`python3 -m http.server $PORT --bind 0.0.0.0 --directory public`），改完源码要重新 `npm run build` 预览才更新。
- Git：项目目录直接由 `.git` 管理（分支 `main`，`git log --oneline` 查看；初始 13 个提交 + 修复 + 迭代 6→4→3→2 的功能提交，加界面修复与文档提交共 34 个；本地提交身份 `Freecode <dev@freecode.local>`，会话间隙可能丢失需重设 `git config user.name "Freecode"` / `user.email "dev@freecode.local"`）。`.git/info/exclude` 只在本地忽略工作区内部文件 `.freecode/`、`.freecode-source-ready`（若缺失要重建）；不要提交 `node_modules/`、`public/`、`coverage/`。没有 `.git` 时用 Git 自带命令传递历史：`git bundle create <file> --all` 导出，`git clone <file> <目录>` 载入。
- 环境：工作区的 shell 直接可用 git、node 24、npm、python3；`node_modules/` 已安装，可直接 `npm test`、`npm run build`；若 `node_modules` 缺失，先执行 `npm install --no-audit --no-fund`。环境里**已有** `/usr/lib/chromium/chromium-headless-shell`，可用来截图核对界面：`chromium-headless-shell --no-sandbox --disable-gpu --hide-scrollbars --window-size=1280,800 --virtual-time-budget=3000 --screenshot=out.png http://127.0.0.1:3000/`；要交互（点开下拉菜单、量 `getBoundingClientRect`）就带 `--remote-debugging-port=<port>` 启动，用 Node 24 自带的 `WebSocket` 走 CDP（`Page.captureScreenshot` 的 `clip.scale` 可放大局部）。它没有中文字体，截图里中文显示为方块，但布局、尺寸、位置都可核对。不要安装别的浏览器；真实触摸手势与下载 / 文件选择仍需用户确认，汇报时如实说明。
- 当前有意不做（后续阶段）：条件格式、合并单元格、冻结窗格、拖拽移动区域、共享 / 数组公式的可重算导入、撤销历史跨刷新持久化、定时自动刷新 `TODAY` / `NOW`。
- 明确不做（纯前端定位，已从计划中移除）：云端保存、后端接口（Worker API / D1）、账号登录、多人协作与实时同步。用户提出相关需求前不要主动引入后端依赖。
