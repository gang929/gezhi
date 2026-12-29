# 格纸 · 网页版 Excel

一个在浏览器里直接用的轻量表格：支持常用公式、多工作表、插入或删除行列、填充柄、查找与替换、撤销重做、复制粘贴（公式自动平移）、数字格式与单元格样式、CSV 与 `.xlsx` 导入导出，数据自动保存在本机浏览器，刷新不丢。界面中文，宽屏与手机都能用。

- 技术栈：Vue 3（`<script setup>` SFC）+ Vite 8 + UnoCSS（`presetWind3`）+ Vitest 5；纯 JavaScript，不使用 TypeScript。
- 数据存储：仅保存在本机浏览器 `localStorage`，键 `gezhi.workbook.v2`（多工作表存档；首次打开时自动迁移旧的 `gezhi.workbook.v1`）。项目定位为**纯前端**，不做云端保存与协作。
- 部署形态：`vite build` 输出到 `public/`，由 Cloudflare Worker 的 `ASSETS` 原样提供（`wrangler.jsonc` + `src/worker.js`）。

## 快速开始

```sh
npm install        # 安装依赖（package-lock.json 已锁定版本）
npm run dev        # 开发服务器 http://localhost:5173
npm test           # 单元与组件测试（Vitest，25 个文件 457 项）
npm run build      # 构建到 public/
npm run preview    # 本地预览构建产物 http://localhost:4173
```

需要 Node 20.19 及以上（Vite 8 的要求）。构建产物固定为 `public/index.html`、`public/assets/app.js`、`public/assets/style.css`；`public/` 是构建输出目录，已列入 `.gitignore`，不入库，不要手改。

## 能做什么

