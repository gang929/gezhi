// CSV 解析与生成（纯逻辑，不依赖 DOM）
// 解析：自动识别逗号 / 分号 / 制表符分隔，去掉 UTF-8 BOM，支持带引号的字段（"" 转义、字段内换行）。
// 生成：字段里有分隔符、引号或换行时加引号；导出下载时再加 BOM，方便 Excel 正确识别中文。
import { parseDelimited } from './utils.js';

// 去掉文件开头的 UTF-8 BOM
export function stripBOM(text) {
  const s = String(text ?? '');
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

// 看前几行里哪种候选分隔符（制表符、分号、逗号）出现得最多；都不出现时按逗号处理。
// 引号里面的分隔符不算。
export function detectDelimiter(text) {
  const lines = stripBOM(text).split(/\r\n|\n|\r/).filter((l) => l.trim() !== '').slice(0, 5);
  const counts = { ',': 0, ';': 0, '\t': 0 };
  for (const line of lines) {
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') i++;
        else inQuotes = !inQuotes;
      } else if (!inQuotes && ch in counts) {
        counts[ch]++;
      }
    }
  }
  const best = ['\t', ';', ','].reduce((a, b) => (counts[b] > counts[a] ? b : a), ',');
  return counts[best] > 0 ? best : ',';
}

// 解析 CSV 文本 → 二维字符串数组。delimiter 省略时自动识别。
export function parseCSV(text, delimiter) {
  const src = stripBOM(text).replace(/\r\n|\r/g, '\n');
  if (src.trim() === '') return [];
  const delim = delimiter || detectDelimiter(src);
  return parseDelimited(src, delim);
}

function escapeField(value, delimiter) {
  const s = value === null || value === undefined ? '' : String(value);
  if (s.includes(delimiter) || /["\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

// 二维数组 → CSV 文本（行之间用 CRLF，符合 RFC 4180 与 Excel 习惯）
export function toCSV(matrix, delimiter = ',') {
  return (matrix || []).map((row) => (row || []).map((cell) => escapeField(cell, delimiter)).join(delimiter)).join('\r\n');
}

// 下载用：在 CSV 文本前加 BOM
export function withBOM(text) {
  return '\ufeff' + String(text ?? '');
}

// 把标题 / 工作表名变成安全的文件名片段（去掉路径分隔符和各系统的非法字符）
export function safeFileName(name, fallback = '未命名') {
  const s = String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 80)
    .trim();
  return s || fallback;
}

// 从上传的文件名里取工作表名：去掉目录和扩展名
export function sheetNameFromFile(fileName) {
  const base = String(fileName ?? '').split(/[\\/]/).pop() || '';
  const stem = base.replace(/\.[^.]*$/, '');
  return stem.trim() || '导入的工作表';
}
