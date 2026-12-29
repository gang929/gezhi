# 格纸 · 开发计划

## 一、总览

| 阶段 | 目标 | 状态 |
| --- | --- | --- |
| 0 | v1：Vue 3 + 纯 JS 模块 + 手写 `public/`，跑通全部功能 | 已完成（已被 v2 取代） |
| 1 | 用 Vite + Vue 3 SFC + UnoCSS 重构工程，业务逻辑与界面分离 | 已完成 |
| 2 | 用 Git 管理工程：从空项目按功能逐项提交，项目目录直接由 `.git` 管理 | 已完成（初始 13 个提交） |
| 3 | 浏览器回归验证与响应式打磨 | 进行中：首屏与界面布局已用无头浏览器截图核对；真实下载 / 文件选择 / 触屏待用户确认，交互逻辑靠 happy-dom 组件测试覆盖 |
| 4 | 迭代计划（6 → 4 → 3 → 2）：工程化 → 多工作表 → 编辑增强 → 导入导出 | 已完成（见下表与提交清单） |
| 5 | 试点：四角色子 agent 流水线（需求分析 → 功能设计 → 开发 → 测试）完整跑一个主题 | 已完成：「查找与替换」（见 `docs/iterations/find-replace/`） |

> 项目定位为**纯前端**：数据只保存在浏览器本机 `localStorage`，没有后端接口。云端保存与多人协作已从计划中移除（用户确认），后续只做浏览器端能力。

### 本轮迭代（4）完成情况

| 序号 | 计划项 | 完成内容 | 对应提交 |
| --- | --- | --- | --- |
| 6 | 工程化 | GitHub Actions CI（test + build）与 `v*` 标签发布工作流；引入 `@vue/test-utils` + happy-dom 做组件级测试；`engines.node >= 20.19.0`；新依赖 `fflate@0.8.4`（供 xlsx 使用） | `ee30201` |
| 4 | 多工作表 | `state.sheets` + `activeSheetId`，存档升 v2 并兼容迁移 v1；`SheetTabs.vue` 标签栏（新增 / 切换 / 重命名 / 删除）；最多 20 张 | `75dff42` |
| 3 | 插入 / 删除行列 | `shiftFormulaRefs` 引擎引用调整（含错误字面量支持）；store 的 `insertRows/deleteRows/insertCols/deleteCols`；工具栏行列面板与 7 个新图标 | `bd03586`、`675577e` |
| 3 | 填充柄 | `fillBoundsTo/autoFillTo`（复制 / 公式平移 / 等差序列 / 上限 20000 格）；`Grid.vue` 手柄、虚线预览框与拖拽，触屏放大 | `104ad4e` |
| 3 | 4 个新函数 | `SUMPRODUCT`、`INDEX`、`MATCH`、`TEXT`（含 `formatTextPattern`） | `515a8cd` |
| 2 | CSV 导入导出 | `core/csv.js`（自动识别分隔符、去 BOM、引号转义）；`exportCSV`（当前表显示值、带 BOM）/ `importCSV`（新建工作表、`=` 开头按公式、一次撤销） | `8654e6a`（与 xlsx 同一提交） |
| 2 | `.xlsx` 导入导出 | `core/xlsx.js`（fflate）：`buildXLSX` 多表 + 样式 + 列宽 + 公式与缓存值；`readXLSX` 共享字符串 / 共享公式按缓存值 / 样式与数字格式映射 / 列宽；store 的 `exportXLSX` / `importXLSX`；`TopBar.vue`「文件」菜单 | `8654e6a` |
| 文档 | 统一更新 | README、FEATURES、TEST_PLAN、PLAN、AGENTS 同步到 v2 存档、新功能与最新测试数；补顶栏「文件」菜单组件测试 | 见 `git log`（`docs:` 提交） |

### 本轮试点（5）完成情况

| 角色 | 产物 | 结果 |
| --- | --- | --- |
| 需求分析 agent | `docs/iterations/find-replace/01-requirements.md` | 依据微软公开资料（未登录 Excel 网页版实测）冻结 R1–R11 与 4.1 口径；不做公式 / 结果查找、通配符、结果列表与命中高亮 |
| 功能设计 agent | `docs/iterations/find-replace/02-design.md` | 拆成纯函数 `core/find.js`、`FindBar.vue`、store 独立 `find` 状态；含焦点、IME、反馈与测试设计 |
| 开发 agent | `src/core/find.js`、`src/components/FindBar.vue` 及 store / App / 工具栏 / 顶栏 / bridge / 图标 / 样式改动 | 按设计落地；未改 `Grid.vue` / `FormulaBar.vue` / `SheetTabs.vue` |
| 测试 agent | `tests/find.test.js`（67 项）、`tests/find-components.test.js`（31 项）、`03-test-report.md` | 全量 263 项通过；真实 Chromium 62 项检查 59 通过、3 项因 D3 |
| 主编排复核 | 修复 4 处（替换框 `Ctrl+H`、重开重置游标、同格点选成为游标、`.find-check` 24→32px） | D3 修复后构建并直接复测两视口；真实 IME / 触摸 / 读屏 / 中文字体 / macOS Cmd 待人工确认 |

## 二、Git 版本管理

项目目录直接由 `.git` 管理：分支 `main`，提交清单与下表一一对应，`git status` 默认干净，一条命令即可回到任意阶段（`git checkout <提交>` 或 `git switch -c 试验 <提交>`）。

