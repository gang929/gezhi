# 「查找与替换」功能设计

> 角色：功能设计 agent（只设计，不改源码、不写测试、不提交）。依据：`01-requirements.md`（R1–R11 冻结；两项待确认按推荐默认：只查当前表常量原文、单个替换一次替换格内全部出现）。  
> 基线：Vue 3 SFC + Vite + UnoCSS，纯 JavaScript，模块级 store，无 Pinia、无 TypeScript。本文只写设计决策与实现接口，验收口径以需求文档为准。

## 1. 范围与不变量

- 只实现 R1–R11；不做结果列表、命中高亮、选区范围、通配符/正则、按列查找、跨表、替换格式、查找历史。
- 不新增依赖、接口、Worker 改动、存储键或存档字段；查找状态只在模块内存中，不进 `localStorage`、URL、撤销快照。替换仍通过 `transact` + 现有保存队列落盘。
- 不新增选区概念：参考点用 `ui.anchor`（活动单元格），定位用单格 `selectCell` + `revealCell`，不读 DOM 判断位置。
- 公式格（`raw` 首字符为 `=`）、空串、仅样式格不可查找；替换后的 `raw` 若以 `=` 开头，自然成为公式并在下次派生时退出命中集合。

## 2. 模块划分与文件清单

| 文件 | 动作 | 职责 |
| --- | --- | --- |
| `src/core/find.js` | 新增 | 纯函数：字面量计数、替换、扫描排序、步进索引；不依赖 Vue/DOM/store。 |
| `src/components/FindBar.vue` | 新增 | 查找栏视图、输入/IME 事件、栏内键盘、焦点请求执行、模式切换与关闭；不存业务状态。 |
| `src/stores/workbook.js` | 修改 | 新增 `find` 状态、派生与动作（放在 `history` 附近或文件末的独立“查找与替换”段）；`resetTransient()` 末尾调用 `resetFind()`。 |
| `src/App.vue` | 修改 | `FormulaBar` 与 `Grid` 之间插 `<FindBar />`；`onMounted/onUnmounted` 挂 `window keydown` 处理全局查找快捷键与网格上的 `Esc`。 |
| `src/components/Toolbar.vue` | 修改 | 添加入口按钮；打开时收起 `openPanel`；向 `bridge` 登记“收起面板”回调；处理面板的 `Esc` 时阻止继续冒泡。 |
| `src/components/TopBar.vue` | 修改 | 只登记“关闭文件菜单”回调；文件菜单处理 `Esc` 时阻止继续冒泡（避免同一次 `Esc` 连查找栏一起关）。 |
| `src/core/bridge.js` | 修改 | 保留 `gridBridge`；新增面板关闭器集合：`registerPanelCloser(fn)`（返回注销函数）、`dismissPanels()`。 |
| `src/core/icons.js` | 修改 | 新增 `search` 图标（见第 8 节）。 |
| `src/styles/main.css` | 修改 | 文件末尾新增 `.find-bar` 段及 640px 媒体查询补充；不改现有网格/工具栏规则。 |

`Grid.vue`、`FormulaBar.vue`、`SheetTabs.vue` 不改：草稿提交、滚动与聚焦沿用现有实现。

## 3. 纯逻辑 API（`src/core/find.js`）

```js
export function isSearchable(cell)                       // 布尔：cell.raw 为非空字符串且 raw[0] !== '='
export function countOccurrences(raw, query, opts)        // 非重叠出现次数；整格匹配时命中为 1
export function replaceOccurrences(raw, query, replacement, opts) // { raw, count, changed }
export function scanCells(cells, query, opts)             // [{ key, r, c, count }] 行优先
export function stepIndex(hits, { cursorIndex, anchor }, dir)      // 命中下标或 -1
// opts = { caseSensitive = false, wholeCell = false }；query / replacement 默认 ''
```

- 所有函数先做 `query === ''` 与 `isSearchable` 守卫：不满足时计数为 0、替换原样返回、扫描返回 `[]`。因此把替换词设为 `=SUM(...)` 不会让 `replaceOccurrences` 直接改写公式格。
- 比较时 `raw`、`query` **不 trim、不归一化**；忽略大小写用 `toLowerCase()` 后的文本判定，但输出永远从**未折叠的原文切片**取未匹配部分。为防 `İ` 等折叠后长度变化的字符导致切错原文，折叠时同时记录折叠串下标到原文下标的映射，替换按映射切片。
- `scanCells`：遍历 `Object.keys(cells)`，只取可查找格，`parseKey` 后按 `(r, c)` 数值升序排序（不能用地址字符串排序，`AZ` 与 `B` 会错）。`count` 用 `countOccurrences`。
- `replaceOccurrences`：非整格时从左到右扫描，找到一处后从 `匹配起点 + 折叠后查询词长度` 继续，保证不重叠；用“原文切片数组 + `replacement` 原样拼接”生成结果，**不使用** `String.prototype.replace` 的字符串替换（避免 `$&`、`$1` 被解释）。整格匹配命中时结果为 `replacement`，`count = 1`。`changed = next !== raw`；`count` 是匹配处数，即使某处替换后字符相同也计入（单格替换的 `M` 用 `count`）。
- `stepIndex`：`hits` 为空返回 -1。`cursorIndex` 有效时取 `(cursorIndex + dir + N) % N`。否则以 `anchor` 为参考：`dir = 1` 取第一项 `(r, c)` 严格大于 anchor 的命中，没有则 0；`dir = -1` 取最后一个严格小于 anchor 的命中，没有则 `N - 1`。只有一个命中且恰在 anchor 时，两个方向都回到 0。

