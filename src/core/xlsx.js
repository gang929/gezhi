// .xlsx（Office Open XML 工作簿）读写，纯逻辑不依赖 DOM，zip 编解码用 fflate。
//
// 导出（buildXLSX）：把工作簿的全部工作表写成一个标准 .xlsx：
//   - 文本用 inlineStr，数字写成数值，公式写 <f> 并带上当前缓存结果（Excel 打开时还会重算）；
//   - 样式（粗体/斜体/下划线/文字颜色/填充/对齐/数字格式）映射到 styles.xml；
//   - 自定义数字格式 / 日期格式写成动态 numFmt 代码；冻结窗格、列宽、合并单元格、条件格式（dxf + conditionalFormatting）一并写出；
//   - 工作表名原样保留。
// 导入（readXLSX）：读取工作簿里的全部工作表，尽量还原：
//   - 共享字符串 / inlineStr / 布尔 / 错误值（转成 =#DIV/0! 这样的公式字面量保留错误显示）；
//   - 公式：普通公式还原成 =公式文本；共享公式按主公式平移展开成各格活公式；
//     数组公式主格还原成活公式，范围内其余格按缓存值作为普通值导入；
//   - 样式：字体、填充、水平对齐、内置与自定义数字格式（含日期代码）映射回格纸的 fmt；
//   - 冻结窗格、列宽（「字符数 × 7 + 5」换算成像素）、合并单元格与条件格式（cellIs / 文本 / 重复值 / 公式 + dxf 字体颜色填充）。
// 只覆盖格纸用得到的子集（图表、图片、数据条 / 色阶 / 图标集等条件格式扩展导入时忽略）。
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { keyOf, parseKey, clamp, ACCOUNTING_CODE } from './utils.js';
import { translateFormula } from './engine/index.js';
import { sanitizeValidations } from './validation.js';

// 与 stores/workbook.js 的网格尺寸 / 列宽常量保持一致（这里不直接引用 store，避免循环依赖）
const ROWS = 2000;
const COLS = 52;
const MIN_COL_W = 40;
const DEFAULT_COL_W = 96;
const MAX_COL_W = 480;
const ROW_H = 28;
const MIN_ROW_H = 16;
const MAX_ROW_H = 400;

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL_DOC = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_REL_PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
const NS_CT = 'http://schemas.openxmlformats.org/package/2006/content-types';

// ---------- XML 小工具 ----------

const cleanXmlText = (s) =>
  String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');

