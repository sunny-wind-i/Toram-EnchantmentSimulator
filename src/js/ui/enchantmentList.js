/* ==========================================================================
   实现说明：附魔列表：localStorage 读写、新建 / 删除 / 切换附魔、下拉选择器
   由 EnchantmentSimulator.js 按功能拆出来的模块（纯搬移，逻辑未改）。
   跨模块的可变状态统一放在 app/state.js 的 state 对象里。
   ========================================================================== */

import { state } from '../app/state.js';
import EnchantRecord from '../modules/EnchantRecord.js';
import EquipmentType from '../modules/EquipmentType.js';
import GameDefaults from '../modules/GameDefaults.js';
import { updateSelectedPropertiesDisplay, updateSelectedPropertiesFromImport } from './propertySelection.js';
import { updateDisplay, updateTableHeader } from './table.js';
import { updateBasicInfoDisplay } from './basicInfo.js';
import { showMessage } from './dom.js';

// 初始化附魔记录
export function initializeEnchantRecord() {
    // 从本地存储加载附魔列表
    loadEnchantmentListFromStorage();

    // 如果有存储的附魔列表，加载当前选中的附魔
    if (state.enchantmentList.length > 0) {
        // 获取上次选中的附魔索引
        // localStorage 里可能存着非数字（旧数据/被手动改过），parseInt 会得到 NaN，
        // 而 Math.max(0, Math.min(NaN, n)) 的结果仍是 NaN —— 那样下面按索引取附魔就会抛错
        const lastSelectedIndex = localStorage.getItem('toram_enchant_last_selected');
        const parsedLastSelectedIndex = lastSelectedIndex !== null ? parseInt(lastSelectedIndex, 10) : 0;
        state.currentEnchantmentIndex = Number.isFinite(parsedLastSelectedIndex) ? parsedLastSelectedIndex : 0;
        state.currentEnchantmentIndex = Math.max(0, Math.min(state.currentEnchantmentIndex, state.enchantmentList.length - 1));

        // 加载选中的附魔
        try {
            const savedData = state.enchantmentList[state.currentEnchantmentIndex].data;
            state.enchantRecord = new EnchantRecord({});
            state.enchantRecord.importCustomData(savedData);
            // 更新选中属性
            updateSelectedPropertiesFromImport();
        } catch (e) {
            console.error('加载存储的附魔失败:', e);
            alert('加载存储的附魔数据时发生错误，将创建新的附魔。\n错误信息: ' + e.message);

            // 从列表中移除损坏的数据
            state.enchantmentList.splice(state.currentEnchantmentIndex, 1);

            // 如果列表为空，创建新的附魔记录
            if (state.enchantmentList.length === 0) {
                createNewEnchantRecord();
                // 保存到本地存储
                saveCurrentEnchantment();
            } else {
                // 否则加载第一个有效的附魔
                state.currentEnchantmentIndex = Math.min(state.currentEnchantmentIndex, state.enchantmentList.length - 1);
                const fallbackData = state.enchantmentList[state.currentEnchantmentIndex].data;
                try {
                    state.enchantRecord = new EnchantRecord({});
                    state.enchantRecord.importCustomData(fallbackData);
                    updateSelectedPropertiesFromImport();
                } catch (fallbackError) {
                    console.error('加载备用附魔也失败:', fallbackError);
                    // 如果备用附魔也失败，创建新的附魔
                    createNewEnchantRecord();
                    // 保存到本地存储
                    saveCurrentEnchantment();
                }
            }

            // 更新存储
            saveEnchantmentListToStorage();
            saveLastSelectedIndexToStorage();
        }
    } else {
        // 创建新的附魔记录
        createNewEnchantRecord();
        // 保存到本地存储
        saveCurrentEnchantment();
    }

    // 更新附魔选择器，确保下拉框显示所有附魔
    updateEnchantmentSelector();
}