| 输入 | 结果 |
| --- | --- |
| `countOccurrences('aaa','aa')` / `countOccurrences('AAAA','aa')` | `1` / `2` |
| `countOccurrences('aaa','aa',{wholeCell:true})` | `0` |
| `replaceOccurrences('Apple apple','apple','梨')` | `{ raw:'梨 梨', count:2, changed:true }`（原文其他部分大小写不动） |
| 同上 `caseSensitive:true` | `{ raw:'Apple 梨', count:1, changed:true }` |
| `replaceOccurrences('Apple','apple','梨',{wholeCell:true})` | `{ raw:'梨', count:1, changed:true }` |
| `replaceOccurrences(' 预算','预算','',{})` | `{ raw:' ', count:1, changed:true }`（保留前导空格） |
| `replaceOccurrences('a','a','aa',{})` | `{ raw:'aa', count:1, changed:true }`（只处理一次，不递归） |
| `replaceOccurrences('x','x','$&\\1*',{})` | `{ raw:'$&\\1*', count:1, changed:true }` |
| `replaceOccurrences('a','a','a')` | `{ raw:'a', count:1, changed:false }` |

写入规则不变：替换结果仍是 `raw` 字符串，由 `putCell(state.cells, r, c, raw, style)` 写回——`raw === ''` 时有非空 `style` 保留 `{ raw:'', style }`，否则删除该键；非空时保留 `style` 的深拷贝。样式不参与匹配，也不因替换丢失。

## 4. 状态设计与派生

查找状态放 `workbook.js` 的独立导出 `find`（`reactive`），与 `state`、`ui` 平级：工具栏、查找栏、App 快捷键、store 测试共享同一份；`FindBar` 的局部 `ref` 只用于 DOM 元素。**不放进 `ui`**，避免 `ui` 被当作“当前界面快照”理解；也不新建 store 文件，省去与 `initWorkbook` 的循环依赖。

```js
export const find = reactive({
  open: false, mode: 'find',            // 'find' | 'replace'
  query: '', replacement: '',
  caseSensitive: false, wholeCell: false,
  composing: false,                     // IME 组词中
  unlocated: true,                      // true = 不使用活动单元格作为游标
  feedback: null,                       // { kind:'replaced'|'unchanged', cells, occurrences, stamp }
  focusRequest: null,                   // { target:'query'|'replace', nonce }，仅用于触发聚焦
});
```

**派生（全部 `computed`，不缓存 `hitCells`，不手工订阅编辑/撤销/导入）**

- `findHits = computed(() => scanCells(state.cells, find.query, { caseSensitive, wholeCell }))`。`state.cells` 是当前表 getter，读取它会依赖 `state.sheets` 与 `state.activeSheetId`；`restore` 整体替换 `state.sheets`、切换表、写入、删除行列、导入后都会自动重算。
- `findIndex = computed(() => find.unlocated ? -1 : findHits.value.findIndex(h => h.key === activeKey.value))`。`findIndex >= 0` 即“有游标”，`k = findIndex + 1`。游标就是“未标记为未定位时，活动单元格恰好是命中格”，不另存坐标或索引。
- `findStatus = computed`，严格按 R4 优先级：`feedback` → 查询词为空则 `''` → `N === 0` 则 `'未找到匹配项'` → `findIndex >= 0` 则 `第 k / N 个` → `共 N 个单元格`。反馈文案：`replaced` 为 `已替换 ${cells} 个单元格（${occurrences} 处）`，`unchanged` 为 `内容未变化`。状态区文本由它直接渲染，store 测试可直接断言。
- `canFind = computed(() => find.query !== '' && findHits.value.length > 0)`；`canReplace = computed(() => find.mode === 'replace' && canFind.value)`。上/下一个用 `canFind`，替换/全部替换用 `canReplace`；即使状态区正显示动作反馈，按钮仍按真实 `N` 禁用。

**状态迁移（实现时集中在一处，顺序很重要）**