- 2000 行 × 52 列的虚拟滚动表格；点选、拖选、行列标题选择、全选；名称框输入 `B2` 或 `B2:D7` 跳转。
- 行内编辑（双击、`F2`、直接打字、输入法组词）与公式栏编辑。
- **多工作表**：底部标签栏新增 / 切换 / 双击重命名 / 删除（至少保留 1 张，最多 20 张，名称最长 31 字、重名自动加后缀）；切换工作表不是撤销步骤，切换前会自动提交正在编辑的草稿。
- **插入 / 删除行列**：工具栏「插入或删除行列」面板按当前选区的行 / 列数批量处理，一次操作一条撤销记录；列宽跟着搬移；公式引用自动调整（插入后移 / 区间扩大，删除后越界或整段变 `#REF!`、区间收缩），保留 `$` 标记、不动字符串字面量。
- **填充柄**：选区右下角的小方块，向上 / 下 / 左 / 右拖动填充，拖动中显示虚线预览框；默认按源区域平铺（公式按「源格 → 目标格」平移、样式复制、源空格清空目标），纵向 / 横向至少两个纯数字时按最后两个数的差外推等差序列（向上 / 向左递减延续，消掉浮点噪声），单个数字按复制；一次填充最多 20000 格。
- **查找与替换**：工具栏放大镜按钮或 `Ctrl+F` / `Ctrl+H` 打开查找栏（位于公式栏下方、网格上方，不遮挡网格；`Esc` 关闭并回网格焦点）。只查找当前工作表的常量原文（不含公式及其结果），字面量匹配、不 trim，默认忽略大小写，可选区分大小写与整格匹配；「上一个 / 下一个」按行优先首尾循环并滚入视野；单个替换后自动跳到下一命中（可在替换框按 `Enter`），全部替换对起始命中集合一次完成、只占一步撤销；`a→aa` 不会递归；切换工作表保留查询与选项；查找状态只在当前页面内存里，不进存档与撤销历史。
- **公式**：四则、乘方、`%`、`&`、比较运算、相对 / 绝对引用、区域；`SUM` `AVERAGE` `MIN` `MAX` `COUNT` `COUNTA` `ABS` `INT` `ROUND` `MOD` `SQRT` `POWER` `AND` `OR` `NOT` `IF` `IFERROR` `LEN` `LEFT` `RIGHT` `MID` `UPPER` `LOWER` `TRIM` `CONCAT` `CONCATENATE` `VLOOKUP` `COUNTIF` `SUMIF` `SUMPRODUCT` `INDEX` `MATCH` `TEXT` `TODAY` `NOW`（普通函数 33 个，加惰性求值的 `IF` / `IFERROR` 共 35 个）；错误值 `#DIV/0!` `#VALUE!` `#NAME?` `#REF!` `#NUM!` `#N/A` `#CIRC!`，同时支持在公式里直接写错误字面量（如 `=#REF!*2`）。
- **导入导出**：顶栏「文件」菜单可导入 CSV / `.xlsx`（都不覆盖现有数据，新建工作表并切换过去）、导出当前工作表 CSV（显示值，带 BOM）或整个工作簿 `.xlsx`（全部工作表、数字格式与字体 / 填充 / 对齐、列宽、公式及其缓存值）。
- 复制 / 剪切 / 粘贴：公式按源格平移相对引用、样式随行、单格复制填满多格选区、支持从别的程序粘贴 TSV 文本。
- 撤销 / 重做 100 步（数据、样式、列宽、标题、工作表增删改、行列增删、填充、导入都可撤销；标题、工作表数组、当前表都在快照里，撤销别的表上的修改会自动切回去）。
- 格式与样式：常规 / 数值 / 整数 / 百分比 / 货币、加粗 / 斜体 / 下划线、文字色、填充色、左中右对齐、清除格式、清除内容。
- 单元格边框：全部 / 外侧 / 上 / 下 / 左 / 右 / 无边框、斜线上 / 下 / 清除斜线，线型（细 / 中粗 / 粗 / 虚线 / 点线 / 双线）与颜色；「绘制边框」拖动模式一步撤销；xlsx border（含 diagonal）读写。
- 编辑效率：工具栏格式刷（单击用一次 / 双击锁定连续使用）、粘贴面板（只粘贴值 / 公式 / 格式 / 列宽、转置、粘贴链接、加减乘除运算、跳过空单元格）、自动求和（Σ 面板与 `Alt+=`）。
- 排序与筛选：工具栏「排序筛选」面板与单元格右键入口；自定义排序对话框（最多 8 级、按值 / 填充色 / 字体色 / 自定义序列、按行 / 按列、数据包含标题）与自定义序列管理；表头漏斗自动筛选（按值、文本 / 数字 / 日期条件、前 10 项）；高级筛选（条件区域同行 AND / 行间 OR、比较符与通配符、原区域隐藏或复制到目标格）；合并区拒绝排序、隐藏行不参与排序且留在原位、空白始终排在最后；状态栏在有筛选条件时显示「筛选 可见/总数」。
- 数据验证：工具栏「数据验证」或单元格右键入口；整数 / 小数 / 序列下拉 / 文本长度 / 日期 / 时间 / 自定义公式，忽略空值、输入提示、出错警告（停止拒绝、警告 / 信息允许并提示）、圈释无效数据；粘贴 / 填充 / 自动填充跳过不合规目标格，xlsx 读写。
- 数据整理：工具栏「数据整理」面板与单元格右键入口；删除重复项、分列（分隔符 / 固定宽度）、快速填充（`Ctrl+E`）、序列对话框（等差 / 等比 / 日期 / 自动填充，按列 / 按行）、插入 / 删除单元格（右移 / 下移 / 左移 / 上移，也可整行 / 整列）；每步一步撤销。
- 字体与字符格式：字体族 / 字号（增大 / 减小）、删除线、上标 / 下标、工作簿默认字体（可持久化与撤销）；工具栏字体面板与 xlsx 字体（字体族、pt/px 字号、删除线、上下标）读写。
- 导入导出补全：共享公式按主公式平移展开为活公式、数组公式主格成活公式；日期与自定义数字格式（序列号日期时间、千分位、小数位、科学计数、负值段）读写；冻结窗格、合并单元格与条件格式（dxf / conditionalFormatting）xlsx 对等读写。
- 查找与替换增强：查找栏新增通配符（`*` `?` `~` 转义）/ 正则模式（互斥，非法正则按无匹配处理）、范围（当前工作表 / 所选范围固定快照 / 整个工作簿跨表自动切表）、内容类型（值 / 公式原文 / 结果内容，结果内容不可替换）；结果列表可点击跳转，命中格与当前格在网格中高亮，查找历史去重保留最近 10 条。\n- 拖动移动单元格区域：选中区域左上角出现小圆点手柄，按住拖到目标位置（带虚线预览与边缘自动滚动）松手即整体移动；被移动格公式按偏移平移，其他格公式里指向源区域的引用跟随（含绝对引用与整块区域）；目标区被覆盖、合并区随行、一步撤销。
- 条件格式（首版）：工具栏「条件格式」可按当前选区添加单元格值（大于 / 介于 / 等于等）、文本包含、重复值、公式规则，选填充色 / 文字色 / 加粗、优先级与「停止如果为真」；规则列表可上移 / 下移 / 切换停止 / 删除 / 清空，实时重算、随存档恢复、一步撤销。
- 合并单元格：工具栏「合并单元格」支持合并后居中 / 合并单元格 / 取消合并；只保留左上角内容，点选、键盘移动自动落到合并区锚点，选区与活动框按整块显示，行列增删自动调整，xlsx 以 `mergeCells` 读写，粘贴与填充覆盖时自动取消合并。
- 冻结窗格：工具栏「冻结窗格」可冻结首行 / 首列 / 当前格上方与左侧行列 / 取消；每表独立、随存档恢复、一步撤销，行列增删自动调整边界，xlsx 以 `pane` 读写，冻结行列在滚动、选区、编辑与定位时固定在视口边缘。
- 列宽拖拽、标题重命名、自动保存与刷新恢复、损坏存档回退示例、状态栏选区统计（求和 / 平均值 / 数值 / 计数）。
- 右键菜单与快捷键：单元格 / 行列标题 / 工作表标签都有右键菜单（视口内定位、`Esc` 关闭、方向键与回车可操作，`Shift+F10` 或菜单键可在活动格打开单元格菜单）；`Ctrl+1` 打开「设置单元格格式」对话框（数字格式 / 字形 / 字号 / 对齐 / 换行 / 颜色 / 边框一次应用），`Ctrl+D` 向下填充、`Ctrl+R` 向右填充、`Ctrl+Enter` 把活动格填入整个选区、`Ctrl+;` 插入当前日期、`Ctrl+G` 聚焦名称框、`F4` 在公式里循环切换引用形式。
- 触摸屏与窄屏适配（填充柄、行列面板、工作表标签栏在触屏 / 窄屏下都有对应样式）。