// 创建新的附魔记录
function createNewEnchantRecord() {
    const config = {
        equipmentType: EquipmentType.EQUIPMENT_TYPE_WEAPON,
        playerLevel: GameDefaults.PLAYER_LEVEL,
        equipmentPotential: GameDefaults.EQUIPMENT_POTENTIAL,
        baseEquipmentPotential: GameDefaults.BASE_EQUIPMENT_POTENTIAL,
        smithingLevel: GameDefaults.SMITHING_LEVEL,
        anvilLevel: GameDefaults.ANVIL_LEVEL,
        masterEnhancement2Level: GameDefaults.MASTER_ENHANCEMENT_2_LEVEL,
        understandingSkills: {
            metal: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
            cloth: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
            beast: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
            wood: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
            medicine: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
            mana: GameDefaults.UNDERSTANDING_SKILL_LEVEL
        },
        name: GameDefaults.ENCHANTMENT_NAME
    };

    state.enchantRecord = new EnchantRecord(config);
}

// 从本地存储加载附魔列表
function loadEnchantmentListFromStorage() {
    const savedList = localStorage.getItem('toram_enchant_list');
    if (savedList) {
        try {
            const parsedList = JSON.parse(savedList);

            // 验证数据结构是否正确
            if (!Array.isArray(parsedList)) {
                throw new Error('存储的数据不是有效的数组格式');
            }

            // 验证每个附魔项的结构
            const validList = [];
            let hasInvalidData = false;

            for (let i = 0; i < parsedList.length; i++) {
                const item = parsedList[i];
                // 检查基本结构
                if (item && typeof item === 'object' &&
                    typeof item.name === 'string' &&
                    typeof item.data === 'string') {
                    // 尝试验证数据是否可以正确解析
                    try {
                        const tempRecord = new EnchantRecord({});
                        tempRecord.importCustomData(item.data);
                        validList.push(item);
                    } catch (importError) {
                        console.error(`附魔项 "${item.name}" 数据损坏:`, importError);
                        hasInvalidData = true;
                    }
                } else {
                    console.error('发现无效的附魔项:', item);
                    hasInvalidData = true;
                }
            }

            if (hasInvalidData) {
                console.warn('已清理无效的附魔数据');
                // 如果有无效数据，更新存储
                if (validList.length > 0) {
                    localStorage.setItem('toram_enchant_list', JSON.stringify(validList));
                } else {
                    // 如果所有数据都无效，删除存储
                    localStorage.removeItem('toram_enchant_list');
                }
            }

            state.enchantmentList = validList;
        } catch (e) {
            console.error('解析存储的附魔列表失败:', e);
            // 删除损坏的数据
            localStorage.removeItem('toram_enchant_list');
            state.enchantmentList = [];
        }
    } else {
        state.enchantmentList = [];
    }
}

// 保存附魔列表到本地存储
export function saveEnchantmentListToStorage() {
    try {
        localStorage.setItem('toram_enchant_list', JSON.stringify(state.enchantmentList));
    } catch (e) {
        console.error('保存附魔列表到本地存储失败:', e);
        // 以前只在控制台报一句，用户完全不知道自己刚做的改没存下来（隐私模式 / 配额满 / 存储被禁用都会走到这里）
        showMessage('保存失败：本地存储不可用或空间不足，刚才的改动可能没有保存下来');
    }
}

// 保存"上次选中的附魔索引"到本地存储
// 也包一层 try/catch：localStorage 在隐私模式 / 配额满 / 被禁用时会抛异常（QuotaExceededError），
// 之前这里有多处直接调用没有保护 → 异常会中断调用它的函数（表现为"点了没反应"、新建的附魔不出现）
export function saveLastSelectedIndexToStorage() {
    try {
        localStorage.setItem('toram_enchant_last_selected', state.currentEnchantmentIndex.toString());
    } catch (e) {
        console.error('保存上次选中的附魔失败:', e);
    }
}

