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

// ==================== 轻提示 toast ====================

// 当前正在显示的轻提示（同一时刻只保留最新一条：toast 位置固定，多条会完全重叠互相盖住，
// 所以新消息进来时先把旧的连同它的定时器一起撤掉 —— 与模拟器 ui/dom.js 的 showMessage 同一套做法）
let currentToast = null;

/**
 * 显示一条轻提示（淡入 → 3 秒后淡出 → 移除）
 * 用途：动作完成后的反馈（如「导入成功：…」）—— 弹窗关掉之后用户还能看到结果。
 * 外观交给 `.calc-toast` 样式，这里只留淡入淡出用的 opacity。
 * @param {string} message
 */
export function showToast(message) {
    // 撤掉上一条（含它的定时器，避免旧定时器再去移除已经不存在的元素）
    if (currentToast) {
        if (currentToast.timer1) clearTimeout(currentToast.timer1);
        if (currentToast.timer2) clearTimeout(currentToast.timer2);
        if (currentToast.timer3) clearTimeout(currentToast.timer3);
        if (currentToast.element.parentNode) {
            currentToast.element.parentNode.removeChild(currentToast.element);
        }
        currentToast = null;
    }

    const tip = make('div', 'calc-toast', message);
    tip.style.opacity = '0';
    // 挂在计算器根节点里（和各个弹窗同一个父节点）：样式锁在 .EnchantmentCalculatorDiv 内，不污染 wiki 页面
    const host = document.querySelector('.EnchantmentCalculatorDiv') || document.body;
    host.appendChild(tip);

    const toast = { element: tip, timer1: null, timer2: null, timer3: null };
    currentToast = toast;

    toast.timer1 = setTimeout(() => { tip.style.opacity = '1'; }, 10);
    toast.timer2 = setTimeout(() => {
        tip.style.opacity = '0';
        toast.timer3 = setTimeout(() => {
            if (tip.parentNode) tip.parentNode.removeChild(tip);
            if (currentToast === toast) currentToast = null;
        }, 300);
    }, 3000);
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