| 触发 | 处理 |
| --- | --- |
| `openFind(mode?, target='query')` | 若有 `ui.editing` 先 `commitEditing(0)`；关闭状态打开时清 `feedback`、`composing`；传了 `mode` 才改模式；`open=true`，`focusRequest` 换新 `nonce`。已打开时重复调用只改模式/焦点请求，**不清反馈**。不调用 `selectCell`。 |
| `closeFind()` | `open=false`、`feedback=null`、`composing=false`；保留 `mode/query/replacement/两个选项/unlocated`；`nextTick(focusGrid)`。 |
| `toggleFind()` | 关闭时 `openFind()`（沿用当前模式，焦点到查找框）；打开时 `closeFind()`。 |
| `setFindQuery(text)` / `setFindOption(key, value)` | 值确实变化才写入；清 `feedback`，`unlocated=true`。查询词只在非组词时写入，见第 7 节。 |
| `setFindMode(mode)` | 只改 `mode`；查询词、替换词、选项、选区、`unlocated`、`feedback` 都不动（R2 的收起/展开语义）。 |
| `activeKey` 变化（同步 `watch`，`flush:'sync'`） | 用户移动选区：`unlocated=false`、`feedback=null`。命中格由此自动成为游标（R5/R9）；非命中格则 `findIndex = -1`。 |
| 当前表数据或 `activeSheetId` 变化 | 监听 `[state.activeSheetId, contentStamp]`（`contentStamp` 按 `Object.keys` 的插入顺序拼接当前表 `cells` 的键和 `raw`；只做前后比较，不必排序）。表变了：清 `feedback`、`unlocated=true`。表没变且 `feedback.stamp === 当前 stamp`：这是本次替换自己的写入，忽略。其余情况视为外部内容变化：清 `feedback`、`unlocated=false`（活动格是命中则成为游标，否则未定位，符合 R9）。只改样式不改变 stamp，不必清反馈。 |
| 替换动作 | 见第 6 节的写入顺序；`feedback.stamp` 必须在该动作数据写入和选区移动都完成后取。 |
| `resetFind()`（由 `resetTransient` 调用） | 恢复成 `find` 初值，含 `open=false`、`unlocated=true`。因此 `initWorkbook()`（启动、刷新、测试重载）一定清空查找状态；切换工作表不调用它。 |

`find`、`findHits`、`findStatus` 均不在 `snapshot()`、`sanitizeSheets`、保存载荷内；`contentStamp` 只用于比较，不存储。纯查找与手工点选不会让 `state` 变化，因此不会触发 `updatedAt`、保存或历史。

## 5. 选区与定位流程

- 打开查找栏、切换模式、输入查询、勾选选项都不改选区；`setFindMode` 也不收起 `Grid` 中的编辑，查找栏获得焦点前由浏览器既有 `blur → commitEditing(0)` 提交草稿。
- `findStep(dir)`（`dir = 1 | -1`）：`if (!canFind.value) return false`；先 `commitEditing(0)` 防御；`const i = stepIndex(findHits.value, { cursorIndex: findIndex.value, anchor: ui.anchor }, dir)`；清 `feedback`；`selectCell(hit.r, hit.c); find.unlocated = false; revealCell(hit.r, hit.c)`（`selectCell` 触发的同步 watcher 也会置 `unlocated=false`）。`revealCell` 来自 `core/bridge.js`，store 不接触 DOM；Grid 未挂载（纯 store 测试）时是空操作。
- 参考点规则：有游标（`findIndex >= 0`）从游标严格前进；没有游标时以 `ui.anchor` 为参考严格前进，首尾循环。手工点选另一格会改变 `activeKey`，游标自动切换；手工点选非命中格后，下一次定位／替换从该格位置起算。
- 连续按 N 次回到同一格；单命中时 `(0 + 1) % 1 = 0` 原地不动。纯定位只改 `ui.anchor/ui.focus` 与滚动，不调用 `transact`。

## 6. 替换流程

`replaceCurrent()` 与 `replaceAllMatches()` 开头都检查 `canReplace`，并 `if (ui.editing) commitEditing(0)`；`transact` 内只调用 `putCell`，不调 `setRaw` 循环。

**单个替换 `replaceCurrent()`**

