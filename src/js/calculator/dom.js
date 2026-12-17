/* ==========================================================================
   附魔计算器 · DOM 小工具
   （只用原生 DOM，不依赖 jQuery —— 这页也可能在没有 jQuery 的环境里跑）
   ========================================================================== */

/** 按 id 取元素（取不到返回 null，调用方自己判空 —— 别让一处缺失炸掉整个初始化） */
export function el(id) {
    return document.getElementById(id);
}

/** 清空子节点 */
export function clear(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
}

/**
 * 建元素
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]  用 textContent 赋值（不拼 HTML，天然防注入）
 */
export function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
}

/** 给元素挂事件（元素不存在就跳过） */
export function on(node, type, handler) {
    if (node) node.addEventListener(type, handler);
}

/** 读整数输入框：读不到合法数字时用默认值（不能写 parseInt(v) || d —— 0 是合法值） */
export function readInt(node, fallback, min, max) {
    const raw = node ? String(node.value).trim() : '';
    let n = Number(raw);
    if (raw === '' || !Number.isFinite(n)) n = fallback;
    n = Math.round(n);
    if (min !== undefined && n < min) n = min;
    if (max !== undefined && n > max) n = max;
    return n;
}
