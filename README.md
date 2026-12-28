# 格纸 · 网页版 Excel

一个在浏览器里直接用的轻量表格：支持常用公式、撤销重做、复制粘贴（公式自动平移）、数字格式与单元格样式，数据自动保存在本机浏览器，刷新不丢。界面中文，宽屏与手机都能用。

- 技术栈：Vue 3（`<script setup>` SFC）+ Vite 8 + UnoCSS（`presetWind3`）+ Vitest；纯 JavaScript，不使用 TypeScript。
- 数据存储：浏览器 `localStorage`，键 `gezhi.workbook.v1`（云端保存留到后续阶段）。
- 部署形态：`vite build` 输出到 `public/`，由 Cloudflare Worker 的 `ASSETS` 原样提供（`wrangler.jsonc` + `src/worker.js`）。

## 快速开始

```sh
npm install        # 安装依赖（package-lock.json 已锁定版本）
npm run dev        # 开发服务器 http://localhost:5173
npm test           # 单元测试（Vitest，3 个文件 94 项）
npm run build      # 构建到 public/
npm run preview    # 本地预览构建产物 http://localhost:4173
```

需要 Node 20 及以上（Vite 8 的要求）。构建产物固定为 `public/index.html`、`public/assets/app.js`、`public/assets/style.css`；`public/` 是构建输出目录，已列入 `.gitignore`，不入库。

## 能做什么

- 2000 行 × 52 列的虚拟滚动表格；点选、拖选、行列标题选择、全选；名称框输入 `B2` 或 `B2:D7` 跳转。
- 行内编辑（双击、`F2`、直接打字、输入法组词）与公式栏编辑。
- 公式：四则、乘方、`%`、`&`、比较运算、相对 / 绝对引用、区域；`SUM` `AVERAGE` `MIN` `MAX` `COUNT` `COUNTA` `ABS` `INT` `ROUND` `MOD` `SQRT` `POWER` `AND` `OR` `NOT` `IF` `IFERROR` `LEN` `LEFT` `RIGHT` `MID` `UPPER` `LOWER` `TRIM` `CONCAT` `CONCATENATE` `VLOOKUP` `COUNTIF` `SUMIF` `TODAY` `NOW`；错误值 `#DIV/0!` `#VALUE!` `#NAME?` `#REF!` `#NUM!` `#N/A` `#CIRC!`。
- 复制 / 剪切 / 粘贴：公式按源格平移相对引用、样式随行、单格复制填满多格选区、支持从别的程序粘贴 TSV 文本。
- 撤销 / 重做 100 步（数据、样式、列宽、标题都可撤销）。
- 格式与样式：常规 / 数值 / 整数 / 百分比 / 货币、加粗 / 斜体 / 下划线、文字色、填充色、左中右对齐、清除格式、清除内容。
- 列宽拖拽、标题重命名、自动保存与刷新恢复、损坏存档回退示例、状态栏选区统计（求和 / 平均值 / 数值 / 计数）。
- 触摸屏与窄屏适配。

完整清单与状态见 [docs/FEATURES.md](docs/FEATURES.md)。

第一版有意不做：多工作表、`.xlsx` 导入导出、插入或删除行列、填充柄、条件格式、云端保存与协作。

## 目录结构

```
index.html               Vite 入口页（<script type="module" src="/src/main.js">）
vite.config.js           构建配置：输出到 public/，cssCodeSplit 关闭，文件名固定
vitest.config.js         测试配置：node 环境，tests/**/*.test.js
uno.config.js            UnoCSS 主题令牌（墨绿 + 琥珀配色、字体）与快捷类
wrangler.jsonc           Worker 配置：ASSETS 绑定到 ./public
src/
  main.js                挂载应用；先引入 main.css 再引入 virtual:uno.css
  App.vue                外壳：TopBar / Toolbar / FormulaBar / Grid / StatusBar + toast
  worker.js              Worker 入口，目前只返回静态资源
  styles/main.css        设计令牌、基础样式与网格 / 工具栏 / 公式栏等专用样式
  core/
    utils.js             地址互转、数字格式、displayOf、TSV 解析与生成
    bridge.js            Grid 与外部（App、公式栏）之间的聚焦 / 滚动桥接
    icons.js             图标路径表
    engine/
      tokens.js          词法分析
      values.js          值的类型判定与转换
      functions.js       函数库（29 个普通函数）
      index.js           语法分析、求值、循环引用检测、translateFormula、evaluateWorkbook
  stores/workbook.js     全部业务状态与动作（不依赖 DOM，可在 Node 中测试）
  components/            TopBar / Toolbar / FormulaBar / Grid / StatusBar / Icon
tests/                   utils.test.js、engine.test.js、workbook.test.js
docs/                    FEATURES.md、PLAN.md、TEST_PLAN.md
public/                  构建产物（不入库）
.git/                    Git 仓库：main 分支，直接管理本目录
```

## 数据格式

- 单元格：`{ raw, style? }`，`raw` 保存用户输入的原文（`=` 开头为公式），稀疏存储在 `state.cells` 中，键为 `A1` 形式的地址。
- 列宽：`colWidths` 只记录与默认值 96px 不同的列。
- 存档 JSON：`{ version: 1, title, cells, colWidths, updatedAt }`，保存在 `localStorage['gezhi.workbook.v1']`。
- 载入时会清洗非法地址、超范围坐标、非法样式与越界列宽；存档损坏或浏览器禁用存储时不会白屏。

## 部署

- 构建：`npm run build`，产物在 `public/`。
- Cloudflare Worker：`wrangler.jsonc` 已配置 `assets.directory = ./public` 与 `ASSETS` 绑定，`src/worker.js` 将请求交给静态资源；后续云端保存接口（`/api/...` + D1）加在这里。
- 在 Freecode 工作区中可通过预览面板直接查看；需要公开链接时使用发布功能（发布要求应用能在 Worker 上运行，本项目当前形态满足）。

## Git 版本管理

项目目录直接由 Git 管理：`main` 分支包含 13 个按功能划分的提交，提交清单见 [docs/PLAN.md](docs/PLAN.md)。日常用法和普通仓库一样：

```sh
git status
git log --stat --oneline
git add -A && git commit -m "说明"
```

- 仓库里的提交身份是本地配置的 `Freecode <dev@freecode.local>`；要换成自己的，执行 `git config user.name "你的名字"` 与 `git config user.email "你的邮箱"`。
- `.gitignore` 忽略 `node_modules/`、`public/`（构建产物，由 `npm run build` 重新生成）、`coverage/` 与 `git-history/repo.tgz`；`.git/info/exclude` 另外只在本地忽略工作区内部文件 `.freecode/`、`.freecode-source-ready`。
- 提交 1–6 之后，纯逻辑部分的测试逐步通过（16 → 61 → 81 → 88 → 93 项）；提交 12 起界面组件齐全，可完整构建并通过全部 93 项测试（后续修复又补了 1 项列宽拖拽回归用例，现为 94 项）。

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

- [docs/FEATURES.md](docs/FEATURES.md) — 功能列表与第一版边界
- [docs/PLAN.md](docs/PLAN.md) — 开发计划、提交清单、关键设计决策、后续阶段
- [docs/TEST_PLAN.md](docs/TEST_PLAN.md) — 测试分层、94 项单元测试范围、浏览器验证清单与回归流程
- [AGENTS.md](AGENTS.md) — 给后续协作者 / 智能体的项目速记