完整清单与状态见 [docs/FEATURES.md](docs/FEATURES.md)。

尚未实现的功能已按 Excel 功能体系对照整理成分批开发计划（4 个批次 33 项，已用 `curl` 抓取微软支持页复核）：冻结窗格、合并单元格、条件格式、拖拽移动、查找增强、导入导出补全，以及行高、数字格式、右键菜单与快捷键、排序筛选、数据验证、跨表引用、函数库、图表、数据透视表等，见 [PLAN.md](docs/PLAN.md) 第五节。云端保存、后端接口与多人协作不属于本项目规划。见 [PLAN.md](docs/PLAN.md)。云端保存、后端接口与多人协作不属于本项目规划。

## 目录结构

```
index.html               Vite 入口页（<script type="module" src="/src/main.js">）
vite.config.js           构建配置：输出到 public/，cssCodeSplit 关闭，文件名固定
vitest.config.js         测试配置：Vue 插件；node 环境 + components.test.js 用 happy-dom
uno.config.js            UnoCSS 主题令牌（墨绿 + 琥珀配色、字体）与快捷类（icon-btn、tb-panel、top-panel 等）
wrangler.jsonc           Worker 配置：ASSETS 绑定到 ./public
.github/workflows/
  ci.yml                 push / PR：npm ci → npm test → npm run build → 检查产物
  release.yml            推送 v* 标签：测试、构建、打包 public/ 为 gezhi-public.zip 并创建 GitHub Release
src/
  main.js                挂载应用；先引入 main.css 再引入 virtual:uno.css
  App.vue                外壳：TopBar / Toolbar / FormulaBar / FindBar / Grid / SheetTabs / StatusBar + toast，以及 Ctrl+F / Ctrl+H / Esc 全局按键
  worker.js              Worker 入口，只托管静态资源（纯前端，无后端接口）
  styles/main.css        设计令牌、基础样式与网格 / 工具栏 / 公式栏 / 填充柄 / 工作表标签等专用样式
  core/
    utils.js             地址互转、数字格式、displayOf、TSV 解析与生成
    csv.js               CSV 解析（自动识别分隔符、去 BOM）、生成、safeFileName
    xlsx.js              .xlsx 读写（fflate 解压 / 压缩，多表、样式、列宽、公式与缓存值）
    download.js          浏览器端 Blob 下载小工具
    find.js              查找与替换纯函数（isSearchable、countOccurrences、replaceOccurrences、scanCells、stepIndex）
    bridge.js            Grid 与外部（App、公式栏）之间的聚焦 / 滚动桥接，以及下拉面板收起登记（registerPanelCloser / dismissPanels）
    icons.js             图标路径表
    engine/
      tokens.js          词法分析、语法分析（含错误字面量 #REF! 等）
      values.js          值的类型判定与转换
      functions.js       函数库（33 个普通函数 + IF / IFERROR）
      index.js           求值、循环引用检测、translateFormula、shiftFormulaRefs、evaluateWorkbook
  stores/workbook.js     全部业务状态与动作（不依赖 DOM，可在 Node 中测试）
  components/            TopBar / Toolbar / FormulaBar / FindBar / Grid / SheetTabs / StatusBar / Icon
tests/                   utils / engine / workbook / io / find 等（node 环境）与 components / find-components / layout / number-format 等（happy-dom 组件测试）
docs/                    FEATURES.md、PLAN.md、TEST_PLAN.md，iterations/find-replace/（试点需求、设计与测试报告）
public/                  构建产物（不入库）
.git/                    Git 仓库：main 分支，直接管理本目录
```

