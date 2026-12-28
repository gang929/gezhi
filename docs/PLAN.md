# 格纸 · 开发计划

## 一、总览

| 阶段 | 目标 | 状态 |
| --- | --- | --- |
| 0 | v1：Vue 3 + 纯 JS 模块 + 手写 `public/`，跑通全部功能 | 已完成（已被 v2 取代） |
| 1 | 用 Vite + Vue 3 SFC + UnoCSS 重构工程，业务逻辑与界面分离 | 已完成 |
| 2 | 用 Git 管理工程：从空项目按功能逐项提交，项目目录直接由 `.git` 管理 | 已完成（13 个提交，见下） |
| 3 | 浏览器回归验证与响应式打磨 | 进行中：首屏已验证，交互项待跑 |
| 4 | 云端保存（Worker API + D1）、多工作表、导入导出 | 后续阶段 |

## 二、Git 版本管理

项目目录直接由 `.git` 管理：分支 `main`，提交清单与下表一一对应，`git status` 默认干净，一条命令即可回到任意阶段（`git checkout <提交>` 或 `git switch -c 试验 <提交>`）。

- 历史最初在临时目录里从空仓库按阶段构建：每个阶段提交后都会在仓库副本上跑测试并核对通过数（16 → 61 → 81 → 88 → 93），提交 13 再跑一遍 `vite build`。构建完成后导出为 Git bundle，再载入当前目录（`git init` → `git bundle verify` → 抓取到 `refs/remotes/bundle/*` → 把 `main` 指过去 → `git reset --hard main`）。现在 `.git` 就在工程目录里，直接 `git log` / `git add` / `git commit` 即可，不再需要 bundle。
- 构建时用的交付物（`git-history/` 下的 bundle、`history.txt`、`repo.tgz` 与构建脚本）在确认 `.git` 可用后已清理，不再保留。
- `.git/info/exclude` 只在本地忽略工作区内部文件 `.freecode/`、`.freecode-source-ready`；`.gitignore` 忽略 `node_modules/`、`public/`、`coverage/`。
- 本地提交身份为 `Freecode <dev@freecode.local>`（仓库本地配置，可用 `git config user.name` / `user.email` 更换）。
- **备用恢复**：`scripts/restore-git.sh`（macOS / Linux）与 `scripts/restore-git.cmd`（Windows）保留在仓库里，用于「只有工程文件、没有 `.git`」的情况——先在仍有仓库的地方 `git bundle create <file> --all` 导出 bundle，再在不带 `.git` 的目录里 `sh scripts/restore-git.sh <bundle> <目标目录>`。详见 [README](../README.md#git-版本管理)。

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

> 提交 4–6 的 `workbook.js` / `workbook.test.js` 子集是按功能区块从最终文件切分出来的：`workbook.js` 中「清除 → 样式 → 列宽 / 标题 → 剪贴板」四段按顺序追加；测试文件按 `describe` 区块追加。切分脚本只是构建历史时一次性使用的工具，没有纳入版本库。

## 四、关键设计决策

- **状态集中在 `src/stores/workbook.js`**：`state`（持久化数据：`title`、`cells`、`colWidths`、`updatedAt`）与 `ui`（界面状态：选区、编辑草稿、保存状态、提示、剪贴板标记）分离；`results` 是 `computed`，单元格内容一变整表重算（2000×52 的稀疏表，只对存在的单元格求值）。
- **编辑来源用 `ui.editing.focus` 区分**：行内编辑器（`F2`、双击、直接打字）传 `focus=true` 自动聚焦；公式栏调用 `startEditing(…, false)` 不抢焦点。
- **粘贴规则**：`pasteInternal(r, c)` 只在「单格复制且当前是多格选区」时填满选区；公式偏移按源原点 `data.r1 / data.c1` 计算；`pasteExternalText` 同理，单个值填满多格选区。剪切与粘贴各记一步撤销。
- **Tab 不循环**：区域选区上按 `Tab` / `Enter` / 方向键先收拢为单格再移动（v1 的选区循环已去掉，避免活动单元格变化导致选区收缩）。
- **样式只作用于已有内容或已有样式的单元格**：全选后加粗不会创建十万个空单元格；清空内容保留样式，样式也清掉后整格删除。
- **撤销粒度**：`transact()` 先拍快照，结束后比较 JSON，无变化不记历史；列宽拖拽在拖动中只改预览，松手时「还原 + 应用」合并为一条记录。
- **示例数据**：A11 为 `=IF(D7<0,"本月超支","本月有结余")`（修正了 v1 误引用 D2 的问题）；新增 `F2:F4` 演示百分比与计数；差额列 `D2:D7` 为货币格式。
- **构建输出**：`vite build` 直接输出到 `public/`（`index.html`、`assets/app.js`、`assets/style.css`），`public/` 在 `.gitignore` 中不入库；Worker（`src/worker.js`）只负责用 `ASSETS` 提供静态资源，后续 `/api/...` 加在这里。
- **CSS 顺序**：`main.js` 先引入 `main.css` 再引入 `virtual:uno.css`，同优先级时 UnoCSS 工具类可以覆盖组件默认样式。
- **网格尺寸常量**：`workbook.js` 的 `ROW_H` / `COL_HEADER_H` / `ROW_HEADER_W` 与 `main.css` 的 CSS 变量 `--row-h` / `--col-head-h` / `--row-head-w` 对应，改一处要同步另一处。

## 五、后续阶段

1. **云端保存**：在 `src/worker.js` 增加 `/api/workbooks/:id`（GET / PUT），用 D1 存储，前端在 localStorage 之上做同步与冲突提示；wrangler 配置加 D1 绑定。
2. **多工作表**：`state.sheets` 数组 + `activeSheetId`，存档版本号升到 v2 并兼容读取 v1。
3. **导入导出**：`.csv` 与 `.xlsx`（SheetJS 或自写最小 OOXML 读取）。
4. **编辑增强**：插入 / 删除行列、填充柄、更完整的函数库（`SUMPRODUCT`、`INDEX/MATCH`、`TEXT` 等）。
5. **协作**：在云端保存稳定后，再评估基于操作日志或 CRDT 的方案。
6. **工程化**：加入 CI（`npm test` + `npm run build`）与按标签发布流程。

## 六、已知风险与限制

- 公式中不含绝对引用时，复制到边界会得到 `#REF!`，与 Excel 一致；但本版不支持撤销对公式平移的单独回退。
- `TODAY` / `NOW` 的结果会随整表重算时刷新，但不会定时自动刷新。
- 外部文本粘贴只按制表符和换行切分，不识别 Excel 的 HTML/RTF 剪贴板格式。
- 云端工作区会在空闲休眠后恢复文件，但 `.git` 是否能跨休眠保留未在本轮内验证；如果 `.git` 丢失，用 `git bundle create` 导出的 bundle 加恢复脚本即可找回全部提交（或直接携带整个含 `.git` 的目录）。