const escXml = (s) =>
  cleanXmlText(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const codePointChar = (n) => {
  if (!Number.isFinite(n) || n < 0 || n > 0x10ffff) return '';
  try {
    return String.fromCodePoint(n);
  } catch {
    return '';
  }
};

const unescXml = (s) =>
  String(s ?? '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => codePointChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => codePointChar(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

// 有些生成器（WPS、第三方导出等）会给所有 SpreadsheetML 元素加命名空间前缀（<x:workbook>、<x:row>、<x:c>），
// 解析前统一去掉元素名的前缀，后面的正则仍按无前缀元素名匹配；属性名（r:id、xml:space 等）保持不变。
function stripNs(xml) {
  return String(xml || '').replace(/<(\/?)([A-Za-z_][\w.-]*):(?=[A-Za-z_])/g, '<$1');
}

// 解析开始标签（或任意只含属性的片段）里的属性
function attrs(tag) {
  const out = {};
  const re = /([\w:.-]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(tag))) out[m[1]] = unescXml(m[2]);
  return out;
}

// #rrggbb → FFrrggbb；已经是 ARGB 时原样转大写
const toArgb = (hex) => {
  const h = String(hex || '').replace('#', '').toLowerCase();
  return 'FF' + h.padStart(6, '0').slice(-6).toUpperCase();
};

// Excel 的颜色值（ARGB / RGB）→ #rrggbb；自动色、主题色、全透明色返回空串
function argbToHex(rgb) {
  const s = String(rgb || '').replace('#', '').toLowerCase();
  if (!/^[0-9a-f]{6}$|^[0-9a-f]{8}$/.test(s)) return '';
  if (s.length === 8) {
    const alpha = s.slice(0, 2);
    if (alpha === '00') return '';
    return '#' + s.slice(2);
  }
  return '#' + s;
}

// ---------- 导出：样式表 ----------

// 数字格式导出映射：内置 id 3 = #,##0，4 = #,##0.00；百分比和货币用自定义格式（164 起）；
// 其余自定义 / 日期格式代码从 166 起动态分配 id，与 FMT_EXPORT 的固定 id 不冲突
const FMT_EXPORT = {
  number: { id: 4 },
  thousands: { id: 4 },
  integer: { id: 3 },
  percent: { id: 164, code: '0.##%' },
  currency: { id: 165, code: '"¥"#,##0.00' },
  accounting: { code: ACCOUNTING_CODE },
  date: { id: 14 },
  datetime: { id: 22 },
  time: { id: 21 },
  scientific: { id: 11 },
  fraction: { id: 12 },
  text: { id: 49 },
};
const CUSTOM_FMT_START = 166;

function buildXfOf(sheets) {
  const fonts = [{ bold: false, italic: false, underline: false, color: '', strike: false, script: '', font: '', size: 0 }];
  const fontMap = new Map([[fontKey(fonts[0]), 0]]);
  const fills = ['', '']; // 0 = none，1 = gray125（Excel 要求的占位填充）
  const fillMap = new Map();
  const borders = [null];
  const borderMap = new Map([['', 0]]);
  const xfs = [{ numFmtId: 0, fontId: 0, fillId: 0, borderId: 0, align: '', valign: '', wrap: false }];
  const xfMap = new Map([[styleKey(null), 0]]);
  const numFmts = []; // { id, code }
  const numFmtByCode = new Map();
  const numFmtById = new Map();
  const registerFmt = (id, code) => {
    if (!numFmtById.has(id)) {
      numFmtById.set(id, code);
      numFmtByCode.set(code, id);
      numFmts.push({ id, code });
    }
    return id;
  };
  const fmtIdOf = (fmt) => {
    if (!fmt || fmt === 'general') return 0;
    const named = FMT_EXPORT[fmt];
    if (named && !named.code) return named.id;
    if (named && named.code && named.id) return registerFmt(named.id, named.code);
    const code = named ? named.code : String(fmt);
    if (numFmtByCode.has(code)) return numFmtByCode.get(code);
    let id = CUSTOM_FMT_START + numFmtByCode.size;
    while (id === 164 || id === 165 || numFmtById.has(id)) id++;
    numFmtById.set(id, code);
    numFmtByCode.set(code, id);
    numFmts.push({ id, code });
    return id;
  };
  // 条件格式的 dxf（字体加粗 / 文字色 / 填充色）按视觉组合去重
  const dxfs = [];
  const dxfMap = new Map();
  const dxfOf = (rule) => {
    const key = [rule.fill || '', rule.color || '', rule.bold ? 1 : 0].join('|');
    if (dxfMap.has(key)) return dxfMap.get(key);
    const id = dxfs.length;
    dxfs.push({ fill: rule.fill || '', color: rule.color || '', bold: !!rule.bold });
    dxfMap.set(key, id);
    return id;
  };

  const xfOf = (style) => {
    if (!style) return 0;
    const key = styleKey(style);
    if (xfMap.has(key)) return xfMap.get(key);
    const font = {
      bold: !!style.bold,
      italic: !!style.italic,
      underline: !!style.underline,
      color: style.color || '',
      strike: !!style.strike,
      script: style.script === 'super' || style.script === 'sub' ? style.script : '',
      font: style.font || '',
      size: style.size || 0,
    };
    const fk = fontKey(font);
    let fontId = fontMap.get(fk);
    if (fontId === undefined) {
      fontId = fonts.length;
      fonts.push(font);
      fontMap.set(fk, fontId);
    }
    let fillId = 0;
    if (style.fill) {
      const hex = String(style.fill).toLowerCase();
      if (fillMap.has(hex)) fillId = fillMap.get(hex);
      else {
        fillId = fills.length;
        fills.push(hex);
        fillMap.set(hex, fillId);
      }
    }
    const numFmtId = fmtIdOf(style.fmt);
    let borderId = 0;
    const bk = borderKeyOf(style.border);
    if (bk) {
      if (borderMap.has(bk)) borderId = borderMap.get(bk);
      else {
        borderId = borders.length;
        borders.push(style.border);
        borderMap.set(bk, borderId);
      }
    }
    const id = xfs.length;
    const valign = style.valign === 'top' || style.valign === 'middle' || style.valign === 'bottom' ? style.valign : '';
    xfs.push({ numFmtId, fontId, fillId, borderId, align: style.align || '', valign, wrap: !!style.wrap });
    xfMap.set(key, id);
    return id;
  };
  // 遍历完单元格与条件格式后由 stylesXml 读取最终用到的字体 / 填充 / 格式 / dxf 列表
  xfOf.__state = { fonts, fills, borders, xfs, numFmts, dxfs };
  xfOf.dxfOf = dxfOf;
  return xfOf;
}

function fontKey(f) {
  return `${f.bold ? 1 : 0}${f.italic ? 1 : 0}${f.underline ? 1 : 0}${f.strike ? 1 : 0}|${f.script || ''}|${f.font || ''}|${f.size || ''}|${f.color || ''}`;
}

function borderSideKey(v) {
  return v && v.s ? `${v.s}:${v.c || ''}` : '';
}
function borderKeyOf(b) {
  if (!b || typeof b !== 'object') return '';
  const parts = [
    borderSideKey(b.t),
    borderSideKey(b.r),
    borderSideKey(b.b),
    borderSideKey(b.l),
    b.d && b.d.s ? `${b.d.s}:${b.d.c || ''}:${b.d.dir === 'up' ? 'up' : 'down'}` : '',
  ];
  return parts.join('|').replace(/\|+$/, '');
}

function styleKey(style) {
  if (!style) return '';
  return [
    style.fmt || '',
    style.bold ? 1 : 0,
    style.italic ? 1 : 0,
    style.underline ? 1 : 0,
    style.strike ? 1 : 0,
    style.script || '',
    style.font || '',
    style.size || '',
    style.color || '',
    style.fill || '',
    style.align || '',
    style.valign || '',
    style.wrap ? 1 : 0,
    borderKeyOf(style.border),
  ].join('|');
}

// 收集所有用到的样式后生成 styles.xml（xfOf 在遍历单元格时被调用，必须先生成完表格再调用本函数）
function stylesXml(xfOf) {
  const state = xfOf.__state;
  const { fonts, fills, borders, xfs, numFmts, dxfs } = state;
  const numFmtsXml = numFmts.length
    ? `<numFmts count="${numFmts.length}">` +
      numFmts.map(({ id, code }) => `<numFmt numFmtId="${id}" formatCode="${escXml(code)}"/>`).join('') +
      '</numFmts>'
    : '';
  const dxfsXml = dxfs.length
    ? `<dxfs count="${dxfs.length}">` +
      dxfs
        .map((d) => {
          const font = d.bold || d.color ? `<font>${d.bold ? '<b/>' : ''}${d.color ? `<color rgb="${toArgb(d.color)}"/>` : ''}</font>` : '';
          const fill = d.fill
            ? `<fill><patternFill><bgColor rgb="${toArgb(d.fill)}"/></patternFill></fill>`
            : '';
          return `<dxf>${font}${fill}</dxf>`;
        })
        .join('') +
      '</dxfs>'
    : '<dxfs count="0"/>';
  const fontSzOf = (px) => {
    if (!px) return 11; // 未指定字号：沿用 Calibri 11pt
    const pt = Math.round(px * 0.75 * 100) / 100;
    return Math.min(72, Math.max(4.5, pt));
  };
  const fontsXml =
    `<fonts count="${fonts.length}">` +
    fonts
      .map(
        (f) =>
          `<font>${f.bold ? '<b/>' : ''}${f.italic ? '<i/>' : ''}${f.underline ? '<u/>' : ''}${f.strike ? '<strike/>' : ''}` +
          `${f.script === 'super' ? '<vertAlign val="superscript"/>' : f.script === 'sub' ? '<vertAlign val="subscript"/>' : ''}` +
          `<sz val="${fontSzOf(f.size)}"/>` +
          `${f.color ? `<color rgb="${toArgb(f.color)}"/>` : ''}<name val="${escXml(f.font || 'Calibri')}"/><family val="2"/></font>`
      )
      .join('') +
    '</fonts>';
  const fillsXml =
    `<fills count="${fills.length}">` +
    fills
      .map((hex, i) => {
        if (i === 0) return '<fill><patternFill patternType="none"/></fill>';
        if (i === 1) return '<fill><patternFill patternType="gray125"/></fill>';
        return `<fill><patternFill patternType="solid"><fgColor rgb="${toArgb(hex)}"/><bgColor indexed="64"/></patternFill></fill>`;
      })
      .join('') +
    '</fills>';
  const borderSideXml = (tag, v) =>
    v && v.s ? `<${tag} style="${v.s}"><color rgb="${toArgb(v.c || '#1b2a23')}"/></${tag}>` : `<${tag}/>`;
  const bordersXml =
    `<borders count="${borders.length}">` +
    borders
      .map((b) => {
        if (!b) return '<border><left/><right/><top/><bottom/><diagonal/></border>';
        const up = !!(b.d && b.d.dir === 'up');
        const dn = !!(b.d && b.d.dir !== 'up');
        return (
          `<border${up ? ' diagonalUp="1"' : ''}${dn ? ' diagonalDown="1"' : ''}>` +
          borderSideXml('left', b.l) +
          borderSideXml('right', b.r) +
          borderSideXml('top', b.t) +
          borderSideXml('bottom', b.b) +
          (b.d ? borderSideXml('diagonal', b.d) : '<diagonal/>') +
          '</border>'
        );
      })
      .join('') +
    '</borders>';
  const xfsXml =
    `<cellXfs count="${xfs.length}">` +
    xfs
      .map((x) => {
        const a = [`numFmtId="${x.numFmtId}"`, `fontId="${x.fontId}"`, `fillId="${x.fillId}"`, `borderId="${x.borderId || 0}"`, 'xfId="0"'];
        if (x.numFmtId) a.push('applyNumberFormat="1"');
        if (x.fontId) a.push('applyFont="1"');
        if (x.fillId) a.push('applyFill="1"');
        if (x.borderId) a.push('applyBorder="1"');
        const alignAttrs = [];
        if (x.align) alignAttrs.push(`horizontal="${x.align}"`);
        if (x.valign) alignAttrs.push(`vertical="${x.valign === 'middle' ? 'center' : x.valign}"`);
        if (x.wrap) alignAttrs.push('wrapText="1"');
        if (alignAttrs.length) a.push('applyAlignment="1"');
        return alignAttrs.length ? `<xf ${a.join(' ')}><alignment ${alignAttrs.join(' ')}/></xf>` : `<xf ${a.join(' ')}/>`;
      })
      .join('') +
    '</cellXfs>';
  return (
    `${XML_HEAD}<styleSheet xmlns="${NS_MAIN}">${numFmtsXml}${fontsXml}${fillsXml}${bordersXml}` +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `${xfsXml}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `${dxfsXml}<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>`
  );
}

// ---------- 导出：工作表 ----------

// 原样写成数字的原始文本：不带前导零、不是 + 开头（"001"、"+1" 保持文本）
const PLAIN_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

function colsXml(colWidths, hiddenCols) {
  const widths = colWidths || {};
  const hidden = hiddenCols || {};
  const keys = new Set();
  for (const k of Object.keys(widths)) keys.add(Number(k));
  for (const k of Object.keys(hidden)) if (hidden[k]) keys.add(Number(k));
  const entries = [...keys].filter((c) => Number.isInteger(c) && c >= 0 && c < COLS).sort((a, b) => a - b);
  if (!entries.length) return '';
  const items = entries
    .map((c) => {
      const px = Number(widths[c]);
      const widthPx = Number.isFinite(px) && px > 0 ? px : DEFAULT_COL_W;
      const width = Math.max(1, Math.round(((widthPx - 5) / 7) * 100) / 100);
      return `<col min="${c + 1}" max="${c + 1}" width="${width}"${hidden[c] ? ' hidden="1"' : ''} customWidth="1"/>`;
    })
    .join('');
  return `<cols>${items}</cols>`;
}

function cellXml(cell, result, s) {
  const ref = keyOf(cell.r, cell.c);
  const sAttr = s ? ` s="${s}"` : '';
  const raw = cell.raw;
  if (raw[0] === '=') {
    const f = `<f>${escXml(raw.slice(1))}</f>`;
    if (result && result.error) return `<c r="${ref}"${sAttr} t="e">${f}<v>${escXml(result.error)}</v></c>`;
    if (result && typeof result.value === 'string') return `<c r="${ref}"${sAttr} t="str">${f}<v>${escXml(result.value)}</v></c>`;
    if (result && typeof result.value === 'boolean') return `<c r="${ref}"${sAttr} t="b">${f}<v>${result.value ? 1 : 0}</v></c>`;
    if (result && typeof result.value === 'number' && Number.isFinite(result.value)) {
      return `<c r="${ref}"${sAttr}>${f}<v>${result.value}</v></c>`;
    }
    return `<c r="${ref}"${sAttr}>${f}</c>`;
  }
  if (raw === '') return `<c r="${ref}"${sAttr}/>`;
  if (PLAIN_NUMBER.test(raw)) return `<c r="${ref}"${sAttr}><v>${raw}</v></c>`;
  return `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${escXml(raw)}</t></is></c>`;
}

// 冻结窗格：xSplit / ySplit 是冻结列数 / 行数，topLeftCell 指向非冻结区左上角
function sheetViewsXml(sheet) {
  const y = clamp(Math.trunc(Number(sheet.frozenRows) || 0), 0, ROWS - 1);
  const x = clamp(Math.trunc(Number(sheet.frozenCols) || 0), 0, COLS - 1);
  if (!x && !y) return '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const topLeftCell = keyOf(y, x);
  const activePane = y && x ? 'bottomRight' : y ? 'bottomLeft' : 'topRight';
  const a = [];
  if (x) a.push(`xSplit="${x}"`);
  if (y) a.push(`ySplit="${y}"`);
  a.push(`topLeftCell="${topLeftCell}"`, `activePane="${activePane}"`, 'state="frozen"');
  return `<sheetViews><sheetView workbookViewId="0"><pane ${a.join(' ')}/></sheetView></sheetViews>`;
}

function colLetters(c) {
  let n = c + 1;
  let s = '';
  while (n > 0) {
    const k = (n - 1) % 26;
    s = String.fromCharCode(65 + k) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// ---------- 导出：条件格式 ----------

const CF_OP_OUT = {
  gt: 'greaterThan',
  ge: 'greaterThanOrEqual',
  lt: 'lessThan',
  le: 'lessThanOrEqual',
  eq: 'equal',
  ne: 'notEqual',
  between: 'between',
  notBetween: 'notBetween',
};
const CF_TEXT_OUT = {
  contains: 'containsText',
  notContains: 'notContainsText',
  beginsWith: 'beginsWith',
  endsWith: 'endsWith',
};

// 文本规则在 Excel 里必须带公式；以区域左上角为锚点单元格
function cfTextFormula(op, text, ref) {
  const lit = `"${String(text ?? '').replace(/"/g, '""')}"`;
  if (op === 'contains') return `NOT(ISERROR(SEARCH(${lit},${ref})))`;
  if (op === 'notContains') return `ISERROR(SEARCH(${lit},${ref}))`;
  if (op === 'beginsWith') return `LEFT(${ref},LEN(${lit}))=${lit}`;
  return `RIGHT(${ref},LEN(${lit}))=${lit}`;
}