1. 取目标：`findIndex >= 0` 时目标为 `findHits[findIndex]`；否则 `ti = stepIndex(hits, { cursorIndex:-1, anchor: ui.anchor }, 1)`，目标为 `hits[ti]`，并先 `selectCell(target.r, target.c); revealCell(...)`。这一步保证“未定位时先定位再替换”，且当替换后没有任何命中时选区仍停在刚替换的格（R6）。
2. 读 `state.cells[target.key]`，`const out = replaceOccurrences(cell.raw, find.query, find.replacement, opts)`。`out.changed` 为真时：`transact(() => putCell(state.cells, target.r, target.c, out.raw, cell.style))`，随后用 `out.count` 作为处数；否则完全不调用 `transact`（无历史、无保存、`updatedAt` 不变）。
3. 取**更新后**的 `const nh = findHits.value`（computed 同步重算）；`const ni = stepIndex(nh, { cursorIndex:-1, anchor:{ r:target.r, c:target.c } }, 1)`。`ni >= 0` 时 `selectCell(nh[ni].r, nh[ni].c); revealCell(...); find.unlocated=false`；`ni < 0` 时不移动选区、`find.unlocated=true`。参考点是被替换格的坐标，所以 `a → aa` 或唯一命中时不会把同一格当作“下一个”再次替换：有别的命中就严格向后（必要时绕回），只有它自己时才绕回自己。
4. **最后**设置 `find.feedback = { kind: out.changed ? 'replaced' : 'unchanged', cells: out.changed ? 1 : 0, occurrences: out.changed ? out.count : 0, stamp: contentStamp() }`。放在选区移动之后，是因为 `selectCell` 会同步触发 `activeKey` watcher 清反馈。

**全部替换 `replaceAllMatches()`**

1. `const targets = findHits.value.slice()` 固定操作开始时的命中集合；逐格读取当前 `raw/style`，用同一 `replaceOccurrences` 生成 `edits`（只收 `changed` 的格，保留各自 `style` 与 `count`）。只读快照、不回写扫描，`a → aa` 不会重复处理新命中。
2. `edits.length > 0` 时只调用一次 `transact(() => edits.forEach(e => putCell(state.cells, e.r, e.c, e.raw, e.style)))`；`X = edits.length`，`Y = edits.reduce((s,e)=>s+e.count,0)`。`edits` 为空时不调用 `transact`，用 `{ kind:'unchanged' }` 反馈。
3. 不调用 `selectCell`。设置 `find.unlocated = true`、`find.composing = false`，再用最新 `contentStamp()` 写 `feedback`；顺序为“数据写入 → 清游标 → 写反馈”，数据 watcher 的 `stamp` 比较会把它识别为自身写入，不覆盖反馈。
4. 之后按“下一个”从当前 `ui.anchor` 重新定位；动作反馈保持到 R4 列出的清除条件触发。

反馈的 `stamp` 与 `findIndex` 共同保证：替换后即使状态区显示“未找到匹配项”的时机被反馈延后，按钮仍根据真实 `N` 禁用；外部撤销/编辑后反馈立即让位给最新计数。

## 7. `FindBar.vue` 组件、焦点与键盘

仅 `find.open` 时用 `v-if` 挂载；`FindBar` 不 import 任何 DOM 查询，只通过 `focusRequest` 获取焦点意图：

```html
<section v-if="find.open" class="find-bar" :class="{ 'is-replace': find.mode === 'replace' }"
         role="search" aria-label="查找与替换" @keydown="onBarKeydown">
  <div class="find-row find-row-main">
    <input id="find-query" ref="queryEl" class="find-input find-query" type="text"
           aria-label="查找内容" placeholder="查找内容" :value="find.query"
           autocomplete="off" spellcheck="false" @input="onQueryInput"
           @compositionstart="onCompositionStart" @compositionend="onCompositionEnd" @keydown="onQueryKey" />
    <div class="find-actions">
      <button type="button" class="find-btn find-prev" aria-label="上一个" title="上一个（Shift+Enter）" :disabled="!canFind" @click="findStep(-1)">…</button>
      <button type="button" class="find-btn find-next" aria-label="下一个" title="下一个（Enter）" :disabled="!canFind" @click="findStep(1)">…</button>
    </div>
    <button type="button" class="find-btn find-mode-toggle" :aria-expanded="find.mode === 'replace'"
            :aria-label="find.mode === 'replace' ? '收起替换' : '替换'" @click="toggleReplaceMode">…</button>
    <p class="find-status" role="status" aria-live="polite" aria-atomic="true">{{ findStatus }}</p>
    <div class="find-options" role="group" aria-label="查找选项">
      <label class="find-check"><input type="checkbox" class="find-case" :checked="find.caseSensitive" @change="setFindOption('caseSensitive', $event.target.checked)" /><span>区分大小写</span></label>
      <label class="find-check"><input type="checkbox" class="find-whole" :checked="find.wholeCell" @change="setFindOption('wholeCell', $event.target.checked)" /><span>匹配整个单元格内容</span></label>
    </div>
    <button type="button" class="find-btn find-close" aria-label="关闭查找栏" title="关闭查找栏（Esc）" @click="closeFind()"><Icon name="close" :size="16" /></button>
  </div>
  <div v-if="find.mode === 'replace'" class="find-row find-row-replace">
    <input id="find-replace" ref="replaceEl" class="find-input find-replace-input" type="text"
           aria-label="替换为" placeholder="替换为" :value="find.replacement" autocomplete="off" spellcheck="false"
           @input="setFindReplacement($event.target.value)" @keydown="onReplaceKey" />
    <div class="find-actions">
      <button type="button" class="find-btn find-replace-one" :disabled="!canReplace" @click="replaceCurrent()">替换</button>
      <button type="button" class="find-btn find-replace-all" :disabled="!canReplace" @click="replaceAllMatches()">全部替换</button>
    </div>
  </div>
  <p class="find-scope">仅当前工作表 · 仅直接录入内容，不含公式</p>
</section>
```

