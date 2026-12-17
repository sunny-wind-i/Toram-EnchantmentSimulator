/* ==========================================================================
   托拉姆物语 · 附魔计算器 —— 入口文件
   --------------------------------------------------------------------------
   和 EnchantmentSimulator.js 一样，这里只负责「接上页面」：
   引入样式、按四种时机调用初始化、暴露一个公共初始化函数。

     calculator/main.js        主流程（初始化 + 事件 + 运行/取消）
     calculator/dom.js         DOM 小工具
     calculator/attributes.js  正/负属性列表（属性下拉 + 实际值换算 + 范围提示）
     calculator/format.js      显示换算（内部值 ↔ 实际值、成功率、步骤增量）
     calculator/formula.js     方案文本（可粘回模拟器的导入格式）
     calculator/render.js      结果渲染（候选卡片 + 步骤表）
     calculator/solver.js      求解桥接（界面 ↔ src/js/solver/）

   说明：本文件路径是 webpack 的 entry（见 config/webpack.base.js 的 calculator 项），不要改名。
   ========================================================================== */

import '../css/EnchantmentCalculator.css';
import { initializeCalculator } from './calculator/main.js';

// 提供一个公共函数供外部调用
window.initializeEnchantmentCalculator = function () {
    initializeCalculator();
};

// DOMContentLoaded 事件处理
document.addEventListener('DOMContentLoaded', function () {
    initializeCalculator();
});

// 兼容 MediaWiki 环境的初始化方法
if (typeof mw !== 'undefined' && mw.hook) {
    mw.hook('wikipage.content').add(function () {
        setTimeout(initializeCalculator, 0);
    });
    mw.hook('resourceLoader.modulesDone').add(function () {
        setTimeout(initializeCalculator, 0);
    });
}

// 检查是否页面已经加载完成
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeCalculator);
} else {
    setTimeout(initializeCalculator, 0);
}

// jQuery ready 兼容性检查
if (typeof jQuery !== 'undefined') {
    jQuery(document).ready(function () {
        initializeCalculator();
    });
}
