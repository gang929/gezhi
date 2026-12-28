# 格纸 · 网页版 Excel

一个在浏览器里直接用的轻量表格：支持常用公式、撤销重做、复制粘贴（公式自动平移）、数字格式与单元格样式，数据自动保存在本机浏览器，刷新不丢。界面中文，宽屏与手机都能用。

- 技术栈：Vue 3（`<script setup>` SFC）+ Vite 8 + UnoCSS（`presetWind3`）+ Vitest；纯 JavaScript，不使用 TypeScript。
- 数据存储：浏览器 `localStorage`，键 `gezhi.workbook.v1`（云端保存留到后续阶段）。
- 部署形态：`vite build` 输出到 `public/`，由 Cloudflare Worker 的 `ASSETS` 原样提供（`wrangler.jsonc` + `src/worker.js`）。

## 快速开始

```sh
npm install        # 安装依赖（package-lock.json 已锁定版本）
npm run dev        # 开发服务器 http://localhost:5173
npm test           # 单元测试（Vitest，3 个文件 93 项）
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
scripts/                 restore-git.sh、restore-git.cmd（恢复 Git 历史）
git-history/             gezhi.bundle、history.txt、repo.tgz、build-history.py（工作区交付物，repo.tgz 不入库）
public/                  构建产物（不入库）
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

## 恢复 Git 历史

工作区不能持久化 `.git`，仓库历史以 bundle 形式放在 `git-history/gezhi.bundle`（全部提交在 `main` 分支，提交清单见 `git-history/history.txt` 与 [docs/PLAN.md](docs/PLAN.md)）。

**方式一：恢复脚本（推荐，在工程根目录执行）**

```sh
# macOS / Linux
sh scripts/restore-git.sh
# 或指定 bundle 与目标目录
sh scripts/restore-git.sh path/to/gezhi.bundle path/to/target
```

```bat
:: Windows
scripts\restore-git.cmd
:: 或指定 bundle 与目标目录
scripts\restore-git.cmd path\to\gezhi.bundle path\to\target
```

脚本先在目标目录 `git init` 并指定 `HEAD` 指向 `main`，再用 `git bundle verify` 校验 bundle（该命令需要在仓库内运行），然后把 bundle 的全部分支抓取到临时引用 `refs/remotes/bundle/*`，把其中的 `main` 写到 `refs/heads/main`，`git reset --hard main` 展开工作树并清理临时引用，最后打印提交列表。注意：

- 目标目录（默认工程根目录）里如果已经有 `.git`，脚本会停止，不会覆盖现有仓库。
- 恢复会用 bundle 里的内容覆盖工作区中同名的受版本管理文件（`node_modules/`、`public/` 等被忽略的文件不受影响）。
- 脚本不依赖 `git init -b`，Git 2.23 及以上都能运行；bundle 校验失败时会把刚创建的 `.git` 删掉。

**方式二：直接克隆 bundle**

```sh
git clone git-history/gezhi.bundle gezhi
cd gezhi
npm install
npm test
npm run build
```

**方式三：解包完整工作树**

`git-history/repo.tgz`（如随工作区提供）内含 `_repo/` 目录与 `.git`，解压后 `cd _repo` 即可得到可直接使用的仓库。

**重建历史**：改动源码后若要从头重建上述交付物，在工程根目录执行 `python3 git-history/build-history.py`（需要 Git、Node 与已安装的 `node_modules`）。脚本会按 13 个阶段提交、逐阶段跑测试与构建，并在导出后用 `restore-git.sh` 实际恢复一遍做校验。

## 文档索引

- [docs/FEATURES.md](docs/FEATURES.md) — 功能列表与第一版边界
- [docs/PLAN.md](docs/PLAN.md) — 开发计划、提交清单、关键设计决策、后续阶段
- [docs/TEST_PLAN.md](docs/TEST_PLAN.md) — 测试分层、93 项单元测试范围、浏览器验证清单与回归流程
- [AGENTS.md](AGENTS.md) — 给后续协作者 / 智能体的项目速记