- 视觉顺序与 Tab 顺序一致：查找框 → 上一个 → 下一个 → 模式切换 → 状态区（不可聚焦）→ 两个复选框 → 关闭 →（替换模式下）替换为 → 替换 → 全部替换。按钮图标 `aria-hidden="true"`，文字或 `aria-label` 给名称；所有按钮显式 `type="button"`。状态区始终留在 DOM（空时也保留，靠 `min-height` 不跳动），不用 toast 重复播报。
- 模式切换按钮调用 `setFindMode(find.mode === 'replace' ? 'find' : 'replace')`；不改变焦点。收起替换行时只移除下方的替换行，焦点仍在切换按钮上。工具栏打开时 `toggleFind()` 沿用当前模式；全局 `Ctrl+F`/`Ctrl+H` 才强制切模式。
- **IME**：`:value` 单向绑定，不用 `v-model`。`compositionstart` 置 `find.composing = true`；`@input` 在 `composing || e.isComposing` 时直接返回；`compositionend` 先置 `false`，再把 `e.target.value` 交给 `setFindQuery`。这样确认前 `find.query`、`findHits`、状态区都不变，不会闪“未找到”；确认后只重算一次。两个输入框的 Enter 处理与栏内 Escape 处理都在开头 `if (e.isComposing || e.keyCode === 229 || find.composing) return`。
- `onQueryKey`：Enter 时 `preventDefault()`，`Shift+Enter` 调 `findStep(-1)`，否则 `findStep(1)`；`event.isComposing` 为真不处理。`onReplaceKey`：Enter 调 `replaceCurrent()`（Shift+Enter 不做定位，避免未定义的语义）。
- `onBarKeydown`：仅处理 `Escape`，`preventDefault()`、`stopPropagation()`、`closeFind()`；不阻止栏内其它按键冒泡，`Ctrl+F/H` 统一由 App 的 window 监听处理。输入框内的 `Ctrl+A/C/V/Z/X` 保持原生行为，Grid 的快捷键不会触发（事件目标是 input）。
- `watch(() => find.focusRequest?.nonce, async () => { … }, { immediate: true, flush: 'post' })`：`nextTick` 后按 `target` 聚焦；`replace` 目标仅在 `mode === 'replace'` 时取替换框，否则取查找框；`focus({ preventScroll: true })` 后 `select()`（已有查询词/替换词全选，空值也无害）。`v-if` 首次挂载时 `immediate` 能接住打开前写入的请求。

## 8. 工具栏入口与全局快捷键

- `Toolbar.vue`：在“撤销/重做”之后、“插入或删除行列”之前加一个分隔符和按钮，窄屏随工具栏自然换行：

```html
<button type="button" class="icon-btn find-toggle" :class="{ 'icon-btn-on': find.open }"
        title="查找与替换（Ctrl+F / Ctrl+H）" aria-label="查找与替换" :aria-pressed="find.open"
        @mousedown.prevent @click="onFindClick"><Icon name="search" /></button>
```

  `onFindClick`：`openPanel.value = null`；`find.open ? closeFind() : openFind(null, 'query')`。`@mousedown.prevent` 保持现有工具栏习惯，因此 `openFind` 内部的 `commitEditing(0)` 必须承担“点按钮提交草稿”的职责，不能依赖 blur。打开/关闭都只通过 `find` 状态，不需要第二条查找栏。