function cfXml(sheet, dxfOf) {
  const rules = Array.isArray(sheet.cf) ? sheet.cf : [];
  if (!rules.length || typeof dxfOf !== 'function') return '';
  const parts = [];
  let priority = 1;
  for (const rule of rules) {
    if (!rule) continue;
    const range = `${colLetters(rule.c1)}${rule.r1 + 1}:${colLetters(rule.c2)}${rule.r2 + 1}`;
    const dxfId = dxfOf(rule);
    const common = `dxfId="${dxfId}" priority="${priority}"${rule.stopIfTrue ? ' stopIfTrue="1"' : ''}`;
    const formulas = [];
    let attrsStr;
    if (rule.type === 'cell') {
      const op = CF_OP_OUT[rule.op];
      if (!op) continue;
      attrsStr = `type="cellIs" operator="${op}" ${common}`;
      const lit = (s) => {
        const t = String(s ?? '');
        return t !== '' && Number.isFinite(Number(t)) ? String(Number(t)) : `"${t.replace(/"/g, '""')}"`;
      };
      formulas.push(lit(rule.v1));
      if (rule.op === 'between' || rule.op === 'notBetween') formulas.push(lit(rule.v2));
    } else if (rule.type === 'text') {
      const op = CF_TEXT_OUT[rule.op];
      if (!op) continue;
      attrsStr = `type="${op}" operator="${op}" text="${escXml(rule.v1)}" ${common}`;
      formulas.push(cfTextFormula(rule.op, rule.v1, `${colLetters(rule.c1)}${rule.r1 + 1}`));
    } else if (rule.type === 'duplicate') {
      attrsStr = `type="duplicateValues" ${common}`;
    } else if (rule.type === 'formula') {
      if (!rule.formula) continue;
      attrsStr = `type="expression" ${common}`;
      formulas.push(String(rule.formula).replace(/^=+/, ''));
    } else continue;
    const f = formulas.map((x) => `<formula>${escXml(x)}</formula>`).join('');
    parts.push(`<conditionalFormatting sqref="${range}"><cfRule ${attrsStr}>${f}</cfRule></conditionalFormatting>`);
    priority++;
  }
  return parts.join('');
}

// ---------- 导出：数据验证 ----------
const DV_TYPE_OUT = {
  whole: 'whole',
  decimal: 'decimal',
  list: 'list',
  textLength: 'textLength',
  date: 'date',
  time: 'time',
  custom: 'custom',
};
const DV_OP_OUT = {
  between: 'between',
  notBetween: 'notBetween',
  eq: 'equal',
  ne: 'notEqual',
  gt: 'greaterThan',
  ge: 'greaterThanOrEqual',
  lt: 'lessThan',
  le: 'lessThanOrEqual',
};
const DV_STYLE_OUT = { stop: 'stop', warning: 'warning', info: 'information' };

function dvFormula(rule) {
  if (rule.type === 'list') {
    const src = String(rule.v1 || '').trim();
    if (/^[$A-Za-z]/.test(src)) return src.replace(/^=/, '');
    return `"${src.replace(/"/g, '""')}"`;
  }
  if (rule.type === 'custom') return String(rule.v1 || '').replace(/^=+/, '');
  return String(rule.v1);
}