## 数据格式

- 单元格：`{ raw, style? }`，`raw` 保存用户输入的原文（`=` 开头为公式），稀疏存储在每张工作表的 `cells` 中，键为 `A1` 形式的地址。
- 列宽：每张表的 `colWidths` 只记录与默认值 96px 不同的列。
- 存档 JSON（v2）：`{ version: 2, title, activeSheetId, sheets: [{ id, name, cells, colWidths }], updatedAt }`，保存在 `localStorage['gezhi.workbook.v2']`。
- 旧存档兼容：只有 v2 键不存在时才读取旧键 `gezhi.workbook.v1`（单表 `{ version: 1, title, cells, colWidths, updatedAt }`），迁移成一张「工作表1」并立即写入 v2；旧键原样保留、不再写入。
- v2 键存在但内容损坏时回退到示例并重新落盘，不再回读 v1；载入时会清洗非法地址、超范围坐标、非法样式与越界列宽，重名工作表自动加后缀。
- `state.cells` / `state.colWidths` 是「当前工作表」的读写 getter / setter，界面组件继续读写它们即可。

## 部署

- 构建：`npm run build`，产物在 `public/`。
- Cloudflare Worker：`wrangler.jsonc` 已配置 `assets.directory = ./public` 与 `ASSETS` 绑定，`src/worker.js` 将请求交给静态资源。项目是纯前端，Worker 不提供任何接口，数据只存在浏览器 `localStorage` 里。
- 在 Freecode 工作区中可通过预览面板直接查看；需要公开链接时使用发布功能（发布要求应用能在 Worker 上运行，本项目当前形态满足）。

## 持续集成与发布

- **CI**（`.github/workflows/ci.yml`）：推送到 `main` 或提 Pull Request 时在 Node 24 上执行 `npm ci`、`npm test`、`npm run build`，并检查 `public/index.html`、`public/assets/app.js`、`public/assets/style.css` 存在。
- **发布**（`.github/workflows/release.yml`）：推送形如 `v0.2.0` 的标签时跑测试与构建，把 `public/` 打成 `gezhi-public.zip`，用 `gh release create` 创建 GitHub Release 并上传 zip。真正部署到 Cloudflare 还需额外配置密钥，工作流只产出可上传的静态产物。
- 本地没有浏览器也能跑全部 457 项测试（含 118 项 happy-dom 组件测试：components 19 + find-components 31 + freeze-components 10 + font 6 + layout 7 + number-format 7 + edit-efficiency 5 + context-menu 12 + sort-components 12 + validation-components 9）验证交互逻辑；真实浏览器检查项见 [docs/TEST_PLAN.md](docs/TEST_PLAN.md)。

