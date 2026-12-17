/* ==========================================================================
   附魔计算器 · 拼音表（薄壳）
   --------------------------------------------------------------------------
   拼音表本体搬到了 `modules/PinyinTable.js` —— 主模拟器的属性搜索也要用拼音（用户 2026-12-17 要求），
   放在 `modules/` 两边都能 import（`ui/` 不认识 `calculator/`，反过来也尽量别）。
   这里只做 re-export，计算器里的 `calculator/search.js` 照旧 `import { toPinyin, altPinyins } from './pinyin.js'`。
   ========================================================================== */
export { CHAR_PINYIN, toPinyin, altPinyins } from '../modules/PinyinTable.js';
