/* ==========================================================================
   实现说明：DOM 小工具：安全的事件绑定 + 轻提示 toast
   由 EnchantmentSimulator.js 按功能拆出来的模块（纯搬移，逻辑未改）。
   跨模块的可变状态统一放在 app/state.js 的 state 对象里。
   ========================================================================== */

// ==================== 安全事件绑定工具 ====================

/**
 * 安全绑定事件（按元素 id）
 * 元素不存在时打印告警并跳过，避免一处元素缺失导致 bindEvents() 后续的绑定全部中断
 * @param {string} id - 元素 id
 * @param {string} eventType - 事件类型，如 'click'
 * @param {Function} handler - 事件处理函数
 */
export function bindEvent(id, eventType, handler) {
    const el = document.getElementById(id);
    if (!el) {
        console.warn(`[附魔模拟器] 未找到元素 #${id}，已跳过 ${eventType} 事件绑定`);
        return;
    }
    el.addEventListener(eventType, handler);
}

/**
 * 安全绑定事件（按 CSS 选择器）
 * 选择器未命中元素时打印告警并跳过
 * @param {string} selector - CSS 选择器，如 '#importModal .close'
 * @param {string} eventType - 事件类型
 * @param {Function} handler - 事件处理函数
 */
export function bindSelectorEvent(selector, eventType, handler) {
    const el = document.querySelector(selector);
    if (!el) {
        console.warn(`[附魔模拟器] 未找到元素 ${selector}，已跳过 ${eventType} 事件绑定`);
        return;
    }
    el.addEventListener(eventType, handler);
}

// 当前正在显示的轻提示（同一时刻只保留最新一条：.es-toast 的位置是固定的，
// 多条同时存在会完全重叠、互相盖住，所以新消息进来时先把旧的连同它的定时器一起撤掉）
let currentToast = null;

// 显示消息提示函数
export function showMessage(message) {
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

    // 创建消息元素（外观全部交给 .es-toast 样式，这里只留淡入淡出用的 opacity）
    const messageElement = document.createElement('div');
    messageElement.className = 'es-toast';
    messageElement.textContent = message;
    messageElement.style.opacity = '0';

    // 添加到页面
    document.body.appendChild(messageElement);

    const toast = { element: messageElement, timer1: null, timer2: null, timer3: null };
    currentToast = toast;

    // 显示消息
    toast.timer1 = setTimeout(() => {
        messageElement.style.opacity = '1';
    }, 10);

    // 3秒后移除消息
    toast.timer2 = setTimeout(() => {
        messageElement.style.opacity = '0';
        toast.timer3 = setTimeout(() => {
            if (messageElement.parentNode) {
                messageElement.parentNode.removeChild(messageElement);
            }
            if (currentToast === toast) {
                currentToast = null;
            }
        }, 300);
    }, 3000);
}

// ==================== 复制到剪贴板 ====================

/**
 * 把文本复制到剪贴板：优先用 Clipboard API，不可用或被拒绝时退回 execCommand
 * @param {string} text - 要复制的文本
 * @returns {Promise<boolean>} true = 确实复制成功；false = 两种方式都没成功（调用方要如实提示用户）
 */
export function copyTextToClipboard(text) {
    // 备用方式：临时 textarea + execCommand('copy')
    // 注意 execCommand 会返回 false（比如页面被限制），不能无脑当成功
    const fallback = () => {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');   // 手机上避免聚焦时弹键盘
        textarea.style.position = 'fixed';
        textarea.style.top = '-1000px';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        textarea.setSelectionRange(0, text.length);   // iOS Safari 必须这一步才会真的选中
        let ok = false;
        try {
            ok = document.execCommand('copy');
        } catch (e) {
            ok = false;
        }
        document.body.removeChild(textarea);
        return ok;
    };

    // navigator.clipboard 在 http 页面 / 老浏览器上是 undefined，直接调 writeText 会同步抛错
    // （原先就是在这里抛错被外层 catch 接住，导致备用分支永远走不到）
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        return navigator.clipboard.writeText(text).then(() => true).catch(() => fallback());
    }
    return Promise.resolve(fallback());
}