// 保存当前附魔到本地存储
export function saveCurrentEnchantment() {
    try {
        // 导出当前附魔数据
        const exportedData = state.enchantRecord.exportCustomData();
        const enchantName = state.enchantRecord.getName();

        // 存档用的就是导出码，编码里仍有不少字段只占 1 字节（上限 255；潜力/基础潜力/锻冶熟练度自版本 B 起是 2 字节）：
        // 超范围的值会被写小 —— 必须告诉用户，不能让人以为存下来的和自己填的一样
        const exportWarnings = state.enchantRecord.lastExportWarnings;
        if (Array.isArray(exportWarnings) && exportWarnings.length > 0) {
            showMessage(`存档时有值超出可保存范围，已按上限写入：${exportWarnings.join('、')}`);
        }

        // 如果当前索引有效，更新现有条目，否则添加新条目
        if (state.currentEnchantmentIndex >= 0 && state.currentEnchantmentIndex < state.enchantmentList.length) {
            state.enchantmentList[state.currentEnchantmentIndex] = {
                name: enchantName,
                data: exportedData
            };
        } else {
            // 添加到列表末尾
            state.enchantmentList.push({
                name: enchantName,
                data: exportedData
            });
            state.currentEnchantmentIndex = state.enchantmentList.length - 1;
        }

        // 保存列表和当前索引
        saveEnchantmentListToStorage();
        saveLastSelectedIndexToStorage();
    } catch (e) {
        console.error('保存当前附魔失败:', e);
        // 导出/写盘出问题时也要让用户知道（同样属于"改动没保存"的静默丢失场景）
        showMessage('保存失败：刚才的改动可能没有保存下来（详情见控制台）');
    }
}

// 创建新的附魔
export function createNewEnchantment() {
    // 确定新附魔的名称
    let newName = "自定义附魔1";
    let counter = 1;

    // 检查是否有重复名称
    while (state.enchantmentList.some(item => item.name === newName)) {
        counter++;
        newName = `自定义附魔${counter}`;
    }

    // 创建新的附魔记录
    // 基础配置继承当前附魔（装备类型、等级、潜力、锻冶熟练度、铁砧、理解素材等），只有名称是新的，
    // 这样用户只需设置一次，之后新建附魔不用重复填写（当前无记录时才回退到 GameDefaults 默认值）
    const baseConfig = state.enchantRecord || {};
    const config = {
        equipmentType: baseConfig.equipmentType ?? EquipmentType.EQUIPMENT_TYPE_WEAPON,
        playerLevel: baseConfig.playerLevel ?? GameDefaults.PLAYER_LEVEL,
        equipmentPotential: baseConfig.equipmentPotential ?? GameDefaults.EQUIPMENT_POTENTIAL,
        baseEquipmentPotential: baseConfig.baseEquipmentPotential ?? GameDefaults.BASE_EQUIPMENT_POTENTIAL,
        smithingLevel: baseConfig.smithingLevel ?? GameDefaults.SMITHING_LEVEL,
        anvilLevel: baseConfig.anvilLevel ?? GameDefaults.ANVIL_LEVEL,
        masterEnhancement2Level: baseConfig.masterEnhancement2Level ?? GameDefaults.MASTER_ENHANCEMENT_2_LEVEL,
        understandingSkills: { ...baseConfig.understandingSkills },
        name: newName
    };

    state.enchantRecord = new EnchantRecord(config);

    // 清空选中属性
    state.selectedProperties = [];

    // 重置展开的重复步骤组状态
    state.expandedGroups = {};

    // 添加到列表并保存
    state.enchantmentList.push({
        name: newName,
        data: state.enchantRecord.exportCustomData()
    });

    state.currentEnchantmentIndex = state.enchantmentList.length - 1;
    saveEnchantmentListToStorage();
    saveLastSelectedIndexToStorage();

    // 更新显示
    updateDisplay();
    updateBasicInfoDisplay();
    updateTableHeader();
    updateEnchantmentSelector();
    updateSelectedPropertiesDisplay();
}

