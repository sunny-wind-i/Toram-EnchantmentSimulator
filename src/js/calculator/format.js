/* ==========================================================================
   附魔计算器 · 数值显示换算
   ⚠ 界面上**一律显示实际值**（游戏里看到的那个数），内部值不出现在界面上。
   ========================================================================== */
import { PM, attrNumToActualNum } from '../solver/enchantModel.js';

/** 属性中文名（优先简称，仓库里表格也用简称） */
export function propName(id) {
    const p = PM[id];
    if (!p) return id;
    return p.nameChsAbbr || p.nameChsFull || id;
}

/**
 * 属性名 + 百分比标记
 * ⚠ 原型属性是同名的两套（`回避` / `回避%`、`物防` / `物防%`），只靠 % 区分 ——
 *   任何「只列名字」的地方（黑名单组摘要这种）都必须带上 %，不然看不出是哪一条。
 */
export function propLabel(id) {
    const p = PM[id];
    if (!p) return id;
    return `${propName(id)}${p.isPercentage ? '%' : ''}`;
}

/** 内部值 → 带符号的实际值字符串（百分比属性自动带 %） */
export function actualText(id, internal) {
    const p = PM[id];
    if (!p) return String(internal);
    const a = attrNumToActualNum(p, internal);
    const suffix = p.isPercentage ? '%' : '';
    return `${a > 0 ? '+' : ''}${a}${suffix}`;
}


/** 成功率：整数百分比（R 可能远大于 100，原样显示） */
export function rateText(R) {
    if (R === null || R === undefined || !Number.isFinite(R)) return '—';
    return `${Math.floor(R)}%`;
}

/** 期望成功率（已按「最多 100%」封顶） */
export function expectedText(expected) {
    if (expected === null || expected === undefined || !Number.isFinite(expected)) return '—';
    const v = Math.floor(expected * 100) / 100;
    return `${v}%`;
}

/** 负属性集合 → 「名字 值」数组（按属性名排序，界面上更整齐） */
export function negativesList(negatives) {
    return Object.keys(negatives || {})
        .map(id => ({ id, internal: negatives[id], name: propName(id), text: actualText(id, negatives[id]) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
}