- `.git/info/exclude` 只在本地忽略工作区内部文件 `.freecode/`、`.freecode-source-ready`；`.gitignore` 忽略 `node_modules/`、`public/`、`coverage/`、`git-history/repo.tgz`。
- 本地提交身份为 `Freecode <dev@freecode.local>`（仓库本地配置，可用 `git config user.name` / `user.email` 更换）。
- 测试数随提交演进：16 → 61 → 81 → 88 → 93（初始 13 个提交）→ 94（列宽拖拽回归）→ 104（CI 与组件测试）→ 117（多工作表）→ 135（行列插入删除引擎、store 动作与工具栏）→ 141（填充柄）→ 148（4 个新函数）→ 162（CSV / xlsx 导入导出）→ 164（顶栏文件菜单组件测试）→ 165（界面修复：调色板组件测试）→ 263（查找与替换：find 67 + find-components 31）。
- **没有 `.git` 时**：在仍有仓库的地方 `git bundle create <file> --all` 导出 bundle，再在别处 `git clone <file> <目录>` 即可得到完整历史。详见 [README](../README.md#git-版本管理)。

## 三、提交清单（与 `git log` 一一对应）

每个提交都是「一个可独立审阅的功能单元」。提交 1–6 之后，纯逻辑部分的测试可直接运行且全部通过；`App.vue` 在提交 7 引入、依赖的组件在其后逐个加入，因此提交 7–11 之间界面尚不能完整渲染，到提交 12 全部组件就位后即可 `npm run build` 并通过全部 93 项测试。

| # | 提交信息 | 主要内容 | 该提交后的测试 |
| --- | --- | --- | --- |
| 1 | `chore: 初始化 Vite + Vue 3 + UnoCSS 工程骨架` | `package.json`、`package-lock.json`、`vite.config.js`、`vitest.config.js`、`uno.config.js`、`.gitignore`、`index.html`、`wrangler.jsonc`、`src/worker.js`、`src/main.js` | 尚无测试 |
| 2 | `feat(core): 单元格地址、数字格式与 TSV 工具` | `src/core/utils.js`、`tests/utils.test.js` | 16 项通过 |
| 3 | `feat(engine): 公式引擎：词法、求值、函数库与公式平移` | `src/core/engine/{tokens,values,functions,index}.js`、`tests/engine.test.js` | 61 项通过 |
| 4 | `feat(store): 工作簿状态、示例数据、本地持久化、撤销重做、选区与编辑` | `src/stores/workbook.js`（核心部分）、`tests/workbook.test.js`（对应子集） | 81 项通过 |
| 5 | `feat(store): 样式、清除、列宽与标题` | `workbook.js` 追加样式 / 清除 / 列宽 / 标题动作，测试补 7 项 | 88 项通过 |
| 6 | `feat(store): 剪贴板：复制、剪切、公式平移与外部文本粘贴` | `workbook.js` 追加剪贴板动作，测试补 5 项 | 93 项通过 |
| 7 | `feat(ui): 设计令牌与基础样式、应用外壳、图标与网格桥接` | `src/styles/main.css`、`src/core/bridge.js`、`src/core/icons.js`、`src/components/Icon.vue`、`src/App.vue` | 93 项 |
| 8 | `feat(ui): 顶栏：品牌、标题重命名与保存状态` | `src/components/TopBar.vue` | — |
| 9 | `feat(ui): 公式栏：名称框跳转与公式输入` | `src/components/FormulaBar.vue` | — |
| 10 | `feat(ui): 工具栏：撤销重做、数字格式、文字样式、颜色与对齐` | `src/components/Toolbar.vue` | — |
| 11 | `feat(ui): 虚拟滚动网格：选区、键盘导航、行内编辑、拖选与列宽拖拽` | `src/components/Grid.vue` | — |
| 12 | `feat(ui): 状态栏与轻提示` | `src/components/StatusBar.vue` | 可完整构建，93 项通过 |
| 13 | `docs: 功能列表、开发计划、测试计划、README 与 Git 恢复脚本` | `docs/*`、`README.md`、`AGENTS.md`、`scripts/restore-git.*` | 93 项 + 构建通过 |
| 14 | `docs: 改为直接由 .git 管理工程的说明` | 移除恢复脚本前的文档调整 | 93 项 |
| 15 | `chore: 移除已不需要的 Git 恢复脚本并更新文档` | 删除 `scripts/`、更新 README / PLAN | 93 项 |
| 16 | `fix(ui): 补全按钮重置样式，去掉工具栏图标按钮的默认边框` | `main.css` 的 `button` 重置 | 93 项 |
| 17 | `fix(ui): 补齐全局 box-sizing，修正单元格内容与选区框错位` | `main.css` 全局 `box-sizing: border-box` | 93 项 |
| 18 | `fix(ui): 修正选中格颜色，活动单元格不再叠白色蒙层` | `.active-box` 只描边、`.sel-box` 淡绿底 | 93 项 |
| 19 | `fix(ui): 列宽拖拽撤销合并、列宽热区误选列与外部粘贴判断` | `previewColumnWidth`、`.col-resize @click.stop`、`clip.sysText`；测试补 1 项 | 94 项 |
| 20 | `fix(ui): 渲染可见区域内的空单元格，修复无值单元格无法选中` | 去掉跳过空单元格的 `continue`，渲染 `.cell.cell-empty` | 94 项 |
| 21 | `fix(ui): fx 改为可点击按钮，点击后聚焦公式栏进入编辑` | `fx-mark` 按钮与聚焦逻辑 | 94 项 |
| 22 | `docs: 按实现校对功能清单与测试计划` | `docs/*` | 94 项 |
| 23 | `chore(ci): 加入 GitHub Actions 与组件级测试` | `.github/workflows/{ci,release}.yml`、`tests/components.test.js`（@vue/test-utils + happy-dom）、`tests/helpers.js`、`engines.node`、vitest Vue 插件 | 104 项 |
| 24 | `feat(sheets): 多工作表：存档升到 v2、兼容迁移 v1，新增底部标签栏` | `state.sheets` / `activeSheetId`、`SheetTabs.vue`、存档 v2 与 v1 迁移、显示清洗；测试 +13 | 117 项 |
| 25 | `feat(engine): 新增 shiftFormulaRefs，插入/删除行列时调整公式引用` | `shiftFormulaRefs`、token 位置信息、区域端点归一化 | 117 项 |
| 26 | `feat(grid): 插入与删除行列，公式引用随之调整` | store `insertRows/deleteRows/insertCols/deleteCols`、错误字面量支持、工具栏行列面板与 7 个图标；测试 +18 | 135 项 |
| 27 | `feat(grid): 填充柄：拖动复制、等差序列与填充预览框` | `fillBoundsTo/autoFillTo`、Grid 手柄 / 预览 / 拖拽、触屏样式；测试 +6 | 141 项 |
| 28 | `feat(engine): 新增 SUMPRODUCT、INDEX、MATCH、TEXT 四个函数` | `formatTextPattern` 与 4 个函数；测试 +7 | 148 项 |
| 29 | `feat(io): CSV 与 .xlsx 导入导出（顶栏文件菜单）` | `core/csv.js`、`core/xlsx.js`、`core/download.js`、store 导入导出动作、`TopBar.vue`「文件」菜单；`tests/io.test.js` 14 项 | 162 项 |

> 编号 25 / 26 两条是同一功能的两步（先引擎、再 store 与界面）。编号 30–34 为界面修复、顶栏文件菜单组件测试与文档同步提交，35 为查找与替换试点功能提交（`feat(find): 新增查找与替换…`，含两份新测试与 `docs/iterations/find-replace/`），36 为查找试点后的文档同步提交，37 为 Excel 功能对照与分批开发计划文档提交（`docs: 按 Excel 功能体系…`，含 `docs/iterations/conditional-formatting/01-requirements.md` 需求草稿）；完整清单与哈希以 `git log --oneline` 为准。

## 四、关键设计决策

- **状态集中在 `src/stores/workbook.js`**：`state`（持久化数据：`title`、`sheets`、`activeSheetId`、`updatedAt`）与 `ui`（界面状态：选区、编辑草稿、保存状态、提示、剪贴板标记）分离；`results` 是 `computed`，单元格内容一变整表重算（2000×52 的稀疏表，只对存在的单元格求值）。
- **多工作表模型**：`state.sheets = [{ id, name, cells, colWidths }]`；`state.cells` / `state.colWidths` 是读写「当前工作表」的 getter / setter，组件继续读写它们即可；`activeSheet()` 返回当前表对象。撤销快照包含 `title / sheets / activeSheetId`，切换工作表不是历史步骤（切换前 `commitEditing(0)`、选区回 A1）。`MAX_SHEETS=20`、`SHEET_NAME_MAX=31`，重名自动加「 (2)」后缀。
- **存档 v2 与 v1 迁移**：写入键 `gezhi.workbook.v2`（`{ version: 2, title, activeSheetId, sheets, updatedAt }`）；只有 v2 键不存在时才读旧键 `gezhi.workbook.v1`，迁移成单表「工作表1」并立即 `flushSave()`，旧键原样保留不再写；v2 键存在但损坏 → 回退示例，不读 v1。
- **编辑来源用 `ui.editing.focus` 区分**：行内编辑器（`F2`、双击、直接打字）传 `focus=true` 自动聚焦；公式栏调用 `startEditing(…, false)` 不抢焦点。
- **粘贴规则**：`pasteInternal(r, c)` 只在「单格复制且当前是多格选区」时填满选区；公式偏移按源原点 `data.r1 / data.c1` 计算；`pasteExternalText` 同理，单个值填满多格选区。剪切与粘贴各记一步撤销。
- **Tab 不循环**：区域选区上按 `Tab` / `Enter` / 方向键先收拢为单格再移动（v1 的选区循环已去掉，避免活动单元格变化导致选区收缩）。
- **样式只作用于已有内容或已有样式的单元格**：全选后加粗不会创建十万个空单元格；清空内容保留样式，样式也清掉后整格删除。
- **撤销粒度**：`transact()` 先拍快照，结束后比较 JSON，无变化不记历史；列宽拖拽在拖动中只改预览，松手时「还原 + 应用」合并为一条记录。
- **行列结构的公共实现**：`insertRows/deleteRows/insertCols/deleteCols` 都走 `structuralEdit(axis, mode, at, count)`，辅助 `shiftCells / shiftAllFormulas / shiftWidths / hasCellsAtOrBeyond`。先校验（插入溢出时提示并拒绝）、再 `commitEditing(0)`、一次 `transact`；列操作同步搬 `colWidths`；插入时选区随行列移动，删除后选区收拢到 `min(at, total-1)`；空表上没有任何内容被移动的插入不产生变化、不记历史。
- **公式引用调整与错误字面量**：`shiftFormulaRefs(formula, { axis, mode, at, count })` 在 `src/core/engine/index.js`，`tokens.js` 的 `ref` / `colon` 带位置 `s/e`；分词器识别错误字面量 `{ t: 'err' }`，parser 返回 `{ t: 'err', v }`，求值器 `case 'err'` 抛 `FormulaError(node.v)`，使 `=#REF!*2` 求值为 `#REF!` 且后续还能继续 shift 其他引用；区域整段被删 → `#REF!`。
- **填充柄**：`fillBoundsTo(r, c)` 只在行或列一个方向上扩展（以超出选区更多的方向为准，`rowOver >= colOver` 取纵向），选区内 / 越界 / 非整数 / 超过 `MAX_FILL_CELLS=20000` 返回 `null`（此时不显示手柄）。`autoFillTo` 先提交草稿、一次 `transact`，最后把选区设为填充后并集。复制模式按源平铺 + `translateFormula` + 样式克隆，源空格用 `delete` 清空目标；等差序列要求该列（纵向，高 ≥ 2）或该行（横向，宽 ≥ 2）全为纯数字文本（`/^[+-]?(?:\d+\.?\d*|\.\d+)$/`），`formatSeriesNumber` 用 `Number(n.toPrecision(12))` 去浮点噪声，向下 / 向右用最后两个数、向上 / 向左用最前两个数，样式取靠近填充方向的源格；单数字按复制。`Grid.vue` 在选区右下角交点（`offsets[b.c2+1]`、`(b.r2+1)*ROW_H`）渲染 `.fill-handle`，拖动时 `.fill-preview` 虚线框，松手 `suppressClick=Date.now()`；入口用 `@pointerdown.stop.prevent`；柄身是 6×6 小方块（`::after`，1px 白描边）+ 14×14 透明命中区，触屏 `@media (pointer: coarse)` 放大到 28px / 9px。面板类下拉（`tb-panel` / `top-panel`）带 `w-max`，宽度取内容最大宽度；调色板用 `.swatch-panel`（`repeat(5, 26px)` 固定列宽）而不是 `grid-cols-5`，因为 `minmax(0, 1fr)` 列在绝对定位的自适应宽度面板里会折叠成 0 宽。
- **4 个新函数**：`SUMPRODUCT`（全区域参数、维度不一致 `#VALUE!`、错误传播、文本 / 布尔 / 空白按 0）、`INDEX`（单行时第二参为列号，否则为行号且列默认 1；越界 / 0 → `#REF!`；空白 → 0）、`MATCH`（区域必须单行或单列否则 `#N/A`；默认 mode 1；0 精确不区分大小写 + 通配符；1 升序最后一个 ≤；-1 降序最后一个 ≥）、`TEXT`（`formatTextPattern` 支持 `0` / `#` 占位、千分位、小数位、百分号、前后缀；`@` 返回原文本；非数字文本原样返回；布尔 → `TRUE` / `FALSE`；未知格式回退 `String(num)`）。普通函数 33 个 + 惰性求值的 `IF` / `IFERROR` = 35 个。
- **导入导出**：存储层只产出文本 / 字节或解析回来，不触发下载；浏览器下载放在 `TopBar.vue` 调用 `core/download.js` 的 `downloadBlob`（Blob + `URL.createObjectURL` + 临时 `<a>`）。`core/csv.js` 的 `parseCSV` 去 BOM、按前 5 个非空行引号外出现次数自动识别 `,` `;` `\t`，`toCSV` 按需加引号并用 CRLF，`exportCSV` 用显示值并在下载内容前加 BOM。`core/xlsx.js` 用 `fflate@0.8.4` 的 `zipSync / unzipSync`：导出文本用 `inlineStr`、数字写数值、公式带缓存值、样式映射到 `styles.xml`（内置 3 / 4，自定义 164 `0.##%`、165 `"¥"#,##0.00`）、列宽 `(px-5)/7`；导入共享公式 / 数组公式按缓存值作为普通值，错误值转成 `=#ERR` 公式字面量，普通公式还原为 `=公式`，列宽 `width*7+5` 并限制在 40–480。导入统一走 `appendImportedSheets(items)`：先 `commitEditing(0)`，一次 `transact` 追加并切到第一张导入的表，选区回 A1；达到 `MAX_SHEETS` 时只导入能放下的部分或拒绝并提示。
- **查找与替换**：口径以 `docs/iterations/find-replace/01-requirements.md` 4.1 为准——只查当前工作表常量原文（`raw` 非空且首字符不是 `=`），不 trim、字面量、默认忽略大小写（输出取原文切片）、可选区分大小写与整格匹配、不重叠计数、替换不递归且替换词按字面量拼接。纯函数在 `core/find.js`（`isSearchable / countOccurrences / replaceOccurrences / scanCells / stepIndex`）；`find` 是 store 独立导出的响应式状态，不进 `ui`、撤销快照与存档。`openFind` 由关到开置 `unlocated=true`；`selectCell` 在 `find.open && !findSheetJustChanged` 时置 `unlocated=false` 并清反馈（覆盖同格再次点选）；单个替换用 `feedback.stamp = contentStamp()` 区分自身写入与外部变化、`feedback` 最后写；全部替换固定起始命中集合并只记一步撤销；快捷键在 `App.vue` 的 window `keydown` 统一处理，查找栏打开前调 `dismissPanels()` 收起下拉面板；`FindBar.vue` 只在 `find.open` 时挂载。
- **示例数据**：A11 为 `=IF(D7<0,"本月超支","本月有结余")`；`F2:F4` 演示百分比与计数；差额列 `D2:D7` 为货币格式。示例表中含「预算」的常量格为 B1 与 F2 两格（B2 为公式格不可查找）。
- **构建输出**：`vite build` 直接输出到 `public/`（`index.html`、`assets/app.js`、`assets/style.css`），`public/` 在 `.gitignore` 中不入库；Worker（`src/worker.js`）只负责用 `ASSETS` 提供静态资源，不提供任何接口（纯前端）。
- **CSS 顺序**：`main.js` 先引入 `main.css` 再引入 `virtual:uno.css`，同优先级时 UnoCSS 工具类可以覆盖组件默认样式。
- **网格尺寸常量**：`workbook.js` 的 `ROW_H` / `COL_HEADER_H` / `ROW_HEADER_W` / `DEFAULT_COL_W` / `MIN_COL_W` / `MAX_COL_W` 与 `main.css` 的 CSS 变量 `--row-h` / `--col-head-h` / `--row-head-w` 对应，改一处要同步另一处；`core/xlsx.js` 里也内联了一份同样的尺寸 / 列宽常量（避免与 store 循环依赖），改常量时三处同步。

## 五、Excel 功能对照与后续开发计划

> 整理日期：2026-12-29。口径：对照微软 Excel（桌面版功能区 + Excel 网页版）的公开功能体系逐项标注格纸现状。说明：整理时在线检索不可用，未逐页核对微软官方文档，也未登录 Excel 网页版实测，表述基于 Excel 的通行功能体系与格纸源码（`src/`、`docs/FEATURES.md`）。状态图例：✅ 已实现（有自动化测试）｜◐ 部分实现｜○ 未实现（纳入后续计划）｜✕ 不纳入规划。
>
> 项目定位保持**纯前端单机**：数据只存浏览器 `localStorage`。云端保存、后端接口、账号登录、多人协作等不纳入规划。原计划的「撤销历史跨刷新持久化 + `TODAY` / `NOW` 定时刷新」与「浏览器端 e2e 入库」已于 2026-12-29 确认去掉，不再列入计划（`TODAY` / `NOW` 仍随整表重算刷新）。

### 5.1 Excel 功能对照表

#### A. 文件与工作簿

| Excel 功能 | 格纸现状 | 状态 |
| --- | --- | --- |
| 本地自动保存、刷新恢复 | `localStorage` v2 存档、500ms 防抖 + `pagehide` / `visibilitychange` 落盘 | ✅ |
| 导入 CSV / `.xlsx`（新建工作表）、导出当前表 CSV / 工作簿 `.xlsx` | 顶栏「文件」菜单 | ✅ |
| 新建空白工作簿 / 重置为示例工作簿 | 只有首次打开载入示例；没有新建空白或重置入口 | ○ 批次 4 |
| 打开 / 另存为整本 `.xlsx` 工作簿 | 只能导入为新增工作表，不能整本替换当前工作簿 | ○ 批次 4 |
| 导出 PDF、打印、打印预览、页面设置（纸张 / 方向 / 页边距 / 缩放） | 未实现 | ○ 批次 4 |
| 本地备份快照（多份历史存档） | 只有一份存档 + 损坏回退示例 | ○ 批次 4（可选） |
| 旧格式 `.xls` / `.xlsb` / `.ods`、模板 `.xltx`、`.xlsm` | 不支持 | ✕ |
| 文档属性、密码与加密 | 未实现 | ✕ |
| 最近文件、账户、OneDrive / SharePoint、自动保存到云 | 不做 | ✕ |
| 共享、共同创作、版本历史、共享链接 | 不做（纯前端单机定位） | ✕ |

#### B. 「开始」选项卡：剪贴板、字体、对齐、数字、样式、单元格、编辑

| Excel 功能 | 格纸现状 | 状态 |
| --- | --- | --- |
| 剪切 / 复制 / 粘贴（内部 + 外部 TSV 文本） | 公式平移、样式随行、单格填满选区、系统剪贴板比对 | ✅ |
| 选择性粘贴（只粘值 / 格式 / 公式 / 列宽等） | 未实现 | ○ 批次 2 |
| 格式刷 | 未实现 | ○ 批次 2 |
| 加粗 / 斜体 / 下划线 | 工具栏开关，可撤销 | ✅ |
| 文字颜色 / 填充颜色 | 固定色板（9 色 + 默认 / 11 色 + 无填充） | ✅ |
| 字体族、字号、增大 / 减小字号 | 未实现（固定界面字体） | ○ 批次 2 |
| 单元格边框（全部 / 外侧 / 上下左右 / 无边框，线型与颜色） | 未实现 | ○ 批次 2 |
| 删除线、上标、下标 | 未实现 | ○ 批次 2 |
| 任意颜色（自定义调色板 / 取色器） | 只有固定色板 | ○ 批次 2（低） |
| 水平对齐（左 / 中 / 右） | 工具栏按钮 | ✅ |
| 垂直对齐（顶端 / 居中 / 底端） | 未实现（固定垂直居中） | ○ 批次 2 |
| 自动换行、行高自适应 | 未实现（单行省略号裁切） | ○ 批次 2 |
| 合并后居中 / 合并单元格 / 取消合并 | 未实现（主题 2 待做） | ○ 批次 1 |
| 缩进、文字方向 | 未实现 | ○ 批次 4（低） |
| 数字格式：常规 / 数值 / 整数 / 百分比 / 货币 | 工具栏 5 种，xlsx 映射内置 3 / 4 与自定义 164 / 165 | ✅ |
| 千位分隔样式、增加 / 减少小数位 | 未实现 | ○ 批次 2 |
| 日期 / 时间、科学计数、分数、文本、自定义数字格式、会计专用 | 未实现（日期只有 `TODAY` / `NOW` 的固定格式） | ○ 批次 2 |
| 条件格式（突出显示规则、公式规则等） | 未实现（主题 3 待做；已有需求草稿 `docs/iterations/conditional-formatting/01-requirements.md`） | ○ 批次 1 |
| 套用表格格式（表格对象） | 未实现 | ○ 批次 3 |
| 单元格样式预设 | 未实现 | ○ 批次 4（低） |
| 插入 / 删除单元格（含「插入单元格并右移 / 下移」） | 只有插入 / 删除整行整列 | ○ 批次 2（低，评估后定） |
| 插入 / 删除行列 | 工具栏面板，公式引用调整、列宽搬移、一步撤销 | ✅ |
| 列宽拖拽 | 40–480px，拖动预览、松手合并为一步撤销 | ✅ |
| 自动调整列宽、按标准列宽 | 未实现 | ○ 批次 2 |
| 行高拖拽 / 自动行高 | 未实现（固定 `ROW_H=28`） | ○ 批次 2 |
| 隐藏 / 取消隐藏行列 | 未实现 | ○ 批次 2 |
| 工作表标签：新增 / 切换 / 双击重命名 / 删除 | 最多 20 张，名称 31 字 | ✅ |
| 工作表标签颜色、工作表隐藏 / 取消隐藏、单表复制（表内） | 未实现 | ○ 批次 4（低） |
| 移动或复制工作表到其他工作簿 | 未实现 | ✕ |
| 保护工作表 / 锁定单元格 / 保护工作簿 / 允许编辑区域 | 未实现（纯前端只能做防误操作软保护） | ○ 批次 4（低） |
| 填充柄（复制、公式平移、样式克隆、等差序列） | 上 / 下 / 左 / 右，上限 20000 格 | ✅ |
| 序列对话框（等比 / 日期 / 步长） | 未实现 | ○ 批次 4（低） |
| 清除内容 / 清除格式 | `Delete` / `Backspace` 与工具栏 | ✅ |
| 自动求和（`SUM` 快捷按钮） | 未实现 | ○ 批次 2（低） |
| 排序与筛选（A→Z / Z→A、多列排序、自动筛选、按值 / 条件筛选） | 未实现 | ○ 批次 2 |
| 查找和替换（常量原文、循环定位、单个 / 全部替换） | 已实现（首版）；增强见主题 5 | ✅ |
| 查找与替换增强（通配符 / 正则、选区 / 跨表、结果列表、命中高亮、历史） | 未实现（主题 5 待做） | ○ 批次 1 |
| 定位条件、选择窗格 | 未实现 | ○ 批次 4（低）/ ✕ |

#### C. 「插入」与「页面布局」

| Excel 功能 | 格纸现状 | 状态 |
| --- | --- | --- |
| 数据验证（整数 / 小数 / 序列下拉 / 文本长度 / 日期 / 自定义公式、输入提示、出错警告） | 未实现 | ○ 批次 2 |
| 超链接 | 未实现（仅文本） | ○ 批次 4 |
| 批注 / 备注 | 未实现 | ○ 批次 4 |
| 图片、形状（基础插入 / 移动 / 缩放 / 删除） | 未实现 | ○ 批次 4（低） |
| 图标、3D 模型、SmartArt、屏幕截图、墨迹、文本框 / 艺术字 | 未实现 | ✕ |
| 页眉和页脚（打印） | 未实现 | ○ 批次 4（随打印） |
| 表格对象（ListObject）、数据透视表、数据透视图 | 未实现 | ○ 批次 3 |
| 图表（柱形 / 折线 / 饼图 / 条形 / 散点等）、迷你图 | 未实现 | ○ 批次 3 |
| 模拟分析（单变量求解、模拟运算表、方案管理器） | 未实现 | ○ 批次 4（低） |
| 页面设置、打印区域、分页预览、打印标题、背景 / 主题 | 未实现 | ○ 批次 4（随打印）/ ✕（主题背景） |

#### D. 「公式」选项卡

| Excel 功能 | 格纸现状 | 状态 |
| --- | --- | --- |
| 运算符、字面量、相对 / 绝对 / 混合引用、区域、错误字面量 | 当前工作表内完整支持；越界 `#REF!` | ✅ |
| 跨工作表引用（`工作表2!A1`、`SUM(工作表1!A2:B6)`、3D 引用） | 未实现（解析器只认当前表地址） | ○ 批次 3 |
| 跨工作簿引用 / 外部链接 | 未实现 | ✕ |
| 函数库（Excel 约 500 个） | 已实现 35 个：`SUM AVERAGE MIN MAX COUNT COUNTA ABS INT ROUND MOD SQRT POWER AND OR NOT IF IFERROR LEN LEFT RIGHT MID UPPER LOWER TRIM CONCAT CONCATENATE VLOOKUP COUNTIF SUMIF SUMPRODUCT INDEX MATCH TEXT TODAY NOW` + `IF` / `IFERROR` 惰性 | ◐ 批次 3 扩充 |
| 数学与三角（`SUMIFS` `COUNTIFS` `AVERAGEIF(S)` `ROUNDUP/DOWN` `TRUNC` `CEILING` `FLOOR` `SIGN` `PRODUCT` `SUBTOTAL` `RAND` `RANDBETWEEN` `LOG` `EXP` `PI` 等） | 未实现 | ○ 批次 3 |
| 统计（`MEDIAN` `MODE` `STDEV` `VAR` `LARGE` `SMALL` `RANK` `PERCENTILE` `COUNTBLANK` 等） | 未实现 | ○ 批次 3 |
| 文本（`TEXTJOIN` `SUBSTITUTE` `REPLACE` `FIND` `SEARCH` `VALUE` `PROPER` `REPT` `CHAR` `CODE` 等） | 未实现 | ○ 批次 3 |
| 日期时间（`DATE` `DAY` `MONTH` `YEAR` `WEEKDAY` `EDATE` `EOMONTH` `DATEDIF` `TIME` `HOUR` `MINUTE` 等） | 未实现 | ○ 批次 3 |
| 查找与引用（`XLOOKUP` `HLOOKUP` `LOOKUP` `CHOOSE` `OFFSET` `INDIRECT` `ROW` `COLUMN` `ROWS` `COLUMNS` `TRANSPOSE` 等） | 未实现 | ○ 批次 3 |
| 逻辑（`IFS` `SWITCH` `IFNA` `XOR`）与信息（`ISBLANK` `ISNUMBER` `ISERROR` `ISNA` `TYPE` `NA` 等） | 未实现 | ○ 批次 3 |
| 财务（`PMT` `FV` `PV` `NPV` `IRR` 等）、工程与数据库函数 | 未实现 | ○ 批次 3（低） |
| 数组公式与动态数组（`FILTER` `SORT` `UNIQUE` `SEQUENCE`、溢出 `#SPILL!`、`#` 引用） | 未实现 | ○ 批次 3 |
| 定义名称 / 名称管理器 | 未实现 | ○ 批次 3 |
| 公式编辑辅助（`F4` 切换引用、参数提示、括号配对高亮、自动补全） | 未实现 | ○ 批次 3 |
| 公式审核（显示公式、追踪引用 / 从属、错误检查、求值窗口） | 未实现 | ○ 批次 3 |
| 计算选项（手动 / 自动计算、`F9`、循环引用开关与迭代计算） | 自动计算；循环引用固定 `#CIRC!`，无手动模式 | ○ 批次 3（低） |
| 易失函数定时刷新（`TODAY` / `NOW` 每分钟自动重算） | 仅随整表重算刷新 | ✕（2026-12-29 确认不做） |

#### E. 「数据」选项卡

| Excel 功能 | 格纸现状 | 状态 |
| --- | --- | --- |
| 导入 CSV / `.xlsx` 文件 | 顶栏「文件」菜单 | ✅ |
| 排序（单列 / 多列 / 自定义）、自动筛选、高级筛选 | 未实现 | ○ 批次 2 |
| 删除重复项 | 未实现 | ○ 批次 2 |
| 分列（分隔符 / 固定宽度） | 未实现 | ○ 批次 2 |
| 快速填充 | 未实现 | ○ 批次 2（低） |
| 数据验证（位于「数据」与「插入」） | 未实现 | ○ 批次 2 |
| 合并计算、分级显示 / 组合 | 未实现 | ○ 批次 4（低） |
| 数据透视表、数据透视图、切片器 | 未实现 | ○ 批次 3（较大） |
| 获取和转换数据（Power Query）、外部数据连接、股票 / 地理数据类型 | 未实现 | ✕ |

#### F. 「审阅」「视图」「自动化」「帮助」

| Excel 功能 | 格纸现状 | 状态 |
| --- | --- | --- |
| 冻结窗格（冻结首行 / 首列 / 按活动格 / 取消冻结） | 未实现（主题 1 待做） | ○ 批次 1 |
| 拆分窗口 | 未实现 | ○ 批次 4（低） |
| 视图显示开关：网格线、行列标题、编辑栏、显示公式 | 未实现 | ○ 批次 4 |
| 缩放（滑块 / 按钮 / `Ctrl+滚轮` / 100% / 缩放到选区）、全屏 | 未实现 | ○ 批次 4 |
| 页面布局视图、分页预览、自定义视图 | 未实现 | ○ 批次 4（随打印）/ ✕ |
| 新建窗口、并排查看、同步滚动、切换窗口、隐藏窗口 | 未实现 | ✕（单窗口应用） |
| 批注、保护（审阅） | 未实现 | ○ 批次 4 / 批次 4（低） |
| 拼写检查、同义词库、智能查找、辅助功能检查器、工作簿统计信息 | 未实现 | ✕ / ○ 批次 4（低） |
| 宏（VBA）、Office 脚本、表单控件、ActiveX、加载项 | 未实现 | ✕ |
| 帮助、操作搜索、键盘快捷方式列表 | 未实现 | ○ 批次 4（低） |

> 「协作 / 云」相关（共享、共同创作、Teams、OneDrive、账户）与「文件」中的云端历史、自动保存到云均属于 ✕，不逐项列出。

### 5.2 未实现功能分批开发计划

**批次 1 — 已立项的 6 项（原路线图，优先完成）**

| # | 主题 | 主要内容 |
| --- | --- | --- |
| 1 | 冻结窗格 | 冻结首行 / 首列 / 按活动格冻结上方与左侧行列 / 取消冻结；每表独立并随存档恢复；冻结区滚动、选区、编辑、名称框与查找定位；xlsx `pane` 读写 |
| 2 | 合并单元格 | 合并并居中 / 合并 / 取消合并；锚点模型与重叠拒绝；点选、编辑、键盘、名称框定位到锚点；公式引用、查找替换、行列增删、复制粘贴、填充柄联动；xlsx `mergeCells` 读写 |
| 3 | 条件格式 | 数值比较、介于、文本包含、重复值、公式规则；填充 / 文字色 / 加粗；优先级与「停止如果为真」；规则管理面板；实时重算、持久化、一步撤销（首版不做数据条 / 色阶 / 图标集与 xlsx 读写） |
| 4 | 拖拽移动单元格区域 | 选区边框拖动移动、拖动预览、边缘自动滚动、目标覆盖口径；被移动格公式平移与其他格引用跟随；一步撤销 |
| 5 | 查找与替换增强 | 通配符与正则模式、选区范围与整个工作簿、公式原文 / 结果内容、结果列表、网格命中高亮、查找历史；不破坏首版口径与 98 个用例 |
| 6 | 导入导出补全 | 共享 / 数组公式可重算导入、日期格式映射、合并单元格与条件格式的 xlsx 读写（依赖 2、3） |

**批次 2 — 格式与编辑基础（高频）**

| # | 主题 | 主要内容 |
| --- | --- | --- |
| 7 | 字体与字符格式 | 字体族、字号、增大 / 减小字号、删除线、上标、下标；样式模型、工具栏与 xlsx 字体映射 |
| 8 | 单元格边框 | 全部 / 外侧 / 上 / 下 / 左 / 右 / 无边框，线型与颜色；工具栏面板与 xlsx `border` |
| 9 | 单元格布局 | 垂直对齐、自动换行、行高（拖拽 / 自动）、自动调整列宽、隐藏 / 取消隐藏行列；网格从固定 `ROW_H` 扩展到每表行高表 |
| 10 | 数字格式扩展 | 千位分隔、增加 / 减少小数位、日期 / 时间、科学计数、文本、自定义格式；xlsx 数字格式映射 |
| 11 | 编辑效率 | 格式刷、选择性粘贴（值 / 格式 / 公式 / 列宽）、自动求和 |
| 12 | 排序与筛选 | 单列 / 多列排序、自动筛选（值 / 文本 / 数字条件）、清除筛选；与合并单元格、公式引用、边框样式等既有功能的交互 |
| 13 | 数据验证 | 整数 / 小数 / 序列（下拉）/ 文本长度 / 日期 / 自定义公式；输入提示与出错警告；粘贴 / 填充时的处理；xlsx 读写 |
| 14 | 数据整理 | 删除重复项、分列（分隔符 / 固定宽度）、快速填充（低优先级） |

**批次 3 — 公式与数据能力**

| # | 主题 | 主要内容 |
| --- | --- | --- |
| 15 | 跨工作表引用 | `工作表!A1`、跨表区域、复制平移与行列增删调整、切表重命名 / 删除后的引用处理、xlsx 跨表公式读写 |
| 16 | 函数库扩充 | 按类别补常用函数（数学与三角、统计、文本、日期时间、查找与引用、逻辑、信息、财务），目标先补 60–100 个再逐步补齐 |
| 17 | 定义名称 | 名称管理器、公式 / 数据验证中引用名称、复制与平移、xlsx `definedNames` |
| 18 | 公式编辑辅助与审核 | `F4` 切换引用、参数提示、括号高亮、显示公式、追踪引用 / 从属、错误检查 |
| 19 | 动态数组与数组公式 | 溢出语义、`FILTER` / `SORT` / `UNIQUE` / `SEQUENCE` / `XLOOKUP` 等、`#` 溢出引用、`#SPILL!` |
| 20 | 计算选项 | 手动 / 自动计算、`F9`、循环引用开关与迭代计算 |
| 21 | 表格对象 | ListObject、结构化引用、套用表格格式、自动扩展 |
| 22 | 数据透视表 | 数据透视表与数据透视图基础（行 / 列 / 值 / 筛选、刷新） |
| 23 | 图表 | 柱形图 / 折线图 / 饼图 / 条形图 / 散点图基础 + 迷你图；xlsx 图表读写（较大，先做画布渲染） |

**批次 4 — 插入对象、视图与输出（低优先级杂项）**

| # | 主题 | 主要内容 |
| --- | --- | --- |
| 24 | 批注与备注 | 新增 / 编辑 / 删除 / 显示、指示标记、xlsx 读写 |
| 25 | 超链接 | 单元格链接、`Ctrl+点击` 打开、编辑 / 移除、xlsx 读写 |
| 26 | 图片与形状 | 基础插入 / 移动 / 缩放 / 删除，xlsx 读写 |
| 27 | 视图选项 | 网格线 / 行列标题 / 编辑栏 / 显示公式开关、缩放（按钮 / `Ctrl+滚轮` / 100%） |
| 28 | 导出 PDF 与打印 | 打印区域、页面设置（纸张 / 方向 / 边距 / 缩放）、分页预览、页眉页脚、打印标题 |
| 29 | 低优先级杂项 | 工作表标签颜色、单表复制、隐藏 / 取消隐藏工作表、新建空白 / 重置示例、本地备份快照、单变量求解、模拟运算表、合并计算、分级显示、快捷键帮助、缩进 / 文字方向、单元格样式预设、自动求和、选择窗格（不做则移除） |

### 5.3 明确不纳入规划（✕）

- 云端保存、后端接口（Worker API / D1）、账号登录、多人协作、共享链接、版本历史（纯前端单机定位）
- 外部数据源与 Power Query、查询连接、股票 / 地理数据类型
- 宏（VBA）、Office 脚本、表单控件、ActiveX、加载项
- 跨工作簿引用与外部链接、多窗口并排 / 同步滚动
- 旧格式 `.xls` / `.xlsb` / `.ods` / 模板 / 宏工作簿，密码加密与文档属性
- 图标、3D 模型、SmartArt、屏幕截图、墨迹、文本框 / 艺术字
- 2026-12-29 用户确认去掉：撤销历史跨刷新持久化、`TODAY` / `NOW` 定时自动刷新、浏览器端 e2e 入库

> 本计划为按 Excel 功能体系整理的候选清单，实施顺序可按需要调整；每完成一批同步更新 `docs/FEATURES.md`、`README.md` 与本节的 ✅ / ○ 状态。

## 六、已知风险与限制

- 公式中不含绝对引用时，复制到边界会得到 `#REF!`，与 Excel 一致；但本版不支持撤销对公式平移的单独回退。
- `TODAY` / `NOW` 的结果会随整表重算时刷新，但不会定时自动刷新。
- 外部文本粘贴只按制表符和换行切分，不识别 Excel 的 HTML/RTF 剪贴板格式。
- 导入 `.xlsx` 时共享公式 / 数组公式按缓存值作为普通值导入，不会随其他单元格改动重算；合并单元格、图表、图片、条件格式与日期格式会被忽略或按常规显示。
- 导入列宽限制在 40–480px、行列限制在 2000 × 52，超出部分会被收拢或截掉（会有提示）。
- 示例工作表第 5 列宽度 28px 低于 40px 下限，导出再导入后会收拢到 40px。
- 查找与替换只扫描当前工作表的常量原文，不查公式与公式结果、不支持通配符 / 正则与跨表；375px 替换模式下查找栏约 319px 高、网格剩约 187px（约 6 行），可用但偏紧；性能按 2000 × 52 稀疏表设计，数万行未实测。
- 界面布局用环境里已有的 `chromium-headless-shell` 截图核对过（顶栏文件按钮与菜单、工具栏颜色按钮与调色板、填充柄尺寸、标签栏 `+` 位置，含 375px 手机视口）；该浏览器没有中文字体，截图里中文显示为方块，字体渲染、真实下载 / 文件选择、触摸手势仍需在用户自己的浏览器里按测试计划第五节确认。
- 云端工作区会在空闲休眠后恢复文件，但 `.git` 是否能跨休眠保留未在本轮内验证；可用 `git bundle create` 导出备份。