function dvXml(sheet) {
  const list = Array.isArray(sheet.validations) ? sheet.validations : [];
  if (!list.length) return '';
  const parts = [];
  for (const rule of list) {
    if (!rule) continue;
    const type = DV_TYPE_OUT[rule.type];
    if (!type) continue;
    const sqref = `${colLetters(rule.c1)}${rule.r1 + 1}:${colLetters(rule.c2)}${rule.r2 + 1}`;
    const a = [`type="${type}"`];
    if (rule.type !== 'list' && rule.type !== 'custom') a.push(`operator="${DV_OP_OUT[rule.op] || 'between'}"`);
    a.push(`allowBlank="${rule.allowBlank === false ? '0' : '1'}"`);
    a.push(`showInputMessage="${rule.showInput === false ? '0' : '1'}"`);
    a.push('showErrorMessage="1"');
    a.push(`errorStyle="${DV_STYLE_OUT[rule.style] || 'stop'}"`);
    if (rule.errorTitle) a.push(`errorTitle="${escXml(rule.errorTitle)}"`);
    if (rule.errorMsg) a.push(`error="${escXml(rule.errorMsg)}"`);
    if (rule.showInput !== false && rule.title) a.push(`promptTitle="${escXml(rule.title)}"`);
    if (rule.showInput !== false && rule.message) a.push(`prompt="${escXml(rule.message)}"`);
    a.push(`sqref="${sqref}"`);
    let formulas = `<formula1>${escXml(dvFormula(rule))}</formula1>`;
    if ((rule.op === 'between' || rule.op === 'notBetween') && rule.type !== 'list' && rule.type !== 'custom') {
      formulas += `<formula2>${escXml(String(rule.v2))}</formula2>`;
    }
    parts.push(`<dataValidation ${a.join(' ')}>${formulas}</dataValidation>`);
  }
  if (!parts.length) return '';
  return `<dataValidations count="${parts.length}">${parts.join('')}</dataValidations>`;
}

function sheetXml(sheet, xfOf) {
  const cells = sheet.cells || {};
  const results = sheet.results || {};
  const rowHeights = sheet.rowHeights || {};
  const hiddenRows = sheet.hiddenRows || {};
  const byRow = new Map();
  for (const key of Object.keys(cells)) {
    const pos = parseKey(key);
    if (!pos || pos.r < 0 || pos.r >= ROWS || pos.c < 0 || pos.c >= COLS) continue;
    const cell = cells[key];
    if (!cell) continue;
    const raw = cell.raw === undefined || cell.raw === null ? '' : String(cell.raw);
    if (raw === '' && !cell.style) continue;
    if (!byRow.has(pos.r)) byRow.set(pos.r, []);
    byRow.get(pos.r).push({ r: pos.r, c: pos.c, raw, style: cell.style });
  }
  // 有自定义行高 / 隐藏行但没有单元格的行也要写出
  const rowSet = new Set(byRow.keys());
  for (const k of Object.keys(rowHeights)) {
    const r = Number(k);
    if (Number.isInteger(r) && r >= 0 && r < ROWS) rowSet.add(r);
  }
  for (const k of Object.keys(hiddenRows)) {
    if (!hiddenRows[k]) continue;
    const r = Number(k);
    if (Number.isInteger(r) && r >= 0 && r < ROWS) rowSet.add(r);
  }
  const rows = [...rowSet]
    .sort((a, b) => a - b)
    .map((r) => {
      const items = (byRow.get(r) || [])
        .sort((a, b) => a.c - b.c)
        .map((cell) => {
          // 原文含手动换行符时按自动换行导出，保证 Excel 里也能多行显示
          const st = cell.raw.includes('\n') && !(cell.style && cell.style.wrap) ? { ...(cell.style || {}), wrap: true } : cell.style;
          return cellXml(cell, results[keyOf(cell.r, cell.c)], xfOf(st));
        })
        .join('');
      const attrs = [`r="${r + 1}"`];
      const ht = Number(rowHeights[r]);
      if (Number.isFinite(ht) && ht > 0) {
        attrs.push(`ht="${Math.round(ht * 0.75 * 100) / 100}"`, 'customHeight="1"');
      }
      if (hiddenRows[r]) attrs.push('hidden="1"');
      return items ? `<row ${attrs.join(' ')}>${items}</row>` : `<row ${attrs.join(' ')}/>`;
    })
    .join('');
  const merges = (Array.isArray(sheet.merges) ? sheet.merges : []).filter(
    (m) => m && Number.isFinite(m.r1) && Number.isFinite(m.c1) && Number.isFinite(m.r2) && Number.isFinite(m.c2) && (m.r1 !== m.r2 || m.c1 !== m.c2)
  );
  const mergeXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${colLetters(m.c1)}${m.r1 + 1}:${colLetters(m.c2)}${m.r2 + 1}"/>`).join('')}</mergeCells>`
    : '';
  const cf = cfXml(sheet, xfOf.dxfOf);
  const dv = dvXml(sheet);
  // 工作表标签颜色：<sheetPr><tabColor rgb="FFrrggbb"/></sheetPr> 必须排在 sheetViews 之前
  const tabColor = typeof sheet.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(sheet.color) ? `FF${sheet.color.slice(1).toUpperCase()}` : '';
  const sheetPr = tabColor ? `<sheetPr><tabColor rgb="${tabColor}"/></sheetPr>` : '';
  return `${XML_HEAD}<worksheet xmlns="${NS_MAIN}">${sheetPr}${sheetViewsXml(sheet)}${colsXml(sheet.colWidths, sheet.hiddenCols)}<sheetData>${rows}</sheetData>${mergeXml}${cf}${dv}</worksheet>`;
}

// sheets: [{ name, cells, colWidths, results }]，results 是该表的求值结果（公式缓存值用）
export function buildXLSX(sheets, names) {
  if (!Array.isArray(sheets) || !sheets.length) throw new Error('没有可导出的工作表');
  const xfOf = buildXfOf(sheets);
  const sheetFiles = sheets.map((sheet, i) => ({ path: `xl/worksheets/sheet${i + 1}.xml`, sheet, i }));
  // 先让所有工作表的单元格登记样式，再生成 styles.xml
  const contents = new Map(sheetFiles.map(({ path, sheet }) => [path, sheetXml(sheet, xfOf)]));
  const styles = stylesXml(xfOf);

  const ctOverrides =
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    sheetFiles
      .map(
        ({ i }) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      )
      .join('');
  const contentTypes =
    `${XML_HEAD}<Types xmlns="${NS_CT}">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    `<Default Extension="xml" ContentType="application/xml"/>${ctOverrides}</Types>`;
  const rootRels =
    `${XML_HEAD}<Relationships xmlns="${NS_REL_PKG}">` +
    `<Relationship Id="rId1" Type="${NS_REL_DOC}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const definedTags = Array.isArray(names) && names.length
    ? `<definedNames>${names
        .filter((n) => n && n.name && n.refersTo)
        .map((n) => `<definedName name="${escXml(String(n.name))}">${escXml(String(n.refersTo))}</definedName>`)
        .join('')}</definedNames>`
    : '';
  const sheetsTags = sheets
    .map((s, i) => `<sheet name="${escXml(String(s.name || `工作表${i + 1}`).slice(0, 31))}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`)
    .join('');
  const workbookXml =
    `${XML_HEAD}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL_DOC}">` +
    `${definedTags}<sheets>${sheetsTags}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;
  const wbRels =
    `${XML_HEAD}<Relationships xmlns="${NS_REL_PKG}">` +
    sheetFiles
      .map(
        ({ i }) =>
          `<Relationship Id="rId${i + 1}" Type="${NS_REL_DOC}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
      )
      .join('') +
    `<Relationship Id="rId${sheets.length + 1}" Type="${NS_REL_DOC}/styles" Target="styles.xml"/></Relationships>`;

  const files = {
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rootRels),
    'xl/workbook.xml': strToU8(workbookXml),
    'xl/_rels/workbook.xml.rels': strToU8(wbRels),
    'xl/styles.xml': strToU8(styles),
  };
  for (const [path, xml] of contents) files[path] = strToU8(xml);
  return zipSync(files, { level: 6 });
}

