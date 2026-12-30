# 格纸 · 网页版 Excel

一个在浏览器里直接用的轻量表格：支持常用公式与 182 个函数、多工作表、跨表引用与定义名称、动态数组、条件格式、数据验证、排序与筛选、查找与替换、冻结窗格、合并单元格、插入或删除行列、填充柄、拖拽移动、撤销重做、复制粘贴（公式自动平移）、单元格样式与数字格式、CSV 与 `.xlsx` 导入导出，数据自动保存在本机浏览器，刷新不丢。界面中文，宽屏与手机都能用。

- 技术栈：Vue 3（`<script setup>` SFC）+ Vite + UnoCSS（`presetWind3`）+ Vitest；纯 JavaScript，不使用 TypeScript。
- 数据存储：只存在本机浏览器 `localStorage`，键 `gezhi.workbook.v2`（多工作表存档，首次打开时自动迁移旧的 `gezhi.workbook.v1`）。项目定位为**纯前端**，不做云端保存、后端接口、账号或协作。
- 部署形态：`vite build` 输出到 `public/`，由 Cloudflare Worker 的 `ASSETS` 原样提供（`wrangler.jsonc` + `src/worker.js`）。

## 快速开始

```sh
npm install        # 安装依赖（package-lock.json 已锁定版本）
npm run dev        # 开发服务器 http://localhost:5173
npm test           # 单元与组件测试（Vitest）
npm run build      # 构建到 public/
npm run preview    # 本地预览构建产物 http://localhost:4173
```

需要 Node 20.19 及以上（Vite 的要求）。构建产物固定为 `public/index.html`、`public/assets/app.js`、`public/assets/style.css`；`public/` 是构建输出目录，已列入 `.gitignore`，不入库，不要手改。

## 能做什么

**表格与编辑**

- 2000 行 × 52 列（A–AZ）虚拟滚动表格；点选、拖选、行列标题拖动多选、全选；名称框输入地址、区域或已定义名称跳转；触摸屏与窄屏适配。
- 行内编辑（双击、`F2`、直接打字、输入法组词）与公式栏编辑；`Enter` / `Shift+Enter` / `Tab` 提交并移动，`Esc` 取消。
- 撤销 / 重做最多 100 步（数据、样式、列宽、工作表增删改、行列增删、填充、移动、导入等都可撤销）。
- 复制、剪切、粘贴：公式按源格平移相对引用、样式随行、单格复制填满多格选区、支持从其他程序粘贴 TSV；格式刷（单击一次 / 双击锁定）；粘贴面板（只粘贴值 / 公式 / 格式 / 列宽、转置、粘贴链接、加减乘除、跳过空单元格）；自动求和（Σ 面板与 `Alt+=`）。
- 填充柄向上下左右拖动填充（默认平铺、纯数字按等差序列外推、公式平移、样式复制，带预览框与自动滚动，单次最多 20000 格）；拖拽选区左上角圆点移动单元格区域，公式引用跟随。
- 插入 / 删除行列与单元格（按当前选区批量处理，公式引用自动调整，越界变 `#REF!`），列宽随列移动。

**工作表与视图**

