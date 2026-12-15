/* ==========================================================================
   实现说明：应用初始化编排：加载存档、绑定事件、刷新各个区域
   由 EnchantmentSimulator.js 按功能拆出来的模块（纯搬移，逻辑未改）。
   跨模块的可变状态统一放在 app/state.js 的 state 对象里。
   ========================================================================== */

import { state } from './state.js';
import PropertyManager from '../modules/PropertyManager.js';
import { initializeEnchantRecord, updateEnchantmentSelector } from '../ui/enchantmentList.js';
import { bindEvents } from './eventBindings.js';
import { updateSelectedPropertiesFromImport } from '../ui/propertySelection.js';
import { updateDisplay, updateTableHeader } from '../ui/table.js';
import { updateBasicInfoDisplay } from '../ui/basicInfo.js';

// 初始化函数
export function initializeApp() {
    try {
        // 检查是否已经初始化
        if (window.enchantSimulatorInitialized) {
            console.log('附魔模拟器已初始化，跳过重复初始化');
            return;
        }

        console.log('开始初始化附魔模拟器');

        // 更严格的 MediaWiki 环境检测
        const isMediaWikiEnvironment = typeof mw !== 'undefined' &&
            mw !== null &&
            typeof mw.config !== 'undefined' &&
            mw.config !== null;

        if (isMediaWikiEnvironment) {
            console.log('检测到 MediaWiki 环境，启用兼容模式');
        }

        state.propertyManager = new PropertyManager();

        // 初始化附魔记录
        initializeEnchantRecord();

        // 绑定事件
        bindEvents();

        // 更新选中属性
        updateSelectedPropertiesFromImport();
        // 更新显示
        updateDisplay();
        // 更新基础信息
        updateBasicInfoDisplay();
        // 更新表格表头
        updateTableHeader();
        // 更新附魔选择器
        updateEnchantmentSelector();

        // 全部初始化成功之后才标记，否则一旦中途失败，
        // 后面四个入口（DOMContentLoaded / mw.hook / jQuery ready / 公共函数）都会以为已完成而不再重试
        window.enchantSimulatorInitialized = true;

        console.log('附魔模拟器初始化完成', state.enchantRecord);
    } catch (error) {
        console.error('初始化附魔模拟器时出错:', error);
        // 即使在 MediaWiki 环境中出错，也尝试基本初始化
        try {
            state.propertyManager = new PropertyManager();
            initializeEnchantRecord();
            bindEvents();
            updateDisplay();
            updateBasicInfoDisplay();
            updateTableHeader();
            updateEnchantmentSelector();

            // 备用路径也走通后才标记已初始化
            window.enchantSimulatorInitialized = true;
        } catch (fallbackError) {
            console.error('备用初始化也失败了:', fallbackError);
        }
    }
}