- `icons.js` 新增：`search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'`，直接复用现有 `Icon.vue`。
- 互斥：打开查找/替换（按钮或 `Ctrl+F/H`）之前调用 `dismissPanels()` 收起工具栏下拉和文件菜单；打开下拉面板**不**关闭查找栏（R8 允许二者并存，`Toolbar` 的 `watch(activeKey)` 只收面板）。`Toolbar.onDocKey`、`TopBar.onDocKey` 在确实关闭了自己的面板后 `e.stopImmediatePropagation()`：`App` 的 window 监听注册最晚，这样面板打开时第一次 `Esc` 只关面板。
- **全局键盘挂载在 `App.vue` 的 `window` 冒泡阶段**（Grid 先处理方向/编辑键，未消费的才到这里；输入法、可编辑元素在 App 内过滤）。`onUnmounted` 移除。处理顺序：
  1. 计算 `t = e.target`，`inFind = t.closest?.('.find-bar')`，`editingText = t` 是可输入文本的 `INPUT`、`TEXTAREA` 或 `isContentEditable`（checkbox/button 不算）。`if (!inFind && editingText) return`；`if (e.isComposing || e.keyCode === 229) return`。
  2. 归一化 `key = e.key.length === 1 ? e.key.toLowerCase() : e.key`；仅当 `!e.altKey && !e.shiftKey`。`key === 'f' && (e.ctrlKey || e.metaKey)`：`preventDefault()`、`dismissPanels()`、`openFind('find', 'query')`。`key === 'h' && e.ctrlKey && !e.metaKey`：`preventDefault()`、`dismissPanels()`；若查找栏已打开且 `inFind` 且目标是查找框，调用 `openFind('replace', 'replace')`（保留反馈），否则 `openFind('replace', 'query')`。`Cmd+H`、`Ctrl+Shift+F/H` 不拦截。
  3. `Escape` 且 `find.open` 且不在可编辑元素内且不在 `FindBar` 内：`preventDefault()`、`closeFind()`。这正是“焦点在网格/空白处”的情况；查找栏内已由 `onBarKeydown` 处理并停止冒泡；面板已在前一步抢先关闭并停止传播；行内编辑器/公式栏/重命名框属于可编辑元素，不关查找栏。
- 焦点效果：`Ctrl+F` 在查找框时再次全选查询词；在替换框时切回查找模式并全选查询词。`Ctrl+H` 在替换框时全选替换词；在查找框时展开替换行并聚焦/全选替换框（R1 的“已打开”细则）。焦点离开查找栏后，关闭动作统一 `focusGrid()`。

## 9. 样式与响应式

全部新样式集中在 `src/styles/main.css` 的 `.find-bar` 段，颜色只用 `--paper/--paper-2/--ink-2/--ink-3/--line/--line-strong/--accent/--accent-2/--accent-soft/--amber`，字体继承 `--font-ui`；不加动画。关键选择器：`.find-bar`、`.find-row`、`.find-row-main`、`.find-row-replace`、`.find-field`（如需要）、`.find-input`、`.find-actions`、`.find-options`、`.find-check`、`.find-status`、`.find-scope`、`.find-btn`、`.find-close`。按钮激活/禁用复用现有视觉语汇（主按钮用 `--accent` 底白字，次按钮白/纸底描边，`disabled` 降透明度并 `cursor:default`）。

- `.find-bar { flex:none; display:flex; flex-direction:column; gap:6px; min-width:0; max-width:100%; padding:6px 12px; background:var(--paper); border-bottom:1px solid var(--line-strong); }`。它位于 `.formula-bar` 与 `.grid-wrap` 之间，二者都不是绝对定位覆盖它；不设 `position:absolute`、不设固定高度，`.grid-wrap { flex:1; min-height:0 }` 自动让出高度，不遮挡单元格。
- 行布局用 **flex + wrap**，不用 `grid-template-columns: repeat(n, 1fr)`：`.find-row { display:flex; flex-wrap:wrap; align-items:center; gap:6px 8px; min-width:0; }`；查找框 `.find-query { flex:1 1 220px; min-width:0; width:auto; }`；替换框 `.find-replace-input { flex:1 1 240px; min-width:0; width:auto; }`；`.find-actions { display:flex; flex:none; gap:4px; }`；`.find-options { display:flex; flex-wrap:wrap; gap:4px 10px; min-width:0; }`；`.find-status { flex:1 1 150px; min-width:0; margin:0; overflow-wrap:anywhere; color:var(--ink-2); }`；`.find-btn { height:32px; padding:0 10px; white-space:nowrap; border-radius:7px; }`；输入框 `height:32px; width:100%; min-width:0; padding:0 9px; border:1px solid var(--line-strong); border-radius:7px; background:var(--paper);`，`min-width:0` 保证长文本只在框内横向滚动、不撑破行。`.find-scope { margin:0; color:var(--ink-3); font-size:12px; overflow-wrap:anywhere; }`。
- 1280px：主行一行排下查找框（约 220px 起可增长）、上/下一个、模式切换、两个选项、状态、关闭；替换行一行排下替换框、替换、全部替换；范围提示一行，整栏约 82px（查找模式约 50px）。768px：查找框与动作在第一行，选项/状态/关闭按需折到第二行，替换行单独一行；无横向溢出。360px（`@media (max-width:640px)`）：`.find-bar { padding:6px 8px; }`，`.find-query, .find-replace-input { flex-basis:100%; }`，`.find-options { flex-basis:100%; }`，`.find-actions { flex:1 1 100%; }`，`.find-actions .find-btn { flex:1 1 0; min-width:64px; }`，`.find-status { flex-basis:100%; }`，`.find-close { margin-left:auto; }`；主行折成“查找框 / 上一下一个 / 模式切换+选项或选项 / 状态 / 关闭”，替换行折成“替换框 / 两个按钮各占一半”。所有控件保持至少 32px 高、文字不截断，范围提示始终显示；页面与 `.app-shell` 不产生横向滚动，网格仍保有可用高度。320px 到 200% 缩放沿用同一换行规则。
- 焦点可见：`.find-input:focus-visible, .find-btn:focus-visible, .find-close:focus-visible, .find-check input:focus-visible { outline:2px solid var(--accent-2); outline-offset:2px; }`；输入框聚焦同时用 `--accent-2` 边框与 `0 0 0 3px var(--accent-soft)`，与 `.formula-input` 一致。`prefers-reduced-motion` 无需额外规则（本栏无动画）。