- 多工作表：底部标签栏新增 / 切换 / 重命名 / 删除（至少 1 张、最多 20 张，名称最长 31 字）；切换不是撤销步骤，切换前自动提交草稿。
- 冻结窗格（首行 / 首列 / 当前格上方与左侧 / 取消；拖动滚动条时冻结区保持固定不闪动）与合并单元格（合并后居中 / 合并 / 取消合并），每表独立、随存档保存。
- 列宽拖拽、列宽面板、标题重命名、自动保存与刷新恢复、损坏存档回退示例、状态栏选区统计（求和 / 平均值 / 数值 / 计数）与筛选 / 计算状态提示。
- 查找与替换：通配符 / 正则、范围（当前工作表 / 所选范围 / 整个工作簿）、内容类型（值 / 公式原文 / 结果内容）、结果列表与查找历史。
- 条件格式：单元格值、文本包含、重复值、公式规则，填充色 / 文字色 / 加粗、优先级与「停止如果为真」。
- 数据验证：整数 / 小数 / 序列下拉 / 文本长度 / 日期 / 时间 / 自定义公式，忽略空值、输入提示、出错警告（停止 / 警告 / 信息）、圈释无效数据。
- 排序与筛选：自定义排序（多级、按值 / 颜色 / 自定义序列、按行或按列）、自动筛选（按值、文本 / 数字 / 日期条件、前 10 项）、高级筛选（条件区域、复制到目标区域）。
- 数据整理：删除重复项、分列（分隔符 / 固定宽度）、快速填充（`Ctrl+E`）、序列对话框、插入 / 删除单元格。
- 右键菜单（单元格 / 行列标题 / 工作表标签，可键盘操作）与快捷键：`Ctrl+1` 设置单元格格式、`Ctrl+D` / `Ctrl+R` 填充、`Ctrl+Enter` 整块填入、`Ctrl+;` 当前日期、`Ctrl+G` 聚焦名称框、`F4` 切换引用形式、`Shift+F10` 打开菜单。

**格式与样式**

- 字体族 / 字号（增大 / 减小）、加粗 / 斜体 / 下划线 / 删除线 / 上标 / 下标、文字颜色、填充颜色、对齐与换行 / 垂直对齐、清除格式、清除内容；工作簿默认字体可持久化与撤销。
- 单元格边框：全部 / 外侧 / 上 / 下 / 左 / 右 / 无边框，斜线上 / 下 / 清除斜线，线型（细 / 中粗 / 粗 / 虚线 / 点线 / 双线）与颜色，「绘制边框」拖动模式；多格同款边框的公共边只画一次。
- 数字格式：常规 / 数值 / 整数 / 百分比 / 货币 / 日期 / 时间 / 科学计数 / 自定义格式代码，调整小数位。

**公式与计算**

- 公式引擎：算术、乘方、`%`、`&`、比较运算，相对 / 绝对 / 混合引用、区域、跨工作表引用（`Sheet2!A1`、`'销售 数据'!A1:B2`，缺失表得 `#REF!`）与定义名称；错误值 `#DIV/0!` `#VALUE!` `#NAME?` `#REF!` `#NUM!` `#N/A` `#CIRC!` `#SPILL!` `#CALC!`，支持在公式里直接写错误字面量。
- 182 个函数，覆盖数学、统计、文本、日期、查找、逻辑、信息、财务、工程等分类；`IF` / `IFERROR` / `IFNA` / `IFS` / `SWITCH` / `CHOOSE` 等惰性求值；日期时间用 Excel 序列号。
- 动态数组：数组常量 `{1,2;3,4}`、溢出引用 `A1#`、逐元素广播、隐式交集 `@`、自动溢出与 `#SPILL!` 冲突提示；`TRANSPOSE` `SEQUENCE` `UNIQUE` `SORT` `FILTER` `XLOOKUP` 等。
- 计算选项：自动 / 手动计算（`F9` 或「开始计算」刷新）、循环引用的迭代计算（最多迭代次数、最大误差）。
- 公式辅助与审核：输入时函数参数提示、括号配对、函数与名称补全；插入函数对话框；逐步求值；监视窗口；错误检查（错误格标绿角并可跳转）；显示公式（`Ctrl+\``）；追踪引用单元格 / 从属单元格 / 错误。
- 名称管理器：定义、修改、删除名称，从所选内容批量创建名称（首行 / 末行 / 左列 / 右列）。

**数据与文件**

- 导入 CSV / `.xlsx`（不覆盖现有数据，新建工作表并切换过去）；导出当前工作表 CSV（显示值，带 BOM）或整个工作簿 `.xlsx`（全部工作表、数字格式与字体 / 填充 / 对齐 / 边框、列宽、合并、冻结窗格、条件格式、数据验证、定义名称、公式及其缓存值）。
- 存档为 `localStorage` 中的 JSON（v2），载入时清洗非法地址、越界坐标、非法样式与重名工作表；内容损坏时回退到示例并重新落盘。