// ---------- 导入：解析 ----------

function parseSharedStrings(xml) {
  const out = [];
  if (!xml) return out;
  for (const m of xml.matchAll(/<si\b[^>]*\/>|<si\b[^>]*>([\s\S]*?)<\/si>/g)) out.push(richText(m[1] || ''));
  return out;
}

// <si> / <is> 里的文本：拼接所有 <t> 片段，忽略拼音标注 <rPh>
function richText(inner) {
  const clean = inner.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let s = '';
  for (const t of clean.matchAll(/<t\b[^>]*\/>|<t\b[^>]*>([\s\S]*?)<\/t>/g)) s += t[1] ? unescXml(t[1]) : '';
  return s;
}

// 数字格式代码 → 格纸的 fmt：百分比 / 货币沿用命名格式；日期时间与其他自定义数值格式保留代码原文
function fmtFromCode(code) {
  const raw = String(code ?? '').trim();
  if (!raw || /^general$/i.test(raw)) return null;
  if (raw === '@') return 'text';
  const c = raw.split(';')[0]; // 先看正数段
  if (/_\s*"|"\*\s|\*\s/.test(c)) return 'accounting';
  if (/[%％]/.test(c)) return 'percent';
  if (/[¥￥$€£]/.test(c)) return 'currency';
  // 去掉引号字面量、转义字符、[颜色]/[条件] 之类的方括号段（[h]/[m]/[s] 经过时间保留字母）
  const plain = c
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[([hms]+)\]/gi, '$1')
    .replace(/\[[^\]]*\]/g, '');
  if (!/[0#?]/.test(plain) && !/[ymdhs]/i.test(plain)) return null;
  return raw;
}

// 内置数字格式 id → 格纸 fmt（没有自定义代码时使用）
const BUILTIN_DATE_FMTS = {
  14: 'yyyy/m/d',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'yyyy/m/d h:mm',
  45: 'mm:ss',
  46: '[h]:mm:ss',
  47: 'mm:ss.0',
};

function fmtFromNumFmt(id, code) {
  if (code !== undefined && code !== '') return fmtFromCode(code);
  if (BUILTIN_DATE_FMTS[id]) return BUILTIN_DATE_FMTS[id];
  switch (id) {
    case 1:
    case 3:
      return 'integer';
    case 2:
    case 4:
      return 'number';
    case 9:
    case 10:
      return 'percent';
    case 11:
      return 'scientific';
    case 12:
      return 'fraction';
    case 49:
      return 'text';
    default:
      return null;
  }
}

// 颜色属性 → #rrggbb：优先 rgb；没有 rgb 时按主题色（0–9，带 tint 忽略）回退
const THEME_COLORS = ['#ffffff', '#000000', '#e7e6e6', '#44546a', '#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47'];
function colorFromAttrs(a) {
  const rgb = argbToHex(a.rgb);
  if (rgb) return rgb;
  if (a.theme !== undefined) {
    const t = Number(a.theme);
    if (Number.isInteger(t) && t >= 0 && t < THEME_COLORS.length) return THEME_COLORS[t];
  }
  return '';
}

function parseStyles(xml) {
  const styles = { xfs: [], fonts: [], fills: [], borders: [], numFmts: {}, dxfs: [] };
  if (!xml) return styles;
  for (const m of xml.matchAll(/<numFmt\b[^>]*\/?>/g)) {
    const a = attrs(m[0]);
    if (a.numFmtId !== undefined) styles.numFmts[Number(a.numFmtId)] = a.formatCode || '';
  }
  const fontsBlock = /<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(xml);
  if (fontsBlock) {
    for (const m of fontsBlock[1].matchAll(/<font\b[^>]*\/>|<font\b[^>]*>([\s\S]*?)<\/font>/g)) {
      const inner = m[1] || '';
      const on = (tag) => new RegExp(`<${tag}\\b(?![^>]*val="(?:0|false|none)")[^>]*/?>`).test(inner);
      let color = '';
      const c = /<color\b[^>]*\/?>/.exec(inner);
      if (c) color = colorFromAttrs(attrs(c[0]));
      const strike = on('strike');
      const va = /<vertAlign\b[^>]*\/?>/.exec(inner);
      const vam = va ? attrs(va[0]).val : '';
      const script = vam === 'superscript' ? 'super' : vam === 'subscript' ? 'sub' : '';
      // 字号：xlsx 用 pt；忽略默认 11pt（对应旧默认样式），其余换算成 CSS px 并收拢到 6–96
      let size = 0;
      const sz = /<sz\b[^>]*\/?>/.exec(inner);
      if (sz) {
        const pt = Number(attrs(sz[0]).val);
        if (Number.isFinite(pt) && pt > 0 && pt !== 11) {
          size = Math.min(96, Math.max(6, Math.round((pt * 4) / 3)));
        }
      }
      let font = '';
      const nm = /<name\b[^>]*\/?>/.exec(inner);
      if (nm) {
        const v = attrs(nm[0]).val || '';
        if (v && v !== 'Calibri' && v.length <= 40 && !/[<>]/.test(v)) font = v;
      }
      styles.fonts.push({ bold: on('b'), italic: on('i'), underline: on('u'), color, strike, script, font, size });
    }
  }
  const fillsBlock = /<fills\b[^>]*>([\s\S]*?)<\/fills>/.exec(xml);
  if (fillsBlock) {
    for (const m of fillsBlock[1].matchAll(/<fill\b[^>]*\/>|<fill\b[^>]*>([\s\S]*?)<\/fill>/g)) {
      const inner = m[1] || '';
      let color = '';
      if (/patternType="solid"/.test(inner)) {
        const fg = /<fgColor\b[^>]*\/?>/.exec(inner);
        if (fg) color = colorFromAttrs(attrs(fg[0]));
      }
      styles.fills.push(color);
    }
  }
  // 边框：<borders><border diagonalUp/Down><left style=…><color rgb=…/></left>…</border></borders>
  const bordersBlock = /<borders\b[^>]*>([\s\S]*?)<\/borders>/.exec(xml);
  if (bordersBlock) {
    for (const m of bordersBlock[1].matchAll(/<border\b([^>]*)\/>|<border\b([^>]*)>([\s\S]*?)<\/border>/g)) {
      const ba = attrs('<x ' + (m[1] || m[2] || '') + '/>');
      const inner = m[3] || '';
      const parseSide = (tag) => {
        const sm = new RegExp(`<${tag}\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/${tag}>)`).exec(inner);
        if (!sm) return null;
        const a = attrs('<x ' + (sm[1] || '') + '/>');
        if (!a.style || a.style === 'none') return null;
        const c = /<color\b[^>]*\/?>/.exec(sm[2] || '');
        const color = c ? colorFromAttrs(attrs(c[0])) : '';
        return { s: a.style, c: color || '#1b2a23' };
      };
      const b = {};
      const left = parseSide('left');
      if (left) b.l = left;
      const right = parseSide('right');
      if (right) b.r = right;
      const top = parseSide('top');
      if (top) b.t = top;
      const bottom = parseSide('bottom');
      if (bottom) b.b = bottom;
      const diag = parseSide('diagonal');
      if (diag) {
        const up = ba.diagonalUp === '1' || ba.diagonalUp === 'true';
        diag.dir = up ? 'up' : 'down';
        b.d = diag;
      }
      styles.borders.push(Object.keys(b).length ? b : null);
    }
  }
  const xfsBlock = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml);
  if (xfsBlock) {
    for (const m of xfsBlock[1].matchAll(/<xf\b[^>]*\/>|<xf\b[^>]*>([\s\S]*?)<\/xf>/g)) {
      const a = attrs(m[0]);
      const font = styles.fonts[Number(a.fontId) || 0] || {};
      const style = {};
      if (font.bold) style.bold = true;
      if (font.italic) style.italic = true;
      if (font.underline) style.underline = true;
      if (font.strike) style.strike = true;
      if (font.script) style.script = font.script;
      if (font.font) style.font = font.font;
      if (font.size) style.size = font.size;
      if (font.color) style.color = font.color;
      const fill = styles.fills[Number(a.fillId) || 0];
      if (fill) style.fill = fill;
      const border = styles.borders[Number(a.borderId) || 0];
      if (border) style.border = { ...border };
      if (a.horizontal === 'left' || a.horizontal === 'center' || a.horizontal === 'right') style.align = a.horizontal;
      if (a.vertical === 'top' || a.vertical === 'bottom') style.valign = a.vertical;
      else if (a.vertical === 'center') style.valign = 'middle';
      if (a.wrapText === '1' || a.wrapText === 'true') style.wrap = true;
      const numFmtId = Number(a.numFmtId) || 0;
      const fmt = fmtFromNumFmt(numFmtId, styles.numFmts[numFmtId]);
      if (fmt) style.fmt = fmt;
      styles.xfs.push(Object.keys(style).length ? style : null);
    }
  }
  // 条件格式的差异样式：<dxfs><dxf><font>…</font><fill><patternFill>…</patternFill></fill></dxf></dxfs>
  const dxfsBlock = /<dxfs\b[^>]*>([\s\S]*?)<\/dxfs>/.exec(xml);
  if (dxfsBlock) {
    for (const m of dxfsBlock[1].matchAll(/<dxf\b[^>]*\/>|<dxf\b[^>]*>([\s\S]*?)<\/dxf>/g)) {
      const inner = m[1] || '';
      let bold = false;
      let color = '';
      const fontBlock = /<font\b[^>]*>([\s\S]*?)<\/font>/.exec(inner);
      if (fontBlock) {
        const f = fontBlock[1];
        bold = /<b\b(?![^>]*val="(?:0|false)")[^>]*\/?>/.test(f);
        const c = /<color\b[^>]*\/?>/.exec(f);
        if (c) color = colorFromAttrs(attrs(c[0]));
      }
      let fill = '';
      const fillBlock = /<fill\b[^>]*>([\s\S]*?)<\/fill>/.exec(inner);
      if (fillBlock) {
        const f = fillBlock[1];
        const bg = /<bgColor\b[^>]*\/?>/.exec(f);
        const fg = /<fgColor\b[^>]*\/?>/.exec(f);
        // 实心填充取 fgColor；非实心（如 dxf 常用的 bgColor）取 bgColor
        if (/patternType="solid"/.test(f) && fg) fill = colorFromAttrs(attrs(fg[0]));
        if (!fill && bg) fill = colorFromAttrs(attrs(bg[0]));
        if (!fill && fg) fill = colorFromAttrs(attrs(fg[0]));
      }
      styles.dxfs.push({ bold, color, fill });
    }
  }
  return styles;
}