## 10. 测试设计

| 文件（建议新增） | 环境/挂载 | 关键断言 |
| --- | --- | --- |
| `tests/find.test.js`（node） | 直接 `import * as F from '../src/core/find.js'`；store 部分沿用 `workbook.test.js` 的内存 `localStorage` + `vi.resetModules()` + `loadStore()` | 纯函数：空查询、公式格/空串/仅样式排除、字面量 `* ? ~ . [ (`、默认忽略大小写、区分大小写、整格、不重叠计数、`a→aa` 单次、`$&`/`\1`/`*` 原样、空替换、前后空格、行优先排序、`stepIndex` 首尾循环与单命中。store：`findHits` 对编辑/撤销/导入/切换表自动重算；导航不改历史/`updatedAt`；单替换与全部替换各自一条历史、无变化零条；`style` 保留、空 raw 的删格/留壳；`findStatus` 的八种优先级；表切换保留查询并清游标；`resetTransient` 关闭查找栏。 |
| `tests/find-components.test.js`（`// @vitest-environment happy-dom`） | 静态 import 同一份 Vue/store（不要 `resetModules`）；沿用 `components.test.js` 的 `makeStorage` + `initWorkbook` + `clientWidth/Height` 覆写，`mount(FindBar)`、`mount(Toolbar)`，快捷键/整栏流程用 `mount(App, { attachTo: document.body })`，每个用例后卸载 | 按钮 `disabled`、`aria-pressed/expanded`、五个可读名称；模式切换不改查询/反馈；关闭重开保留查询与选项、清反馈；`focusRequest` 后 `document.activeElement` 与 `selectionStart/End`；`compositionstart` 后输入不重算、`compositionend` 后才更新；查询框 Enter/Shift+Enter、替换框 Enter；`Ctrl+F/H` 在按钮上生效、在标题框/公式栏/行内编辑器中不生效且不 `preventDefault`；`Ctrl+H` 在查找框时切到替换框；`Esc` 在栏内/网格关闭、在编辑器不关闭；工具栏入口开关与 `aria-pressed`。 |

**需要真实浏览器的集成场景**（Chromium/CDP 或后续测试角色；happy-dom 没有布局）：1280/768/360px 下无横向滚动、网格高度与控件完整；命中格在 1800 行或最右列时 `revealCell` 滚动后 `.active-box` 落在该格；`Ctrl+F/H` 确实不出现浏览器查找/历史；真实中文输入法组词中不闪“未找到”；真实屏幕阅读器对 `role=status` 的播报、中文在 `--font-ui` 下的观感与截断；真实触摸点选/滚动与 200% 缩放。最后四项只能人工确认（无头 Chromium 无中文字体、无输入法、无读屏，触屏手势需真机）。

| 需求 | 单元（纯函数） | store（node） | 组件（happy-dom） | 浏览器 / 人工 |
| --- | --- | --- | --- | --- |
| R1 入口与快捷键 | — | `openFind/toggleFind` 状态 | 工具栏按钮、在按钮/网格/输入框上的 Ctrl+F/H、IME、Shift/Alt 过滤 | 浏览器确认默认行为被阻止；Mac 真机确认 Cmd 键 |
| R2 结构与关闭 | — | 打开/关闭/模式切换保留字段 | 查找/替换行显隐、`aria-expanded`、Esc 各焦点、关闭清反馈 | 位置在公式栏与网格之间由浏览器量坐标；视觉人工 |
| R3 范围与匹配 | 全部匹配用例、扫描排除、排序 | 公式/仅样式/空表不命中、`findHits` 响应变化 | IME 组词不重算 | 真实中文输入法人工确认 |
| R4 统计与反馈 | — | `findStatus` 八种优先级、`M/Y/X` 聚合、反馈清除条件 | `role=status` 节点常在、按钮 `disabled` | 读屏播报人工确认 |
| R5 上下一个与循环 | `stepIndex` 全部分支 | 游标推进、单命中原地、无历史、`updatedAt` 不变 | 按钮/Enter/Shift+Enter 触发 | 滚动入视野与 `.active-box` 用浏览器确认 |
| R6 单个替换 | `replaceOccurrences` 各处数/变更判定 | 未定位先定位、替换后取更新命中、空集合留原位、样式/删格、一步撤销 | 按钮与替换框 Enter、焦点留在栏内 | 复杂选区视觉由浏览器复核 |
| R7 全部替换 | 单格规则 | 固定起始集合、`X/Y`、合并一步、无变化零历史、选区不动、清游标 | 按钮与禁用态 | 与 R6 合并做一次真实撤销/重做场景 |
| R8 编辑态配合 | — | 异格式编辑后 `findHits` 重算 | 点查找栏提交草稿、输入框内快捷键不触发网格、`dismissPanels` | 真实鼠标“编辑中直接点全部替换”的提交顺序需浏览器确认 |
| R9 撤销与持久化 | — | 撤销/重做还原、`find` 不进存档、`resetFind`、外部变化清反馈 | 撤销后查询词仍在、重做后计数更新 | 刷新后查找栏不恢复由浏览器端到端确认 |
| R10 工作表切换 | — | 切换保留查询/清游标、只改新表、撤销切表 | 查找栏保持挂载、无命中文案 | 真实标签点击 + 导入后流程由浏览器走一遍 |
| R11 响应式与可访问性 | — | — | 可读名称、`aria-*`、Tab 顺序、Enter/空格原生触发 | 三档视口、溢出、`focus-visible`、触摸、读屏、字体观感只能浏览器 + 人工确认 |