完整功能清单与边界见 [docs/FEATURES.md](docs/FEATURES.md)，分批开发计划（Excel 功能对照）见 [docs/PLAN.md](docs/PLAN.md) 第五节。

## 数据格式

- 单元格：`{ raw, style? }`，`raw` 保存用户输入的原文（`=` 开头为公式），稀疏存储在每张工作表的 `cells` 中，键为 `A1` 形式的地址。
- 列宽：每张表的 `colWidths` 只记录与默认值不同的列。
- 存档 JSON（v2）：`{ version: 2, title, activeSheetId, sheets: [{ id, name, cells, colWidths, ... }], names, calc, updatedAt }`，保存在 `localStorage['gezhi.workbook.v2']`。
- 旧存档兼容：只有 v2 键不存在时才读取旧键 `gezhi.workbook.v1`（单表），迁移成一张「工作表1」并立即写入 v2；旧键原样保留、不再写入。
- `state.cells` / `state.colWidths` 是「当前工作表」的读写 getter / setter，界面组件继续读写它们即可。

## 目录结构

```
index.html               Vite 入口页（<script type="module" src="/src/main.js">）
vite.config.js           构建配置：输出到 public/，cssCodeSplit 关闭，文件名固定
vitest.config.js         测试配置：node 环境 + 组件测试用 happy-dom
uno.config.js            UnoCSS 主题令牌（墨绿 + 琥珀配色、字体）与快捷类（icon-btn、tb-panel、top-panel 等）
wrangler.jsonc           Worker 配置：ASSETS 绑定到 ./public
.github/workflows/
  ci.yml                 push / PR：npm ci → npm test → npm run build → 检查产物
  release.yml            推送 v* 标签：测试、构建、打包 public/ 为 gezhi-public.zip 并创建 GitHub Release
src/
  main.js                挂载应用；先引入 main.css 再引入 virtual:uno.css
  App.vue                外壳：TopBar / Toolbar / FormulaBar / FindBar / Grid / SheetTabs / StatusBar + toast，以及全局快捷键
  worker.js              Worker 入口，只托管静态资源（纯前端，无后端接口）
  styles/main.css        设计令牌、基础样式与网格 / 工具栏 / 各对话框专用样式
  core/
    utils.js             地址互转、数字格式、displayOf、TSV 解析与生成
    csv.js               CSV 解析（自动识别分隔符、去 BOM）、生成、safeFileName
    xlsx.js              .xlsx 读写（多表、样式、列宽、合并、冻结、条件格式、数据验证、定义名称、公式与缓存值）
    download.js          浏览器端 Blob 下载小工具
    find.js              查找与替换纯函数
    bridge.js            Grid 与外部组件之间的聚焦 / 滚动桥接、下拉面板收起登记
    icons.js             图标路径表
    functionMeta.js      182 个函数的分类、参数与说明
    formulaAssist.js     公式补全 / 参数提示 / 括号配对纯函数
    assist.js            公式辅助的响应式单例
    audit.js             公式审核：追踪、逐步求值、错误检查
    cf.js / sort.js / validation.js / dataclean.js
                         条件格式、排序与筛选、数据验证、数据整理的纯逻辑
    engine/
      tokens.js          词法分析、语法分析（跨表前缀、数组常量、溢出引用、错误字面量等）
      values.js          值的类型判定与转换
      functions.js       函数库与数组运算辅助
      index.js           求值、循环引用 / 迭代计算、动态数组溢出、跨表求值、引用改写
  stores/workbook.js     全部业务状态与动作（不依赖 DOM，可在 Node 中测试）
  components/            TopBar、Toolbar、FormulaBar、FindBar、Grid、SheetTabs、StatusBar、Icon，以及各对话框
                         （插入函数、逐步求值、错误检查、监视窗口、名称管理器、数据验证、排序、筛选、高级筛选、
                          分列、删除重复项、序列、设置单元格格式、插入单元格等）
tests/                   逻辑测试（node 环境）与组件测试（happy-dom）
docs/                    FEATURES.md、PLAN.md、TEST_PLAN.md，iterations/find-replace/（试点需求、设计与测试报告）
public/                  构建产物（不入库）
```

## 部署