// 删除当前附魔
export function deleteCurrentEnchantment() {
    if (state.enchantmentList.length <= 1) {
        showMessage('至少需要保留一个附魔');
        return;
    }

    if (!confirm(`确定要删除附魔"${state.enchantRecord.getName()}"吗？`)) {
        return;
    }

    // 从列表中删除
    state.enchantmentList.splice(state.currentEnchantmentIndex, 1);

    // 调整当前索引
    if (state.currentEnchantmentIndex >= state.enchantmentList.length) {
        state.currentEnchantmentIndex = state.enchantmentList.length - 1;
    }

    // 加载新的当前附魔
    if (state.enchantmentList.length > 0) {
        const savedData = state.enchantmentList[state.currentEnchantmentIndex].data;
        try {
            state.enchantRecord = new EnchantRecord({});
            state.enchantRecord.importCustomData(savedData);
        } catch (e) {
            console.error('加载附魔失败:', e);
            createNewEnchantRecord();
            state.currentEnchantmentIndex = 0;
            state.enchantmentList = [{
                name: state.enchantRecord.getName(),
                data: state.enchantRecord.exportCustomData()
            }];
        }
    } else {
        createNewEnchantRecord();
        state.currentEnchantmentIndex = 0;
        state.enchantmentList = [{
            name: state.enchantRecord.getName(),
            data: state.enchantRecord.exportCustomData()
        }];
    }

    // 保存并更新显示
    saveEnchantmentListToStorage();
    saveLastSelectedIndexToStorage();

    // 重新加载选中的属性以确保表头正确显示
    state.selectedProperties = [...state.enchantRecord.getSelectedProperties()];
    updateDisplay();
    updateBasicInfoDisplay();
    updateTableHeader(); // 确保表头更新
    updateSelectedPropertiesDisplay(); // 属性选择弹窗里的「已选属性」标签/计数也要跟着换（原来这里漏了，删完附魔会显示 0 个）
    updateEnchantmentSelector();

}

// 切换到指定附魔
export function switchToEnchantment(index) {
    // 非整数索引必须挡住：NaN 与任何数比较都是 false，只写范围判断拦不住，
    // 会让 currentEnchantmentIndex 变成 NaN 并被写进 localStorage
    if (!Number.isInteger(index) || index < 0 || index >= state.enchantmentList.length) {
        return;
    }

    // 保存当前附魔
    saveCurrentEnchantment();

    // 切换到新附魔
    state.currentEnchantmentIndex = index;
    const savedData = state.enchantmentList[state.currentEnchantmentIndex].data;
    try {
        state.enchantRecord = new EnchantRecord({});
        state.enchantRecord.importCustomData(savedData);
        // 更新选中属性
        updateSelectedPropertiesFromImport();
    } catch (e) {
        console.error('加载附魔失败:', e);
        alert('加载附魔失败');
        return;
    }

    // 重置展开的重复步骤组状态
    state.expandedGroups = {};

    // 更新存储的当前索引
    saveLastSelectedIndexToStorage();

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
}

// 更新附魔选择器
export function updateEnchantmentSelector() {
    const selector = document.getElementById('enchantmentSelector');
    if (!selector) return;

    // 清空现有选项
    selector.innerHTML = '';

    // 添加选项
    state.enchantmentList.forEach((item, index) => {
        const option = document.createElement('option');
        option.value = index;
        option.textContent = item.name;
        if (index === state.currentEnchantmentIndex) {
            option.selected = true;
        }
        selector.appendChild(option);
    });

    // 事件监听由 bindEvents 里的 bindEvent('enchantmentSelector', 'change', onEnchantmentSelectorChange) 负责，
    // 这里不能再挂 selector.onchange —— 两个监听器会让每次切换各跑一遍 switchToEnchantment（重复载入 + 重复重绘）

    // 确保选中当前附魔
    selector.value = state.currentEnchantmentIndex;
}