## 11. 风险与实现顺序

**容易出错的点**

1. 忽略大小写时若先 `toLowerCase` 再在折叠串上切片，会把原文大小写改掉或因长度变化切错；必须“折叠只用于判定，输出从原文切片”。`$&`、`$1`、反斜杠也必须靠手工拼接而非 `replace` 模板。
2. 重叠：`aaa` 中 `aa` 只有 1 处，循环步进必须是“匹配起点 + 查询词长度”，不是 `idx + 1`。整格匹配的处数固定为 1。
3. 替换后不推进或拿到旧命中：必须先写入、再读 `findHits.value`，并以“被替换格坐标”而不是旧 `cursorIndex` 求下一个；全部替换必须先 `slice()` 固定目标再写入。
4. 反馈被自己的写入/选区移动清掉：`selectCell` 的同步 watcher 会清反馈，所以 `feedback` 要最后写；数据 watcher 要用 `feedback.stamp` 区分自身写入与撤销/外部编辑。没有 `stamp` 会出现“替换后不显示结果”或“全部替换后立刻被计数覆盖”。
5. 快捷键误触发与抢焦点：在标题框、工作表重命名框、公式栏、行内编辑器、查找栏外的任意文本控件中一律 `return`（不 `preventDefault`）；打开/聚焦查找栏不能让工具栏 `@mousedown.prevent` 跳过草稿提交；`Cmd+H`、`Shift/Alt` 组合键与 IME `isComposing/keyCode 229` 必须放行。
6. 切换工作表或撤销到其他表后仍用旧游标：游标只能是 `unlocated + activeKey + findHits` 的派生结果；用“表变化 watcher 清 `unlocated` 并置 true”覆盖 `setActiveSheet`、删除当前表、导入切表、`restore` 切表所有路径，禁止缓存 `hitCells` 或下标。
7. `Esc` 的事件顺序：查找栏自身 `stopPropagation`；工具栏/文件菜单处理时 `stopImmediatePropagation`；App 只负责剩余的非编辑焦点。否则一次 `Esc` 会同时关面板和查找栏，或关掉正在编辑的单元格。
8. 响应式：`findHits` 在 2000×52 上限下最坏是十万个稀疏格，输入仍是同步派生；不要额外 `watch` 再拷贝一份命中集合，也不要为排序使用地址字符串比较。样式用 flex-wrap 与 `min-width:0`，不要在自适应容器里用 `repeat(n, 1fr)`。

**实现顺序（每一步可独立验收）**

1. `core/find.js` + `tests/find.test.js` 的纯函数部分（先锁死匹配/替换/排序/步进语义）。
2. `workbook.js` 的 `find`、`findHits/findIndex/findStatus`、`openFind/closeFind/toggleFind/setFind*/findStep`、`resetFind` 与 watcher；补 store 测试（先不写替换动作）。
3. `icons.js` + `Toolbar.vue` 入口 + `FindBar.vue` 静态结构与焦点请求 + `App.vue` 挂载；先跑通打开、输入、上/下一个、关闭、模式切换和快捷键，接组件测试。
4. `replaceCurrent/replaceAllMatches`、反馈 `stamp`、外部变化 watcher；补 R6/R7/R9 的 store 与组件测试。
5. `bridge` 面板互斥、TopBar/Toolbar 的 `Esc` 优先级、`main.css` 响应式与焦点样式；最后做三档视口与滚动定位的浏览器集成，人工确认输入法/读屏/触摸/字体。