- 构建：`npm run build`，产物在 `public/`。
- Cloudflare Worker：`wrangler.jsonc` 已配置 `assets.directory = ./public` 与 `ASSETS` 绑定，`src/worker.js` 将请求交给静态资源。项目是纯前端，Worker 不提供任何接口，数据只存在浏览器 `localStorage` 里。
- 本机静态托管也可以：`python3 -m http.server 3000 --directory public`。

## 持续集成与发布

- **CI**（`.github/workflows/ci.yml`）：推送到 `main` 或提 Pull Request 时在 Node 24 上执行 `npm ci`、`npm test`、`npm run build`，并检查 `public/index.html`、`public/assets/app.js`、`public/assets/style.css` 存在。
- **发布**（`.github/workflows/release.yml`）：推送形如 `v0.2.0` 的标签时跑测试与构建，把 `public/` 打成 `gezhi-public.zip`，用 `gh release create` 创建 GitHub Release 并上传 zip。真正部署到 Cloudflare 还需额外配置密钥，工作流只产出可上传的静态产物。
- **GitHub Pages**（`.github/workflows/pages.yml`）：推送到 `main` 或在 Actions 页手动触发时跑测试与构建，并把 `public/` 发布到 GitHub Pages。首次使用需在仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**；仓库为 `gang929/gezhi` 时站点地址是 <https://gang929.github.io/gezhi/>。`vite.config.js` 的 `base` 是 `'./'`，同一份产物挂在根路径或子路径都能加载资源。
- 本地没有浏览器也能运行全部逻辑与组件测试（Vitest + happy-dom）；真实浏览器检查项见 [docs/TEST_PLAN.md](docs/TEST_PLAN.md)。

## Git 版本管理

项目目录直接由 Git 管理：`main` 分支按功能、修复与文档分段提交，用 `git log --oneline` 可查看全部提交。日常用法和普通仓库一样：

```sh
git status
git log --stat --oneline
git add -A && git commit -m "说明"
```

- 仓库里的提交身份是本地配置的 `Freecode <dev@freecode.local>`；要换成自己的，执行 `git config user.name "你的名字"` 与 `git config user.email "你的邮箱"`。
- `.gitignore` 忽略 `node_modules/`、`public/`（构建产物，由 `npm run build` 重新生成）、`dist/`、`coverage/`、`.env*`、日志、编辑器配置与 `git-history/repo.tgz`；`.git/info/exclude` 另外只在本地忽略工作区内部文件 `.freecode/`、`.freecode-source-ready`、`artifacts/`。

### 推送到自己的仓库

在 GitHub / GitLab / Gitee 新建一个空仓库（如 `gezhi`，不要勾选 README / .gitignore），然后把远程地址设为 `origin` 再推送：

```sh
git remote add origin <你的仓库地址>
git push -u origin main
```

### 没有 .git 时的备用传递

如果拿到的是不带 `.git` 的工程副本，用 Git 自带的 bundle 就能传递完整历史，不需要额外脚本：

```sh
# 在仍有 .git 的仓库里导出 bundle（包含 main 分支的全部提交）
git bundle create ../gezhi.bundle --all

# 在别处克隆出带完整历史的仓库
git clone ../gezhi.bundle gezhi
```

bundle 只包含受版本管理的文件（`node_modules/`、`public/` 不会进去），克隆后执行 `npm install && npm run build` 即可恢复运行与预览。Windows 下把路径换成相应的相对路径（如 `..\gezhi.bundle`）即可。

## 文档索引

- [docs/FEATURES.md](docs/FEATURES.md) — 功能列表与边界
- [docs/PLAN.md](docs/PLAN.md) — 开发计划、Excel 功能对照与分批开发计划、关键设计决策
- [docs/TEST_PLAN.md](docs/TEST_PLAN.md) — 测试分层、测试范围、浏览器验证清单与回归流程
- [docs/iterations/find-replace/](docs/iterations/find-replace/) — 试点「查找与替换」的需求分析、功能设计与测试报告
- [AGENTS.md](AGENTS.md) — 给后续协作者 / 智能体的项目速记