// 单元格里的缓存值（没有独立公式文本时使用）
function cachedValue(innerXml, t, shared) {
  if (t === 'inlineStr') {
    const is = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(innerXml);
    return is ? richText(is[1]) : '';
  }
  const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(innerXml);
  const text = v ? unescXml(v[1]) : '';
  if (t === 's') return shared[Number(text)] ?? '';
  if (t === 'str') return text;
  if (t === 'b') return text === '1' || String(text).toLowerCase() === 'true' ? 'TRUE' : 'FALSE';
  if (t === 'e') return text ? '=' + text : ''; // 错误值用公式字面量保留错误显示
  return text;
}

// 区域引用 "A1:B2" / "A1:B2 C3" → 矩形列表
function parseSqref(sqref) {
  const out = [];
  for (const part of String(sqref || '').trim().split(/\s+/)) {
    if (!part) continue;
    const bits = part.toUpperCase().split(':');
    const a = parseKey(bits[0]);
    const b = bits[1] ? parseKey(bits[1]) : a;
    if (!a || !b) continue;
    const r1 = Math.min(a.r, b.r);
    const r2 = Math.max(a.r, b.r);
    const c1 = Math.min(a.c, b.c);
    const c2 = Math.max(a.c, b.c);
    if (r1 < 0 || c1 < 0 || r2 >= ROWS || c2 >= COLS) continue;
    out.push({ r1, c1, r2, c2 });
  }
  return out;
}

// 条件格式 cfRule XML → 格纸规则（不含范围与 id；格式在 dxf 里）
const CF_OP_IN = {
  greaterThan: 'gt',
  greaterThanOrEqual: 'ge',
  lessThan: 'lt',
  lessThanOrEqual: 'le',
  equal: 'eq',
  notEqual: 'ne',
  between: 'between',
  notBetween: 'notBetween',
};
const CF_TEXT_IN = {
  containsText: 'contains',
  notContainsText: 'notContains',
  beginsWith: 'beginsWith',
  endsWith: 'endsWith',
};

function unquoteCfFormula(s) {
  const t = String(s ?? '').trim();
  if (t.length >= 2 && t[0] === '"' && t[t.length - 1] === '"') return t.slice(1, -1).replace(/""/g, '"');
  return t;
}

function cfRuleFromXml(a, formulas, styles) {
  const type = a.type || '';
  let rule = null;
  if (type === 'cellIs') {
    const op = CF_OP_IN[a.operator];
    if (!op) return null;
    const v1 = formulas[0] !== undefined ? unquoteCfFormula(formulas[0]) : '';
    const v2 = op === 'between' || op === 'notBetween' ? (formulas[1] !== undefined ? unquoteCfFormula(formulas[1]) : '') : '';
    rule = { type: 'cell', op, v1, v2 };
  } else if (CF_TEXT_IN[type]) {
    let text = a.text !== undefined ? a.text : '';
    if (text === '' && formulas[0]) {
      // 没有 text 属性时从常见公式反推文本：SEARCH("x",…) / LEN("x")
      const m = /SEARCH\("((?:[^"]|"")*)"/.exec(formulas[0]) || /LEN\("((?:[^"]|"")*)"\)/.exec(formulas[0]);
      if (m) text = m[1].replace(/""/g, '"');
    }
    rule = { type: 'text', op: CF_TEXT_IN[type], v1: text, v2: '' };
  } else if (type === 'duplicateValues') {
    rule = { type: 'duplicate', op: '', v1: '', v2: '' };
  } else if (type === 'expression') {
    if (!formulas[0]) return null;
    rule = { type: 'formula', op: '', v1: '', v2: '', formula: String(formulas[0]).replace(/^=+/, '') };
  } else {
    return null; // colorScale / dataBar / iconSet / top10 / aboveAverage 等暂不导入
  }
  const dxf = styles.dxfs[Number(a.dxfId)] || null;
  const fill = dxf && dxf.fill ? dxf.fill : '';
  const color = dxf && dxf.color ? dxf.color : '';
  const bold = !!(dxf && dxf.bold);
  if (!fill && !color && !bold) return null;
  return {
    ...rule,
    fill,
    color,
    bold,
    stopIfTrue: a.stopIfTrue === '1' || a.stopIfTrue === 'true',
  };
}

// 数据验证 XML → 格纸规则（不含 id；范围由调用方按 sqref 展开）
const DV_TYPE_IN = {
  whole: 'whole',
  decimal: 'decimal',
  list: 'list',
  textLength: 'textLength',
  date: 'date',
  time: 'time',
  custom: 'custom',
};
const DV_OP_IN = {
  between: 'between',
  notBetween: 'notBetween',
  equal: 'eq',
  notEqual: 'ne',
  greaterThan: 'gt',
  greaterThanOrEqual: 'ge',
  lessThan: 'lt',
  lessThanOrEqual: 'le',
};
const DV_STYLE_IN = { stop: 'stop', warning: 'warning', information: 'info' };