## Git 版本管理

项目目录直接由 Git 管理：`main` 分支包含 61 个提交（按功能、修复、组件测试与文档同步划分），提交清单见 [docs/PLAN.md](docs/PLAN.md)。日常用法和普通仓库一样：

```sh
git status
git log --stat --oneline
git add -A && git commit -m "说明"
```

- 仓库里的提交身份是本地配置的 `Freecode <dev@freecode.local>`；要换成自己的，执行 `git config user.name "你的名字"` 与 `git config user.email "你的邮箱"`。
- `.gitignore` 忽略 `node_modules/`、`public/`（构建产物，由 `npm run build` 重新生成）、`coverage/` 与 `git-history/repo.tgz`；`.git/info/exclude` 另外只在本地忽略工作区内部文件 `.freecode/`、`.freecode-source-ready`。
- 测试数随提交演进：16 → 61 → 81 → 88 → 93（初始 13 个提交）→ 94（列宽拖拽回归）→ 104（CI 与组件测试）→ 117（多工作表）→ 135（行列插入删除引擎、store 动作与工具栏）→ 141（填充柄）→ 148（4 个新函数）→ 162（CSV / xlsx 导入导出）→ 164（顶栏文件菜单组件测试）→ 165（界面修复：调色板组件测试）→ 263（查找与替换：find 67 + find-components 31）→ 289（冻结窗格：freeze 16 + freeze-components 10）→ 293（合并单元格：merge 4）→ 299（条件格式首版：cf 6）→ 304（拖动移动区域：move 5）→ 312（查找与替换增强：find-enhance 8）→ 318（导入导出补全：io-enhance 6）→ 324（字体与字符格式：font 6）→ 329（单元格边框：border 5）→ 336（单元格布局：layout 7）→ 343（数字格式扩展：number-format 7）→ 348（编辑效率：edit-efficiency 5）→ 360（右键上下文菜单与快捷键：context-menu 12）→ 387（排序与筛选：sort-filter 15 + sort-components 12）→ 416（数据验证：validation 20 + validation-components 9）→ 457（数据整理：dataclean 41）。提交 1–6 之后纯逻辑测试即可运行；提交 12 起界面组件齐全，可完整构建。

### 没有 .git 时的备用传递

如果拿到的是不带 `.git` 的工程副本，用 Git 自带的 bundle 就能传递完整历史，不需要额外脚本：

```sh
# 在仍有 .git 的仓库里导出 bundle（包含 main 分支的全部提交）
git bundle create ../gezhi.bundle --all

# 在别处克隆出带完整历史的仓库
git clone ../gezhi.bundle gezhi
```

bundle 只包含受版本管理的文件（`node_modules/`、`public/` 不会进去），克隆后执行 `npm install && npm run build` 即可恢复运行与预览。已有一个不带 `.git` 的工程目录时，也可以删除该目录后用 `git clone` 得到的副本替换。Windows 下把路径换成相应的相对路径（如 `..\gezhi.bundle`）即可。

## 文档索引

- [docs/FEATURES.md](docs/FEATURES.md) — 功能列表与边界
- [docs/PLAN.md](docs/PLAN.md) — 开发计划、提交清单、关键设计决策、Excel 功能对照与分批开发计划
- [docs/TEST_PLAN.md](docs/TEST_PLAN.md) — 测试分层、312 项测试范围、浏览器验证清单与回归流程
- [docs/iterations/find-replace/](docs/iterations/find-replace/) — 试点「查找与替换」的需求分析、功能设计与测试报告
- [AGENTS.md](AGENTS.md) — 给后续协作者 / 智能体的项目速记
