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

// 显示消息提示函数
export function showMessage(message) {
    // 创建消息元素（外观全部交给 .es-toast 样式，这里只留淡入淡出用的 opacity）
    const messageElement = document.createElement('div');
    messageElement.className = 'es-toast';
    messageElement.textContent = message;
    messageElement.style.opacity = '0';

    // 添加到页面
    document.body.appendChild(messageElement);

    // 显示消息
    setTimeout(() => {
        messageElement.style.opacity = '1';
    }, 10);

    // 3秒后移除消息
    setTimeout(() => {
        messageElement.style.opacity = '0';
        setTimeout(() => {
            document.body.removeChild(messageElement);
        }, 300);
    }, 3000);
}