function dvRuleFromXml(da, inner) {
  const type = DV_TYPE_IN[da.type];
  if (!type) return null;
  const f1m = /<formula1\b[^>]*>([\s\S]*?)<\/formula1>/.exec(inner);
  const f2m = /<formula2\b[^>]*>([\s\S]*?)<\/formula2>/.exec(inner);
  const f1 = f1m ? unescXml(f1m[1]).trim() : '';
  const f2 = f2m ? unescXml(f2m[1]).trim() : '';
  let v1;
  let v2 = '';
  if (type === 'list') {
    if (/^".*"$/.test(f1)) v1 = f1.slice(1, -1).replace(/""/g, '"');
    else v1 = f1.replace(/^=/, '');
  } else if (type === 'custom') {
    v1 = f1.replace(/^=+/, '');
  } else {
    v1 = f1 === '' ? '' : Number(f1);
    v2 = f2 === '' ? '' : Number(f2);
  }
  const boolAttr = (v) => v === '1' || v === 'true';
  return {
    type,
    op: type === 'list' || type === 'custom' ? '' : (DV_OP_IN[da.operator] || 'between'),
    v1,
    v2,
    allowBlank: boolAttr(da.allowBlank),
    style: DV_STYLE_IN[da.errorStyle] || 'stop',
    showInput: boolAttr(da.showInputMessage),
    title: da.promptTitle || '',
    message: da.prompt || '',
    errorTitle: da.errorTitle || '',
    errorMsg: da.error || '',
  };
}

function parseSheet(xml, shared, styles) {
  const cells = {};
  const colWidths = {};
  const rowHeights = {};
  const hiddenRows = {};
  const hiddenCols = {};
  // 工作表标签颜色：<sheetPr><tabColor rgb="FFrrggbb"/>（也接受 theme / indexed 以外的写法，非 rgb 忽略）
  let color = '';
  const prBlock = /<sheetPr\b[^>]*>([\s\S]*?)<\/sheetPr>/.exec(xml);
  if (prBlock) {
    const tc = /<tabColor\b[^>]*\/>/.exec(prBlock[1]);
    if (tc) {
      const ta = attrs(tc[0]);
      const rgb = String(ta.rgb || '').replace(/^#/, '');
      if (/^[0-9a-fA-F]{8}$/.test(rgb)) color = '#' + rgb.slice(2).toLowerCase();
      else if (/^[0-9a-fA-F]{6}$/.test(rgb)) color = '#' + rgb.toLowerCase();
    }
  }
  // 冻结窗格：只认 state="frozen" 的 pane，xSplit / ySplit 是冻结的列数 / 行数
  let frozenRows = 0;
  let frozenCols = 0;
  const paneMatch = /<pane\b[^>]*\/>/.exec(xml);
  if (paneMatch) {
    const pa = attrs(paneMatch[0]);
    if (pa.state === 'frozen') {
      frozenRows = clamp(Math.trunc(Number(pa.ySplit) || 0), 0, ROWS - 1);
      frozenCols = clamp(Math.trunc(Number(pa.xSplit) || 0), 0, COLS - 1);
    }
  }

  const colsBlock = /<cols\b[^>]*>([\s\S]*?)<\/cols>/.exec(xml);
  if (colsBlock) {
    for (const m of colsBlock[1].matchAll(/<col\b[^>]*\/>/g)) {
      const a = attrs(m[0]);
      const min = Math.max(1, Number(a.min) || 1);
      const max = Math.min(COLS, Number(a.max) || min);
      if (a.hidden === '1' || a.hidden === 'true') {
        for (let c = min; c <= max; c++) hiddenCols[c - 1] = true;
      }
      if (a.width === undefined || a.customWidth === '0' || a.customWidth === 'false') continue;
      const width = Number(a.width);
      if (!Number.isFinite(width) || width <= 0) continue;
      const px = clamp(Math.round(width * 7 + 5), MIN_COL_W, MAX_COL_W);
      if (px === DEFAULT_COL_W) continue;
      for (let c = min; c <= max; c++) colWidths[c - 1] = px;
    }
  }

  const sheetData = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml);
  const body = sheetData ? sheetData[1] : '';
  const records = [];
  let lastRow = -1;
  for (const rm of body.matchAll(/<row\b[^>]*\/>|<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const openTag = rm[0].slice(0, rm[0].indexOf('>') + 1);
    const ra = attrs(openTag);
    const rowIdx = ra.r ? Number(ra.r) - 1 : lastRow + 1;
    lastRow = Number.isFinite(rowIdx) ? rowIdx : lastRow + 1;
    if (Number.isInteger(rowIdx) && rowIdx >= 0 && rowIdx < ROWS) {
      if (ra.hidden === '1' || ra.hidden === 'true') hiddenRows[rowIdx] = true;
      if (ra.ht !== undefined && ra.customHeight !== '0' && ra.customHeight !== 'false') {
        const pt = Number(ra.ht);
        if (Number.isFinite(pt) && pt > 0) {
          const px = clamp(Math.round((pt * 4) / 3), MIN_ROW_H, MAX_ROW_H);
          if (px !== ROW_H) rowHeights[rowIdx] = px;
        }
      }
    }
    const inner = rm[1] || '';
    let lastCol = -1;
    for (const cm of inner.matchAll(/<c\b[^>]*\/>|<c\b[^>]*>([\s\S]*?)<\/c>/g)) {
      const cOpen = cm[0].slice(0, cm[0].indexOf('>') + 1);
      const ca = attrs(cOpen);
      let r = lastRow;
      let c;
      if (ca.r) {
        const pos = parseKey(String(ca.r).toUpperCase());
        if (pos) {
          r = pos.r;
          c = pos.c;
        }
      }
      if (c === undefined) c = lastCol + 1;
      lastCol = c;
      if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || c < 0 || r >= ROWS || c >= COLS) continue;
      const innerXml = cm[1] || '';
      const style = (styles.xfs[Number(ca.s) || 0] && { ...styles.xfs[Number(ca.s) || 0] }) || null;
      const t = ca.t || '';
      const fMatch = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(innerXml);
      records.push({ r, c, style, t, innerXml, fMatch });
    }
  }
  // 共享公式主格登记：si → 主格位置与公式原文（没有前导 =）
  const sharedMasters = new Map();
  for (const rec of records) {
    if (!rec.fMatch) continue;
    const fa = attrs('<f ' + (rec.fMatch[1] || '') + '/>');
    const ftext = rec.fMatch[2] ? unescXml(rec.fMatch[2]) : '';
    if (fa.t === 'shared' && fa.si !== undefined && ftext) {
      sharedMasters.set(String(fa.si), { r: rec.r, c: rec.c, formula: ftext });
    }
  }
  for (const rec of records) {
    let raw;
    if (rec.fMatch) {
      const fa = attrs('<f ' + (rec.fMatch[1] || '') + '/>');
      const ftext = rec.fMatch[2] ? unescXml(rec.fMatch[2]) : '';
      if (fa.t === 'shared') {
        if (fa.si !== undefined && ftext) {
          raw = '=' + ftext; // 主格
        } else if (fa.si !== undefined && sharedMasters.has(String(fa.si))) {
          const master = sharedMasters.get(String(fa.si));
          raw = translateFormula('=' + master.formula, rec.r - master.r, rec.c - master.c); // 从属格按偏移平移
        } else {
          raw = cachedValue(rec.innerXml, rec.t, shared);
        }
      } else if (fa.t === 'array') {
        // 数组公式只把带公式文本的主格还原成活公式；范围内其余格没有 <f>，按缓存值导入
        raw = ftext ? '=' + ftext : cachedValue(rec.innerXml, rec.t, shared);
      } else if (fa.t === 'dataTable') {
        raw = cachedValue(rec.innerXml, rec.t, shared);
      } else {
        raw = ftext ? '=' + ftext : cachedValue(rec.innerXml, rec.t, shared);
      }
    } else {
      raw = cachedValue(rec.innerXml, rec.t, shared);
    }
    if (raw === '' && !rec.style) continue;
    const cell = { raw: String(raw) };
    if (rec.style) cell.style = rec.style;
    cells[keyOf(rec.r, rec.c)] = cell;
  }
  // 合并单元格：<mergeCells><mergeCell ref="A1:B2"/></mergeCells>
  const merges = [];
  const mBlock = /<mergeCells\b[^>]*>([\s\S]*?)<\/mergeCells>/.exec(xml);
  if (mBlock) {
    for (const mm of mBlock[1].matchAll(/<mergeCell\b[^>]*\/>/g)) {
      const ma = attrs(mm[0]);
      const parts = String(ma.ref || '').toUpperCase().split(':');
      if (parts.length !== 2) continue;
      const a = parseKey(parts[0]);
      const b = parseKey(parts[1]);
      if (!a || !b) continue;
      const r1 = Math.min(a.r, b.r);
      const r2 = Math.max(a.r, b.r);
      const c1 = Math.min(a.c, b.c);
      const c2 = Math.max(a.c, b.c);
      if (r1 === r2 && c1 === c2) continue;
      if (r1 < 0 || c1 < 0 || r2 >= ROWS || c2 >= COLS) continue;
      if (merges.some((o) => o.r1 <= r2 && r1 <= o.r2 && o.c1 <= c2 && c1 <= o.c2)) continue;
      merges.push({ r1, c1, r2, c2 });
    }
  }
  // 条件格式：<conditionalFormatting sqref="A1:A3"><cfRule type=… dxfId=… priority=…>…</cfRule></conditionalFormatting>
  const cf = [];
  for (const block of xml.matchAll(/<conditionalFormatting\b([^>]*)>([\s\S]*?)<\/conditionalFormatting>/g)) {
    const ba = attrs('<x ' + (block[1] || '') + '/>');
    const rects = parseSqref(ba.sqref);
    if (!rects.length) continue;
    for (const rm of block[2].matchAll(/<cfRule\b([^>]*?)\/>|<cfRule\b([^>]*)>([\s\S]*?)<\/cfRule>/g)) {
      const ra = attrs('<x ' + (rm[1] || rm[2] || '') + '/>');
      const inner = rm[3] || '';
      const formulas = [...inner.matchAll(/<formula\b[^>]*>([\s\S]*?)<\/formula>/g)].map((m) => unescXml(m[1]).trim());
      const rule = cfRuleFromXml(ra, formulas, styles);
      if (!rule) continue;
      for (const rect of rects) {
        if (cf.length >= 200) break;
        cf.push({ ...rect, ...rule });
      }
    }
  }
  // 数据验证：<dataValidations count="N"><dataValidation type=… sqref="A1:A5">…</dataValidation></dataValidations>
  const dvRaw = [];
  for (const block of xml.matchAll(/<dataValidations\b[^>]*>([\s\S]*?)<\/dataValidations>/g)) {
    for (const m of block[1].matchAll(/<dataValidation\b([^>]*?)\/>|<dataValidation\b([^>]*)>([\s\S]*?)<\/dataValidation>/g)) {
      const da = attrs('<x ' + (m[1] || m[2] || '') + '/>');
      const rects = parseSqref(da.sqref);
      if (!rects.length) continue;
      const rule = dvRuleFromXml(da, m[3] || '');
      if (!rule) continue;
      for (const rect of rects) {
        if (dvRaw.length >= 200) break;
        dvRaw.push({ ...rect, ...rule });
      }
    }
  }
  const validations = sanitizeValidations(dvRaw, ROWS, COLS);
  return { cells, colWidths, frozenRows, frozenCols, merges, cf, validations, rowHeights, hiddenRows, hiddenCols, color };
}

