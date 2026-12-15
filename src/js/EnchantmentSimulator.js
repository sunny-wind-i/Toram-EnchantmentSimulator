/* ==========================================================================
   托拉姆物语 · 附魔模拟器 —— 入口文件
   --------------------------------------------------------------------------
   这里只做"接上页面"：引入样式、按四种时机调用初始化，并暴露一个公共初始化函数。
   具体功能都在下面这些模块里：

     app/state.js            跨模块共享的可变状态
     app/initialize.js       初始化编排
     app/eventBindings.js    事件绑定总表
     ui/dom.js               DOM 小工具 + toast
     ui/enchantmentList.js   附魔列表（存储 / 新建 / 删除 / 切换）
     ui/basicInfo.js         基础信息区 & 更多配置
     ui/propertySelection.js 属性选择弹窗（含搜索、拖拽排序）
     ui/table.js             表格渲染、重复步骤分组、单元格交互、视图模式
     ui/stepOperations.js    步骤增删改（增行 / 删行 / 复制粘贴 / 清空 / 忽略 / 撤销）
     ui/repeatedSteps.js     「编辑重复步骤」弹窗
     ui/editPropertyModal.js 「编辑属性值」弹窗
     ui/result.js            结果区与成功率
     ui/importExport.js      导入导出（三种格式）
     modules/                领域模型与算法（附魔记录、潜力/耗材/成功率计算、公式解析…）

   说明：本文件路径是 webpack 的 entry（见 config/webpack.common.js），不要改名。
   ========================================================================== */

import '../css/EnchantmentSimulator.css';
import { initializeApp } from './app/initialize.js';

// 提供一个公共函数供外部调用
window.initializeEnchantSimulator = function () {
    console.log('通过公共函数初始化附魔模拟器');
    initializeApp();
};

// DOMContentLoaded 事件处理
document.addEventListener('DOMContentLoaded', function () {
    console.log('DOMContentLoaded事件触发');
    initializeApp();
});

// 兼容 MediaWiki 环境的初始化方法
if (typeof mw !== 'undefined' && mw.hook) {
    console.log('注册MediaWiki钩子');
    // MediaWiki 环境下使用 mw.hook
    mw.hook('wikipage.content').add(function () {
        console.log('MediaWiki内容加载完成');
        setTimeout(initializeApp, 0);
    });

    // 注册ResourceLoader加载完成事件
    mw.hook('resourceLoader.modulesDone').add(function () {
        console.log('ResourceLoader模块加载完成');
        setTimeout(initializeApp, 0);
    });
}

// 检查是否页面已经加载完成
if (document.readyState === 'loading') {
    // 页面仍在加载中
    console.log('页面仍在加载中，等待DOMContentLoaded');
    document.addEventListener('DOMContentLoaded', initializeApp);
} else {
    // 页面已经加载完成
    console.log('页面已加载完成，立即初始化');
    setTimeout(initializeApp, 0);
}

// 添加 jQuery ready 兼容性检查
if (typeof jQuery !== 'undefined') {
    console.log('检测到jQuery，注册ready事件');
    jQuery(document).ready(function () {
        console.log('jQuery ready事件触发');
        initializeApp();
    });
}