// bytes: Uint8Array（或 ArrayBuffer）→ { sheets: [{ name, cells, colWidths }] }；格式不对时抛 Error
export function readXLSX(bytes) {
  let files;
  try {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    files = unzipSync(u8);
  } catch {
    throw new Error('无法读取文件：不是有效的 .xlsx（压缩包损坏或文件格式不同）');
  }
  // 压缩包条目名有的工具会写成反斜杠（xl\workbook.xml）或带前导 /、大小写不一致，统一归一化后再查找
  const index = new Map();
  for (const k of Object.keys(files)) {
    const norm = k.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
    if (!index.has(norm)) index.set(norm, files[k]);
  }
  const textOf = (path) => {
    const buf = index.get(path.replace(/^\/+/, '').toLowerCase());
    return buf ? strFromU8(buf) : null;
  };
  const rawWbXml = textOf('xl/workbook.xml');
  if (!rawWbXml) throw new Error('无法读取文件：缺少 xl/workbook.xml，可能不是 Excel 工作簿');
  const wbXml = stripNs(rawWbXml);

  const rels = {};
  const relsXml = stripNs(textOf('xl/_rels/workbook.xml.rels') || '');
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*\/?>/g)) {
    const a = attrs(m[0]);
    if (a.Id && a.Target) rels[a.Id] = a.Target;
  }
  const shared = parseSharedStrings(stripNs(textOf('xl/sharedStrings.xml') || ''));
  const styles = parseStyles(stripNs(textOf('xl/styles.xml') || ''));

  const sheets = [];
  for (const m of wbXml.matchAll(/<sheet\b[^>]*\/?>/g)) {
    const a = attrs(m[0]);
    // 关系 id 通常写作 r:id，但有些工具会用别的命名空间前缀（如 d3p1:id），统一按「以 :id 结尾」取
    const ridKey = Object.keys(a).find((k) => /:id$/i.test(k));
    const rid = a['r:id'] || (ridKey ? a[ridKey] : a.id);
    if (!a.name || !rid || !rels[rid]) continue;
    const target = rels[rid].replace(/\\/g, '/').replace(/^\/+/, '').replace(/^xl\//i, '');
    const xml = textOf('xl/' + target);
    if (xml === null) continue; // 图表页等不是工作表的内容跳过
    const parsed = parseSheet(stripNs(xml), shared, styles);
    const sheet = { name: a.name, cells: parsed.cells, colWidths: parsed.colWidths };
    // 冻结字段只在非 0 时出现，保持与工作簿工作表结构一致（缺省 = 不冻结）
    if (parsed.frozenRows) sheet.frozenRows = parsed.frozenRows;
    if (parsed.frozenCols) sheet.frozenCols = parsed.frozenCols;
    if (Object.keys(parsed.rowHeights).length) sheet.rowHeights = parsed.rowHeights;
    if (Object.keys(parsed.hiddenRows).length) sheet.hiddenRows = parsed.hiddenRows;
    if (Object.keys(parsed.hiddenCols).length) sheet.hiddenCols = parsed.hiddenCols;
    if (parsed.merges && parsed.merges.length) sheet.merges = parsed.merges;
    if (parsed.cf && parsed.cf.length) sheet.cf = parsed.cf;
    if (parsed.validations && parsed.validations.length) sheet.validations = parsed.validations;
    if (parsed.color) sheet.color = parsed.color;
    if (a.state === 'hidden' || a.state === 'veryHidden') sheet.hidden = true;
    sheets.push(sheet);
  }
  // 定义名称（跳过 _xlnm 内置名称，如打印区域）
  const names = [];
  const dnRe = /<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/g;
  let dm;
  while ((dm = dnRe.exec(wbXml))) {
    const at = attrs('<definedName ' + (dm[1] || '') + '/>');
    const nm = at.name || '';
    if (!nm || nm.startsWith('_xlnm.')) continue;
    const ref = unescXml(dm[2] || '').trim();
    if (ref) names.push({ name: nm, refersTo: ref });
  }
  return { sheets, names };
}
