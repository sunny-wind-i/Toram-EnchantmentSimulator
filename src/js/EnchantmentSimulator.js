import EnchantRecord from './modules/EnchantRecord.js';
import PropertyManager from './modules/PropertyManager.js';
import GameDefaults from './modules/GameDefaults.js';
import { attrNumToActualNum, actualNumToAttrNum, calAttrMaxLimit, calAttrMinLimit, calDoublePotlAttain } from './modules/PotentialCalculator.js';
import EquipmentType from './modules/EquipmentType.js';
import EnchantType from './modules/EnchantType.js';
import EnchantProperties from './modules/EnchantProperties.js';
import FormulaParser from './modules/FormulaParser.js';
import '../css/EnchantmentSimulator.css';

// 全局变量
let enchantRecord = null;
let propertyManager = null;
let selectedProperties = [];
let currentViewMode = 'value'; // change, value, potential, material
let selectedCell = null;
let currentQuantity = 1;
let copiedStepData = null;
let enchantmentList = []; // 存储附魔列表
let currentEnchantmentIndex = 0; // 当前选中的附魔索引
const PM = new PropertyManager();

// 初始化函数
function initializeApp() {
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

        propertyManager = new PropertyManager();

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

        console.log('附魔模拟器初始化完成', enchantRecord);
    } catch (error) {
        console.error('初始化附魔模拟器时出错:', error);
        // 即使在 MediaWiki 环境中出错，也尝试基本初始化
        try {
            propertyManager = new PropertyManager();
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

// 初始化附魔记录
function initializeEnchantRecord() {
    // 从本地存储加载附魔列表
    loadEnchantmentListFromStorage();

    // 如果有存储的附魔列表，加载当前选中的附魔
    if (enchantmentList.length > 0) {
        // 获取上次选中的附魔索引
        // localStorage 里可能存着非数字（旧数据/被手动改过），parseInt 会得到 NaN，
        // 而 Math.max(0, Math.min(NaN, n)) 的结果仍是 NaN —— 那样下面按索引取附魔就会抛错
        const lastSelectedIndex = localStorage.getItem('toram_enchant_last_selected');
        const parsedLastSelectedIndex = lastSelectedIndex !== null ? parseInt(lastSelectedIndex, 10) : 0;
        currentEnchantmentIndex = Number.isFinite(parsedLastSelectedIndex) ? parsedLastSelectedIndex : 0;
        currentEnchantmentIndex = Math.max(0, Math.min(currentEnchantmentIndex, enchantmentList.length - 1));

        // 加载选中的附魔
        try {
            const savedData = enchantmentList[currentEnchantmentIndex].data;
            enchantRecord = new EnchantRecord({});
            enchantRecord.importCustomData(savedData);
            // 更新选中属性
            updateSelectedPropertiesFromImport();
        } catch (e) {
            console.error('加载存储的附魔失败:', e);
            alert('加载存储的附魔数据时发生错误，将创建新的附魔。\n错误信息: ' + e.message);

            // 从列表中移除损坏的数据
            enchantmentList.splice(currentEnchantmentIndex, 1);

            // 如果列表为空，创建新的附魔记录
            if (enchantmentList.length === 0) {
                createNewEnchantRecord();
                // 保存到本地存储
                saveCurrentEnchantment();
            } else {
                // 否则加载第一个有效的附魔
                currentEnchantmentIndex = Math.min(currentEnchantmentIndex, enchantmentList.length - 1);
                const fallbackData = enchantmentList[currentEnchantmentIndex].data;
                try {
                    enchantRecord = new EnchantRecord({});
                    enchantRecord.importCustomData(fallbackData);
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
            localStorage.setItem('toram_enchant_last_selected', currentEnchantmentIndex.toString());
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

    enchantRecord = new EnchantRecord(config);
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

            enchantmentList = validList;
        } catch (e) {
            console.error('解析存储的附魔列表失败:', e);
            // 删除损坏的数据
            localStorage.removeItem('toram_enchant_list');
            enchantmentList = [];
        }
    } else {
        enchantmentList = [];
    }
}

// 保存附魔列表到本地存储
function saveEnchantmentListToStorage() {
    try {
        localStorage.setItem('toram_enchant_list', JSON.stringify(enchantmentList));
    } catch (e) {
        console.error('保存附魔列表到本地存储失败:', e);
    }
}

// 保存当前附魔到本地存储
function saveCurrentEnchantment() {
    try {
        // 导出当前附魔数据
        const exportedData = enchantRecord.exportCustomData();
        const enchantName = enchantRecord.getName();

        // 如果当前索引有效，更新现有条目，否则添加新条目
        if (currentEnchantmentIndex >= 0 && currentEnchantmentIndex < enchantmentList.length) {
            enchantmentList[currentEnchantmentIndex] = {
                name: enchantName,
                data: exportedData
            };
        } else {
            // 添加到列表末尾
            enchantmentList.push({
                name: enchantName,
                data: exportedData
            });
            currentEnchantmentIndex = enchantmentList.length - 1;
        }

        // 保存列表和当前索引
        saveEnchantmentListToStorage();
        localStorage.setItem('toram_enchant_last_selected', currentEnchantmentIndex.toString());
    } catch (e) {
        console.error('保存当前附魔失败:', e);
    }
}

// 创建新的附魔
function createNewEnchantment() {
    // 确定新附魔的名称
    let newName = "自定义附魔1";
    let counter = 1;

    // 检查是否有重复名称
    while (enchantmentList.some(item => item.name === newName)) {
        counter++;
        newName = `自定义附魔${counter}`;
    }

    // 创建新的附魔记录
    // 基础配置继承当前附魔（装备类型、等级、潜力、锻冶熟练度、铁砧、理解素材等），只有名称是新的，
    // 这样用户只需设置一次，之后新建附魔不用重复填写（当前无记录时才回退到 GameDefaults 默认值）
    const baseConfig = enchantRecord || {};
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

    enchantRecord = new EnchantRecord(config);

    // 清空选中属性
    selectedProperties = [];

    // 重置展开的重复步骤组状态
    expandedGroups = {};

    // 添加到列表并保存
    enchantmentList.push({
        name: newName,
        data: enchantRecord.exportCustomData()
    });

    currentEnchantmentIndex = enchantmentList.length - 1;
    saveEnchantmentListToStorage();
    localStorage.setItem('toram_enchant_last_selected', currentEnchantmentIndex.toString());

    // 更新显示
    updateDisplay();
    updateBasicInfoDisplay();
    updateTableHeader();
    updateEnchantmentSelector();
    updateSelectedPropertiesDisplay();
}

// 删除当前附魔
function deleteCurrentEnchantment() {
    if (enchantmentList.length <= 1) {
        showMessage('至少需要保留一个附魔');
        return;
    }

    if (!confirm(`确定要删除附魔"${enchantRecord.getName()}"吗？`)) {
        return;
    }

    // 从列表中删除
    enchantmentList.splice(currentEnchantmentIndex, 1);

    // 调整当前索引
    if (currentEnchantmentIndex >= enchantmentList.length) {
        currentEnchantmentIndex = enchantmentList.length - 1;
    }

    // 加载新的当前附魔
    if (enchantmentList.length > 0) {
        const savedData = enchantmentList[currentEnchantmentIndex].data;
        try {
            enchantRecord = new EnchantRecord({});
            enchantRecord.importCustomData(savedData);
        } catch (e) {
            console.error('加载附魔失败:', e);
            createNewEnchantRecord();
            currentEnchantmentIndex = 0;
            enchantmentList = [{
                name: enchantRecord.getName(),
                data: enchantRecord.exportCustomData()
            }];
        }
    } else {
        createNewEnchantRecord();
        currentEnchantmentIndex = 0;
        enchantmentList = [{
            name: enchantRecord.getName(),
            data: enchantRecord.exportCustomData()
        }];
    }

    // 保存并更新显示
    saveEnchantmentListToStorage();
    localStorage.setItem('toram_enchant_last_selected', currentEnchantmentIndex.toString());

    // 重新加载选中的属性以确保表头正确显示
    selectedProperties = [...enchantRecord.getSelectedProperties()];
    updateDisplay();
    updateBasicInfoDisplay();
    updateTableHeader(); // 确保表头更新
    updateEnchantmentSelector();

}

// 切换到指定附魔
function switchToEnchantment(index) {
    // 非整数索引必须挡住：NaN 与任何数比较都是 false，只写范围判断拦不住，
    // 会让 currentEnchantmentIndex 变成 NaN 并被写进 localStorage
    if (!Number.isInteger(index) || index < 0 || index >= enchantmentList.length) {
        return;
    }

    // 保存当前附魔
    saveCurrentEnchantment();

    // 切换到新附魔
    currentEnchantmentIndex = index;
    const savedData = enchantmentList[currentEnchantmentIndex].data;
    try {
        enchantRecord = new EnchantRecord({});
        enchantRecord.importCustomData(savedData);
        // 更新选中属性
        updateSelectedPropertiesFromImport();
    } catch (e) {
        console.error('加载附魔失败:', e);
        alert('加载附魔失败');
        return;
    }

    // 重置展开的重复步骤组状态
    expandedGroups = {};

    // 更新存储的当前索引
    localStorage.setItem('toram_enchant_last_selected', currentEnchantmentIndex.toString());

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
function updateEnchantmentSelector() {
    const selector = document.getElementById('enchantmentSelector');
    if (!selector) return;

    // 清空现有选项
    selector.innerHTML = '';

    // 添加选项
    enchantmentList.forEach((item, index) => {
        const option = document.createElement('option');
        option.value = index;
        option.textContent = item.name;
        if (index === currentEnchantmentIndex) {
            option.selected = true;
        }
        selector.appendChild(option);
    });

    // 事件监听由 bindEvents 里的 bindEvent('enchantmentSelector', 'change', onEnchantmentSelectorChange) 负责，
    // 这里不能再挂 selector.onchange —— 两个监听器会让每次切换各跑一遍 switchToEnchantment（重复载入 + 重复重绘）

    // 确保选中当前附魔
    selector.value = currentEnchantmentIndex;
}

// ==================== 导入导出功能 ====================

// 导入数据 - 打开导入弹窗
function importData() {
    const modal = document.getElementById('importModal');
    modal.classList.remove('hidden');

    // 重置弹窗状态
    document.getElementById('importTextarea').value = '';
    document.getElementById('importFileName').textContent = '';
    document.getElementById('importFileInput').value = '';
    document.getElementById('importPreviewSection').classList.add('hidden');
    document.getElementById('importDropZone').classList.remove('drag-over');
    document.getElementById('importDragOverlay').classList.add('hidden');

    // 重置预览输入字段为默认值
    resetImportPreviewFields();

    // 清除之前存储的解析数据
    window._importParsedData = null;

    // 弹窗内容滚动到顶部，方便用户查看
    const modalContent = modal.querySelector('.modal-content');
    if (modalContent) {
        modalContent.scrollTop = 0;
    }
}

/**
 * 重置导入预览中的所有输入字段为默认值
 */
function resetImportPreviewFields() {
    const defaults = getImportDefaultConfig();

    // 附魔名称（选填：留空会自动起名，不用手写）
    const defaultName = getDefaultImportName();
    const nameInput = document.getElementById('importPreviewName');
    if (nameInput) {
        nameInput.value = '';
        nameInput.placeholder = `可留空，默认命名为「${defaultName}」`;
    }
    const nameStatus = document.getElementById('importPreviewNameStatus');
    if (nameStatus) {
        nameStatus.className = 'import-status-icon no-data';
        nameStatus.textContent = '⚠';
        nameStatus.dataset.tooltip = `未解析到附魔名称，留空将自动命名为「${defaultName}」`;
    }

    // 装备类型
    const equipmentTypeSelect = document.getElementById('importPreviewEquipmentType');
    if (equipmentTypeSelect) {
        equipmentTypeSelect.value = defaults.equipmentType === EquipmentType.EQUIPMENT_TYPE_WEAPON ? 'weapon' : 'armor';
    }
    updateImportPreviewStatus('importPreviewEquipmentTypeStatus', false, '未解析到装备类型，将使用默认值');

    // 玩家等级
    const playerLevelInput = document.getElementById('importPreviewPlayerLevel');
    if (playerLevelInput) playerLevelInput.value = defaults.playerLevel;
    updateImportPreviewStatus('importPreviewPlayerLevelStatus', false, '未解析到玩家等级，将使用默认值');

    // 装备潜力
    const potentialInput = document.getElementById('importPreviewEquipmentPotential');
    if (potentialInput) potentialInput.value = defaults.equipmentPotential;
    updateImportPreviewStatus('importPreviewEquipmentPotentialStatus', false, '未解析到装备潜力，将使用默认值');

    // 基础潜力
    const basePotentialInput = document.getElementById('importPreviewBasePotential');
    if (basePotentialInput) basePotentialInput.value = defaults.baseEquipmentPotential;
    updateImportPreviewStatus('importPreviewBasePotentialStatus', false, '未解析到基础潜力，将使用默认值');

    // 锻冶熟练度
    const smithingInput = document.getElementById('importPreviewSmithingLevel');
    if (smithingInput) smithingInput.value = defaults.smithingLevel;
    updateImportPreviewStatus('importPreviewSmithingLevelStatus', false, '未解析到锻冶熟练度，将使用默认值');

    // 铁砧技能等级
    const anvilInput = document.getElementById('importPreviewAnvilLevel');
    if (anvilInput) anvilInput.value = defaults.anvilLevel;
    updateImportPreviewStatus('importPreviewAnvilLevelStatus', false, '未解析到铁砧技能等级，将使用默认值');

    // 大师II等级
    const masterInput = document.getElementById('importPreviewMasterEnhancement2Level');
    if (masterInput) masterInput.value = defaults.masterEnhancement2Level;
    updateImportPreviewStatus('importPreviewMasterEnhancement2LevelStatus', false, '未解析到大师II等级，将使用默认值');

    // 理解技能
    const understandingFields = [
        { id: 'importPreviewUnderstandingMetal', key: 'metal', label: '金属' },
        { id: 'importPreviewUnderstandingCloth', key: 'cloth', label: '布料' },
        { id: 'importPreviewUnderstandingBeast', key: 'beast', label: '兽品' },
        { id: 'importPreviewUnderstandingWood', key: 'wood', label: '木材' },
        { id: 'importPreviewUnderstandingMedicine', key: 'medicine', label: '药品' },
        { id: 'importPreviewUnderstandingMana', key: 'mana', label: '魔素' }
    ];

    understandingFields.forEach(field => {
        const input = document.getElementById(field.id);
        if (input) input.value = defaults.understandingSkills[field.key];
        updateImportPreviewStatus(field.id + 'Status', false, `未解析到理解${field.label}等级，将使用默认值`);
    });

    // 重置最终结果预览
    const finalResultContainer = document.getElementById('importPreviewFinalResult');
    if (finalResultContainer) {
        finalResultContainer.textContent = '';
    }
}

// 关闭导入弹窗
function closeImportModal() {
    document.getElementById('importModal').classList.add('hidden');
}

// 导出数据 - 打开导出弹窗
function exportData() {
    const modal = document.getElementById('exportModal');
    modal.classList.remove('hidden');
}

// 关闭导出弹窗
function closeExportModal() {
    document.getElementById('exportModal').classList.add('hidden');
}

// ==================== 导入解析逻辑 ====================

/**
 * 尝试解析导入的文本，按顺序尝试三种解析方式
 * @param {string} text - 要解析的文本
 * @returns {Object|null} 解析结果对象，如果全部失败则返回null
 */
function tryParseImportText(text) {
    // 方法1: 尝试用原本方法解析（自定义编码格式）
    try {
        const tempRecord = new EnchantRecord({});
        tempRecord.importCustomData(text);
        // 解析成功，返回结果
        console.log('方法1 解析成功');
        return {
            method: 'original',
            record: tempRecord,
            hasFullInfo: true, // 原本方法包含所有信息
            missingFields: []
        };
    } catch (e) {
        // 解析失败，继续尝试下一种方法
        console.log('方法1 解析失败:', e.message);
    }

    // 方法2: 尝试用布偶的魔法书 JSON 格式解析
    try {
        const parsed = JSON.parse(text);
        // 检查是否是布偶的魔法书格式
        if (parsed && typeof parsed === 'object' && parsed.equipment && Array.isArray(parsed.equipment.steps)) {
            // 解析布偶JSON格式
            const cyteriaData = parsed;
            const equipment = cyteriaData.equipment;

            // 从布偶JSON中提取基础信息
            const config = getImportDefaultConfig();

            // 装备类型：布偶中的 fieldType (0=武器, 1=防具)
            if (equipment.fieldType !== undefined) {
                config.equipmentType = equipment.fieldType === 1
                    ? EquipmentType.EQUIPMENT_TYPE_ARMOR
                    : EquipmentType.EQUIPMENT_TYPE_WEAPON;
            }
            // 玩家等级：布偶中没有，使用默认值
            // 装备潜力：布偶中的 originalPotential
            if (equipment.originalPotential !== undefined) {
                config.equipmentPotential = equipment.originalPotential;
            }
            // 基础潜力：布偶中的 basePotential
            if (equipment.basePotential !== undefined) {
                config.baseEquipmentPotential = equipment.basePotential;
            }

            // 附魔名称
            if (cyteriaData.name) {
                config.name = cyteriaData.name;
            }

            // 创建临时记录
            const tempRecord = new EnchantRecord(config);

            // 解析步骤
            const allPropertyIds = new Set();
            const stepDataList = [];

            equipment.steps.forEach((step, stepIndex) => {
                if (!step.stats || step.stats.length === 0) return;

                // 处理 type: 1 的分步步骤 - 重复分步附魔
                if (step.type === 1) {
                    // type: 1 表示重复分步步骤，步长由 step 控制
                    // 例如：当前值=1，value=26，step=2，则生成步骤：1→3→5→7→...→27（每次+2）
                    // type: 1 的步骤最多只有一条属性
                    const stepSize = step.step || 1; // 步长

                    step.stats.forEach(stat => {
                        // 解析属性
                        let propertyId = null;
                        let isElement = false;
                        let elementMappings = [];

                        if (EnchantProperties.isCyteriaElementBase(stat.base)) {
                            elementMappings = EnchantProperties.mapCyteriaElementsToSystem(
                                [stat],
                                equipment.isOriginalElement || false
                            );
                            isElement = true;
                        } else {
                            propertyId = EnchantProperties.getPropertyIdByCyteriaMapping(stat.base, stat.type);
                        }

                        if (!propertyId && !isElement) return;

                        // 计算需要生成的步骤数量
                        // type: 1 表示重复分步步骤，每次附魔的变化值固定为 stepSize
                        // 例如：value=26，step=2，则生成 13 个步骤，每个步骤的变化值都是 +2
                        const targetValue = Math.abs(stat.value);
                        const sign = stat.value >= 0 ? 1 : -1;
                        const stepsCount = Math.ceil(targetValue / stepSize);
                        const fixedStepValue = stepSize * sign; // 每次附魔的变化值固定为 stepSize

                        for (let s = 0; s < stepsCount; s++) {
                            const singleStepEnchantments = [];

                            if (isElement) {
                                elementMappings.forEach(mapping => {
                                    singleStepEnchantments.push({
                                        propertyId: mapping.propertyId,
                                        value: mapping.value
                                    });
                                    allPropertyIds.add(mapping.propertyId);
                                });
                            } else {
                                singleStepEnchantments.push({
                                    propertyId: propertyId,
                                    value: fixedStepValue
                                });
                                allPropertyIds.add(propertyId);
                            }

                            if (singleStepEnchantments.length > 0) {
                                stepDataList.push(singleStepEnchantments);
                            }
                        }
                    });
                } else {
                    // type: 0 的普通步骤：所有 stat 合并为一步
                    const stepEnchantments = [];

                    step.stats.forEach(stat => {
                        // 先检查是否是属性觉醒元素
                        if (EnchantProperties.isCyteriaElementBase(stat.base)) {
                            // 属性觉醒特殊处理
                            const elementMappings = EnchantProperties.mapCyteriaElementsToSystem(
                                [stat],
                                equipment.isOriginalElement || false
                            );
                            elementMappings.forEach(mapping => {
                                stepEnchantments.push(mapping);
                                allPropertyIds.add(mapping.propertyId);
                            });
                        } else {
                            // 普通属性，通过映射查找
                            const propertyId = EnchantProperties.getPropertyIdByCyteriaMapping(stat.base, stat.type);
                            if (propertyId) {
                                stepEnchantments.push({
                                    propertyId: propertyId,
                                    value: stat.value
                                });
                                allPropertyIds.add(propertyId);
                            }
                        }
                    });

                    if (stepEnchantments.length > 0) {
                        stepDataList.push(stepEnchantments);
                    }
                }
            });

            // 设置选中的属性
            const selectedProps = [];
            allPropertyIds.forEach(propId => {
                const prop = propertyManager.getProperty(propId);
                if (prop) {
                    selectedProps.push(prop);
                }
            });
            tempRecord.setSelectedProperties(selectedProps);

            // 添加步骤
            stepDataList.forEach(stepEnchantments => {
                const stepData = {
                    enchantments: stepEnchantments.map(e => ({
                        property: propertyManager.getProperty(e.propertyId),
                        value: e.value
                    }))
                };
                tempRecord.addEnchantmentStep(stepData);
            });

            // 确定缺失的字段
            const missingFields = [];
            if (equipment.fieldType === undefined) missingFields.push('equipmentType');
            if (!equipment.originalPotential) missingFields.push('equipmentPotential');
            if (!equipment.basePotential) missingFields.push('baseEquipmentPotential');
            // 布偶JSON中没有以下字段
            missingFields.push('playerLevel');
            missingFields.push('smithingLevel');
            missingFields.push('anvilLevel');
            missingFields.push('masterEnhancement2Level');
            missingFields.push('understandingSkills');

            console.log('方法2 解析成功');
            return {
                method: 'cyteria',
                record: tempRecord,
                hasFullInfo: false,
                missingFields: missingFields,
                rawData: parsed
            };
        }
    } catch (e) {
        console.log('方法2 解析失败:', e.message);
    }

    // 方法3: 尝试用附魔公式文本解析
    try {
        if (text && text.length > 0) {
            const parser = new FormulaParser();
            const parseResult = parser.parse(text);

            if (parseResult && parseResult.steps.length > 0) {
                // 解析成功，创建 EnchantRecord
                const config = parser.convertToConfig(parseResult);
                const tempRecord = new EnchantRecord(config);

                // 设置选中的属性
                const allPropertyIds = new Set();
                parseResult.steps.forEach(step => {
                    step.enchantments.forEach(enchant => {
                        allPropertyIds.add(enchant.propertyId);
                    });
                });

                const selectedProps = [];
                allPropertyIds.forEach(propId => {
                    const prop = propertyManager.getProperty(propId);
                    if (prop) {
                        selectedProps.push(prop);
                    }
                });
                tempRecord.setSelectedProperties(selectedProps);

                // 添加步骤
                config.stepData.forEach(stepData => {
                    const step = {
                        enchantments: stepData.enchantments.map(e => ({
                            property: propertyManager.getProperty(e.propertyId),
                            value: e.value
                        }))
                    };
                    tempRecord.addEnchantmentStep(step);
                });

                // 确定缺失的字段
                const missingFields = [];
                if (!parseResult.equipmentType) missingFields.push('equipmentType');
                if (!parseResult.equipmentPotential) missingFields.push('equipmentPotential');
                if (!parseResult.baseEquipmentPotential) missingFields.push('baseEquipmentPotential');
                if (!parseResult.playerLevel) missingFields.push('playerLevel');
                if (!parseResult.smithingLevel) missingFields.push('smithingLevel');
                if (!parseResult.anvilLevel) missingFields.push('anvilLevel');
                if (!parseResult.masterEnhancement2Level) missingFields.push('masterEnhancement2Level');
                // understandingSkills 不再整体判断缺失，改为逐字段判断
                // 保存原始解析结果中的 understandingSkills 供后续逐字段判断使用
                window._importParsedUnderstandingSkills = parseResult.understandingSkills;

                // 覆盖 tempRecord 中的 understandingSkills 为原始解析结果（保留 null 值）
                // 因为 EnchantRecord 构造函数会将 null 替换为默认值 10
                if (parseResult.understandingSkills) {
                    tempRecord.understandingSkills = {
                        metal: parseResult.understandingSkills.metal ?? null,
                        cloth: parseResult.understandingSkills.cloth ?? null,
                        beast: parseResult.understandingSkills.beast ?? null,
                        wood: parseResult.understandingSkills.wood ?? null,
                        medicine: parseResult.understandingSkills.medicine ?? null,
                        mana: parseResult.understandingSkills.mana ?? null
                    };
                } else {
                    tempRecord.understandingSkills = null;
                }

                console.log('方法3 解析成功');
                return {
                    method: 'formula',
                    record: tempRecord,
                    hasFullInfo: missingFields.length === 0,
                    missingFields: missingFields,
                    rawData: text
                };
            }
        }
    } catch (e) {
        console.log('方法3 解析失败:', e.message);
    }

    // 所有方法都失败
    console.log('所有3种解析方法均失败，无法识别导入数据格式');
    return null;
}

/**
 * 获取导入数据的默认值
 * @returns {Object} 默认配置对象
 */
function getImportDefaultConfig() {
    return {
        equipmentType: EquipmentType.EQUIPMENT_TYPE_WEAPON,
        playerLevel: GameDefaults.PLAYER_LEVEL,
        equipmentPotential: GameDefaults.EQUIPMENT_POTENTIAL,
        baseEquipmentPotential: GameDefaults.BASE_EQUIPMENT_POTENTIAL,
        smithingLevel: GameDefaults.SMITHING_LEVEL,
        anvilLevel: GameDefaults.ANVIL_LEVEL,
        masterEnhancement2Level: GameDefaults.MASTER_ENHANCEMENT_2_LEVEL,
        // 导入预览中的理解素材默认值（方法1和方法2使用实际附魔计算默认值）
        understandingSkills: {
            metal: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
            cloth: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
            beast: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
            wood: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
            medicine: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
            mana: GameDefaults.UNDERSTANDING_SKILL_LEVEL
        }
    };
}

/**
 * 更新导入预览中的状态图标
 * @param {string} fieldId - 字段ID
 * @param {boolean} hasData - 是否有数据
 * @param {string} tooltipText - 提示文本（可选）
 */
function updateImportPreviewStatus(fieldId, hasData, tooltipText) {
    const statusEl = document.getElementById(fieldId);
    if (statusEl) {
        statusEl.className = 'import-status-icon ' + (hasData ? 'has-data' : 'no-data');
        statusEl.textContent = hasData ? '✓' : '⚠';
        if (!hasData) {
            statusEl.dataset.tooltip = tooltipText || '未解析到该数据，将使用默认值，可自行修改';
        } else {
            delete statusEl.dataset.tooltip;
        }
    }
}

/**
 * 填充导入预览信息
 * @param {Object} parseResult - 解析结果
 */
function fillImportPreview(parseResult) {
    const previewSection = document.getElementById('importPreviewSection');
    previewSection.classList.remove('hidden');

    // 获取默认配置
    const defaults = getImportDefaultConfig();

    // 根据解析方法获取数据
    let record = parseResult.record;
    let missingFields = parseResult.missingFields || [];

    // 附魔名称（选填：留空会自动起名，不用手写）
    // 方法3（附魔公式文本）解析时不会包含名称，输入框留空即可（导入时自动命名为「导入附魔N」）
    // 方法1（原本格式）和方法2（布偶JSON）可能包含名称，有则填入
    const nameInput = document.getElementById('importPreviewName');
    const nameStatus = document.getElementById('importPreviewNameStatus');
    // 名称已改成选填：把 HTML 里那个红色 * 收起来（wiki 上的 HTML 是旧版，所以用 JS 隐藏，两边都干净）
    const nameRequiredMark = document.querySelector('.import-name-required');
    if (nameRequiredMark) {
        nameRequiredMark.style.display = 'none';
    }
    const isFormulaMethod = parseResult.method === 'formula';
    if (record && record.getName && !isFormulaMethod) {
        nameInput.value = record.getName();
        nameStatus.className = 'import-status-icon has-data';
        nameStatus.textContent = '✓';
        delete nameStatus.dataset.tooltip;
    } else {
        const defaultName = getDefaultImportName();
        nameInput.value = '';
        nameInput.placeholder = `可留空，默认命名为「${defaultName}」`;
        nameStatus.className = 'import-status-icon no-data';
        nameStatus.textContent = '⚠';
        nameStatus.dataset.tooltip = `未解析到附魔名称，留空将自动命名为「${defaultName}」`;
    }

    // 监听名称输入变化，实时更新状态（使用命名函数避免重复绑定）
    if (!nameInput._nameInputBound) {
        nameInput.addEventListener('input', function onNameInput() {
            const status = document.getElementById('importPreviewNameStatus');
            if (this.value.trim()) {
                status.className = 'import-status-icon has-data';
                status.textContent = '✓';
                delete status.dataset.tooltip;
            } else {
                const defaultName = getDefaultImportName();
                status.className = 'import-status-icon no-data';
                status.textContent = '⚠';
                status.dataset.tooltip = `留空将自动命名为「${defaultName}」`;
            }
        });
        nameInput._nameInputBound = true;
    }

    // 装备类型
    const equipmentTypeSelect = document.getElementById('importPreviewEquipmentType');
    const hasEquipmentType = record && record.equipmentType && !missingFields.includes('equipmentType');
    equipmentTypeSelect.value = hasEquipmentType
        ? (record.equipmentType === EquipmentType.EQUIPMENT_TYPE_WEAPON ? 'weapon' : 'armor')
        : (defaults.equipmentType === EquipmentType.EQUIPMENT_TYPE_WEAPON ? 'weapon' : 'armor');
    updateImportPreviewStatus('importPreviewEquipmentTypeStatus', hasEquipmentType, '未解析到装备类型，将使用默认值');

    // 玩家等级
    const playerLevelInput = document.getElementById('importPreviewPlayerLevel');
    const hasPlayerLevel = record && record.playerLevel !== undefined && !missingFields.includes('playerLevel');
    playerLevelInput.value = hasPlayerLevel ? record.playerLevel : defaults.playerLevel;
    updateImportPreviewStatus('importPreviewPlayerLevelStatus', hasPlayerLevel, '未解析到玩家等级，将使用默认值');

    // 装备潜力
    const potentialInput = document.getElementById('importPreviewEquipmentPotential');
    const hasPotential = record && record.equipmentPotential !== undefined && !missingFields.includes('equipmentPotential');
    potentialInput.value = hasPotential ? record.equipmentPotential : defaults.equipmentPotential;
    updateImportPreviewStatus('importPreviewEquipmentPotentialStatus', hasPotential, '未解析到装备潜力，将使用默认值');

    // 基础潜力
    const basePotentialInput = document.getElementById('importPreviewBasePotential');
    const hasBasePotential = record && record.baseEquipmentPotential !== undefined && !missingFields.includes('baseEquipmentPotential');
    basePotentialInput.value = hasBasePotential ? record.baseEquipmentPotential : defaults.baseEquipmentPotential;
    updateImportPreviewStatus('importPreviewBasePotentialStatus', hasBasePotential, '未解析到基础潜力，将使用默认值');

    // 锻冶熟练度
    const smithingInput = document.getElementById('importPreviewSmithingLevel');
    const hasSmithing = record && record.smithingLevel !== undefined && !missingFields.includes('smithingLevel');
    smithingInput.value = hasSmithing ? record.smithingLevel : defaults.smithingLevel;
    updateImportPreviewStatus('importPreviewSmithingLevelStatus', hasSmithing, '未解析到锻冶熟练度，将使用默认值');

    // 铁砧技能等级
    const anvilInput = document.getElementById('importPreviewAnvilLevel');
    const hasAnvil = record && record.anvilLevel !== undefined && !missingFields.includes('anvilLevel');
    anvilInput.value = hasAnvil ? record.anvilLevel : defaults.anvilLevel;
    updateImportPreviewStatus('importPreviewAnvilLevelStatus', hasAnvil, '未解析到铁砧技能等级，将使用默认值');

    // 大师II等级
    const masterInput = document.getElementById('importPreviewMasterEnhancement2Level');
    const hasMaster = record && record.masterEnhancement2Level !== undefined && !missingFields.includes('masterEnhancement2Level');
    masterInput.value = hasMaster ? record.masterEnhancement2Level : defaults.masterEnhancement2Level;
    updateImportPreviewStatus('importPreviewMasterEnhancement2LevelStatus', hasMaster, '未解析到大师II等级，将使用默认值');

    // 理解技能
    const understandingFields = [
        { id: 'importPreviewUnderstandingMetal', key: 'metal', label: '金属' },
        { id: 'importPreviewUnderstandingCloth', key: 'cloth', label: '布料' },
        { id: 'importPreviewUnderstandingBeast', key: 'beast', label: '兽品' },
        { id: 'importPreviewUnderstandingWood', key: 'wood', label: '木材' },
        { id: 'importPreviewUnderstandingMedicine', key: 'medicine', label: '药品' },
        { id: 'importPreviewUnderstandingMana', key: 'mana', label: '魔素' }
    ];

    understandingFields.forEach(field => {
        const input = document.getElementById(field.id);
        const statusId = field.id + 'Status';
        // 检查原始解析结果中该字段是否为 null（未解析到）
        // 对于方法3（formula），使用 _importParsedUnderstandingSkills 中的原始 null 值判断
        // 对于其他方法，使用 record.understandingSkills 中的值判断
        let isFieldParsed = false;
        let defaultValue = defaults.understandingSkills[field.key];
        if (parseResult.method === 'formula') {
            // 方法3：检查原始解析结果中该字段是否为 null
            isFieldParsed = window._importParsedUnderstandingSkills !== null
                && window._importParsedUnderstandingSkills[field.key] !== null;
            // 方法3未解析到的字段使用公式导入默认值（表示未点技能）
            defaultValue = GameDefaults.FORMULA_IMPORT_UNDERSTANDING_SKILL_LEVEL;
        } else {
            // 其他方法：使用 record 中的值判断
            isFieldParsed = record && record.understandingSkills
                && record.understandingSkills[field.key] !== undefined
                && !missingFields.includes('understandingSkills');
        }
        input.value = isFieldParsed ? record.understandingSkills[field.key] : defaultValue;
        updateImportPreviewStatus(statusId, isFieldParsed, `未解析到理解${field.label}等级，将使用默认值`);
    });

    // 最终附魔结果预览（包含成功率和步骤）
    const finalResultContainer = document.getElementById('importPreviewFinalResult');
    if (record && record.enchantmentSteps && record.enchantmentSteps.length > 0) {
        // 复用 updateResultDisplay 中的逻辑来生成步骤文本
        let resultText = '';

        // 顶部属性总览
        const finalProperties = record.getFinalProperties();
        let propertyOverview = '附魔结果';
        const allProperties = record.getSelectedProperties();
        allProperties.forEach(property => {
            const value = finalProperties[property.id];
            if (value !== 0) {
                const actualValue = attrNumToActualNum(property, value);
                if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                    propertyOverview += `｜${property.nameChsAbbr}`;
                } else {
                    const sign = actualValue > 0 ? '+' : '';
                    propertyOverview += `｜${property.nameChsAbbr}${sign}${actualValue}${property.isPercentage ? '%' : ''}`;
                }
            }
        });
        resultText += propertyOverview + '\n\n';

        // 附魔步骤（与 updateResultDisplay 中相同的逻辑）
        let validStepIndex = 1;
        let i = 0;
        while (i < record.enchantmentSteps.length) {
            const currentStep = record.enchantmentSteps[i];

            // 跳过空步骤、无效步骤和被忽略的步骤
            if (!currentStep.isValid || currentStep.enchantments.every(e => e.value === 0) || currentStep.isIgnored) {
                i++;
                continue;
            }

            // 预读后续步骤，查找连续的重复步骤
            let repeatCount = 1;
            let j = i + 1;
            while (j < record.enchantmentSteps.length) {
                const nextStep = record.enchantmentSteps[j];
                if (!nextStep.isValid || nextStep.enchantments.every(e => e.value === 0) || nextStep.isIgnored) {
                    j++;
                    continue;
                }
                if (areStepsEqual(currentStep, nextStep)) {
                    repeatCount++;
                    j++;
                } else {
                    break;
                }
            }

            if (repeatCount > 1) {
                // 分次附
                resultText += `${validStepIndex}. 分次附、每次附`;
                const enchantments = currentStep.enchantments.filter(enchant => enchant.value !== 0);
                const enchantmentText = enchantments
                    .map(enchant => {
                        const property = enchant.property;
                        const actualValue = attrNumToActualNum(property, enchant.value);
                        if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                            return `${property.nameChsAbbr}`;
                        } else {
                            const sign = actualValue >= 0 ? '+' : '';
                            return `${property.nameChsAbbr}${sign}${actualValue}${property.isPercentage ? '%' : ''}`;
                        }
                    })
                    .join('、');
                resultText += enchantmentText;

                resultText += `、直到`;
                let lastValidStep = null;
                for (let k = j - 1; k >= i; k--) {
                    const step = record.enchantmentSteps[k];
                    if (step.isValid && !step.isIgnored && !step.enchantments.every(e => e.value === 0)) {
                        lastValidStep = step;
                        break;
                    }
                }
                const finalEnchantments = enchantments
                    .map(enchant => {
                        const property = enchant.property;
                        const finalValue = lastValidStep.currentProperties[property.id] || 0;
                        const actualFinalValue = attrNumToActualNum(property, finalValue);
                        if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                            return `${property.nameChsAbbr}`;
                        } else {
                            const sign = actualFinalValue >= 0 ? '+' : '';
                            return `${property.nameChsAbbr}${sign}${actualFinalValue}${property.isPercentage ? '%' : ''}`;
                        }
                    })
                    .join('、');
                resultText += finalEnchantments;
                resultText += `｜${lastValidStep.postEnchantmentPotential}pt\n`;
                validStepIndex++;
                i = j;
            } else {
                // 单个步骤
                resultText += `${validStepIndex}. 附 `;
                const enchantments = currentStep.enchantments.filter(enchant => enchant.value !== 0);
                const enchantmentText = enchantments
                    .map(enchant => {
                        const property = enchant.property;
                        const currentValue = currentStep.currentProperties[property.id] || 0;
                        const actualCurrentValue = attrNumToActualNum(property, currentValue);
                        if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                            return `${property.nameChsAbbr}`;
                        } else {
                            const sign = actualCurrentValue >= 0 ? '+' : '';
                            return `${property.nameChsAbbr}${sign}${actualCurrentValue}${property.isPercentage ? '%' : ''}`;
                        }
                    })
                    .join('｜');
                resultText += enchantmentText;
                resultText += `｜${currentStep.postEnchantmentPotential}pt\n`;
                validStepIndex++;
                i++;
            }
        }

        // 成功率
        resultText += '\n';
        if (record.finalSingleSuccessRate !== null) {
            let singleRateText = Math.round(record.finalSingleSuccessRate);
            if (singleRateText > 999) {
                singleRateText = '>999';
            }
            resultText += `单条成功率｜${singleRateText}%`;
        } else {
            resultText += `单条成功率｜N/A`;
        }

        finalResultContainer.textContent = resultText;
    } else {
        finalResultContainer.textContent = '（暂无步骤数据，具体解析待实现）';
    }

    // 保存解析结果供后续导入使用
    window._importParsedData = {
        parseResult: parseResult,
        defaults: defaults
    };

    // 绑定实时预览更新事件
    bindImportPreviewEvents();
}

/**
 * 读取输入框里的整数，读不到合法数字时用默认值
 * 不能用 parseInt(v) || 默认值 —— 那把合法的 0 也当成“读不到”（铁砧等级、熟练度、理解技能都可以是 0）
 * 也不能用 ?? —— parseInt('') 得到的是 NaN 而不是 null/undefined，?? 拦不住
 */
function readIntegerInput(elementId, defaultValue) {
    const element = document.getElementById(elementId);
    const parsed = element ? parseInt(element.value, 10) : NaN;
    return Number.isFinite(parsed) ? parsed : defaultValue;
}

// 导入预览里「理解技能等级」的快捷填充：一键把 6 个素材技能等级改成 0 或 10
// 按钮由 JS 动态插进那个小节的标题行（wiki 上的 HTML 是旧版、没有这段标记，用 JS 插才能一起生效）
function setupImportUnderstandingQuickFill() {
    const inputIds = ['importPreviewUnderstandingMetal', 'importPreviewUnderstandingCloth', 'importPreviewUnderstandingBeast',
        'importPreviewUnderstandingWood', 'importPreviewUnderstandingMedicine', 'importPreviewUnderstandingMana'];
    const inputs = inputIds.map(id => document.getElementById(id));
    const firstInput = inputs[0];
    if (!firstInput || !firstInput.parentElement) return;   // 页面里没有导入预览 → 跳过

    // 找到「理解技能等级」那个小节（input 所在的网格 → 小节 → 标题 h4）
    const grid = firstInput.closest('.import-preview-grid');
    const subsection = grid ? grid.parentElement : null;
    const header = subsection ? subsection.querySelector('h4') : null;
    if (!grid || !subsection || !header) return;
    if (header.classList.contains('import-understanding-header')) return;   // 已经插过了

    // 一次点击把 6 个等级一起改掉；只派发一次 input 事件，避免重复算 6 遍预览
    const applyAll = (value) => {
        inputs.forEach(input => {
            if (input) {
                input.value = String(value);
            }
        });
        firstInput.dispatchEvent(new Event('input', { bubbles: true }));
        showMessage(`理解技能等级已全部设为 ${value}`);
    };

    header.classList.add('import-understanding-header');

    const quickFill = document.createElement('span');
    quickFill.className = 'import-understanding-quickfill';

    [['全部 0', 0], ['全部 10', 10]].forEach(([label, value]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = label;
        btn.title = `把 6 个理解技能等级都设为 ${value}`;
        btn.addEventListener('click', () => applyAll(value));
        quickFill.appendChild(btn);
    });

    header.appendChild(quickFill);
}

// 导入时的默认附魔名称：导入附魔1、导入附魔2…（挑一个没被占用的）
// 名称改成选填后，留空就用它，避免每次都手写；也不会和已有附魔撞名（撞名会弹"是否覆盖"）
function getDefaultImportName() {
    let counter = 1;
    let name = `导入附魔${counter}`;
    while (enchantmentList.some(item => item.name === name)) {
        counter++;
        name = `导入附魔${counter}`;
    }
    return name;
}

/**
 * 绑定导入预览中的实时更新事件
 * 当用户修改任何参数时，实时重新生成附魔结果预览
 */
function bindImportPreviewEvents() {
    // 需要监听变化的输入框ID列表
    const previewFieldIds = [
        'importPreviewName',
        'importPreviewEquipmentType',
        'importPreviewPlayerLevel',
        'importPreviewEquipmentPotential',
        'importPreviewBasePotential',
        'importPreviewSmithingLevel',
        'importPreviewAnvilLevel',
        'importPreviewMasterEnhancement2Level',
        'importPreviewUnderstandingMetal',
        'importPreviewUnderstandingCloth',
        'importPreviewUnderstandingBeast',
        'importPreviewUnderstandingWood',
        'importPreviewUnderstandingMedicine',
        'importPreviewUnderstandingMana'
    ];

    // 为每个字段绑定input和change事件
    // 本函数每次解析数据后都会被调用，同一个元素只能绑定一次，
    // 否则监听器会不断累积（每解析一次就多挂 2 个，改一次参数就重复跑多遍预览计算）
    previewFieldIds.forEach(fieldId => {
        const element = document.getElementById(fieldId);
        if (element && !element._previewBound) {
            // 使用input事件实现实时更新（每次按键都触发）
            element.addEventListener('input', function () {
                updateImportPreviewResult();
            });
            // 使用change事件确保最终值被捕获（特别是select和手动输入完成时）
            element.addEventListener('change', function () {
                updateImportPreviewResult();
            });
            element._previewBound = true;
        }
    });
}

/**
 * 根据导入预览中当前修改后的参数值，实时重新生成附魔结果预览
 */
function updateImportPreviewResult() {
    const parsedData = window._importParsedData;
    if (!parsedData || !parsedData.parseResult || !parsedData.parseResult.record) {
        return;
    }

    const finalResultContainer = document.getElementById('importPreviewFinalResult');
    if (!finalResultContainer) return;

    try {
        // 获取预览中用户修改后的值
        const equipmentType = document.getElementById('importPreviewEquipmentType').value;
        const playerLevel = readIntegerInput('importPreviewPlayerLevel', GameDefaults.PLAYER_LEVEL);
        const equipmentPotential = readIntegerInput('importPreviewEquipmentPotential', GameDefaults.EQUIPMENT_POTENTIAL);
        const baseEquipmentPotential = readIntegerInput('importPreviewBasePotential', GameDefaults.BASE_EQUIPMENT_POTENTIAL);
        const smithingLevel = readIntegerInput('importPreviewSmithingLevel', GameDefaults.SMITHING_LEVEL);
        const anvilLevel = readIntegerInput('importPreviewAnvilLevel', GameDefaults.ANVIL_LEVEL);
        const masterEnhancement2Level = readIntegerInput('importPreviewMasterEnhancement2Level', GameDefaults.MASTER_ENHANCEMENT_2_LEVEL);

        const understandingSkills = {
            metal: readIntegerInput('importPreviewUnderstandingMetal', GameDefaults.UNDERSTANDING_SKILL_LEVEL),
            cloth: readIntegerInput('importPreviewUnderstandingCloth', GameDefaults.UNDERSTANDING_SKILL_LEVEL),
            beast: readIntegerInput('importPreviewUnderstandingBeast', GameDefaults.UNDERSTANDING_SKILL_LEVEL),
            wood: readIntegerInput('importPreviewUnderstandingWood', GameDefaults.UNDERSTANDING_SKILL_LEVEL),
            medicine: readIntegerInput('importPreviewUnderstandingMedicine', GameDefaults.UNDERSTANDING_SKILL_LEVEL),
            mana: readIntegerInput('importPreviewUnderstandingMana', GameDefaults.UNDERSTANDING_SKILL_LEVEL)
        };

        // 从已解析的记录中获取步骤数据和选中属性
        const originalRecord = parsedData.parseResult.record;

        // 创建一个临时记录用于预览计算
        const tempConfig = {
            equipmentType: equipmentType === 'weapon' ? EquipmentType.EQUIPMENT_TYPE_WEAPON : EquipmentType.EQUIPMENT_TYPE_ARMOR,
            playerLevel: playerLevel,
            equipmentPotential: equipmentPotential,
            baseEquipmentPotential: baseEquipmentPotential,
            smithingLevel: smithingLevel,
            anvilLevel: anvilLevel,
            masterEnhancement2Level: masterEnhancement2Level,
            understandingSkills: { ...understandingSkills }
        };

        const tempRecord = new EnchantRecord(tempConfig);

        // 复制选中的属性
        const selectedProps = originalRecord.getSelectedProperties();
        tempRecord.setSelectedProperties(selectedProps);

        // 复制步骤数据
        if (originalRecord.enchantmentSteps && originalRecord.enchantmentSteps.length > 0) {
            originalRecord.enchantmentSteps.forEach(step => {
                // 跳过空步骤
                if (step.enchantments.every(e => e.value === 0)) return;

                const stepData = {
                    enchantments: step.enchantments.map(enchant => ({
                        property: enchant.property,
                        value: enchant.value
                    })),
                    isIgnored: step.isIgnored
                };
                tempRecord.addEnchantmentStep(stepData);
            });
        }

        // 生成结果预览文本（复用与 fillImportPreview 中相同的逻辑）
        let resultText = '';

        // 顶部属性总览
        const finalProperties = tempRecord.getFinalProperties();
        let propertyOverview = '附魔结果';
        const allProperties = tempRecord.getSelectedProperties();
        allProperties.forEach(property => {
            const value = finalProperties[property.id];
            if (value !== 0) {
                const actualValue = attrNumToActualNum(property, value);
                if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                    propertyOverview += `｜${property.nameChsAbbr}`;
                } else {
                    const sign = actualValue > 0 ? '+' : '';
                    propertyOverview += `｜${property.nameChsAbbr}${sign}${actualValue}${property.isPercentage ? '%' : ''}`;
                }
            }
        });
        resultText += propertyOverview + '\n\n';

        // 附魔步骤（与 updateResultDisplay 中相同的逻辑）
        let validStepIndex = 1;
        let i = 0;
        while (i < tempRecord.enchantmentSteps.length) {
            const currentStep = tempRecord.enchantmentSteps[i];

            // 跳过空步骤、无效步骤和被忽略的步骤
            if (!currentStep.isValid || currentStep.enchantments.every(e => e.value === 0) || currentStep.isIgnored) {
                i++;
                continue;
            }

            // 预读后续步骤，查找连续的重复步骤
            let repeatCount = 1;
            let j = i + 1;
            while (j < tempRecord.enchantmentSteps.length) {
                const nextStep = tempRecord.enchantmentSteps[j];
                if (!nextStep.isValid || nextStep.enchantments.every(e => e.value === 0) || nextStep.isIgnored) {
                    j++;
                    continue;
                }
                if (areStepsEqual(currentStep, nextStep)) {
                    repeatCount++;
                    j++;
                } else {
                    break;
                }
            }

            if (repeatCount > 1) {
                // 分次附
                resultText += `${validStepIndex}. 分次附、每次附`;
                const enchantments = currentStep.enchantments.filter(enchant => enchant.value !== 0);
                const enchantmentText = enchantments
                    .map(enchant => {
                        const property = enchant.property;
                        const actualValue = attrNumToActualNum(property, enchant.value);
                        if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                            return `${property.nameChsAbbr}`;
                        } else {
                            const sign = actualValue >= 0 ? '+' : '';
                            return `${property.nameChsAbbr}${sign}${actualValue}${property.isPercentage ? '%' : ''}`;
                        }
                    })
                    .join('、');
                resultText += enchantmentText;

                resultText += `、直到`;
                let lastValidStep = null;
                for (let k = j - 1; k >= i; k--) {
                    const step = tempRecord.enchantmentSteps[k];
                    if (step.isValid && !step.isIgnored && !step.enchantments.every(e => e.value === 0)) {
                        lastValidStep = step;
                        break;
                    }
                }
                const finalEnchantments = enchantments
                    .map(enchant => {
                        const property = enchant.property;
                        const finalValue = lastValidStep.currentProperties[property.id] || 0;
                        const actualFinalValue = attrNumToActualNum(property, finalValue);
                        if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                            return `${property.nameChsAbbr}`;
                        } else {
                            const sign = actualFinalValue >= 0 ? '+' : '';
                            return `${property.nameChsAbbr}${sign}${actualFinalValue}${property.isPercentage ? '%' : ''}`;
                        }
                    })
                    .join('、');
                resultText += finalEnchantments;
                resultText += `｜${lastValidStep.postEnchantmentPotential}pt\n`;
                validStepIndex++;
                i = j;
            } else {
                // 单个步骤
                resultText += `${validStepIndex}. 附 `;
                const enchantments = currentStep.enchantments.filter(enchant => enchant.value !== 0);
                const enchantmentText = enchantments
                    .map(enchant => {
                        const property = enchant.property;
                        const currentValue = currentStep.currentProperties[property.id] || 0;
                        const actualCurrentValue = attrNumToActualNum(property, currentValue);
                        if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                            return `${property.nameChsAbbr}`;
                        } else {
                            const sign = actualCurrentValue >= 0 ? '+' : '';
                            return `${property.nameChsAbbr}${sign}${actualCurrentValue}${property.isPercentage ? '%' : ''}`;
                        }
                    })
                    .join('｜');
                resultText += enchantmentText;
                resultText += `｜${currentStep.postEnchantmentPotential}pt\n`;
                validStepIndex++;
                i++;
            }
        }

        // 成功率
        resultText += '\n';
        if (tempRecord.finalSingleSuccessRate !== null) {
            let singleRateText = Math.round(tempRecord.finalSingleSuccessRate);
            if (singleRateText > 999) {
                singleRateText = '>999';
            }
            resultText += `单条成功率｜${singleRateText}%`;
        } else {
            resultText += `单条成功率｜N/A`;
        }

        finalResultContainer.textContent = resultText;
    } catch (error) {
        console.error('更新导入预览结果时出错:', error);
        finalResultContainer.textContent = '（预览生成失败，请检查参数设置）';
    }
}
/**
 * 执行导入操作
 */
function executeImport() {
    const parsedData = window._importParsedData;
    if (!parsedData) {
        showMessage('请先解析数据');
        return;
    }

    // 从预览中获取用户修改后的值
    // 附魔名称是选填的：留空就自动起一个不重复的默认名（导入附魔1、导入附魔2…），不必每次都手写
    let finalName = document.getElementById('importPreviewName').value.trim();
    if (!finalName) {
        finalName = getDefaultImportName();
    }
    const equipmentType = document.getElementById('importPreviewEquipmentType').value;
    const playerLevel = readIntegerInput('importPreviewPlayerLevel', GameDefaults.PLAYER_LEVEL);
    const equipmentPotential = readIntegerInput('importPreviewEquipmentPotential', GameDefaults.EQUIPMENT_POTENTIAL);
    const baseEquipmentPotential = readIntegerInput('importPreviewBasePotential', GameDefaults.BASE_EQUIPMENT_POTENTIAL);
    const smithingLevel = readIntegerInput('importPreviewSmithingLevel', GameDefaults.SMITHING_LEVEL);
    const anvilLevel = readIntegerInput('importPreviewAnvilLevel', GameDefaults.ANVIL_LEVEL);
    const masterEnhancement2Level = readIntegerInput('importPreviewMasterEnhancement2Level', GameDefaults.MASTER_ENHANCEMENT_2_LEVEL);

    const understandingSkills = {
        metal: readIntegerInput('importPreviewUnderstandingMetal', GameDefaults.UNDERSTANDING_SKILL_LEVEL),
        cloth: readIntegerInput('importPreviewUnderstandingCloth', GameDefaults.UNDERSTANDING_SKILL_LEVEL),
        beast: readIntegerInput('importPreviewUnderstandingBeast', GameDefaults.UNDERSTANDING_SKILL_LEVEL),
        wood: readIntegerInput('importPreviewUnderstandingWood', GameDefaults.UNDERSTANDING_SKILL_LEVEL),
        medicine: readIntegerInput('importPreviewUnderstandingMedicine', GameDefaults.UNDERSTANDING_SKILL_LEVEL),
        mana: readIntegerInput('importPreviewUnderstandingMana', GameDefaults.UNDERSTANDING_SKILL_LEVEL)
    };

    try {
        // 三种解析方式（原本格式 / 布偶JSON / 附魔公式文本）拿到的都是同一个解析记录，
        // 预览里改过的基础配置对它们一视同仁：一律覆盖 + 重新计算。
        // （原本格式分支以前漏了这一步，导致预览中改的等级/潜力/技能被忽略）
        const newRecord = parsedData.parseResult.record;

        if (!newRecord) {
            alert('导入失败: 解析结果中没有可用的附魔记录');
            return;
        }

        // 覆盖用户在预览中修改的配置
        newRecord.setEquipmentType(equipmentType === 'weapon' ? EquipmentType.EQUIPMENT_TYPE_WEAPON : EquipmentType.EQUIPMENT_TYPE_ARMOR);
        newRecord.playerLevel = playerLevel;
        newRecord.equipmentPotential = equipmentPotential;
        newRecord.baseEquipmentPotential = baseEquipmentPotential;
        newRecord.smithingLevel = smithingLevel;
        newRecord.anvilLevel = anvilLevel;
        newRecord.masterEnhancement2Level = masterEnhancement2Level;
        newRecord.understandingSkills = { ...understandingSkills };

        // 重新计算所有步骤
        newRecord._recalculateAllSteps();

        // 设置名称
        newRecord.setName(finalName);

        // 检查是否存在同名附魔
        const existingIndex = enchantmentList.findIndex(item => item.name === finalName);

        if (existingIndex >= 0) {
            const shouldOverwrite = confirm(`已存在名为"${finalName}"的附魔，是否要覆盖它？`);
            if (!shouldOverwrite) {
                showMessage('请修改附魔名称以避免冲突');
                return;
            }
        }

        // 导入数据到当前记录
        enchantRecord = newRecord;

        // 更新选中属性
        selectedProperties = [...enchantRecord.getSelectedProperties()];

        // 重置展开的重复步骤组状态
        expandedGroups = {};

        // 先更新列表，再更新UI
        if (existingIndex >= 0) {
            enchantmentList[existingIndex] = {
                name: finalName,
                data: enchantRecord.exportCustomData()
            };
            currentEnchantmentIndex = existingIndex;
        } else {
            enchantmentList.push({
                name: finalName,
                data: enchantRecord.exportCustomData()
            });
            currentEnchantmentIndex = enchantmentList.length - 1;
        }

        saveEnchantmentListToStorage();
        localStorage.setItem('toram_enchant_last_selected', currentEnchantmentIndex.toString());

        // 更新显示（此时enchantmentList已更新，updateEnchantmentSelector能正确获取数据）
        updateSelectedPropertiesFromImport();
        updateDisplay();
        updateBasicInfoDisplay();
        updateTableHeader();
        updateEnchantmentSelector();

        // 关闭弹窗
        closeImportModal();
        showMessage(`导入成功：${finalName}`);
    } catch (error) {
        alert('导入失败: ' + error.message);
    }
}

// ==================== 导出逻辑 ====================

/**
 * 导出为原本格式并复制到剪贴板
 */
function exportOriginalAndCopy() {
    try {
        const exportedData = enchantRecord.exportCustomData();
        navigator.clipboard.writeText(exportedData).then(() => {
            showMessage('导出代码已复制到剪贴板');
            closeExportModal();
        }).catch(err => {
            // 如果复制失败，使用备用方法
            const textarea = document.createElement('textarea');
            textarea.value = exportedData;
            document.body.appendChild(textarea);
            textarea.select();
            document.execCommand('copy');
            document.body.removeChild(textarea);
            showMessage('导出代码已复制到剪贴板');
            closeExportModal();
        });
    } catch (error) {
        alert('导出失败: ' + error.message);
    }
}

// 存储用户选择的布偶导出元素（用于属性觉醒转换）
let _cyteriaExportElementBase = 'element_fire';

/**
 * 检查附魔步骤中是否包含属性觉醒
 * @returns {Object|null} 返回 { hasOriginal: boolean, hasOther: boolean } 或 null（如果没有属性觉醒）
 */
function checkElementAwakeningInSteps() {
    let hasOriginal = false;
    let hasOther = false;

    enchantRecord.enchantmentSteps.forEach(step => {
        // 只跳过忽略步骤，无效步骤也需要检查（因为无效步骤仍然有属性觉醒词条）
        if (step.isIgnored) return;
        step.enchantments.forEach(enchant => {
            if (enchant.value === 0) return;
            if (enchant.property.id === 'OriginalElement') {
                hasOriginal = true;
            } else if (enchant.property.id === 'OtherElement') {
                hasOther = true;
            }
        });
    });

    if (!hasOriginal && !hasOther) return null;
    return { hasOriginal, hasOther };
}

/**
 * 将单个附魔步骤转换为布偶格式的 stats 数组
 * @param {Object} step - 附魔步骤
 * @returns {Array} 布偶格式的 stats 数组
 */
function convertStepToCyteriaStats(step) {
    const stats = [];

    step.enchantments.forEach(enchant => {
        if (enchant.value === 0) return;

        const property = enchant.property;
        const mapping = property.cyteriaMapping;

        if (mapping) {
            // 普通属性，有cyteriaMapping
            stats.push({
                type: mapping.type,
                value: enchant.value,
                base: mapping.base
            });
        } else if (property.id === 'OriginalElement' || property.id === 'OtherElement') {
            // 属性觉醒特殊处理：不管原属性还是非原属性，都使用用户选择的元素base
            stats.push({
                type: 0,
                value: 1,
                base: _cyteriaExportElementBase
            });
        }
    });

    return stats;
}

/**
 * 执行布偶格式导出（在用户选择元素后调用）
 * @param {string} elementBase - 用户选择的元素base
 */
function doExportCyteriaFormat(elementBase) {
    try {
        // 存储用户选择的元素base，供 convertStepToCyteriaStats 使用
        _cyteriaExportElementBase = elementBase;

        // 检查属性觉醒情况
        const elementAwakening = checkElementAwakeningInSteps();

        // 如果同时有原属性和非原属性，提示无法导出（双重保险）
        if (elementAwakening && elementAwakening.hasOriginal && elementAwakening.hasOther) {
            alert('附魔步骤中同时包含"原属性"和"非原属性"词条，无法导出为布偶的魔法书格式。\n请移除其中一个词条后再试。');
            return;
        }

        // 构建布偶的魔法书格式JSON
        const cyteriaData = {
            name: enchantRecord.getName(),
            equipment: {
                basePotential: enchantRecord.baseEquipmentPotential,
                originalPotential: enchantRecord.equipmentPotential,
                fieldType: enchantRecord.equipmentType === EquipmentType.EQUIPMENT_TYPE_ARMOR ? 1 : 0,
                isOriginalElement: false, // 默认false
                steps: []
            }
        };

        // 设置 isOriginalElement：
        // - 如果没有属性觉醒词条 → false（装备默认视为非原属性）
        // - 如果有原属性词条 → true
        // - 如果有非原属性词条 → false
        if (elementAwakening) {
            cyteriaData.equipment.isOriginalElement = elementAwakening.hasOriginal;
        }

        // 先对步骤进行分组，将连续的重复步骤合并
        const groupedSteps = groupRepeatedSteps(enchantRecord.enchantmentSteps);

        groupedSteps.forEach(group => {
            if (group.isRepeated) {
                // 重复步骤组
                const firstStep = group.steps[0];

                // 检查是否只有一条属性变化（布偶的重复步骤只支持单属性）
                const nonZeroEnchantments = firstStep.enchantments.filter(e => e.value !== 0);

                if (nonZeroEnchantments.length === 1) {
                    // 只有一条属性变化，可以合并为布偶的重复步骤（type: 1）
                    const enchant = nonZeroEnchantments[0];
                    const property = enchant.property;
                    const mapping = property.cyteriaMapping;

                    // 属性觉醒不支持重复步骤
                    if (mapping) {
                        // 计算总变化量
                        const totalValue = enchant.value * group.count;
                        // 步长就是每次的变化值
                        const stepSize = Math.abs(enchant.value);

                        const cyteriaStep = {
                            type: 1,
                            hidden: false,
                            step: stepSize,
                            stats: [{
                                type: mapping.type,
                                value: totalValue,
                                base: mapping.base
                            }]
                        };

                        cyteriaData.equipment.steps.push(cyteriaStep);
                        return; // 跳过后续的普通步骤处理
                    }
                }

                // 多条属性变化或属性觉醒，不能合并为重复步骤，按普通步骤分开导出
                group.steps.forEach(step => {
                    if (step.enchantments.every(e => e.value === 0)) return;

                    const stats = convertStepToCyteriaStats(step);
                    if (stats.length > 0) {
                        cyteriaData.equipment.steps.push({
                            type: 0,
                            hidden: step.isIgnored, // 忽略步骤设置 hidden: true
                            step: 1,
                            stats: stats
                        });
                    }
                });
            } else {
                // 普通步骤（非重复步骤）
                group.steps.forEach(step => {
                    if (step.enchantments.every(e => e.value === 0)) return;

                    const stats = convertStepToCyteriaStats(step);
                    if (stats.length > 0) {
                        cyteriaData.equipment.steps.push({
                            type: 0,
                            hidden: step.isIgnored, // 忽略步骤设置 hidden: true
                            step: 1,
                            stats: stats
                        });
                    }
                });
            }
        });

        const jsonStr = JSON.stringify(cyteriaData, null, 2);
        const blob = new Blob([jsonStr], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);

        const a = document.createElement('a');
        a.href = url;
        a.download = `${enchantRecord.getName()}_布偶格式.txt`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        showMessage('布偶的魔法书格式已下载');
        closeExportModal();
    } catch (error) {
        alert('导出失败: ' + error.message);
    }
}

/**
 * 导出为布偶的魔法书格式
 * 先检查属性觉醒情况，再决定是否弹出元素选择弹窗
 */
function exportCyteriaFormat() {
    try {
        // 检查属性觉醒情况
        const elementAwakening = checkElementAwakeningInSteps();

        // 如果同时有原属性和非原属性，提示无法导出
        if (elementAwakening && elementAwakening.hasOriginal && elementAwakening.hasOther) {
            alert('附魔步骤中同时包含"原属性"和"非原属性"词条，无法导出为布偶的魔法书格式。\n请移除其中一个词条后再试。');
            return;
        }

        // 如果有属性觉醒（不管原属性还是非原属性），弹出元素选择弹窗
        if (elementAwakening) {
            // 显示元素选择弹窗
            const modal = document.getElementById('cyteriaElementModal');
            modal.classList.remove('hidden');

            // 重置选择状态
            document.querySelectorAll('.cyteria-element-option').forEach(opt => {
                opt.classList.remove('selected');
            });
            // 默认选中火
            document.querySelector('.cyteria-element-option[data-element="element_fire"]').classList.add('selected');
            return;
        }

        // 没有属性觉醒，直接导出（使用默认元素base，但不会被用到）
        doExportCyteriaFormat('element_fire');
    } catch (error) {
        alert('导出失败: ' + error.message);
    }
}

// 根据导入的数据更新选中属性
function updateSelectedPropertiesFromImport() {
    // 直接从EnchantRecord中获取选中的属性（保持顺序）
    selectedProperties = [...enchantRecord.getSelectedProperties()];

    // 更新已选择属性显示
    updateSelectedPropertiesDisplay();

    // 更新表格头部
    updateTableHeader();
}

// ==================== 安全事件绑定工具 ====================

/**
 * 安全绑定事件（按元素 id）
 * 元素不存在时打印告警并跳过，避免一处元素缺失导致 bindEvents() 后续的绑定全部中断
 * @param {string} id - 元素 id
 * @param {string} eventType - 事件类型，如 'click'
 * @param {Function} handler - 事件处理函数
 */
function bindEvent(id, eventType, handler) {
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
function bindSelectorEvent(selector, eventType, handler) {
    const el = document.querySelector(selector);
    if (!el) {
        console.warn(`[附魔模拟器] 未找到元素 ${selector}，已跳过 ${eventType} 事件绑定`);
        return;
    }
    el.addEventListener(eventType, handler);
}

// 事件是否已完整绑定过（初始化失败重试时用来避免重复绑定同一批监听器）
let eventsBound = false;

// 绑定事件
function bindEvents() {
    // 已完整绑定过就直接跳过：初始化中途失败会触发重试，
    // 没有这个判断的话每重试一次，所有按钮/输入框就多挂一份监听器
    if (eventsBound) {
        console.log('事件已绑定，跳过重复绑定');
        return;
    }

    // 基础信息事件 (桌面端)
    bindEvent('equipmentType', 'change', onEquipmentTypeChange);
    bindEvent('playerLevel', 'change', onPlayerLevelChange);
    bindEvent('equipmentPotential', 'change', onEquipmentPotentialChange);
    bindEvent('smithingLevel', 'change', onSmithingLevelChange);
    bindEvent('enchantmentName', 'change', onEnchantmentNameChange);
    bindEvent('enchantmentSelector', 'change', onEnchantmentSelectorChange);
    bindEvent('newEnchantmentBtn', 'click', createNewEnchantment);
    bindEvent('deleteEnchantmentBtn', 'click', deleteCurrentEnchantment);
    // document.getElementById('saveEnchantmentBtn').addEventListener('click', saveCurrentEnchantment);

    // 基础信息事件 (移动端和平板端)
    const mobileEnchantmentName = document.getElementById('enchantmentNameMobile');
    if (mobileEnchantmentName) {
        mobileEnchantmentName.addEventListener('change', onEnchantmentNameChange);
    }

    const mobileEquipmentPotential = document.getElementById('equipmentPotentialMobile');
    if (mobileEquipmentPotential) {
        mobileEquipmentPotential.addEventListener('change', onEquipmentPotentialChange);
    }

    const mobileSmithingLevel = document.getElementById('smithingLevelMobile');
    if (mobileSmithingLevel) {
        mobileSmithingLevel.addEventListener('change', onSmithingLevelChange);
    }

    // 同步输入事件，确保桌面端和移动端数据同步
    // 附魔名称同步
    if (document.getElementById('enchantmentName') && mobileEnchantmentName) {
        bindEvent('enchantmentName', 'input', function () {
            mobileEnchantmentName.value = this.value;
        });

        mobileEnchantmentName.addEventListener('input', function () {
            document.getElementById('enchantmentName').value = this.value;
        });
    }

    // 装备潜力同步
    const equipmentPotential = document.getElementById('equipmentPotential');
    if (equipmentPotential && mobileEquipmentPotential) {
        equipmentPotential.addEventListener('input', function () {
            mobileEquipmentPotential.value = this.value;
        });

        mobileEquipmentPotential.addEventListener('input', function () {
            equipmentPotential.value = this.value;
        });
    }

    // 锻冶熟练度同步
    const smithingLevel = document.getElementById('smithingLevel');
    if (smithingLevel && mobileSmithingLevel) {
        smithingLevel.addEventListener('input', function () {
            mobileSmithingLevel.value = this.value;
        });

        mobileSmithingLevel.addEventListener('input', function () {
            smithingLevel.value = this.value;
        });
    }

    // 更多配置事件
    bindEvent('moreConfigBtn', 'click', showMoreConfig);
    bindEvent('saveConfigBtn', 'click', saveConfig);

    // 添加导出按钮事件监听器
    bindEvent('exportBtn', 'click', exportData);

    // 添加导入按钮事件监听器
    bindEvent('importBtn', 'click', importData);

    // ==================== 导入弹窗事件绑定 ====================
    // 关闭导入弹窗
    bindSelectorEvent('#importModal .close', 'click', closeImportModal);
    // document.getElementById('importModal').addEventListener('click', function (event) {
    //     if (event.target === this) closeImportModal();
    // });

    // 浏览文件按钮
    bindEvent('importBrowseBtn', 'click', function () {
        document.getElementById('importFileInput').click();
    });

    // 文件输入变化
    bindEvent('importFileInput', 'change', function (event) {
        const file = event.target.files[0];
        if (file) {
            document.getElementById('importFileName').textContent = file.name;
            const reader = new FileReader();
            reader.onload = function (e) {
                document.getElementById('importTextarea').value = e.target.result;
            };
            reader.readAsText(file);
        }
    });

    // 拖拽事件
    const dropZone = document.getElementById('importDropZone');
    const dragOverlay = document.getElementById('importDragOverlay');

    // 拖拽区或遮罩缺失时整体跳过，避免在此处中断后续绑定
    if (dropZone && dragOverlay) {
        dropZone.addEventListener('dragover', function (event) {
            event.preventDefault();
            this.classList.add('drag-over');
            dragOverlay.classList.remove('hidden');
        });

        dropZone.addEventListener('dragleave', function (event) {
            event.preventDefault();
            this.classList.remove('drag-over');
            dragOverlay.classList.add('hidden');
        });

        dropZone.addEventListener('drop', function (event) {
            event.preventDefault();
            this.classList.remove('drag-over');
            dragOverlay.classList.add('hidden');

            const file = event.dataTransfer.files[0];
            if (file) {
                document.getElementById('importFileName').textContent = file.name;
                const reader = new FileReader();
                reader.onload = function (e) {
                    document.getElementById('importTextarea').value = e.target.result;
                };
                reader.readAsText(file);
            }
        });
    }

    // 解析按钮
    bindEvent('importParseBtn', 'click', function () {
        const text = document.getElementById('importTextarea').value.trim();
        if (!text) {
            showMessage('请输入或选择要导入的数据');
            return;
        }

        const result = tryParseImportText(text);
        if (result) {
            fillImportPreview(result);
            showMessage('解析成功：使用' +
                (result.method === 'original' ? '原本格式' :
                    result.method === 'cyteria' ? '布偶的魔法书格式' : '附魔公式文本') +
                '解析');
        } else {
            alert('解析失败：无法识别导入数据的格式，请检查数据是否正确');
        }
    });

    // 确认导入按钮
    bindEvent('importConfirmBtn', 'click', executeImport);

    // ==================== 导出弹窗事件绑定 ====================
    // 关闭导出弹窗
    bindSelectorEvent('#exportModal .close', 'click', closeExportModal);
    bindEvent('exportModal', 'click', function (event) {
        if (event.target === this) closeExportModal();
    });

    // 导出为原本格式
    bindEvent('exportOriginalBtn', 'click', exportOriginalAndCopy);

    // 导出为布偶的魔法书格式
    bindEvent('exportCyteriaBtn', 'click', exportCyteriaFormat);

    // 布偶导出元素选择弹窗事件
    bindEvent('cyteriaElementConfirmBtn', 'click', function () {
        const selectedOption = document.querySelector('.cyteria-element-option.selected');
        if (selectedOption) {
            const elementBase = selectedOption.dataset.element;
            document.getElementById('cyteriaElementModal').classList.add('hidden');
            doExportCyteriaFormat(elementBase);
        } else {
            alert('请选择一个元素');
        }
    });
    bindEvent('cyteriaElementCancelBtn', 'click', function () {
        document.getElementById('cyteriaElementModal').classList.add('hidden');
    });
    // 元素选择弹窗关闭按钮
    bindSelectorEvent('#cyteriaElementModal .close', 'click', function () {
        document.getElementById('cyteriaElementModal').classList.add('hidden');
    });
    // 点击模态框外部关闭
    bindEvent('cyteriaElementModal', 'click', function (event) {
        if (event.target === this) {
            this.classList.add('hidden');
        }
    });
    // 元素选择选项点击事件
    document.querySelectorAll('.cyteria-element-option').forEach(opt => {
        opt.addEventListener('click', function () {
            document.querySelectorAll('.cyteria-element-option').forEach(o => o.classList.remove('selected'));
            this.classList.add('selected');
        });
    });

    // 选择属性按钮事件 (桌面端)
    bindEvent('selectPropertiesBtn', 'click', showPropertySelection);

    // 选择属性按钮事件 (移动端)
    const mobileSelectPropertiesBtn = document.getElementById('selectPropertiesBtnMobile');
    if (mobileSelectPropertiesBtn) {
        mobileSelectPropertiesBtn.addEventListener('click', showPropertySelection);
    }

    // 更多配置事件 (移动端)
    const mobileMoreConfigBtn = document.getElementById('moreConfigBtnMobile');
    if (mobileMoreConfigBtn) {
        mobileMoreConfigBtn.addEventListener('click', showMoreConfig);
    }

    // 关闭更多配置弹窗事件
    bindSelectorEvent('#moreConfigModal .close', 'click', closeMoreConfig);
    // 属性选择事件
    // 属性选择是即时生效的，这个按钮（现在显示为"完成"）只是关闭弹窗
    bindEvent('confirmPropertiesBtn', 'click', closePropertySelection);
    bindSelectorEvent('#propertySelectionModal .close', 'click', closePropertySelection);

    // 搜索输入事件（实时过滤）
    const searchInput = document.getElementById('propertySearchInput');
    if (searchInput) {
        searchInput.addEventListener('input', function () {
            loadPropertyCompactList();
            setTimeout(restorePreviousSelections, 10);
        });
    }

    // 清除搜索按钮
    const clearSearchBtn = document.getElementById('clearSearchBtn');
    if (clearSearchBtn) {
        clearSearchBtn.addEventListener('click', function () {
            const input = document.getElementById('propertySearchInput');
            if (input) {
                input.value = '';
                loadPropertyCompactList();
                setTimeout(restorePreviousSelections, 10);
            }
        });
    }

    // 推荐退潜切换事件
    const recommendCheckbox = document.getElementById('recommendRetreatCheckbox');
    if (recommendCheckbox) {
        recommendCheckbox.addEventListener('change', function () {
            // 切换推荐退潜时，清空搜索框
            const searchInput = document.getElementById('propertySearchInput');
            if (searchInput) {
                searchInput.value = '';
            }
            loadPropertyCompactList();
            setTimeout(restorePreviousSelections, 10);
        });
    }

    // 表格事件
    bindEvent('enchantTable', 'click', onTableClick);
    bindEvent('enchantTable', 'contextmenu', onTableContextMenu);
    bindEvent('enchantTable', 'dblclick', onTableDblClick);
    bindEvent('enchantTable', 'touchstart', onTableTouchStart);
    bindEvent('enchantTable', 'touchmove', onTableTouchMove);
    bindEvent('enchantTable', 'touchend', onTableTouchEnd);
    bindEvent('tableViewModeBtn', 'click', switchViewMode);

    // 悬浮工具栏事件
    bindEvent('addStepBtn', 'click', onAddStep);
    bindEvent('subtractStepBtn', 'click', onSubtractStep);
    bindEvent('editPropertyBtn', 'click', showEditPropertyModal);
    bindEvent('operationMenuBtn', 'click', showOperationMenu);
    bindEvent('switchViewBtn', 'click', switchViewMode);
    bindSelectorEvent('#operationMenuModal .close', 'click', closeOperationMenu);

    // 绑定属性编辑弹窗事件
    bindSelectorEvent('#editPropertyModal .close', 'click', closeEditPropertyModal);
    bindEvent('minValueBtn', 'click', setMinValue);
    bindEvent('decreaseValueBtn', 'click', decreaseValue);
    bindEvent('increaseValueBtn', 'click', increaseValue);
    bindEvent('maxValueBtn', 'click', setMaxValue);
    bindEvent('deleteValueBtn', 'click', deleteValue);
    bindEvent('propertyValueInput', 'input', onPropertyValueInput);
    bindEvent('propertyValueInput', 'change', onPropertyValueChanged);
    bindEvent('propertyValueSlider', 'input', onPropertyValueSliderChange);

    // 增加步骤选项事件
    bindEvent('addStepMenuBtn', 'click', showAddStepOptions);
    bindEvent('copyStepBtn', 'click', copyStep);
    bindEvent('pasteStepBtn', 'click', showPasteStepOptions);
    bindEvent('toggleIgnoreBtn', 'click', toggleIgnoreStep);

    // 操作菜单事件
    bindEvent('undoBtn', 'click', undoStep);
    bindEvent('clearBtn', 'click', showClearOptions);
    bindEvent('deleteRow', 'click', deleteStep);

    // 清空选项事件
    bindSelectorEvent('#clearOptionsModal .close', 'click', closeClearOptions);
    bindEvent('clearCellBtn', 'click', clearCell);
    bindEvent('clearStepBtn', 'click', clearStepValues);
    bindEvent('deleteEmptyStepsBtn', 'click', deleteEmptySteps);
    bindEvent('deleteAllStepsBtn', 'click', deleteAllSteps);

    // 增加步骤选项事件
    bindSelectorEvent('#addStepOptionsModal .close', 'click', closeAddStepOptions);
    bindEvent('addStepAboveBtn', 'click', addStepAbove);
    bindEvent('addStepBelowBtn', 'click', addStepBelow);

    // 粘贴步骤选项事件
    bindSelectorEvent('#pasteStepOptionsModal .close', 'click', closePasteStepOptions);
    bindEvent('pasteStepAboveBtn', 'click', pasteStepAbove);
    bindEvent('pasteStepBelowBtn', 'click', pasteStepBelow);

    // 点击模态框外部关闭
    document.addEventListener('click', function (event) {
        const operationMenuModal = document.getElementById('operationMenuModal');
        const clearOptionsModal = document.getElementById('clearOptionsModal');
        const addStepOptionsModal = document.getElementById('addStepOptionsModal');
        const pasteStepOptionsModal = document.getElementById('pasteStepOptionsModal');
        const propertySelectionModal = document.getElementById('propertySelectionModal');
        const viewModeModal = document.getElementById('viewModeModal');
        const editPropertyModal = document.getElementById('editPropertyModal');

        if (event.target === operationMenuModal) {
            closeOperationMenu();
        } else if (event.target === clearOptionsModal) {
            closeClearOptions();
        } else if (event.target === addStepOptionsModal) {
            closeAddStepOptions();
        } else if (event.target === pasteStepOptionsModal) {
            closePasteStepOptions();
        } else if (event.target === propertySelectionModal) {
            closePropertySelection();
        } else if (event.target === viewModeModal) {
            viewModeModal.classList.add('hidden');
        } else if (event.target === editPropertyModal) {
            closeEditPropertyModal();
        }
    });

    // 结果展示事件
    bindEvent('copyResultBtn', 'click', copyResult);
    bindEvent('includeExportData', 'change', updateResultDisplay);

    // 导入预览里「理解技能等级」的快捷填充按钮（全部 0 / 全部 10）
    setupImportUnderstandingQuickFill();

    // 全部绑定完毕，标记一下（中途抛错时不会走到这里，下次重试会重新补绑）
    eventsBound = true;
}

// 属性别名映射（用于搜索过滤）
let propertyAliasMap = {};

// 初始化属性别名映射
function initPropertyAliasMap() {
    const allProperties = propertyManager.getAllProperties();
    propertyAliasMap = {};

    allProperties.forEach(prop => {
        // 中文全名
        if (prop.nameChsFull) {
            addAliasEntry(prop.nameChsFull, prop);
        }
        // 中文简称
        if (prop.nameChsAbbr && prop.nameChsAbbr !== prop.nameChsFull) {
            addAliasEntry(prop.nameChsAbbr, prop);
        }
        // 英文全名
        if (prop.nameEnFull) {
            addAliasEntry(prop.nameEnFull.toLowerCase(), prop);
        }
        // 英文简称
        if (prop.nameEnAbbr) {
            addAliasEntry(prop.nameEnAbbr.toLowerCase(), prop);
        }
        // description中的别名（逗号分隔）
        if (prop.description) {
            prop.description.split(/[,，、]/).forEach(alias => {
                const trimmed = alias.trim();
                if (trimmed) {
                    addAliasEntry(trimmed, prop);
                }
            });
        }
    });

    // 从FormulaParser的别名映射中补充常用别名
    // 注意：对于有百分比版本的属性（如Atk/AtkRate），别名同时映射到两个版本
    const extraAliases = {
        "str": ["Str", "StrRate"], "int": ["Int", "IntRate"], "vit": ["Vit", "VitRate"],
        "agi": ["Agi", "AgiRate"], "dex": ["Dex", "DexRate"],
        "hp": ["MaxHp", "MaxHpRate"], "mp": ["MaxMp"],
        "hp回复": ["HpRecovery", "HpRecoveryRate"], "hp自回": ["HpRecovery", "HpRecoveryRate"],
        "hp自然回复": ["HpRecovery", "HpRecoveryRate"],
        "体力回复": ["HpRecovery", "HpRecoveryRate"], "体力自回": ["HpRecovery", "HpRecoveryRate"],
        "mp回复": ["MpRecovery", "MpRecoveryRate"], "mp自回": ["MpRecovery", "MpRecoveryRate"],
        "mp自然回复": ["MpRecovery", "MpRecoveryRate"],
        "魔法回复": ["MpRecovery", "MpRecoveryRate"], "魔法自回": ["MpRecovery", "MpRecoveryRate"],
        "物攻": ["Atk", "AtkRate"], "atk": ["Atk", "AtkRate"],
        "魔攻": ["Matk", "MatkRate"], "matk": ["Matk", "MatkRate"],
        "稳定": "Sta", "stability": "Sta",
        "物贯": "DefBreaker", "physical pierce": "DefBreaker",
        "魔贯": "MdefBreaker", "magic pierce": "MdefBreaker",
        "物防": ["Def", "DefRate"], "def": ["Def", "DefRate"],
        "魔防": ["Mdef", "MdefRate"], "法防": ["Mdef", "MdefRate"], "mdef": ["Mdef", "MdefRate"],
        "物抗": "PowerResist", "魔抗": "MagicResist", "法抗": "MagicResist",
        "hit": ["Hit", "HitRate"], "flee": ["Flee", "FleeRate"],
        "攻速": ["Aspd", "AspdRate"], "aspd": ["Aspd", "AspdRate"],
        "唱速": ["Cspd", "CspdRate"], "咏速": ["Cspd", "CspdRate"], "cspd": ["Cspd", "CspdRate"],
        "暴击": ["Critical", "CriticalRate"], "爆击": ["Critical", "CriticalRate"],
        "critical": ["Critical", "CriticalRate"],
        "c": ["Critical", "CriticalRate"],
        "暴伤": ["CriticalDmg", "CriticalDmgRate"], "爆伤": ["CriticalDmg", "CriticalDmgRate"],
        "cd": ["CriticalDmg", "CriticalDmgRate"],
        "对火": "FireKiller", "对地": "EarthKiller", "对风": "WindKiller",
        "对水": "WaterKiller", "对光": "LightKiller", "对暗": "DarkKiller",
        "抗火": "FireShield", "抗地": "EarthShield", "抗风": "WindShield",
        "抗水": "WaterShield", "抗光": "LightShield", "抗暗": "DarkShield",
        "异抗": "AntiVirus", "仇恨": "Hate", "aggro": "Hate",
        "格挡": "GardPower", "阻挡": "GardPower",
        "格挡回复": "Guard", "阻挡回复": "Guard",
        "闪躲回复": "Avoid",
        "原属性": "OriginalElement", "非原属性": "OtherElement"
    };

    for (const [alias, propIds] of Object.entries(extraAliases)) {
        // 支持单个属性ID或属性ID数组（用于同时匹配数值版和百分比版）
        const ids = Array.isArray(propIds) ? propIds : [propIds];
        ids.forEach(propId => {
            const prop = propertyManager.getProperty(propId);
            if (prop) {
                addAliasEntry(alias, prop);
            }
        });
    }
}

function addAliasEntry(alias, prop) {
    const key = alias.toLowerCase().trim();
    if (!propertyAliasMap[key]) {
        propertyAliasMap[key] = [];
    }
    if (!propertyAliasMap[key].some(p => p.id === prop.id)) {
        propertyAliasMap[key].push(prop);
    }
}

// 推荐退潜属性ID列表
const RECOMMEND_RETREAT_WEAPON = [
    'HpRecovery', 'HpRecoveryRate', 'MpRecovery', 'MpRecoveryRate',
    'DefRate', 'MdefRate',
    'Flee', 'FleeRate'
];

const RECOMMEND_RETREAT_ARMOR = [
    'AtkRate', 'MatkRate', 'DefBreaker', 'MdefBreaker',
    'Hit', 'HitRate'
];

// 获取推荐退潜属性列表
function getRecommendedRetreatProperties() {
    const equipType = enchantRecord ? enchantRecord.equipmentType : EquipmentType.EQUIPMENT_TYPE_WEAPON;
    const ids = equipType === EquipmentType.EQUIPMENT_TYPE_WEAPON
        ? RECOMMEND_RETREAT_WEAPON
        : RECOMMEND_RETREAT_ARMOR;
    return ids.map(id => propertyManager.getProperty(id)).filter(p => p);
}

// 搜索属性（匹配名称、简称、别名）
function searchProperties(query) {
    if (!query || query.trim() === '') {
        return propertyManager.getAllProperties();
    }

    const lowerQuery = query.toLowerCase().trim();
    // 去除百分号进行匹配，以便"atk%"能匹配到"Atk"等属性
    // 同时也去除百分号前后的空格，处理"atk %"等情况
    const queryWithoutPercent = lowerQuery.replace(/%\s*|\s*%/g, '').trim();
    const matchedIds = new Set();

    // 构建匹配关键词列表：始终包含去除百分号后的查询，如果原始查询不同则也包含原始查询
    const matchQueries = [queryWithoutPercent];
    if (lowerQuery !== queryWithoutPercent) {
        matchQueries.push(lowerQuery);
    }

    // 1. 直接匹配属性字段
    const allProps = propertyManager.getAllProperties();
    allProps.forEach(prop => {
        matchQueries.forEach(q => {
            if (prop.nameChsFull && prop.nameChsFull.toLowerCase().includes(q)) {
                matchedIds.add(prop.id);
            }
            if (prop.nameChsAbbr && prop.nameChsAbbr.toLowerCase().includes(q)) {
                matchedIds.add(prop.id);
            }
            if (prop.nameEnFull && prop.nameEnFull.toLowerCase().includes(q)) {
                matchedIds.add(prop.id);
            }
            if (prop.nameEnAbbr && prop.nameEnAbbr.toLowerCase().includes(q)) {
                matchedIds.add(prop.id);
            }
            if (prop.description && prop.description.toLowerCase().includes(q)) {
                matchedIds.add(prop.id);
            }
        });
    });

    // 2. 通过别名映射匹配
    for (const [alias, props] of Object.entries(propertyAliasMap)) {
        matchQueries.forEach(q => {
            // alias.includes(q)：查询是别名的子串（输入 "cd" 命中别名 "cd"）
            // q.includes(alias)：查询里包含完整别名（输入 "暴击伤害" 命中别名 "暴击"）
            //   反向匹配要求别名至少 2 个字符，否则单字符别名（如 "c"）会命中任意含该字母的查询
            if (alias.includes(q) || (alias.length >= 2 && q.includes(alias))) {
                props.forEach(prop => matchedIds.add(prop.id));
            }
        });
    }

    return allProps.filter(prop => matchedIds.has(prop.id));
}

// 加载紧凑属性列表
function loadPropertyCompactList() {
    const container = document.getElementById('propertyCompactList');
    if (!container) return;

    const searchQuery = document.getElementById('propertySearchInput')?.value || '';
    const showRecommendOnly = document.getElementById('recommendRetreatCheckbox')?.checked || false;

    let properties;
    if (showRecommendOnly) {
        properties = getRecommendedRetreatProperties();
    } else if (searchQuery.trim()) {
        properties = searchProperties(searchQuery);
    } else {
        properties = propertyManager.getAllProperties();
    }

    // 按类别分组
    const grouped = {};
    properties.forEach(prop => {
        const catName = prop.enchantType.nameChsFull || '其他';
        if (!grouped[catName]) {
            grouped[catName] = [];
        }
        grouped[catName].push(prop);
    });

    container.innerHTML = '';

    // 显示结果数量
    if (!showRecommendOnly && searchQuery.trim()) {
        const resultCount = document.createElement('div');
        resultCount.className = 'search-result-count';
        resultCount.textContent = `找到 ${properties.length} 个属性`;
        container.appendChild(resultCount);
    }

    // 显示推荐退潜提示
    if (showRecommendOnly) {
        const equipType = enchantRecord ? enchantRecord.equipmentType : EquipmentType.EQUIPMENT_TYPE_WEAPON;
        const hint = document.createElement('div');
        hint.className = 'recommend-hint';
        hint.textContent = equipType === EquipmentType.EQUIPMENT_TYPE_WEAPON
            ? '💡 武器推荐退潜：体力魔法值类、防御类、回避类'
            : '💡 身体装备推荐退潜：攻击类、命中类';
        container.appendChild(hint);
    }

    // 按类别顺序显示
    const categoryOrder = [
        '能力数值', '体力值·魔法值', '攻击力', '防御力', '命中', '回避',
        '速度', '暴击', '属性', '特殊强化', '属性觉醒'
    ];

    const sortedCategories = Object.keys(grouped).sort((a, b) => {
        const idxA = categoryOrder.indexOf(a);
        const idxB = categoryOrder.indexOf(b);
        return (idxA === -1 ? 999 : idxA) - (idxB === -1 ? 999 : idxB);
    });

    sortedCategories.forEach(catName => {
        const props = grouped[catName];
        const section = document.createElement('div');
        section.className = 'compact-category';

        const header = document.createElement('div');
        header.className = 'compact-category-header';
        header.innerHTML = `<span class="cat-name">${catName}</span><span class="cat-count">${props.length}</span>`;
        section.appendChild(header);

        const list = document.createElement('div');
        list.className = 'compact-property-list';

        props.forEach(prop => {
            const item = document.createElement('div');
            item.className = 'compact-property-item';
            item.dataset.propertyId = prop.id;

            const isSelected = selectedProperties.some(p => p.id === prop.id);
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.id = `cprop_${prop.id}`;
            checkbox.dataset.propertyId = prop.id;
            checkbox.checked = isSelected;

            const label = document.createElement('label');
            label.htmlFor = `cprop_${prop.id}`;
            label.className = 'compact-property-label';

            const nameSpan = document.createElement('span');
            nameSpan.className = 'prop-name';
            nameSpan.textContent = prop.nameChsFull;

            const abbrSpan = document.createElement('span');
            abbrSpan.className = 'prop-abbr';
            abbrSpan.textContent = prop.nameChsAbbr !== prop.nameChsFull ? prop.nameChsAbbr : '';

            const percentSpan = document.createElement('span');
            percentSpan.className = 'prop-percent';
            percentSpan.textContent = prop.isPercentage ? '%' : '';

            label.appendChild(nameSpan);
            label.appendChild(abbrSpan);
            label.appendChild(percentSpan);

            // 如果是推荐退潜模式，显示双倍退潜潜力值
            if (showRecommendOnly) {
                const doublePotSpan = document.createElement('span');
                doublePotSpan.className = 'prop-double-pot';
                try {
                    const doublePot = calDoublePotlAttain(prop, enchantRecord.playerLevel);
                    if (doublePot !== null) {
                        doublePotSpan.textContent = `退潜${doublePot > 0 ? '+' : ''}${doublePot}`;
                    }
                } catch (e) {
                    doublePotSpan.textContent = '';
                }
                label.appendChild(doublePotSpan);
            }

            item.appendChild(checkbox);
            item.appendChild(label);

            // 点击整个项切换复选框
            item.addEventListener('click', function (e) {
                // 点在复选框本身：交给浏览器原生切换（避免二次切换抵消）
                if (e.target === checkbox || e.target.tagName === 'INPUT') return;
                // 点在 label 内：label 已用 htmlFor 关联复选框，浏览器原生会转发一次 click 到复选框，
                // 这里若再手动切换就会“原生 + 手动”互相抵消，表现为点属性名选不上
                if (e.target.closest('label')) return;
                checkbox.checked = !checkbox.checked;
                const event = new Event('change', { bubbles: true });
                checkbox.dispatchEvent(event);
            });

            list.appendChild(item);
        });

        section.appendChild(list);
        container.appendChild(section);
    });

    // 绑定复选框事件
    container.querySelectorAll('input[type="checkbox"]').forEach(cb => {
        cb.addEventListener('change', onPropertyCheckboxChange);
    });
}

// 属性复选框变化事件（勾选/取消都是即时生效的，不需要再点确认）
function onPropertyCheckboxChange(event) {
    const checkbox = event.target;
    const propertyId = checkbox.dataset.propertyId;
    const property = propertyManager.getProperty(propertyId);

    if (checkbox.checked) {
        // 检查属性是否已经选择
        const isAlreadySelected = selectedProperties.some(p => p.id === propertyId);

        // 添加到已选择属性
        if (!isAlreadySelected && selectedProperties.length < 8) {
            selectedProperties.push(property);
            // 同时更新EnchantRecord中的selectedProperties
            enchantRecord.addSelectedProperty(property);
        } else if (!isAlreadySelected) {
            // 超过8个，取消选择
            checkbox.checked = false;
            showMessage('最多只能选择8个属性');
            return;
        }
    } else {
        // 取消勾选：已经有步骤改过这个属性的值时，删掉这一列会把这些值一起清掉 → 先问用户
        const usedStepCount = countStepsUsingProperty(propertyId);
        if (usedStepCount > 0 &&
            !confirm(`有 ${usedStepCount} 个步骤改过「${property.nameChsFull}」的值，取消选择会把这些值清掉，确定吗？`)) {
            checkbox.checked = true; // 用户反悔：恢复勾选，什么都不改
            return;
        }

        // 从已选择属性中移除
        const index = selectedProperties.findIndex(p => p.id === propertyId);
        if (index !== -1) {
            selectedProperties.splice(index, 1);
            // 同时更新EnchantRecord中的selectedProperties
            enchantRecord.removeSelectedProperty(property);
        }
    }

    // 即时生效：立刻重建表格列与步骤
    applySelectedProperties();

    // 更新已选择属性显示
    updateSelectedPropertiesDisplay();
}

// 更新表格头部
function updateTableHeader() {
    const thead = document.querySelector('#enchantTable thead tr');
    thead.innerHTML = '<th>潜力</th>';

    selectedProperties.forEach(property => {
        const th = document.createElement('th');
        th.textContent = `${property.nameChsAbbr}${property.isPercentage ? '(%)' : ''}`;
        thead.appendChild(th);
    });
}

// 显示属性选择弹窗
function showPropertySelection() {
    // 初始化别名映射（如果尚未初始化）
    if (Object.keys(propertyAliasMap).length === 0) {
        initPropertyAliasMap();
    }

    // 属性选择现在是"即时生效"的（勾选/取消立刻落到表格列与步骤上），
    // 所以弹窗底部那个按钮只是"完成"，文案也改一下，免得让人以为还要点它确认
    const confirmBtn = document.getElementById('confirmPropertiesBtn');
    if (confirmBtn) {
        confirmBtn.textContent = '完成';
    }

    // 加载紧凑属性列表
    loadPropertyCompactList();

    // 恢复之前的选择状态
    setTimeout(() => {
        restorePreviousSelections();
    }, 10);

    // 显示弹窗
    document.getElementById('propertySelectionModal').classList.remove('hidden');
}

// 关闭属性选择弹窗
// 注意：勾选/取消是即时生效的，关窗不做任何回滚（取消选择有数据的属性时会先 confirm）
function closePropertySelection() {
    document.getElementById('propertySelectionModal').classList.add('hidden');
}

// 恢复之前的选择状态
function restorePreviousSelections() {
    // 为已选择的属性勾选复选框（紧凑列表里复选框的 id 是 cprop_<属性id>）
    selectedProperties.forEach(property => {
        const checkbox = document.querySelector(`#cprop_${property.id}`);
        if (checkbox) {
            checkbox.checked = true;
        }
    });

    // 更新已选择属性显示
    updateSelectedPropertiesDisplay();
}

// 最近一次"应用"过的属性顺序（拖拽排序后用来判断顺序是否真的变了）
let appliedPropertyOrder = '';

// 把「已选属性」应用到表格列与步骤上
// 勾选/取消勾选、拖拽排序都是即时生效的（不需要再点确认），每次改动都走这里
function applySelectedProperties() {
    if (!enchantRecord) return;

    // 记下这次应用的属性顺序（拖拽排序靠它判断是否需要重建）
    appliedPropertyOrder = selectedProperties.map(p => p.id).join(',');

    // 保存当前步骤数据（步骤 id 与忽略状态都要保留 —— 重复步骤的展开状态是按步骤 id 记的）
    const previousSteps = JSON.parse(JSON.stringify(enchantRecord.enchantmentSteps.map(step => ({
        id: step.id,
        isIgnored: step.isIgnored, // 保存忽略状态
        enchantments: step.enchantments.map(enchant => ({
            propertyId: enchant.property.id,
            value: enchant.value
        }))
    }))));

    // 更新EnchantRecord中的selectedProperties
    enchantRecord.setSelectedProperties(selectedProperties);

    // 更新表格头部
    updateTableHeader();

    // 重新创建步骤，保持原有数据
    if (previousSteps.length > 0) {
        // 清空现有步骤
        while (enchantRecord.enchantmentSteps.length > 0) {
            const lastStep = enchantRecord.enchantmentSteps[enchantRecord.enchantmentSteps.length - 1];
            enchantRecord.removeEnchantmentStep(lastStep.id);
        }

        // 重新添加步骤
        previousSteps.forEach(stepData => {
            const newStep = {
                id: stepData.id,
                isIgnored: stepData.isIgnored, // 恢复忽略状态
                enchantments: selectedProperties.map(property => {
                    // 查找原有数据
                    const existingEnchant = stepData.enchantments.find(e => e.propertyId === property.id);
                    return {
                        property: property,
                        value: existingEnchant ? existingEnchant.value : 0
                    };
                })
            };
            enchantRecord.addEnchantmentStep(newStep);
        });
    }

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

// 统计有多少个步骤改过这个属性的值（值不为 0）
// 取消选择某属性会把这些值一起清掉，所以要先问用户
function countStepsUsingProperty(propertyId) {
    if (!enchantRecord) return 0;
    return enchantRecord.enchantmentSteps.filter(step =>
        step.enchantments.some(enchant => enchant.property.id === propertyId && enchant.value !== 0)
    ).length;
}

// 拖拽排序后调用：顺序真的变了才重新应用（拖拽过程中会反复重排，不能每下都重建表格）
function applyPropertyOrderIfChanged() {
    const order = selectedProperties.map(p => p.id).join(',');
    if (order === appliedPropertyOrder) return;
    applySelectedProperties();
}

// 拖拽排序状态
let dragSourcePropertyId = null;
let dragSourceElement = null;
// 缓存当前拖拽悬停的目标元素，避免重复查询
let dragOverTarget = null;
// 标记是否正在拖拽中，用于重建DOM后恢复拖拽状态
let isDragging = false;

// 移动端触摸拖拽状态
let touchDragStartY = 0;
let touchDragStartX = 0;
let touchDragSourceId = null;
let touchDragClone = null;
let touchDragInitialIndex = -1;
let isTouchDragging = false;

// 更新已选择属性显示（带拖拽排序 - 实时重排，无延迟）
function updateSelectedPropertiesDisplay() {
    const selectedCountElement = document.getElementById('selectedCount');
    const selectedPropertiesDisplay = document.getElementById('selectedPropertiesDisplay');

    selectedCountElement.textContent = selectedProperties.length;

    // 使用文档片段批量操作，减少重排
    const fragment = document.createDocumentFragment();
    selectedProperties.forEach((property, index) => {
        const tag = document.createElement('div');
        tag.className = 'selected-property-tag';
        tag.draggable = true;
        tag.dataset.index = index;
        tag.dataset.propertyId = property.id;
        tag.innerHTML = `
            <span class="drag-handle">⠿</span>
            <span class="prop-name">${property.nameChsFull}${property.isPercentage ? '(%)' : ''}</span>
            <span class="remove-property" data-property-id="${property.id}">×</span>
        `;

        // 桌面端拖拽事件
        tag.addEventListener('dragstart', function (e) {
            dragSourcePropertyId = this.dataset.propertyId;
            dragSourceElement = this;
            isDragging = true;
            this.classList.add('dragging');
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', this.dataset.index);
        });

        tag.addEventListener('dragend', function (e) {
            // 清除所有标签的拖拽样式（包括可能被重建的标签）
            const tags = document.querySelectorAll('.selected-property-tag');
            for (let i = 0; i < tags.length; i++) {
                tags[i].classList.remove('dragging', 'drag-over', 'drag-over-top', 'drag-over-bottom');
            }
            dragSourcePropertyId = null;
            dragSourceElement = null;
            dragOverTarget = null;
            isDragging = false;
        });

        tag.addEventListener('dragover', function (e) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';

            if (!dragSourcePropertyId) return;

            const currentPropertyId = this.dataset.propertyId;
            if (currentPropertyId === dragSourcePropertyId) return;

            // 判断拖拽位置 - 使用50%阈值
            const rect = this.getBoundingClientRect();
            const y = e.clientY - rect.top;
            const midPoint = rect.height / 2;

            // 只更新样式，不立即重排
            if (y < midPoint) {
                if (!this.classList.contains('drag-over-top')) {
                    this.classList.add('drag-over-top');
                    this.classList.remove('drag-over-bottom');
                }
            } else {
                if (!this.classList.contains('drag-over-bottom')) {
                    this.classList.add('drag-over-bottom');
                    this.classList.remove('drag-over-top');
                }
            }

            // 如果悬停目标变了，清除旧目标的样式
            if (dragOverTarget && dragOverTarget !== this) {
                dragOverTarget.classList.remove('drag-over', 'drag-over-top', 'drag-over-bottom');
            }
            dragOverTarget = this;

            // 立即执行重排，无延迟
            const currentDragSourceIndex = selectedProperties.findIndex(p => p.id === dragSourcePropertyId);
            const targetIdx = selectedProperties.findIndex(p => p.id === currentPropertyId);
            if (currentDragSourceIndex === -1 || targetIdx === -1) return;

            // 计算目标插入位置
            let insertBeforeIndex = targetIdx;
            if (y >= midPoint) {
                insertBeforeIndex = targetIdx + 1;
            }

            // 计算调整后的目标索引（考虑移除拖拽项后的偏移）
            let adjustedTargetIndex = insertBeforeIndex;
            if (insertBeforeIndex > currentDragSourceIndex) {
                adjustedTargetIndex = insertBeforeIndex - 1;
            }

            // 只有当目标位置与当前位置不同时才执行重排
            if (adjustedTargetIndex !== currentDragSourceIndex) {
                // 直接操作数组，无延迟
                const item = selectedProperties.splice(currentDragSourceIndex, 1)[0];
                selectedProperties.splice(adjustedTargetIndex, 0, item);

                // 列顺序也是即时生效的（applySelectedProperties 不动标签 DOM，所以拖拽不会被它打断）
                applyPropertyOrderIfChanged();

                // 更新显示（保持拖拽状态）
                updateSelectedPropertiesDisplay();

                // 恢复拖拽源的拖拽状态
                const newDragEl = document.querySelector(`.selected-property-tag[data-property-id="${dragSourcePropertyId}"]`);
                if (newDragEl) {
                    newDragEl.classList.add('dragging');
                }
                // 重排后悬停目标已变，重置缓存
                dragOverTarget = null;
            }
        });

        tag.addEventListener('dragleave', function (e) {
            // 只有当真正离开这个元素时才清除样式
            if (e.currentTarget === this) {
                this.classList.remove('drag-over', 'drag-over-top', 'drag-over-bottom');
                if (dragOverTarget === this) {
                    dragOverTarget = null;
                }
            }
        });

        tag.addEventListener('drop', function (e) {
            e.preventDefault();
            // 清除所有拖拽样式
            const tags = document.querySelectorAll('.selected-property-tag');
            for (let i = 0; i < tags.length; i++) {
                tags[i].classList.remove('drag-over', 'drag-over-top', 'drag-over-bottom');
            }
            dragSourcePropertyId = null;
            dragSourceElement = null;
            dragOverTarget = null;
            isDragging = false;
        });

        // 移动端触摸拖拽事件
        tag.addEventListener('touchstart', function (e) {
            // 如果点击的是移除按钮，不启动拖拽
            if (e.target.closest('.remove-property')) return;

            const touch = e.touches[0];
            touchDragStartY = touch.clientY;
            touchDragStartX = touch.clientX;
            touchDragSourceId = this.dataset.propertyId;
            touchDragInitialIndex = parseInt(this.dataset.index);
            isTouchDragging = false;

            // 延迟启动拖拽，避免与滚动冲突
            this._touchDragTimer = setTimeout(() => {
                if (!isTouchDragging) {
                    isTouchDragging = true;
                    this.classList.add('dragging');

                    // 创建拖拽克隆元素
                    touchDragClone = this.cloneNode(true);
                    touchDragClone.classList.add('touch-drag-clone');
                    touchDragClone.style.position = 'fixed';
                    touchDragClone.style.width = this.offsetWidth + 'px';
                    touchDragClone.style.pointerEvents = 'none';
                    touchDragClone.style.zIndex = '9999';
                    touchDragClone.style.opacity = '0.8';
                    touchDragClone.style.transform = 'scale(1.05)';
                    touchDragClone.style.left = (touch.clientX - this.offsetWidth / 2) + 'px';
                    touchDragClone.style.top = (touch.clientY - this.offsetHeight / 2) + 'px';
                    document.body.appendChild(touchDragClone);
                }
            }, 200);
        }, { passive: true });

        tag.addEventListener('touchmove', function (e) {
            if (!isTouchDragging) {
                // 如果移动距离超过阈值，取消长按启动拖拽
                const touch = e.touches[0];
                const deltaX = Math.abs(touch.clientX - touchDragStartX);
                const deltaY = Math.abs(touch.clientY - touchDragStartY);
                if (deltaX > 10 || deltaY > 10) {
                    if (this._touchDragTimer) {
                        clearTimeout(this._touchDragTimer);
                        this._touchDragTimer = null;
                    }
                }
                return;
            }

            e.preventDefault();
            const touch = e.touches[0];

            // 更新克隆元素位置
            if (touchDragClone) {
                touchDragClone.style.left = (touch.clientX - touchDragClone.offsetWidth / 2) + 'px';
                touchDragClone.style.top = (touch.clientY - touchDragClone.offsetHeight / 2) + 'px';
            }

            // 查找当前触摸位置下的目标元素
            const elements = document.elementsFromPoint(touch.clientX, touch.clientY);
            let targetTag = null;
            for (const el of elements) {
                if (el.classList.contains('selected-property-tag') && el.dataset.propertyId !== touchDragSourceId) {
                    targetTag = el;
                    break;
                }
            }

            if (targetTag) {
                const rect = targetTag.getBoundingClientRect();
                const y = touch.clientY - rect.top;
                const midPoint = rect.height / 2;

                // 清除所有标签的悬停样式
                document.querySelectorAll('.selected-property-tag').forEach(t => {
                    t.classList.remove('drag-over-top', 'drag-over-bottom');
                });

                if (y < midPoint) {
                    targetTag.classList.add('drag-over-top');
                } else {
                    targetTag.classList.add('drag-over-bottom');
                }

                // 执行重排
                const currentIdx = selectedProperties.findIndex(p => p.id === touchDragSourceId);
                const targetIdx = selectedProperties.findIndex(p => p.id === targetTag.dataset.propertyId);
                if (currentIdx !== -1 && targetIdx !== -1) {
                    let insertBeforeIndex = targetIdx;
                    if (y >= midPoint) {
                        insertBeforeIndex = targetIdx + 1;
                    }

                    let adjustedTargetIndex = insertBeforeIndex;
                    if (insertBeforeIndex > currentIdx) {
                        adjustedTargetIndex = insertBeforeIndex - 1;
                    }

                    if (adjustedTargetIndex !== currentIdx) {
                        const item = selectedProperties.splice(currentIdx, 1)[0];
                        selectedProperties.splice(adjustedTargetIndex, 0, item);
                        // 列顺序即时生效
                        applyPropertyOrderIfChanged();
                        updateSelectedPropertiesDisplay();

                        // 恢复拖拽源的拖拽样式
                        const newDragEl = document.querySelector(`.selected-property-tag[data-property-id="${touchDragSourceId}"]`);
                        if (newDragEl) {
                            newDragEl.classList.add('dragging');
                        }
                    }
                }
            }
        }, { passive: false });

        tag.addEventListener('touchend', function (e) {
            if (this._touchDragTimer) {
                clearTimeout(this._touchDragTimer);
                this._touchDragTimer = null;
            }

            if (isTouchDragging) {
                // 清除所有样式
                document.querySelectorAll('.selected-property-tag').forEach(t => {
                    t.classList.remove('dragging', 'drag-over-top', 'drag-over-bottom');
                });

                // 移除克隆元素
                if (touchDragClone && touchDragClone.parentNode) {
                    touchDragClone.parentNode.removeChild(touchDragClone);
                }
                touchDragClone = null;
                isTouchDragging = false;
                touchDragSourceId = null;
                touchDragInitialIndex = -1;
            }
        });

        fragment.appendChild(tag);
    });

    // 清空并一次性添加所有标签
    selectedPropertiesDisplay.innerHTML = '';
    selectedPropertiesDisplay.appendChild(fragment);

    // 如果正在拖拽中，恢复拖拽源的样式
    if (isDragging && dragSourcePropertyId) {
        const newDragEl = document.querySelector(`.selected-property-tag[data-property-id="${dragSourcePropertyId}"]`);
        if (newDragEl) {
            newDragEl.classList.add('dragging');
        }
    }

    // 绑定移除事件（使用事件委托，只绑定一次）
    if (!selectedPropertiesDisplay._removeDelegate) {
        selectedPropertiesDisplay.addEventListener('click', function (e) {
            const removeBtn = e.target.closest('.remove-property');
            if (!removeBtn) return;
            e.stopPropagation();
            const propertyId = removeBtn.dataset.propertyId;
            const property = propertyManager.getProperty(propertyId);

            // 已经有步骤改过这个属性的值时，删掉这一列会把这些值一起清掉 → 先问用户
            const usedStepCount = countStepsUsingProperty(propertyId);
            if (usedStepCount > 0 &&
                !confirm(`有 ${usedStepCount} 个步骤改过「${property ? property.nameChsFull : propertyId}」的值，取消选择会把这些值清掉，确定吗？`)) {
                return;
            }

            // 取消对应的复选框选择
            const checkbox = document.querySelector(`#prop_${propertyId}, #cprop_${propertyId}`);
            if (checkbox) {
                checkbox.checked = false;
            }

            // 从已选择属性中移除
            const index = selectedProperties.findIndex(p => p.id === propertyId);
            if (index !== -1) {
                selectedProperties.splice(index, 1);
                if (property) {
                    enchantRecord.removeSelectedProperty(property);
                }
                // 即时生效：立刻重建表格列与步骤
                applySelectedProperties();
                updateSelectedPropertiesDisplay();
            }
        });
        selectedPropertiesDisplay._removeDelegate = true;
    }
}

// 更新显示
function updateDisplay() {
    updateTableContent();
    updateSuccessRate();
    updateTableSuccessRate(); // 更新表格下方的成功率显示
    updateResultDisplay();
}

// 检查两个步骤是否具有相同的附魔变化值
function areStepsEqual(step1, step2) {
    // 检查步骤忽略状态，如果忽略状态不同，则不视为重复步骤
    if (step1.isIgnored !== step2.isIgnored) {
        return false;
    }

    // 如果步骤数量不同，则不相等
    if (step1.enchantments.length !== step2.enchantments.length) {
        return false;
    }

    // 检查步骤有效性，如果有效性不同，则不视为重复步骤
    if (step1.isValid !== step2.isValid) {
        return false;
    }

    // 检查是否为空步骤（所有属性值都为0）
    const isStep1Empty = step1.enchantments.every(enchant => enchant.value === 0);
    const isStep2Empty = step2.enchantments.every(enchant => enchant.value === 0);

    // 如果其中一个是空步骤，则不视为重复步骤
    if (isStep1Empty || isStep2Empty) {
        return false;
    }

    // 检查每个附魔属性的值是否相同
    for (let i = 0; i < step1.enchantments.length; i++) {
        const enchant1 = step1.enchantments[i];
        const enchant2 = step2.enchantments[i];

        // 检查属性ID和值是否都相同
        if (enchant1.property.id !== enchant2.property.id || enchant1.value !== enchant2.value) {
            return false;
        }
    }

    return true;
}

// 将连续的重复步骤分组
function groupRepeatedSteps(steps) {
    if (steps.length === 0) return [];

    const groupedSteps = [];
    let currentGroup = [steps[0]];

    for (let i = 1; i < steps.length; i++) {
        // 检查当前步骤是否与前一个步骤相同
        if (areStepsEqual(steps[i], steps[i - 1])) {
            // 相同则添加到当前组
            currentGroup.push(steps[i]);
        } else {
            // 不同则结束当前组，开始新组
            groupedSteps.push({
                steps: currentGroup,
                isRepeated: currentGroup.length > 1,
                count: currentGroup.length
            });
            currentGroup = [steps[i]];
        }
    }

    // 添加最后一组
    groupedSteps.push({
        steps: currentGroup,
        isRepeated: currentGroup.length > 1,
        count: currentGroup.length
    });

    return groupedSteps;
}

// 用于跟踪展开的重复步骤组
let expandedGroups = {};

// 更新表格内容
function updateTableContent() {
    // 保存当前选中的单元格信息
    let selectedCellInfo = null;
    if (selectedCell) {
        selectedCellInfo = {
            stepIndex: selectedCell.dataset.stepIndex,
            propertyId: selectedCell.dataset.propertyId,
            columnType: selectedCell.dataset.columnType
        };
    }

    const tbody = document.querySelector('#enchantTable tbody');
    tbody.innerHTML = '';

    // 对步骤进行分组，将连续的重复步骤合并
    const groupedSteps = groupRepeatedSteps(enchantRecord.enchantmentSteps);

    let displayedIndex = 0; // 用于显示的索引
    let actualIndex = 0; // 实际步骤索引

    // 遍历分组后的步骤
    groupedSteps.forEach((group, groupIndex) => {
        if (group.isRepeated) {
            // 为重复步骤组添加控制行
            const controlRow = document.createElement('tr');
            controlRow.classList.add('repeat-control-row');

            // 检查组内是否有无效步骤或被忽略的步骤
            const hasInvalidStep = group.steps.some(step => !step.isValid);
            const hasIgnoredStep = group.steps.some(step => step.isIgnored);

            // 如果组内有无效步骤，添加无效类
            if (hasInvalidStep) {
                controlRow.classList.add('invalid');
            }

            // 如果组内有被忽略的步骤，添加特殊类
            if (hasIgnoredStep) {
                controlRow.classList.add('has-ignored-steps');
            }

            // 控制行的单元格
            const controlCell = document.createElement('td');
            controlCell.colSpan = selectedProperties.length + 1;
            controlCell.classList.add('repeat-control-cell');
            controlCell.style.textAlign = 'center';
            controlCell.style.cursor = 'pointer';
            // 颜色交给 CSS（.repeat-control-row[.invalid|.has-ignored-steps] td），
            // 这里不再写内联样式，否则主题层盖不住（内联样式优先级最高）
            controlCell.dataset.groupIndex = groupIndex;

            // 检查是否展开显示
            // 展开状态按"组内步骤 id"记：组下标会随增删/粘贴步骤而变化，
            // 用组下标做 key 会让展开状态指到别的组（展开的组自己收起、没点过的组突然展开）
            const isExpanded = group.steps.some(step => expandedGroups[step.id]);

            // 设置初始状态文本
            if (isExpanded) {
                controlCell.textContent = `↑ 以下步骤重复${group.count}次 (点击折叠)`;
            } else {
                controlCell.textContent = `↓ 以下步骤重复${group.count}次 (点击展开)`;
            }

            // 添加点击事件来切换展开/折叠状态
            controlCell.addEventListener('click', function (e) {
                e.stopPropagation();

                // 切换展开状态：按组内步骤 id 记（不能用组下标 —— 增删步骤后下标会变）
                const wasExpanded = group.steps.some(step => expandedGroups[step.id]);
                group.steps.forEach(step => {
                    if (wasExpanded) {
                        delete expandedGroups[step.id];
                    } else {
                        expandedGroups[step.id] = true;
                    }
                });

                this.textContent = wasExpanded
                    ? `↓ 以下步骤重复${group.count}次 (点击展开)`
                    : `↑ 以下步骤重复${group.count}次 (点击折叠)`;

                updateTableContent(); // 重新渲染表格
            });

            controlRow.appendChild(controlCell);
            tbody.appendChild(controlRow);

            if (isExpanded) {
                // 展开状态 - 显示所有重复步骤
                group.steps.forEach((step, indexInGroup) => {
                    const row = document.createElement('tr');
                    row.classList.add('repeated-step'); // 标记为重复步骤组内的行
                    row.dataset.groupIndex = groupIndex; // 标记所属组索引
                    row.dataset.stepInGroup = indexInGroup; // 标记在组内的位置

                    // 标记组内第一行和最后一行，用于虚线框样式
                    if (indexInGroup === 0) {
                        row.classList.add('repeated-step-first');
                    }
                    if (indexInGroup === group.steps.length - 1) {
                        row.classList.add('repeated-step-last');
                    }

                    // 添加忽略/无效步骤的样式类
                    if (step.isIgnored) {
                        row.classList.add('ignored');
                    } else if (!step.isValid) {
                        row.classList.add('invalid');
                    }

                    // 潜力值列
                    const potentialCell = document.createElement('td');
                    if (step.isIgnored) {
                        potentialCell.textContent = 'N/A';
                    } else {
                        // 添加序号标记：③/5 表示第3个/共5个
                        const orderNumber = indexInGroup + 1;
                        const totalCount = group.steps.length;
                        potentialCell.innerHTML = `<span class="repeat-step-order">${orderNumber}/${totalCount}</span> ${step.postEnchantmentPotential}`;
                    }
                    potentialCell.dataset.stepIndex = actualIndex; // 使用实际索引
                    potentialCell.dataset.actualIndex = actualIndex; // 保存实际索引
                    potentialCell.dataset.columnType = 'potential';
                    row.appendChild(potentialCell);

                    // 属性列
                    selectedProperties.forEach(property => {
                        const cell = document.createElement('td');
                        cell.dataset.stepIndex = actualIndex; // 使用实际索引
                        cell.dataset.actualIndex = actualIndex; // 保存实际索引
                        cell.dataset.propertyId = property.id;

                        switch (currentViewMode) {
                            case 'change':
                                // 显示属性变化值
                                const enchantment = step.enchantments.find(e => e.property.id === property.id);
                                // 只有当属性值不为0时才显示
                                if (enchantment && enchantment.value !== 0) {
                                    // 显示实际变化值（与结果区口径一致）
                                    const value = attrNumToActualNum(property, enchantment.value);
                                    // 属性觉醒类型特殊处理
                                    if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                                        cell.textContent = property.nameChsAbbr;
                                    } else {
                                        // 正数显示+号
                                        cell.textContent = value >= 0 ? `+${value}` : value.toString();
                                    }
                                } else {
                                    cell.textContent = '';
                                }
                                break;
                            case 'value':
                                // 显示附魔后的属性值
                                if (step.isIgnored) {
                                    cell.textContent = 'N/A';
                                } else {
                                    const currentValue = step.currentProperties[property.id] || 0;
                                    // 获取上一步的属性值
                                    let previousValue = 0;
                                    const stepIndexInRecord = enchantRecord.enchantmentSteps.findIndex(s => s.id === step.id);
                                    if (stepIndexInRecord > 0) {
                                        const previousStep = enchantRecord.enchantmentSteps[stepIndexInRecord - 1];
                                        previousValue = previousStep.currentProperties[property.id] || 0;
                                    }

                                    // 只有当属性值发生变化时才显示
                                    if (currentValue !== previousValue) {
                                        // 属性觉醒类型特殊处理
                                        if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                                            cell.textContent = property.nameChsAbbr;
                                        } else {
                                            // 使用attrNumToActualNum转化数值，直接显示附魔后的值
                                            const actualCurrentValue = attrNumToActualNum(property, currentValue);
                                            // 正数显示+号
                                            const sign = actualCurrentValue >= 0 ? '+' : '';
                                            cell.textContent = `${sign}${actualCurrentValue}`;
                                        }
                                    } else {
                                        cell.textContent = '';
                                    }
                                }
                                break;
                            case 'potential':
                                // 显示各属性消耗潜力
                                if (step.isIgnored) {
                                    cell.textContent = 'N/A';
                                } else {
                                    const potentialChange = step.propertyPotentialChanges[property.id] || 0;
                                    // 只有当潜力变化不为0时才显示
                                    if (potentialChange !== 0) {
                                        cell.textContent = potentialChange > 0 ? `+${potentialChange}` : potentialChange.toString();
                                    } else {
                                        // 潜力无变化时，根据属性值变化显示-0或+0
                                        const enchantment = step.enchantments.find(e => e.property.id === property.id);
                                        if (enchantment && enchantment.value !== 0) {
                                            // 属性值有变化但潜力无变化
                                            if (enchantment.value > 0) {
                                                cell.textContent = '-0'; // 消耗0点潜力但属性值增加
                                            } else {
                                                cell.textContent = '+0'; // 返还0点潜力但属性值减少
                                            }
                                        } else {
                                            cell.textContent = '';
                                        }
                                    }
                                }
                                break;
                            case 'material':
                                // 显示各属性消耗素材
                                if (step.isIgnored) {
                                    cell.textContent = 'N/A';
                                } else {
                                    const materialCost = step.propertyMaterialCosts[property.id] || 0;
                                    // 只有当素材消耗不为0时才显示
                                    if (materialCost !== 0) {
                                        // 如果是对象，提取其中的值显示
                                        if (typeof materialCost === 'object') {
                                            const materialValues = [];
                                            for (const key in materialCost) {
                                                if (materialCost[key] !== 0) {
                                                    // 使用中文表示素材类型
                                                    let materialName = key;
                                                    switch (key) {
                                                        case 'metal':
                                                            materialName = '金属';
                                                            break;
                                                        case 'cloth':
                                                            materialName = '布料';
                                                            break;
                                                        case 'beast':
                                                            materialName = '兽品';
                                                            break;
                                                        case 'wood':
                                                            materialName = '木材';
                                                            break;
                                                        case 'medicine':
                                                            materialName = '药品';
                                                            break;
                                                        case 'mana':
                                                            materialName = '魔素';
                                                            break;
                                                    }
                                                    materialValues.push(`${materialName} ${materialCost[key]}`);
                                                }
                                            }
                                            cell.textContent = materialValues.length > 0 ? materialValues.join(', ') : '';
                                        } else {
                                            cell.textContent = materialCost;
                                        }
                                    } else {
                                        cell.textContent = '';
                                    }
                                }
                                break;
                        }

                        row.appendChild(cell);
                    });

                    tbody.appendChild(row);
                    displayedIndex++;
                    actualIndex++; // 增加实际索引
                });
            } else {
                // 折叠状态 - 显示一行汇总信息
                const firstStep = group.steps[0];
                const lastStep = group.steps[group.steps.length - 1];
                const row = document.createElement('tr');
                row.classList.add('repeated-steps');
                row.classList.add('collapsed'); // 添加折叠样式

                // 如果组内有被忽略的步骤，添加特殊类
                if (hasIgnoredStep) {
                    row.classList.add('has-ignored-steps');
                }

                // 如果组内有无效步骤，添加无效类（优先级更高）
                if (hasInvalidStep) {
                    row.classList.add('invalid');
                }

                row.dataset.groupIndex = groupIndex;

                // 潜力值列 - 显示最后一个步骤的潜力值
                const potentialCell = document.createElement('td');
                if (lastStep.isIgnored) {
                    potentialCell.textContent = 'N/A';
                } else {
                    // 添加占位序号标记，与展开状态保持列宽一致
                    const totalCount = group.steps.length;
                    potentialCell.innerHTML = `<span class="repeat-step-order">${totalCount}/${totalCount}</span> ${lastStep.postEnchantmentPotential}`;
                }
                potentialCell.dataset.groupIndex = groupIndex;
                potentialCell.dataset.columnType = 'potential';
                // 保存第一个和最后一个步骤的实际索引
                potentialCell.dataset.firstIndex = actualIndex;
                potentialCell.dataset.lastIndex = actualIndex + group.steps.length - 1;
                row.appendChild(potentialCell);

                // 属性列 - 根据不同视图模式显示信息
                selectedProperties.forEach(property => {
                    const cell = document.createElement('td');
                    cell.dataset.groupIndex = groupIndex;
                    // 保存第一个和最后一个步骤的实际索引
                    cell.dataset.firstIndex = actualIndex;
                    cell.dataset.lastIndex = actualIndex + group.steps.length - 1;

                    switch (currentViewMode) {
                        case 'change':
                            // 显示属性变化值和重复次数
                            const enchantment = firstStep.enchantments.find(e => e.property.id === property.id);
                            if (enchantment && enchantment.value !== 0) {
                                if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                                    // 属性觉醒没有数值含义，直接显示属性名（与重复展开行、结果区一致）
                                    cell.textContent = property.nameChsAbbr;
                                } else {
                                    // 显示实际变化值（与结果区口径一致）
                                    const value = attrNumToActualNum(property, enchantment.value);
                                    cell.textContent = `${value > 0 ? `+${value}` : value.toString()} (×${group.count})`;
                                }
                            } else {
                                cell.textContent = '';
                            }
                            break;
                        case 'value':
                            // 显示附魔后的属性值（仅对发生变化的属性显示最终值）
                            const firstValue = firstStep.currentProperties[property.id] || 0;
                            const lastValue = lastStep.currentProperties[property.id] || 0;

                            // 只有当属性值发生变化时才显示
                            if (firstValue !== lastValue) {
                                if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                                    // 属性觉醒没有数值含义，直接显示属性名（与重复展开行一致）
                                    cell.textContent = property.nameChsAbbr;
                                } else {
                                    const actualValue = attrNumToActualNum(property, lastValue);
                                    cell.textContent = actualValue;
                                }
                            } else {
                                // 属性值没有变化，检查是否有附魔变化（但最终值相同的情况）
                                const hasEnchantmentChange = firstStep.enchantments.some(e =>
                                    e.property.id === property.id && e.value !== 0);

                                if (hasEnchantmentChange) {
                                    // 有附魔变化但最终值相同，显示0或不显示
                                    cell.textContent = '';
                                } else {
                                    cell.textContent = '';
                                }
                            }
                            break;
                        case 'potential':
                            // 显示各属性消耗潜力（重复步骤折叠时按"每步"显示）
                            // 说明：游戏里重复步骤是各自独立的步骤，每一步都会单独取整，折叠行的值不能相加，
                            // 因此这里只显示"每步"的分摊值（各步不同时显示区间），真实消耗请看潜力列
                            if (firstStep.isIgnored) {
                                // 如果是忽略的步骤，显示N/A
                                cell.textContent = 'N/A';
                            } else {
                                // 收集组内各步该属性的潜力分摊值
                                const stepPotentialChanges = group.steps.map(step => step.propertyPotentialChanges[property.id] || 0);

                                if (stepPotentialChanges.some(change => change !== 0)) {
                                    if (stepPotentialChanges.every(change => change === stepPotentialChanges[0])) {
                                        // 各步分摊值相同，显示每步的值
                                        const potentialChange = stepPotentialChanges[0];
                                        cell.textContent = `${potentialChange > 0 ? `+${potentialChange}` : potentialChange.toString()}/步`;
                                    } else {
                                        // 各步分摊值不同（例如越过衰减阈值后翻倍），显示区间
                                        const sortedChanges = [...stepPotentialChanges].sort((a, b) => Math.abs(a) - Math.abs(b));
                                        const minChange = sortedChanges[0];
                                        const maxChange = sortedChanges[sortedChanges.length - 1];
                                        cell.textContent = `${minChange > 0 ? `+${minChange}` : minChange.toString()}~${maxChange > 0 ? `+${maxChange}` : maxChange.toString()}/步`;
                                    }
                                } else {
                                    // 各步潜力变化都为0时，根据属性值变化显示-0或+0
                                    const enchantment = firstStep.enchantments.find(e => e.property.id === property.id);
                                    if (enchantment && enchantment.value !== 0) {
                                        // 属性值有变化但潜力无变化
                                        cell.textContent = enchantment.value > 0 ? '-0/步' : '+0/步';
                                    } else {
                                        cell.textContent = '';
                                    }
                                }
                            }
                            break;
                        case 'material':
                            // 显示各属性消耗素材和重复次数
                            // 修复：计算所有折叠步骤的素材消耗总和，而不是简单乘以firstStep的消耗
                            let totalGroupMaterialCost = 0;
                            let materialCostDetails = {};
                            let hasVaryingMaterialCosts = false;

                            // 计算所有步骤的素材消耗总和
                            group.steps.forEach(step => {
                                const stepMaterialCost = step.propertyMaterialCosts[property.id] || 0;
                                if (typeof stepMaterialCost === 'object') {
                                    // 累加对象类型的素材消耗
                                    for (const key in stepMaterialCost) {
                                        if (stepMaterialCost[key] !== 0) {
                                            if (!materialCostDetails[key]) {
                                                materialCostDetails[key] = [];
                                            }
                                            materialCostDetails[key].push(stepMaterialCost[key]);
                                            totalGroupMaterialCost += stepMaterialCost[key];
                                        }
                                    }
                                } else if (stepMaterialCost !== 0) {
                                    // 累加数值类型的素材消耗
                                    totalGroupMaterialCost += stepMaterialCost;
                                }
                            });

                            // 检查是否有不同的素材消耗
                            for (const key in materialCostDetails) {
                                if (materialCostDetails[key].length > 0) {
                                    const firstValue = materialCostDetails[key][0];
                                    if (!materialCostDetails[key].every(value => value === firstValue)) {
                                        hasVaryingMaterialCosts = true;
                                        break;
                                    }
                                }
                            }

                            // 显示素材消耗
                            if (totalGroupMaterialCost !== 0) {
                                if (Object.keys(materialCostDetails).length > 0) {
                                    // 处理对象类型的素材消耗
                                    const materialValues = [];
                                    for (const key in materialCostDetails) {
                                        if (materialCostDetails[key].length > 0) {
                                            // 使用中文表示素材类型
                                            let materialName = key;
                                            switch (key) {
                                                case 'metal':
                                                    materialName = '金属';
                                                    break;
                                                case 'cloth':
                                                    materialName = '布料';
                                                    break;
                                                case 'beast':
                                                    materialName = '兽品';
                                                    break;
                                                case 'wood':
                                                    materialName = '木材';
                                                    break;
                                                case 'medicine':
                                                    materialName = '药品';
                                                    break;
                                                case 'mana':
                                                    materialName = '魔素';
                                                    break;
                                            }

                                            const totalForKey = materialCostDetails[key].reduce((sum, val) => sum + val, 0);
                                            if (hasVaryingMaterialCosts) {
                                                materialValues.push(`${materialName} ${totalForKey}`);
                                            } else {
                                                const firstValue = materialCostDetails[key][0];
                                                // materialValues.push(`${materialName} ${firstValue} (×${group.count}, 总计: ${totalForKey})`);
                                                materialValues.push(`${materialName} ${totalForKey}`);
                                            }
                                        }
                                    }
                                    cell.textContent = materialValues.length > 0 ? materialValues.join(', ') : '';
                                } else {
                                    // 处理数值类型的素材消耗
                                    cell.textContent = `${totalGroupMaterialCost}`;
                                }
                            } else {
                                cell.textContent = '';
                            }
                            break;
                    }

                    row.appendChild(cell);
                });

                tbody.appendChild(row);
                displayedIndex++;
                actualIndex += group.steps.length; // 增加实际索引
            }
        } else {
            // 处理普通步骤（非重复步骤）
            group.steps.forEach((step, indexInGroup) => {
                const row = document.createElement('tr');

                // 添加忽略/无效步骤的样式类
                if (step.isIgnored) {
                    row.classList.add('ignored');
                } else if (!step.isValid) {
                    row.classList.add('invalid');
                }

                // 潜力值列
                const potentialCell = document.createElement('td');
                if (step.isIgnored) {
                    potentialCell.textContent = 'N/A';
                } else {
                    potentialCell.textContent = step.postEnchantmentPotential;
                }
                potentialCell.dataset.stepIndex = actualIndex; // 使用实际索引
                potentialCell.dataset.actualIndex = actualIndex; // 保存实际索引
                potentialCell.dataset.columnType = 'potential';
                row.appendChild(potentialCell);

                // 属性列
                selectedProperties.forEach(property => {
                    const cell = document.createElement('td');
                    cell.dataset.stepIndex = actualIndex; // 使用实际索引
                    cell.dataset.actualIndex = actualIndex; // 保存实际索引
                    cell.dataset.propertyId = property.id;

                    switch (currentViewMode) {
                        case 'change':
                            // 显示属性变化值
                            const enchantment = step.enchantments.find(e => e.property.id === property.id);
                            // 只有当属性值不为0时才显示（被忽略的步骤也照样显示，便于用户知道被忽略的值是多少）
                            if (enchantment && enchantment.value !== 0) {
                                if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                                    // 属性觉醒没有数值含义，直接显示属性名（与重复展开行、结果区一致）
                                    cell.textContent = property.nameChsAbbr;
                                } else {
                                    // 显示实际变化值（与结果区口径一致）
                                    const value = attrNumToActualNum(property, enchantment.value);
                                    cell.textContent = value > 0 ? `+${value}` : value.toString();
                                }
                            } else {
                                cell.textContent = '';
                            }
                            break;
                        case 'value':
                            // 显示附魔后的属性值
                            if (step.isIgnored) {
                                cell.textContent = 'N/A';
                            } else {
                                const currentValue = step.currentProperties[property.id] || 0;
                                // 获取上一步的属性值
                                let previousValue = 0;
                                const stepIndexInRecord = enchantRecord.enchantmentSteps.findIndex(s => s.id === step.id);
                                if (stepIndexInRecord > 0) {
                                    const previousStep = enchantRecord.enchantmentSteps[stepIndexInRecord - 1];
                                    previousValue = previousStep.currentProperties[property.id] || 0;
                                }

                                // 只有当属性值发生变化时才显示
                                if (currentValue !== previousValue) {
                                    if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                                        // 属性觉醒没有数值含义，直接显示属性名（与重复展开行一致）
                                        cell.textContent = property.nameChsAbbr;
                                    } else {
                                        // 使用attrNumToActualNum转化数值，直接显示附魔后的值
                                        const actualCurrentValue = attrNumToActualNum(property, currentValue);
                                        cell.textContent = actualCurrentValue;
                                    }
                                } else {
                                    cell.textContent = '';
                                }
                            }
                            break;
                        case 'potential':
                            // 显示各属性消耗潜力
                            if (step.isIgnored) {
                                cell.textContent = 'N/A';
                            } else {
                                const potentialChange = step.propertyPotentialChanges[property.id] || 0;
                                // 只有当潜力变化不为0时才显示
                                if (potentialChange !== 0) {
                                    cell.textContent = potentialChange > 0 ? `+${potentialChange}` : potentialChange.toString();
                                } else {
                                    // 潜力无变化时，根据属性值变化显示-0或+0
                                    const enchantment = step.enchantments.find(e => e.property.id === property.id);
                                    if (enchantment && enchantment.value !== 0) {
                                        // 属性值有变化但潜力无变化
                                        if (enchantment.value > 0) {
                                            cell.textContent = '-0'; // 消耗0点潜力但属性值增加
                                        } else {
                                            cell.textContent = '+0'; // 返还0点潜力但属性值减少
                                        }
                                    } else {
                                        cell.textContent = '';
                                    }
                                }
                            }
                            break;
                        case 'material':
                            // 显示各属性消耗素材
                            if (step.isIgnored) {
                                cell.textContent = 'N/A';
                            } else {
                                const materialCost = step.propertyMaterialCosts[property.id] || 0;
                                // 只有当素材消耗不为0时才显示
                                if (materialCost !== 0) {
                                    // 如果是对象，提取其中的值显示
                                    if (typeof materialCost === 'object') {
                                        const materialValues = [];
                                        for (const key in materialCost) {
                                            if (materialCost[key] !== 0) {
                                                // 使用中文表示素材类型
                                                let materialName = key;
                                                switch (key) {
                                                    case 'metal':
                                                        materialName = '金属';
                                                        break;
                                                    case 'cloth':
                                                        materialName = '布料';
                                                        break;
                                                    case 'beast':
                                                        materialName = '兽品';
                                                        break;
                                                    case 'wood':
                                                        materialName = '木材';
                                                        break;
                                                    case 'medicine':
                                                        materialName = '药品';
                                                        break;
                                                    case 'mana':
                                                        materialName = '魔素';
                                                        break;
                                                }
                                                materialValues.push(`${materialName} ${materialCost[key]}`);
                                            }
                                        }
                                        cell.textContent = materialValues.length > 0 ? materialValues.join(', ') : '';
                                    } else {
                                        cell.textContent = materialCost;
                                    }
                                } else {
                                    cell.textContent = '';
                                }
                                break;
                            }
                    }

                    row.appendChild(cell);
                });

                tbody.appendChild(row);
                displayedIndex++;
                actualIndex++; // 增加实际索引
            });
        }
    });

    // 添加新步骤按钮行（移到最后）
    const addRow = document.createElement('tr');
    const addCell = document.createElement('td');
    addCell.colSpan = selectedProperties.length + 1;
    addCell.textContent = '+ 添加新步骤';
    addCell.style.textAlign = 'center';
    addCell.style.cursor = 'pointer';
    addCell.addEventListener('click', addNewStepAtEnd);
    addRow.appendChild(addCell);
    tbody.appendChild(addRow);

    // 恢复选中状态
    let selectionRestored = false;
    if (selectedCellInfo && selectedCellInfo.stepIndex !== undefined) {
        const cells = tbody.querySelectorAll('td');
        cells.forEach(cell => {
            // 只匹配有 stepIndex 的单元格（排除折叠行、控制行、添加按钮行）
            if (cell.dataset.stepIndex !== undefined &&
                cell.dataset.stepIndex === selectedCellInfo.stepIndex &&
                ((cell.dataset.propertyId === selectedCellInfo.propertyId && selectedCellInfo.propertyId) ||
                    (cell.dataset.columnType === selectedCellInfo.columnType && !selectedCellInfo.propertyId))) {
                cell.classList.add('selected');
                selectedCell = cell;
                selectionRestored = true;
            }
        });
    }

    // 表格已重建但找不到对应单元格（步骤被删除、属性列被移除、步骤被折叠等）：
    // 必须清空 selectedCell，否则它仍指向已被移除的旧 DOM 节点，
    // 后续“删除/上移/下移/复制/粘贴步骤”会读到过期的 stepIndex，操作到错误的步骤上
    if (!selectionRestored) {
        selectedCell = null;
    }
}

// 更新表格下方的成功率显示
function updateTableSuccessRate() {
    const successRateElement = document.getElementById('tableSuccessRateValue');
    if (successRateElement && enchantRecord.finalSingleSuccessRate !== null) {
        const rate = Math.round(enchantRecord.finalSingleSuccessRate);
        if (rate > 999) {
            successRateElement.textContent = '>999';
        } else {
            successRateElement.textContent = rate;
        }
    } else if (successRateElement) {
        successRateElement.textContent = 'N/A';
    }
}

// 更新成功率显示
function updateSuccessRate() {
    const successRateElement = document.getElementById('successRateValue');
    if (enchantRecord.finalSingleSuccessRate !== null) {
        const rate = Math.round(enchantRecord.finalSingleSuccessRate);
        if (rate > 999) {
            successRateElement.textContent = '>999';
        } else {
            successRateElement.textContent = rate;
        }
    } else {
        successRateElement.textContent = 'N/A';
    }
}

// 更新结果展示
function updateResultDisplay() {
    const resultDisplay = document.getElementById('resultDisplay');
    const includeExportData = document.getElementById('includeExportData').checked;

    // 如果没有步骤，显示默认信息
    if (enchantRecord.enchantmentSteps.length === 0) {
        resultDisplay.textContent = '暂无附魔结果';
        return;
    }

    // 构建结果文本
    let resultText = '';

    // 顶部属性总览（使用中文简写名）
    // 按照用户选择的属性顺序显示
    const finalProperties = enchantRecord.getFinalProperties();
    let propertyOverview = '附魔结果';
    for (const property of selectedProperties) {
        const value = finalProperties[property.id];

        // 只显示非零属性
        if (value !== 0) {
            const actualValue = attrNumToActualNum(property, value);
            // 属性觉醒类型直接显示"原属性"或"非原属性"
            if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                propertyOverview += `｜${property.nameChsAbbr}`;
            } else {
                // 其他属性显示实际值，正数加+号
                const sign = actualValue > 0 ? '+' : '';
                propertyOverview += `｜${property.nameChsAbbr}${sign}${actualValue}${property.isPercentage ? '%' : ''}`;
            }
        }
    }
    resultText += propertyOverview + '\n\n';

    // 基础信息
    resultText += `装备类型｜${enchantRecord.equipmentType.nameChsFull}\n`;
    resultText += `初始潜力｜${enchantRecord.equipmentPotential}\n`;

    // 只有非默认值才显示
    if (enchantRecord.baseEquipmentPotential !== 1) {
        resultText += `基础潜力｜${enchantRecord.baseEquipmentPotential}\n`;
    }

    if (enchantRecord.smithingLevel !== 0) {
        resultText += `锻冶熟练度｜${enchantRecord.smithingLevel}\n`;
    }

    // 铁砧等级改为一直显示
    // if (enchantRecord.anvilLevel !== 40) {
    //     resultText += `铁砧等级｜${enchantRecord.anvilLevel}\n`;
    // }
    resultText += `铁砧技能总等级｜Lv.${enchantRecord.anvilLevel}\n`;

    // 理解技能等级（只有非默认值才显示）
    const understandingSkills = enchantRecord.understandingSkills;
    let understandingText = '';
    if (understandingSkills.metal !== 0) {
        understandingText += `金属Lv.${understandingSkills.metal}｜`;
    }
    if (understandingSkills.beast !== 0) {
        understandingText += `兽品Lv.${understandingSkills.beast}｜`;
    }
    if (understandingSkills.wood !== 0) {
        understandingText += `木材Lv.${understandingSkills.wood}｜`;
    }
    if (understandingSkills.cloth !== 0) {
        understandingText += `布料Lv.${understandingSkills.cloth}｜`;
    }
    if (understandingSkills.medicine !== 0) {
        understandingText += `药品Lv.${understandingSkills.medicine}｜`;
    }
    if (understandingSkills.mana !== 0) {
        understandingText += `魔素Lv.${understandingSkills.mana}｜`;
    }

    if (understandingText) {
        // 去掉末尾的"｜"
        understandingText = understandingText.slice(0, -1);
        resultText += `理解素材｜${understandingText}\n`;
    }

    if (enchantRecord.masterEnhancement2Level !== 10) {
        resultText += `大师级强化技术II｜Lv.${enchantRecord.masterEnhancement2Level}\n`;
    }

    resultText += '\n';

    // 素材消耗
    resultText += '素材消耗';
    const totalMaterialCosts = enchantRecord.finalTotalMaterialCosts;
    if (totalMaterialCosts.metal > 0) resultText += `｜金属${totalMaterialCosts.metal}`;
    if (totalMaterialCosts.beast > 0) resultText += `｜兽品${totalMaterialCosts.beast}`;
    if (totalMaterialCosts.wood > 0) resultText += `｜木材${totalMaterialCosts.wood}`;
    if (totalMaterialCosts.cloth > 0) resultText += `｜布料${totalMaterialCosts.cloth}`;
    if (totalMaterialCosts.medicine > 0) resultText += `｜药品${totalMaterialCosts.medicine}`;
    if (totalMaterialCosts.mana > 0) resultText += `｜魔素${totalMaterialCosts.mana}`;
    resultText += '\n\n';

    // 附魔步骤
    let validStepIndex = 1;

    // 使用预读方式处理步骤显示，解决重复步骤聚合问题
    let i = 0;
    while (i < enchantRecord.enchantmentSteps.length) {
        const currentStep = enchantRecord.enchantmentSteps[i];

        // 跳过空步骤、无效步骤和被忽略的步骤
        if (!currentStep.isValid || currentStep.enchantments.every(e => e.value === 0) || currentStep.isIgnored) {
            i++;
            continue;
        }

        // 预读后续步骤，查找连续的重复步骤
        let repeatCount = 1;
        let j = i + 1;

        // 查找连续的重复步骤
        while (j < enchantRecord.enchantmentSteps.length) {
            const nextStep = enchantRecord.enchantmentSteps[j];

            // 跳过空步骤、无效步骤和被忽略的步骤
            if (!nextStep.isValid || nextStep.enchantments.every(e => e.value === 0) || nextStep.isIgnored) {
                j++;
                continue;
            }

            // 检查是否与当前步骤具有相同的附魔属性
            if (areStepsEqual(currentStep, nextStep)) {
                repeatCount++;
                j++;
            } else {
                break;
            }
        }

        // 如果有重复步骤，显示为分次附
        if (repeatCount > 1) {
            // 显示重复步骤组
            resultText += `${validStepIndex}. 分次附、每次附`;

            // 获取当前步骤的附魔属性（所有重复步骤应该相同）
            const enchantments = currentStep.enchantments.filter(enchant => enchant.value !== 0);

            // 显示每次附的属性变化值
            const enchantmentText = enchantments
                .map(enchant => {
                    const property = enchant.property;
                    const actualValue = attrNumToActualNum(property, enchant.value);

                    // 属性觉醒类型特殊处理
                    if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                        return `${property.nameChsAbbr}`;
                    } else {
                        // 正数显示+号
                        const sign = actualValue >= 0 ? '+' : '';
                        return `${property.nameChsAbbr}${sign}${actualValue}${property.isPercentage ? '%' : ''}`;
                    }
                })
                .join('、');

            resultText += enchantmentText;

            // 显示直到的最终结果
            resultText += `、直到`;

            // 查找最后一个有效步骤（跳过无效和被忽略的步骤）
            let lastValidStep = null;
            for (let k = j - 1; k >= i; k--) {
                const step = enchantRecord.enchantmentSteps[k];
                if (step.isValid && !step.isIgnored && !step.enchantments.every(e => e.value === 0)) {
                    lastValidStep = step;
                    break;
                }
            }

            // 显示最终属性值（取最后一个有效步骤）
            const finalEnchantments = enchantments
                .map(enchant => {
                    const property = enchant.property;
                    // 获取最终步骤该属性的值
                    const finalValue = lastValidStep.currentProperties[property.id] || 0;
                    const actualFinalValue = attrNumToActualNum(property, finalValue);

                    // 属性觉醒类型特殊处理
                    if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                        return `${property.nameChsAbbr}`;
                    } else {
                        // 正数显示+号
                        const sign = actualFinalValue >= 0 ? '+' : '';
                        return `${property.nameChsAbbr}${sign}${actualFinalValue}${property.isPercentage ? '%' : ''}`;
                    }
                })
                .join('、');

            resultText += finalEnchantments;

            // 显示结束时的剩余潜力值
            resultText += `｜${lastValidStep.postEnchantmentPotential}pt\n`;
            validStepIndex++;

            // 跳过已处理的重复步骤
            i = j;
        } else {
            // 单个步骤，当作普通步骤处理
            resultText += `${validStepIndex}. 附 `;

            // 显示该步骤附魔后的当前总属性（而非变化值）
            const enchantments = currentStep.enchantments.filter(enchant => enchant.value !== 0);
            const enchantmentText = enchantments
                .map(enchant => {
                    const property = enchant.property;
                    // 获取当前步骤该属性的值（附魔后的总属性）
                    const currentValue = currentStep.currentProperties[property.id] || 0;
                    const actualCurrentValue = attrNumToActualNum(property, currentValue);

                    // 属性觉醒类型特殊处理
                    if (property.enchantType === EnchantType.ENCHANT_TYPE_ELEMENT_ADDITION) {
                        return `${property.nameChsAbbr}`;
                    } else {
                        // 正数显示+号
                        const sign = actualCurrentValue >= 0 ? '+' : '';
                        return `${property.nameChsAbbr}${sign}${actualCurrentValue}${property.isPercentage ? '%' : ''}`;
                    }
                })
                .join('｜');

            resultText += enchantmentText;

            // 显示结束时的剩余潜力值
            resultText += `｜${currentStep.postEnchantmentPotential}pt\n`;
            validStepIndex++;

            // 处理下一个步骤
            i++;
        }
    }

    resultText += '\n';

    // 成功率
    if (enchantRecord.finalSingleSuccessRate !== null) {
        let singleRateText = Math.round(enchantRecord.finalSingleSuccessRate);
        if (singleRateText > 999) {
            singleRateText = '>999';
        }
        resultText += `单条成功率｜${singleRateText}%\n`;
    } else {
        resultText += `单条成功率｜N/A\n`;
    }

    if (enchantRecord.finalExpectedSuccessRate !== null) {
        // 保留2位小数
        let expectedRateText = parseFloat(enchantRecord.finalExpectedSuccessRate.toFixed(2));
        resultText += `期望成功率｜${expectedRateText}%\n`;
    } else {
        resultText += `期望成功率｜N/A\n`;
    }

    // 如果用户选择了包含导出数据，则在结果后添加导出代码
    if (includeExportData) {
        try {
            const exportedData = enchantRecord.exportCustomData();
            resultText += '\n' + exportedData;
        } catch (error) {
            console.error('导出数据时出错:', error);
            resultText += '\n代码生成失败\n';
        }
    }

    resultDisplay.textContent = resultText;
}

// 事件处理函数
function onEquipmentTypeChange(event) {
    const type = event.target.value;
    enchantRecord.setEquipmentType(
        type === 'armor' ? EquipmentType.EQUIPMENT_TYPE_ARMOR : EquipmentType.EQUIPMENT_TYPE_WEAPON
    );
    enchantRecord._recalculateAllSteps();
    updateDisplay();
    saveCurrentEnchantment(); // 保存到本地存储
}

function onPlayerLevelChange(event) {
    const level = parseInt(event.target.value);
    if (!isNaN(level) && level >= 200) {
        enchantRecord.playerLevel = level;
        enchantRecord._recalculateAllSteps();
        updateDisplay();
        saveCurrentEnchantment(); // 保存到本地存储
    }
}

function onEquipmentPotentialChange(event) {
    const potential = parseInt(event.target.value);
    if (!isNaN(potential) && potential > 0) {
        enchantRecord.equipmentPotential = potential;

        // 同步更新所有设备上的装备潜力显示
        // document.getElementById('equipmentPotential').value = potential;

        // const mobileEquipmentPotential = document.getElementById('equipmentPotentialMobile');
        // if (mobileEquipmentPotential) {
        //     mobileEquipmentPotential.value = potential;
        // }

        enchantRecord._recalculateAllSteps();
        updateDisplay();
        saveCurrentEnchantment(); // 保存到本地存储
    }
}

function onSmithingLevelChange(event) {
    const level = parseInt(event.target.value);
    if (!isNaN(level) && level >= 0) {
        enchantRecord.smithingLevel = level;
        enchantRecord._recalculateAllSteps();
        updateDisplay();
        saveCurrentEnchantment(); // 保存到本地存储
    }
}

// 附魔名称更改事件
function onEnchantmentNameChange() {
    const newName = document.getElementById('enchantmentName').value.trim() || '未命名附魔';
    enchantRecord.setName(newName);

    // 更新列表中的名称
    if (currentEnchantmentIndex >= 0 && currentEnchantmentIndex < enchantmentList.length) {
        enchantmentList[currentEnchantmentIndex].name = newName;
        updateEnchantmentSelector();
    }

    // 更新结果展示
    updateResultDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

// 附魔选择器更改事件
function onEnchantmentSelectorChange() {
    const selectedIndex = parseInt(document.getElementById('enchantmentSelector').value);
    switchToEnchantment(selectedIndex);
}

// // 更新基础信息
// function updateBasicInfo() {
//     const equipmentType = document.getElementById('equipmentType').value === 'weapon' ?
//         EquipmentType.EQUIPMENT_TYPE_WEAPON : EquipmentType.EQUIPMENT_TYPE_ARMOR;
//     const playerLevel = parseInt(document.getElementById('playerLevel').value) || 300;
//     const equipmentPotential = parseInt(document.getElementById('equipmentPotential').value) || 100;
//     const smithingLevel = parseInt(document.getElementById('smithingLevel').value) || 0;

//     enchantRecord.equipmentType = equipmentType;
//     enchantRecord.playerLevel = playerLevel;
//     enchantRecord.equipmentPotential = equipmentPotential;
//     enchantRecord.smithingLevel = smithingLevel;

//     // 更新显示
//     updateDisplay();
// }


// 更新基础信息显示
function updateBasicInfoDisplay() {
    document.getElementById('equipmentType').value = enchantRecord.equipmentType === EquipmentType.EQUIPMENT_TYPE_WEAPON ? 'weapon' : 'armor';
    document.getElementById('playerLevel').value = enchantRecord.playerLevel;
    document.getElementById('equipmentPotential').value = enchantRecord.equipmentPotential;
    document.getElementById('smithingLevel').value = enchantRecord.smithingLevel;
    document.getElementById('enchantmentName').value = enchantRecord.getName();

    // 更新移动端元素
    const mobileEnchantmentName = document.getElementById('enchantmentNameMobile');
    if (mobileEnchantmentName) {
        mobileEnchantmentName.value = enchantRecord.getName();
    }

    const mobileEquipmentPotential = document.getElementById('equipmentPotentialMobile');
    if (mobileEquipmentPotential) {
        mobileEquipmentPotential.value = enchantRecord.equipmentPotential;
    }

    const mobileSmithingLevel = document.getElementById('smithingLevelMobile');
    if (mobileSmithingLevel) {
        mobileSmithingLevel.value = enchantRecord.smithingLevel;
    }

    // 更新更多配置显示
    document.getElementById('baseEquipmentPotential').value = enchantRecord.baseEquipmentPotential;
    document.getElementById('anvilLevel').value = enchantRecord.anvilLevel;
    document.getElementById('masterEnhancement2Level').value = enchantRecord.masterEnhancement2Level;
    document.getElementById('understandingMetal').value = enchantRecord.understandingSkills.metal;
    document.getElementById('understandingCloth').value = enchantRecord.understandingSkills.cloth;
    document.getElementById('understandingBeast').value = enchantRecord.understandingSkills.beast;
    document.getElementById('understandingWood').value = enchantRecord.understandingSkills.wood;
    document.getElementById('understandingMedicine').value = enchantRecord.understandingSkills.medicine;
    document.getElementById('understandingMana').value = enchantRecord.understandingSkills.mana;

    // 更新附魔选择器
    // updateEnchantmentSelector();
}

function showMoreConfig() {
    // 填充当前配置值
    document.getElementById('baseEquipmentPotential').value = enchantRecord.baseEquipmentPotential;
    document.getElementById('anvilLevel').value = enchantRecord.anvilLevel;
    document.getElementById('masterEnhancement2Level').value = enchantRecord.masterEnhancement2Level;
    document.getElementById('understandingMetal').value = enchantRecord.understandingSkills.metal;
    document.getElementById('understandingCloth').value = enchantRecord.understandingSkills.cloth;
    document.getElementById('understandingBeast').value = enchantRecord.understandingSkills.beast;
    document.getElementById('understandingWood').value = enchantRecord.understandingSkills.wood;
    document.getElementById('understandingMedicine').value = enchantRecord.understandingSkills.medicine;
    document.getElementById('understandingMana').value = enchantRecord.understandingSkills.mana;

    document.getElementById('moreConfigModal').classList.remove('hidden');
}

function closeMoreConfig() {
    document.getElementById('moreConfigModal').classList.add('hidden');
}

function saveConfig() {
    // 保存配置
    const oldConfig = {
        baseEquipmentPotential: enchantRecord.baseEquipmentPotential,
        anvilLevel: enchantRecord.anvilLevel,
        masterEnhancement2Level: enchantRecord.masterEnhancement2Level,
        understandingSkills: { ...enchantRecord.understandingSkills }
    };

    // 下面统一用 readIntegerInput(输入框id, 当前值) 读取：输入框被清空或填了非数字时保留原值。
    // 不能直接 parseInt —— Math.max(0, Math.min(40, NaN)) 的结果还是 NaN，
    // 把 NaN 写进配置会让之后所有潜力、耗材计算全变 NaN
    enchantRecord.baseEquipmentPotential = readIntegerInput('baseEquipmentPotential', enchantRecord.baseEquipmentPotential);

    // 铁砧技能等级范围校验：0-40
    enchantRecord.anvilLevel = Math.max(0, Math.min(40, readIntegerInput('anvilLevel', enchantRecord.anvilLevel)));

    // 大师II等级范围校验：0-10
    enchantRecord.masterEnhancement2Level = Math.max(0, Math.min(10, readIntegerInput('masterEnhancement2Level', enchantRecord.masterEnhancement2Level)));

    // 理解技能等级范围校验：0-10（假设最大值也是10）
    enchantRecord.understandingSkills.metal = Math.max(0, Math.min(10, readIntegerInput('understandingMetal', enchantRecord.understandingSkills.metal)));
    enchantRecord.understandingSkills.cloth = Math.max(0, Math.min(10, readIntegerInput('understandingCloth', enchantRecord.understandingSkills.cloth)));
    enchantRecord.understandingSkills.beast = Math.max(0, Math.min(10, readIntegerInput('understandingBeast', enchantRecord.understandingSkills.beast)));
    enchantRecord.understandingSkills.wood = Math.max(0, Math.min(10, readIntegerInput('understandingWood', enchantRecord.understandingSkills.wood)));
    enchantRecord.understandingSkills.medicine = Math.max(0, Math.min(10, readIntegerInput('understandingMedicine', enchantRecord.understandingSkills.medicine)));
    enchantRecord.understandingSkills.mana = Math.max(0, Math.min(10, readIntegerInput('understandingMana', enchantRecord.understandingSkills.mana)));

    // 检查配置是否发生变化
    const configChanged =
        oldConfig.baseEquipmentPotential !== enchantRecord.baseEquipmentPotential ||
        oldConfig.anvilLevel !== enchantRecord.anvilLevel ||
        oldConfig.masterEnhancement2Level !== enchantRecord.masterEnhancement2Level ||
        oldConfig.understandingSkills.metal !== enchantRecord.understandingSkills.metal ||
        oldConfig.understandingSkills.cloth !== enchantRecord.understandingSkills.cloth ||
        oldConfig.understandingSkills.beast !== enchantRecord.understandingSkills.beast ||
        oldConfig.understandingSkills.wood !== enchantRecord.understandingSkills.wood ||
        oldConfig.understandingSkills.medicine !== enchantRecord.understandingSkills.medicine ||
        oldConfig.understandingSkills.mana !== enchantRecord.understandingSkills.mana;

    if (configChanged) {
        enchantRecord._recalculateAllSteps();
    }

    closeMoreConfig();
    updateDisplay();
    saveCurrentEnchantment(); // 保存到本地存储
}

// 表格点击事件处理
function onTableClick(event) {
    const cell = event.target;
    if (cell.tagName !== 'TD') return;

    // 检查是否是折叠步骤的单元格
    const row = cell.parentElement;
    if (row.classList.contains('repeated-steps') || row.classList.contains('repeat-control-row')) {
        // 不允许选择折叠步骤的单元格进行编辑
        return;
    }

    // 检查是否是"添加新步骤"按钮行，不允许选中
    if (cell.textContent === '+ 添加新步骤') {
        return;
    }

    // 移除之前选中的样式
    if (selectedCell) {
        selectedCell.classList.remove('selected');
    }

    // 添加选中样式
    cell.classList.add('selected');
    selectedCell = cell;

    // 更新忽略按钮文本
    updateIgnoreButton();
}

// 表格右键菜单事件处理
function onTableContextMenu(event) {
    const cell = event.target;
    if (cell.tagName !== 'TD') return;

    // 阻止默认右键菜单
    event.preventDefault();

    // 检查是否是折叠步骤的单元格
    const row = cell.parentElement;
    if (row.classList.contains('repeated-steps') || row.classList.contains('repeat-control-row')) {
        // 不允许选择折叠步骤的单元格进行编辑
        // showMessage('折叠状态下的步骤无法直接编辑，请先展开再编辑');
        return;
    }

    // 移除之前选中的样式
    if (selectedCell) {
        selectedCell.classList.remove('selected');
    }

    // 添加选中样式
    cell.classList.add('selected');
    selectedCell = cell;

    // 更新忽略按钮文本
    updateIgnoreButton();

    // 显示操作菜单
    showOperationMenu();
}

// 用于检测双击的变量
let lastTap = 0;
let lastTapCell = null;
// 用于检测长按的变量
let longPressTimer = null;
const longPressDuration = 500; // 长按持续时间（毫秒）

// 用于检测触摸移动的变量
let touchStartX = 0;
let touchStartY = 0;
const touchMoveThreshold = 10; // 触摸移动阈值，超过此距离则认为是拖动

// 存储当前正在编辑的重复步骤组信息
let currentEditingGroup = null;

// 表格双击事件处理
function onTableDblClick(event) {
    const cell = event.target;
    if (cell.tagName !== 'TD') return;

    // 检查是否是折叠步骤的单元格
    const row = cell.parentElement;
    if (row.classList.contains('repeat-control-row')) {
        // 不允许选择折叠步骤的单元格进行编辑
        // showMessage('折叠状态下的步骤无法直接编辑，请先展开再编辑');
        return;
    }

    // 检查是否是折叠的重复步骤
    if (row.classList.contains('repeated-steps') && row.classList.contains('collapsed')) {
        // 获取组索引
        const groupIndex = parseInt(row.dataset.groupIndex);
        if (!isNaN(groupIndex)) {
            // 显示编辑重复步骤的模态框
            showEditRepeatedStepsModal(groupIndex);
        }
        return;
    }

    // 移除之前选中的样式
    if (selectedCell) {
        selectedCell.classList.remove('selected');
    }

    // 添加选中样式
    cell.classList.add('selected');
    selectedCell = cell;

    // 更新忽略按钮文本
    updateIgnoreButton();

    // 如果是属性单元格，则打开属性编辑弹窗
    if (selectedCell.dataset.propertyId !== undefined) {
        showEditPropertyModal();
    }
}

// 表格触摸事件处理（用于移动端双击和长按支持）
function onTableTouchStart(event) {
    const cell = event.target;
    if (cell.tagName !== 'TD') return;

    // 记录触摸开始位置
    if (event.touches && event.touches.length > 0) {
        touchStartX = event.touches[0].clientX;
        touchStartY = event.touches[0].clientY;
    }

    // 清除之前的定时器
    if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
    }

    // 设置长按定时器
    longPressTimer = setTimeout(() => {
        // 检查是否是折叠步骤的单元格
        const row = cell.parentElement;
        // 区分repeat-control-row和repeated-steps元素
        if (row.classList.contains('repeated-steps')) {
            // 不允许选择折叠步骤的单元格进行编辑
            // showMessage('折叠状态下的步骤无法直接编辑，请先展开再编辑');
            return;
        }

        // 对于repeat-control-row，我们允许操作（用于展开/折叠）
        if (row.classList.contains('repeat-control-row')) {
            // 不做任何操作，允许默认的点击事件处理
            return;
        }

        // 移除之前选中的样式
        if (selectedCell) {
            selectedCell.classList.remove('selected');
        }

        // 添加选中样式
        cell.classList.add('selected');
        selectedCell = cell;

        // 更新忽略按钮文本
        updateIgnoreButton();

        // 显示操作菜单
        showOperationMenu();
    }, longPressDuration);
}

// 添加触摸移动事件处理函数
function onTableTouchMove(event) {
    // 如果没有长按定时器，直接返回
    if (!longPressTimer) return;

    // 获取当前触摸位置
    if (event.touches && event.touches.length > 0) {
        const touchCurrentX = event.touches[0].clientX;
        const touchCurrentY = event.touches[0].clientY;

        // 计算移动距离
        const deltaX = Math.abs(touchCurrentX - touchStartX);
        const deltaY = Math.abs(touchCurrentY - touchStartY);

        // 如果移动距离超过阈值，取消长按定时器
        if (deltaX > touchMoveThreshold || deltaY > touchMoveThreshold) {
            clearTimeout(longPressTimer);
            longPressTimer = null;
        }
    }
}

function onTableTouchEnd(event) {
    const cell = event.target;
    if (cell.tagName !== 'TD') return;

    // 清除长按定时器
    if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
    }

    const currentTime = new Date().getTime();
    const tapLength = currentTime - lastTap;

    // 检查是否为同一单元格且时间间隔小于300ms
    if (lastTapCell === cell && tapLength < 300 && tapLength > 0) {
        // 触发双击事件
        event.preventDefault();

        // 检查是否是折叠步骤的单元格
        const row = cell.parentElement;
        // 区分repeat-control-row和repeated-steps元素
        if (row.classList.contains('repeat-control-row')) {
            // 不允许选择折叠步骤的单元格进行编辑
            // showMessage('折叠状态下的步骤无法直接编辑，请先展开再编辑');
            return;
        }

        // 检查是否是折叠的重复步骤
        if (row.classList.contains('repeated-steps') && row.classList.contains('collapsed')) {
            // 获取组索引
            const groupIndex = parseInt(row.dataset.groupIndex);
            if (!isNaN(groupIndex)) {
                // 显示编辑重复步骤的模态框
                showEditRepeatedStepsModal(groupIndex);
            }
            return;
        }

        // 移除之前选中的样式
        if (selectedCell) {
            selectedCell.classList.remove('selected');
        }

        // 添加选中样式
        cell.classList.add('selected');
        selectedCell = cell;

        // 更新忽略按钮文本
        updateIgnoreButton();

        // 如果是属性单元格，则打开属性编辑弹窗
        if (selectedCell.dataset.propertyId !== undefined) {
            showEditPropertyModal();
        }

        // 重置计时器
        lastTap = 0;
        lastTapCell = null;
    } else {
        // 单击处理
        lastTap = currentTime;
        lastTapCell = cell;

        // 检查是否是折叠步骤的单元格
        const row = cell.parentElement;
        // 区分repeat-control-row和repeated-steps元素
        if (row.classList.contains('repeated-steps')) {
            // 不允许选择折叠步骤的单元格进行编辑
            // showMessage('折叠状态下的步骤无法直接编辑，请先展开再编辑');
            return;
        }

        // 对于repeat-control-row，我们允许操作（用于展开/折叠）
        if (row.classList.contains('repeat-control-row')) {
            // 不做任何操作，允许默认的点击事件处理
            return;
        }

        // 移除之前选中的样式
        if (selectedCell) {
            selectedCell.classList.remove('selected');
        }

        // 添加选中样式
        cell.classList.add('selected');
        selectedCell = cell;

        // 更新忽略按钮文本
        updateIgnoreButton();
    }
}

// 显示编辑折叠重复步骤的模态框
function showEditRepeatedStepsModal(groupIndex) {
    // 获取分组后的步骤
    const groupedSteps = groupRepeatedSteps(enchantRecord.enchantmentSteps);

    // 检查组索引是否有效
    if (groupIndex < 0 || groupIndex >= groupedSteps.length) {
        showMessage('无效的步骤组');
        return;
    }

    // 获取当前组
    const group = groupedSteps[groupIndex];

    // 检查是否为重复步骤组
    if (!group.isRepeated) {
        showMessage('该步骤组不是重复步骤');
        return;
    }

    // 保存当前编辑的组信息
    currentEditingGroup = {
        groupIndex: groupIndex,
        originalCount: group.count,
        steps: group.steps
    };

    // 获取模态框元素
    const modal = document.getElementById('editRepeatedStepsModal');
    const repeatCountInput = document.getElementById('repeatCountInput');
    const propertiesContainer = document.getElementById('repeatedStepProperties');

    // 设置重复次数
    repeatCountInput.value = group.count;

    // 清空属性容器
    propertiesContainer.innerHTML = '';

    // 获取第一个步骤的附魔属性（所有重复步骤应该相同）
    const firstStep = group.steps[0];

    // 为每个附魔属性创建编辑项
    firstStep.enchantments.forEach(enchant => {
        // 通过PropertyManager实例获取属性对象
        const property = propertyManager.getProperty(enchant.property.id);
        const value = enchant.value;

        if (!property) {
            console.error('无法找到属性:', enchant.property.id);
            return;
        }

        const propertyItem = document.createElement('div');
        propertyItem.className = 'property-item';
        propertyItem.innerHTML = `
            <span class="property-name">${property.nameChsAbbr}${property.isPercentage ? '(%)' : ''}</span>
            <div class="value-controls">
                <input type="number" class="property-value-input" 
                       data-property-id="${property.id}" 
                       value="${value}" min="-1000" max="1000">
                <div class="value-buttons">
                    <button class="decrease-property-value value-btn" data-property-id="${property.id}">-1</button>
                    <button class="increase-property-value value-btn" data-property-id="${property.id}">+1</button>
                </div>
            </div>
        `;

        propertiesContainer.appendChild(propertyItem);
    });

    // 绑定事件监听器
    bindEditRepeatedStepsEvents();

    // 刷新每个属性的实际值提示
    updateRepeatedStepActualValues();

    // 显示模态框
    modal.classList.remove('hidden');

    // 更新忽略按钮文本
    const toggleIgnoreBtn = document.getElementById('toggleIgnoreRepeatedStepsBtn');
    // 检查是否有被忽略的步骤
    const hasIgnored = group.steps.some(step => step.isIgnored);
    toggleIgnoreBtn.textContent = hasIgnored ? '取消忽略步骤' : '忽略步骤';
}

// 绑定编辑折叠重复步骤模态框的事件
function bindEditRepeatedStepsEvents() {
    // 获取相关元素
    const modal = document.getElementById('editRepeatedStepsModal');
    const closeBtn = modal.querySelector('.close');
    const repeatCountInput = document.getElementById('repeatCountInput');
    const decreaseRepeatCountBtn = document.getElementById('decreaseRepeatCountBtn');
    const increaseRepeatCountBtn = document.getElementById('increaseRepeatCountBtn');
    const confirmBtn = document.getElementById('confirmRepeatedStepsBtn');
    const cancelBtn = document.getElementById('cancelRepeatedStepsBtn');
    const toggleIgnoreBtn = document.getElementById('toggleIgnoreRepeatedStepsBtn');
    const deleteBtn = document.getElementById('deleteRepeatedStepsBtn');

    // 关闭按钮事件
    closeBtn.onclick = function () {
        modal.classList.add('hidden');
    };

    // 点击模态框外部关闭
    modal._outsideClickHandler = function (event) {
        if (event.target == modal) {
            modal.classList.add('hidden');
        }
    };
    // 先移除之前可能绑定的监听器，再添加新的
    document.removeEventListener('click', modal._outsideClickHandler);
    document.addEventListener('click', modal._outsideClickHandler);

    // 重复次数减少按钮
    decreaseRepeatCountBtn.onclick = function () {
        const currentValue = parseInt(repeatCountInput.value) || 1;
        if (currentValue > 1) {
            repeatCountInput.value = currentValue - 1;
        }
        updateRepeatedStepActualValues();
    };

    // 重复次数增加按钮
    increaseRepeatCountBtn.onclick = function () {
        const currentValue = parseInt(repeatCountInput.value) || 1;
        repeatCountInput.value = currentValue + 1;
        updateRepeatedStepActualValues();
    };

    // 重复次数输入框（手动输入时也要刷新实际值提示）
    repeatCountInput.oninput = updateRepeatedStepActualValues;

    // 属性值减少按钮
    document.querySelectorAll('.decrease-property-value').forEach(button => {
        button.onclick = function () {
            const propertyId = this.dataset.propertyId;
            const input = document.querySelector(`.property-value-input[data-property-id="${propertyId}"]`);
            const currentValue = parseInt(input.value) || 0;
            input.value = currentValue - 1;
            updateRepeatedStepActualValues();
        };
    });

    // 属性值增加按钮
    document.querySelectorAll('.increase-property-value').forEach(button => {
        button.onclick = function () {
            const propertyId = this.dataset.propertyId;
            const input = document.querySelector(`.property-value-input[data-property-id="${propertyId}"]`);
            const currentValue = parseInt(input.value) || 0;
            input.value = currentValue + 1;
            updateRepeatedStepActualValues();
        };
    });

    // 属性值输入框（手动输入时也要刷新实际值提示）
    document.querySelectorAll('.property-value-input').forEach(input => {
        input.oninput = updateRepeatedStepActualValues;
    });

    // 确认按钮
    confirmBtn.onclick = function () {
        updateRepeatedSteps();
        modal.classList.add('hidden');
    };

    // 取消按钮
    cancelBtn.onclick = function () {
        modal.classList.add('hidden');
    };

    // 忽略/取消忽略按钮
    toggleIgnoreBtn.onclick = function () {
        toggleIgnoreRepeatedSteps();
    };

    // 删除按钮
    deleteBtn.onclick = function () {
        if (confirm('确定要删除这些重复步骤吗？此操作无法撤销！')) {
            deleteRepeatedSteps();
            modal.classList.add('hidden');
        }
    };
}

// 刷新「编辑重复步骤」弹窗里「属性值」栏目上方的实际值说明
// 写法与双击单元格弹窗里那一行一致（属性全名 起始实际值 → 结束实际值），
// 写的是整个重复组的总变化；同时有多个属性在重复就一行一个属性
function updateRepeatedStepActualValues() {
    if (!currentEditingGroup) return;

    const propertiesContainer = document.getElementById('repeatedStepProperties');
    if (!propertiesContainer) return;
    const section = propertiesContainer.parentElement;
    if (!section) return;

    // 「属性值」标题上方放一个说明块（第一次打开时创建，之后复用）
    let summary = section.querySelector('.repeated-steps-actual-summary');
    if (!summary) {
        summary = document.createElement('div');
        summary.className = 'repeated-steps-actual-summary';
        section.insertBefore(summary, section.querySelector('h3'));
    }

    // 重复次数至少按 1 步算（输入为空/负数时不让说明乱掉）
    const repeatCount = Math.max(1, parseInt(document.getElementById('repeatCountInput').value) || 1);
    // 组内只要被忽略，整组就不生效（实际值不会变）
    const isIgnored = currentEditingGroup.steps.some(step => step.isIgnored);

    // 组内第一步在整个附魔记录里的实际索引
    const steps = enchantRecord.enchantmentSteps;
    const firstIndex = steps.findIndex(step => step.id === currentEditingGroup.steps[0].id);

    const lines = [];

    document.querySelectorAll('#repeatedStepProperties .property-value-input').forEach(input => {
        const propertyId = input.dataset.propertyId;
        const property = propertyManager.getProperty(propertyId);
        if (!property) return;

        const delta = parseInt(input.value) || 0;

        // 组开始前该属性的内部值：往前找第一个非忽略步骤（与 EnchantRecord 里的累积规则一致）
        let startInternal = 0;
        for (let i = firstIndex - 1; i >= 0; i--) {
            if (!steps[i].isIgnored) {
                startInternal = steps[i].currentProperties[propertyId] || 0;
                break;
            }
        }

        // 组结束后的内部值：每一步都加同样的变化值；被忽略的组不生效
        const endInternal = startInternal + (isIgnored ? 0 : repeatCount * delta);

        // 没变化的属性不列出来（每步点数是 0，或者整组被忽略）——
        // 只列真正会变的，避免满屏「灵巧 0 → 0」「敏捷(%) 0 → 0」这种没有信息量的行
        if (endInternal === startInternal) return;

        // 与双击单元格弹窗里 `#actualValueDisplay` 的写法保持一致：属性全名(含 %) 实际值 → 实际值
        lines.push(`${property.nameChsFull}${property.isPercentage ? '(%)' : ''} ` +
            `${attrNumToActualNum(property, startInternal)} → ${attrNumToActualNum(property, endInternal)}`);
    });

    // 整组被忽略时上面会一行都不剩，单独说明一句，免得用户以为预览坏了
    if (isIgnored) {
        lines.push('该组已忽略，不生效');
    }

    // 没有任何变化（也没被忽略）就把说明块收起来，不留一个空框
    summary.style.display = lines.length ? '' : 'none';

    // 一次性换掉内容，避免逐行操作旧节点
    summary.textContent = '';
    lines.forEach(text => {
        const line = document.createElement('div');
        line.className = 'repeated-steps-actual-line';
        line.textContent = text;
        summary.appendChild(line);
    });
}

// 更新重复步骤
function updateRepeatedSteps() {
    if (!currentEditingGroup) return;

    // 获取新的重复次数
    // 至少 1 步：输入框的 min 拦不住手输的负数（parseInt('-3') = -3），
    // 不钳制的话下面按 "要删的步数 = 组内步数 - 负数" 去删，会越界取到 undefined 抛错，
    // 而且抛错前已经删掉了组里的步骤
    const repeatCountInput = document.getElementById('repeatCountInput');
    const newCount = Math.max(1, parseInt(repeatCountInput.value) || 1);

    // 获取新的属性值
    const propertyInputs = document.querySelectorAll('.property-value-input');
    const newEnchantments = [];

    propertyInputs.forEach(input => {
        const propertyId = input.dataset.propertyId;
        const value = parseInt(input.value) || 0;
        newEnchantments.push({
            propertyId: propertyId,
            value: value
        });
    });

    // 获取分组后的步骤
    const groupedSteps = groupRepeatedSteps(enchantRecord.enchantmentSteps);
    const group = groupedSteps[currentEditingGroup.groupIndex];

    // 获取步骤组中的所有步骤
    const stepsInGroup = group.steps;

    // 调整步骤数量
    if (newCount > stepsInGroup.length) {
        // 需要增加步骤 - 在组末尾插入新步骤
        const stepsToAdd = newCount - stepsInGroup.length;
        const templateStep = stepsInGroup[0];

        // 获取组中最后一个步骤在 enchantRecord.enchantmentSteps 中的索引
        const lastStepInGroup = stepsInGroup[stepsInGroup.length - 1];
        const lastIndex = enchantRecord.enchantmentSteps.findIndex(s => s.id === lastStepInGroup.id);
        const insertIndex = lastIndex + 1; // 在组末尾之后插入

        // 创建新步骤
        for (let i = 0; i < stepsToAdd; i++) {
            const newStepData = {
                enchantments: newEnchantments.map(enchant => ({
                    propertyId: enchant.propertyId,
                    value: enchant.value
                })),
                isIgnored: templateStep.isIgnored
            };

            // 使用 splice 在指定位置插入新步骤
            const steps = enchantRecord.enchantmentSteps;
            const newStep = {
                id: 'step_' + Date.now() + '_' + Math.floor(Math.random() * 10000),
                enchantments: newStepData.enchantments.map(enchant => ({
                    property: enchantRecord.selectedProperties.find(p => p.id === enchant.propertyId),
                    value: enchant.value
                })),
                isIgnored: newStepData.isIgnored !== undefined ? newStepData.isIgnored : false
            };
            steps.splice(insertIndex + i, 0, newStep);
        }

        // 重新计算所有步骤
        enchantRecord._recalculateAllSteps();
    } else if (newCount < stepsInGroup.length) {
        // 需要减少步骤
        const stepsToRemove = stepsInGroup.length - newCount;
        // 从组末尾开始删除步骤
        for (let i = 0; i < stepsToRemove; i++) {
            const stepIndex = stepsInGroup.length - 1 - i;
            enchantRecord.removeEnchantmentStep(stepsInGroup[stepIndex].id);
        }
    }

    // 更新所有步骤的属性值（包括原有步骤和新增步骤）
    // 重新获取分组后的步骤，因为可能已添加或删除了步骤
    const updatedGroupedSteps = groupRepeatedSteps(enchantRecord.enchantmentSteps);
    const updatedGroup = updatedGroupedSteps[currentEditingGroup.groupIndex];

    // 更新所有步骤的属性值
    updatedGroup.steps.forEach(step => {
        // 更新每个附魔属性的值
        newEnchantments.forEach(enchant => {
            // 查找对应的附魔属性
            const enchantment = step.enchantments.find(e => e.property.id === enchant.propertyId);
            if (enchantment) {
                enchantment.value = enchant.value;
            }
        });

        // 重新计算步骤
        enchantRecord.updateEnchantmentStep(step.id, step);
    });

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    // 清空当前编辑的组信息
    currentEditingGroup = null;

    showMessage('重复步骤更新成功');
}

// 切换重复步骤的忽略状态
function toggleIgnoreRepeatedSteps() {
    if (!currentEditingGroup) return;

    // 获取分组后的步骤
    const groupedSteps = groupRepeatedSteps(enchantRecord.enchantmentSteps);
    const group = groupedSteps[currentEditingGroup.groupIndex];

    // 检查是否有被忽略的步骤
    const hasIgnored = group.steps.some(step => step.isIgnored);
    const newIgnoreState = !hasIgnored;

    // 更新所有步骤的忽略状态
    group.steps.forEach(step => {
        enchantRecord.setStepIgnored(step.id, newIgnoreState);
    });

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    // 更新按钮文本
    const toggleIgnoreBtn = document.getElementById('toggleIgnoreRepeatedStepsBtn');
    toggleIgnoreBtn.textContent = newIgnoreState ? '取消忽略步骤' : '忽略步骤';

    showMessage(newIgnoreState ? '已忽略所有重复步骤' : '已取消忽略所有重复步骤');

    // 关闭模态框
    const modal = document.getElementById('editRepeatedStepsModal');
    modal.classList.add('hidden');
}

// 删除重复步骤
function deleteRepeatedSteps() {
    if (!currentEditingGroup) return;

    // 获取分组后的步骤
    const groupedSteps = groupRepeatedSteps(enchantRecord.enchantmentSteps);
    const group = groupedSteps[currentEditingGroup.groupIndex];

    // 删除所有步骤
    group.steps.forEach(step => {
        enchantRecord.removeEnchantmentStep(step.id);
    });

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    // 清空当前编辑的组信息
    currentEditingGroup = null;

    showMessage('重复步骤已删除');
}

function setQuantity(quantity) {
    currentQuantity = quantity;

    // 更新按钮状态
    document.querySelectorAll('.quantity-btn').forEach(btn => {
        btn.classList.remove('active');
    });

    if (quantity === 1) {
        document.getElementById('quantity1Btn').classList.add('active');
    } else if (quantity === 5) {
        document.getElementById('quantity5Btn').classList.add('active');
    } else if (quantity === 'max') {
        document.getElementById('quantityMaxBtn').classList.add('active');
    }
}

function showOperationMenu() {
    // 更新忽略/取消忽略按钮文本
    updateIgnoreButton();
    document.getElementById('operationMenuModal').classList.remove('hidden');
}

function updateIgnoreButton() {
    const toggleIgnoreBtn = document.getElementById('toggleIgnoreBtn');
    if (!selectedCell) {
        toggleIgnoreBtn.style.display = 'none';
        return;
    }

    toggleIgnoreBtn.style.display = 'block';
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);
    const step = enchantRecord.enchantmentSteps[stepIndex];

    if (step) {
        if (step.isIgnored) {
            toggleIgnoreBtn.textContent = '取消忽略此步骤';
        } else {
            toggleIgnoreBtn.textContent = '忽略此步骤';
        }
    }
}

function closeOperationMenu() {
    document.getElementById('operationMenuModal').classList.add('hidden');
}

function closeClearOptions() {
    document.getElementById('clearOptionsModal').classList.add('hidden');
}

function closeAddStepOptions() {
    document.getElementById('addStepOptionsModal').classList.add('hidden');
}

function closePasteStepOptions() {
    document.getElementById('pasteStepOptionsModal').classList.add('hidden');
}

function undoStep() {
    // 检查是否有步骤可以撤销
    if (enchantRecord.enchantmentSteps.length === 0) {
        showMessage('没有可以撤销的步骤');
        closeOperationMenu();
        return;
    }

    // 获取最后一个步骤
    const lastStep = enchantRecord.enchantmentSteps[enchantRecord.enchantmentSteps.length - 1];

    // 删除最后一个步骤
    enchantRecord.removeEnchantmentStep(lastStep.id);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeOperationMenu();
}

function showClearOptions() {
    closeClearOptions();
    document.getElementById('clearOptionsModal').classList.remove('hidden');
}

function clearCell() {
    if (!selectedCell) {
        showMessage('请先选择一个单元格');
        closeClearOptions();
        closeOperationMenu();
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);
    const propertyId = selectedCell.dataset.propertyId;

    // 检查是否是属性单元格
    if (propertyId === undefined) {
        showMessage('请选择一个属性单元格');
        closeClearOptions();
        closeOperationMenu();
        return;
    }

    // 获取当前步骤
    const step = enchantRecord.enchantmentSteps[stepIndex];
    if (!step) {
        showMessage('未找到选中的步骤');
        closeClearOptions();
        closeOperationMenu();
        return;
    }

    // 查找对应的附魔属性
    const enchantment = step.enchantments.find(e => e.property.id === propertyId);
    if (!enchantment) {
        showMessage('未找到选中的属性');
        closeClearOptions();
        closeOperationMenu();
        return;
    }

    // 清空单元格值
    enchantment.value = 0;

    // 重新计算步骤
    enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeClearOptions();
    closeOperationMenu();
}

function clearStepValues() {
    if (!selectedCell) {
        showMessage('请先选择一个单元格');
        closeClearOptions();
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);

    // 获取当前步骤
    const step = enchantRecord.enchantmentSteps[stepIndex];
    if (!step) {
        showMessage('未找到选中的步骤');
        closeClearOptions();
        closeOperationMenu();
        return;
    }

    // 清空步骤中所有属性值
    step.enchantments.forEach(enchantment => {
        enchantment.value = 0;
    });

    // 重新计算步骤
    enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeClearOptions();
    closeOperationMenu();
}

function deleteStep() {
    if (!selectedCell) {
        showMessage('请先选择一个单元格');
        closeOperationMenu();
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);

    // 获取当前步骤
    const step = enchantRecord.enchantmentSteps[stepIndex];
    if (!step) {
        showMessage('未找到选中的步骤');
        closeOperationMenu();
        return;
    }

    // 删除步骤
    enchantRecord.removeEnchantmentStep(step.id);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeOperationMenu();
}

function deleteEmptySteps() {
    // 过滤掉所有空白步骤（所有属性值都为0的步骤）
    const emptySteps = enchantRecord.enchantmentSteps.filter(step =>
        step.enchantments.every(enchant => enchant.value === 0)
    );

    if (emptySteps.length === 0) {
        showMessage('没有空白步骤');
        closeClearOptions();
        closeOperationMenu();
        return;
    }

    // 删除所有空白步骤
    emptySteps.forEach(step => {
        enchantRecord.removeEnchantmentStep(step.id);
    });

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeClearOptions();
    closeOperationMenu();
}

function deleteAllSteps() {
    // 确认是否删除所有步骤
    if (!confirm('确定要删除所有步骤吗？此操作无法撤销！')) {
        closeClearOptions();
        closeOperationMenu();
        return;
    }

    // 删除所有步骤
    while (enchantRecord.enchantmentSteps.length > 0) {
        const lastStep = enchantRecord.enchantmentSteps[enchantRecord.enchantmentSteps.length - 1];
        enchantRecord.removeEnchantmentStep(lastStep.id);
    }

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeClearOptions();
    closeOperationMenu();
}

function showAddStepOptions() {
    closeAddStepOptions();
    document.getElementById('addStepOptionsModal').classList.remove('hidden');
}

function addStepAbove() {
    if (!selectedCell) {
        showMessage('请先选择一个单元格');
        closeAddStepOptions();
        closeOperationMenu();
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);

    // 创建一个新的附魔步骤
    const newStep = {
        enchantments: selectedProperties.map(property => ({
            property: property,
            value: 0
        }))
    };

    // 在指定位置插入新步骤
    const steps = enchantRecord.enchantmentSteps;
    steps.splice(stepIndex, 0, newStep);

    // 重新添加所有步骤以触发重新计算
    // 带上原有步骤的 id：步骤 id 是"这一步"的身份标识（重复步骤的展开状态按步骤 id 记），
    // 整体重建时必须保留；新插入的步骤没有 id，由 addEnchantmentStep 自动生成
    const stepsData = steps.map(step => ({
        id: step.id,
        isIgnored: step.isIgnored, // 保留步骤的忽略状态（与 addStepBelow 保持一致）
        enchantments: step.enchantments.map(enchant => ({
            property: enchant.property,
            value: enchant.value
        }))
    }));

    // 清空现有步骤
    while (enchantRecord.enchantmentSteps.length > 0) {
        const lastStep = enchantRecord.enchantmentSteps[enchantRecord.enchantmentSteps.length - 1];
        enchantRecord.removeEnchantmentStep(lastStep.id);
    }

    // 重新添加步骤
    stepsData.forEach(stepData => {
        enchantRecord.addEnchantmentStep(stepData);
    });

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeAddStepOptions();
    closeOperationMenu();
}

function addStepBelow() {
    if (!selectedCell) {
        showMessage('请先选择一个单元格');
        closeAddStepOptions();
        closeOperationMenu();
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);

    // 创建一个新的附魔步骤
    const newStep = {
        enchantments: selectedProperties.map(property => ({
            property: property,
            value: 0
        }))
    };

    // 在指定位置插入新步骤（下方）
    const steps = enchantRecord.enchantmentSteps;
    steps.splice(stepIndex + 1, 0, newStep);

    // 重新添加所有步骤以触发重新计算
    // 带上原有步骤的 id：步骤 id 是"这一步"的身份标识（重复步骤的展开状态按步骤 id 记），
    // 整体重建时必须保留；新插入的步骤没有 id，由 addEnchantmentStep 自动生成
    const stepsData = steps.map(step => ({
        id: step.id,
        enchantments: step.enchantments.map(enchant => ({
            property: enchant.property,
            value: enchant.value
        })),
        isIgnored: step.isIgnored // 保留步骤的忽略状态
    }));

    // 清空现有步骤
    while (enchantRecord.enchantmentSteps.length > 0) {
        const lastStep = enchantRecord.enchantmentSteps[enchantRecord.enchantmentSteps.length - 1];
        enchantRecord.removeEnchantmentStep(lastStep.id);
    }

    // 重新添加步骤
    stepsData.forEach(stepData => {
        enchantRecord.addEnchantmentStep(stepData);
    });

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeAddStepOptions();
    closeOperationMenu();
}

function addNewStepAtEnd() {
    // 创建一个新的附魔步骤
    const newStep = {
        enchantments: selectedProperties.map(property => ({
            property: property,
            value: 0
        }))
    };

    // 添加步骤到附魔记录中
    enchantRecord.addEnchantmentStep(newStep);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

function copyStep() {
    if (!selectedCell) {
        showMessage('请先选择一个单元格');
        closeOperationMenu();
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);

    // 获取当前步骤
    const step = enchantRecord.enchantmentSteps[stepIndex];
    if (!step) {
        showMessage('未找到选中的步骤');
        closeOperationMenu();
        return;
    }

    // 保存步骤数据用于粘贴，包括 isIgnored 状态
    copiedStepData = {
        enchantments: step.enchantments.map(enchant => ({
            propertyId: enchant.property.id,
            value: enchant.value
        })),
        isIgnored: step.isIgnored
    };

    showMessage('步骤已复制');
    closeOperationMenu();
}

function showPasteStepOptions() {
    if (!copiedStepData) {
        showMessage('没有复制的步骤数据');
        closeOperationMenu();
        return;
    }

    closeOperationMenu();
    document.getElementById('pasteStepOptionsModal').classList.remove('hidden');
}

function pasteStepAbove() {
    if (!selectedCell) {
        showMessage('请先选择一个单元格');
        closePasteStepOptions();
        return;
    }

    if (!copiedStepData) {
        showMessage('没有复制的步骤数据');
        closePasteStepOptions();
        return;
    }

    // 获取粘贴次数
    const pasteCount = parseInt(document.getElementById('pasteCount').value);
    if (isNaN(pasteCount) || pasteCount <= 0) {
        showMessage('粘贴次数必须为正整数');
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);

    // 获取现有步骤
    const steps = enchantRecord.enchantmentSteps;

    // 创建要粘贴的步骤数据
    const stepsToPaste = [];
    for (let i = 0; i < pasteCount; i++) {
        const newStep = {
            enchantments: selectedProperties.map(property => {
                const copiedEnchant = copiedStepData.enchantments.find(e => e.propertyId === property.id);
                return {
                    property: property,
                    value: copiedEnchant ? copiedEnchant.value : 0
                };
            }),
            isIgnored: copiedStepData.isIgnored || false // 使用复制的忽略状态，默认为 false
        };
        stepsToPaste.push(newStep);
    }

    // 在指定位置插入新步骤
    steps.splice(stepIndex, 0, ...stepsToPaste);

    // 重新添加所有步骤以触发重新计算
    // 带上原有步骤的 id：步骤 id 是"这一步"的身份标识（重复步骤的展开状态按步骤 id 记），
    // 整体重建时必须保留；新插入的步骤没有 id，由 addEnchantmentStep 自动生成
    const stepsData = steps.map(step => ({
        id: step.id,
        enchantments: step.enchantments.map(enchant => ({
            property: enchant.property,
            value: enchant.value
        })),
        isIgnored: step.isIgnored // 保留步骤的忽略状态
    }));

    // 清空现有步骤
    while (enchantRecord.enchantmentSteps.length > 0) {
        const lastStep = enchantRecord.enchantmentSteps[enchantRecord.enchantmentSteps.length - 1];
        enchantRecord.removeEnchantmentStep(lastStep.id);
    }

    // 重新添加步骤
    stepsData.forEach(stepData => {
        enchantRecord.addEnchantmentStep(stepData);
    });

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closePasteStepOptions();
}

function pasteStepBelow() {
    if (!selectedCell) {
        showMessage('请先选择一个单元格');
        closePasteStepOptions();
        return;
    }

    if (!copiedStepData) {
        showMessage('没有复制的步骤数据');
        closePasteStepOptions();
        return;
    }

    // 获取粘贴次数
    const pasteCount = parseInt(document.getElementById('pasteCount').value);
    if (isNaN(pasteCount) || pasteCount <= 0) {
        showMessage('粘贴次数必须为正整数');
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);

    // 获取现有步骤
    const steps = enchantRecord.enchantmentSteps;

    // 创建要粘贴的步骤数据
    const stepsToPaste = [];
    for (let i = 0; i < pasteCount; i++) {
        const newStep = {
            enchantments: selectedProperties.map(property => {
                const copiedEnchant = copiedStepData.enchantments.find(e => e.propertyId === property.id);
                return {
                    property: property,
                    value: copiedEnchant ? copiedEnchant.value : 0
                };
            }),
            isIgnored: copiedStepData.isIgnored || false // 使用复制的忽略状态，默认为 false
        };
        stepsToPaste.push(newStep);
    }

    // 在指定位置插入新步骤（下方）
    steps.splice(stepIndex + 1, 0, ...stepsToPaste);

    // 重新添加所有步骤以触发重新计算
    // 带上原有步骤的 id：步骤 id 是"这一步"的身份标识（重复步骤的展开状态按步骤 id 记），
    // 整体重建时必须保留；新插入的步骤没有 id，由 addEnchantmentStep 自动生成
    const stepsData = steps.map(step => ({
        id: step.id,
        enchantments: step.enchantments.map(enchant => ({
            property: enchant.property,
            value: enchant.value
        })),
        isIgnored: step.isIgnored // 保留步骤的忽略状态
    }));

    // 清空现有步骤
    while (enchantRecord.enchantmentSteps.length > 0) {
        const lastStep = enchantRecord.enchantmentSteps[enchantRecord.enchantmentSteps.length - 1];
        enchantRecord.removeEnchantmentStep(lastStep.id);
    }

    // 重新添加步骤
    stepsData.forEach(stepData => {
        enchantRecord.addEnchantmentStep(stepData);
    });

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closePasteStepOptions();
}

function toggleIgnoreStep() {
    if (!selectedCell) {
        showMessage('请先选择一个单元格');
        closeOperationMenu();
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);

    // 获取当前步骤
    const step = enchantRecord.enchantmentSteps[stepIndex];
    if (!step) {
        showMessage('未找到选中的步骤');
        closeOperationMenu();
        return;
    }

    // 切换忽略状态
    const result = enchantRecord.setStepIgnored(step.id, !step.isIgnored);

    if (!result) {
        showMessage('设置忽略状态失败');
        closeOperationMenu();
        return;
    }

    // 提示用户操作结果
    showMessage(step.isIgnored ? '已忽略该步骤' : '已取消忽略该步骤');

    // 更新显示
    updateDisplay();

    // 更新按钮文本
    updateIgnoreButton();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeOperationMenu();
}

function onAddStep() {
    if (!selectedCell) {
        showMessage('请先选择一个单元格');
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);
    const propertyId = selectedCell.dataset.propertyId;

    // 检查是否是属性单元格
    if (propertyId === undefined) {
        showMessage('请选择一个属性单元格');
        return;
    }

    // 获取当前步骤
    const step = enchantRecord.enchantmentSteps[stepIndex];
    if (!step) {
        showMessage('未找到选中的步骤');
        return;
    }

    // 查找对应的附魔属性
    const enchantment = step.enchantments.find(e => e.property.id === propertyId);
    if (!enchantment) {
        showMessage('未找到选中的属性');
        return;
    }

    // 增加属性值1
    enchantment.value += 1;

    // 重新计算步骤
    enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示并保持选中状态
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    // 重新选中单元格
    setTimeout(() => {
        const tbody = document.querySelector('#enchantTable tbody');
        const cells = tbody.querySelectorAll('td');
        cells.forEach(cell => {
            if (cell.dataset.stepIndex === stepIndex.toString() &&
                cell.dataset.propertyId === propertyId) {
                cell.classList.add('selected');
                selectedCell = cell;
            }
        });
    }, 0);
}

function onSubtractStep() {
    if (!selectedCell) {
        showMessage('请先选择一个单元格');
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);
    const propertyId = selectedCell.dataset.propertyId;

    // 检查是否是属性单元格
    if (propertyId === undefined) {
        showMessage('请选择一个属性单元格');
        return;
    }

    // 获取当前步骤
    const step = enchantRecord.enchantmentSteps[stepIndex];
    if (!step) {
        showMessage('未找到选中的步骤');
        return;
    }

    // 查找对应的附魔属性
    const enchantment = step.enchantments.find(e => e.property.id === propertyId);
    if (!enchantment) {
        showMessage('未找到选中的属性');
        return;
    }

    // 减少属性值1
    enchantment.value -= 1;

    // 重新计算步骤
    enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示并保持选中状态
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    // 重新选中单元格
    setTimeout(() => {
        const tbody = document.querySelector('#enchantTable tbody');
        const cells = tbody.querySelectorAll('td');
        cells.forEach(cell => {
            if (cell.dataset.stepIndex === stepIndex.toString() &&
                cell.dataset.propertyId === propertyId) {
                cell.classList.add('selected');
                selectedCell = cell;
            }
        });
    }, 0);
}

function switchViewMode() {
    // 显示视图模式选择弹窗
    const modal = createViewModeModal();
    modal.classList.remove('hidden');
}

/**
 * 创建视图模式选择弹窗
 * @returns {HTMLDivElement}
 */
function createViewModeModal() {
    // 如果弹窗已存在，先移除
    const existingModal = document.getElementById('viewModeModal');
    if (existingModal) {
        existingModal.remove();
    }

    // 创建弹窗元素
    const modal = document.createElement('div');
    modal.id = 'viewModeModal';
    modal.className = 'modal hidden';
    modal.innerHTML = `
        <div class="modal-content view-mode-modal">
            <span class="close">&times;</span>
            <h2>选择视图</h2>
            <ul>
                <li data-mode="value" class="viewModeText ${currentViewMode === 'value' ? 'active' : ''}">属性值</li>
                <li data-mode="change" class="viewModeText ${currentViewMode === 'change' ? 'active' : ''}">属性变化</li>
                <li data-mode="potential" class="viewModeText ${currentViewMode === 'potential' ? 'active' : ''}">潜力</li>
                <li data-mode="material" class="viewModeText ${currentViewMode === 'material' ? 'active' : ''}">素材</li>
            </ul>
        </div>
    `;

    document.body.appendChild(modal);

    // 绑定关闭事件
    modal.querySelector('.close').addEventListener('click', () => {
        modal.classList.add('hidden');
    });

    // 点击模态框外部关闭
    modal.addEventListener('click', (event) => {
        if (event.target === modal) {
            modal.classList.add('hidden');
        }
    });

    // 绑定选项点击事件
    modal.querySelectorAll('li').forEach(item => {
        item.addEventListener('click', () => {
            currentViewMode = item.dataset.mode;
            updateDisplay();
            modal.classList.add('hidden');
        });
    });

    return modal;
}

// 显示消息提示函数
function showMessage(message) {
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

function copyResult() {
    const resultDisplay = document.getElementById('resultDisplay');

    // 创建一个临时的textarea元素用于复制
    const textarea = document.createElement('textarea');
    textarea.value = resultDisplay.textContent;
    document.body.appendChild(textarea);

    // 选择并复制文本
    textarea.select();
    document.execCommand('copy');

    // 移除临时元素
    document.body.removeChild(textarea);

    // 提示用户
    showMessage('结果已复制到剪贴板');
}

// 显示属性编辑弹窗
function showEditPropertyModal() {
    if (!selectedCell) {
        showMessage('请先选择一个单元格');
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(selectedCell.dataset.actualIndex !== undefined ?
        selectedCell.dataset.actualIndex :
        selectedCell.dataset.stepIndex);
    const propertyId = selectedCell.dataset.propertyId;

    // 检查是否是属性单元格
    if (propertyId === undefined) {
        showMessage('请选择一个属性单元格');
        return;
    }

    // 检查步骤索引是否有效
    if (isNaN(stepIndex)) {
        showMessage('无法编辑折叠状态下的步骤，请先展开再编辑');
        return;
    }

    // 获取当前步骤
    const step = enchantRecord.enchantmentSteps[stepIndex];
    if (!step) {
        showMessage('未找到选中的步骤');
        return;
    }

    // 查找对应的附魔属性
    const enchantment = step.enchantments.find(e => e.property.id === propertyId);
    if (!enchantment) {
        showMessage('未找到选中的属性');
        return;
    }

    // 获取当前属性
    const property = enchantment.property;

    // 设置输入框的值
    // 口径：滑块、上下限、范围判断这些**实现**都用内部值，给用户**显示**的一律是换算后的实际值
    const valueInput = document.getElementById('propertyValueInput');
    // 从currentProperties中获取对应属性的值作为默认值
    const currentPropertyValue = step.currentProperties[propertyId] || 0;
    valueInput.value = attrNumToActualNum(property, currentPropertyValue);

    // 设置滑块的值和范围（滑块内部用内部值，只把标签显示成实际值）
    const valueSlider = document.getElementById('propertyValueSlider');
    valueSlider.value = currentPropertyValue;

    // 根据属性类型设置最大值和最小值（使用calAttrMaxLimit和calAttrMinLimit函数）
    const minValue = calAttrMinLimit(property, enchantRecord.playerLevel);
    const maxValue = calAttrMaxLimit(property, enchantRecord.playerLevel);

    valueSlider.min = minValue;
    valueSlider.max = maxValue;

    // 设置滑块标签（显示实际值）
    document.getElementById('minSliderValue').textContent = attrNumToActualNum(property, minValue);
    document.getElementById('maxSliderValue').textContent = attrNumToActualNum(property, maxValue);

    // 显示变化量范围
    // 获取上一步的属性值
    let previousPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = enchantRecord.enchantmentSteps[stepIndex - 1];
        previousPropertyValue = previousStep.currentProperties[propertyId] || 0;
    }

    // 获取当前步骤的目标属性值
    const targetPropertyValue = step.currentProperties[propertyId] || 0;

    // 这一行显示"实际值"：内部值经 attrNumToActualNum 换算后再显示。
    // 输入框、滑块和滑块上下限标签用的都是内部值（编辑口径），
    // 而编辑之后的显示（onPropertyValueInput 等）都是用换算后的实际值，
    // 所以打开弹窗时也要换算 —— 否则一打开是内部值、动一下才变实际值
    const actualPreviousValue = attrNumToActualNum(property, previousPropertyValue);
    const actualTargetValue = attrNumToActualNum(property, targetPropertyValue);

    document.getElementById('actualValueDisplay').textContent =
        `${property.nameChsFull}${property.isPercentage ? '(%)' : ''} ${actualPreviousValue} → ${actualTargetValue}`;

    // 显示弹窗
    document.getElementById('editPropertyModal').classList.remove('hidden');
}

// 关闭属性编辑弹窗
function closeEditPropertyModal() {
    document.getElementById('editPropertyModal').classList.add('hidden');
}

// 设置最小值
function setMinValue() {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const valueInput = document.getElementById('propertyValueInput');
    const valueSlider = document.getElementById('propertyValueSlider');
    const propertyId = selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);
    const step = enchantRecord.enchantmentSteps[stepIndex];
    const enchantment = step.enchantments.find(e => e.property.id === propertyId);
    const property = enchantment.property;

    // 根据属性类型设置最小值（使用calAttrMinLimit函数）
    const minValue = calAttrMinLimit(property, enchantRecord.playerLevel);

    // 输入框显示实际值，滑块内部用内部值
    valueInput.value = attrNumToActualNum(property, minValue);
    valueSlider.value = minValue;

    // 更新实际属性值显示
    const actualValue = attrNumToActualNum(property, minValue);
    // 获取上一步的属性值（用于显示和计算变化值）
    let previousStepPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = enchantRecord.enchantmentSteps[stepIndex - 1];
        previousStepPropertyValue = previousStep.currentProperties[propertyId] || 0;
    }
    const actualPreviousStepValue = attrNumToActualNum(property, previousStepPropertyValue);
    document.getElementById('actualValueDisplay').textContent =
        `${property.nameChsFull}${property.isPercentage ? '(%)' : ''} ${actualPreviousStepValue} → ${actualValue}`;

    // 计算属性变化值（目标值 - 上一步中该属性的值）
    const valueChange = minValue - previousStepPropertyValue;
    // 实时更新属性值
    enchantment.value = valueChange;

    // 重新计算步骤
    enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

// 减少值
function decreaseValue() {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const valueInput = document.getElementById('propertyValueInput');
    const valueSlider = document.getElementById('propertyValueSlider');
    const propertyId = selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);
    const step = enchantRecord.enchantmentSteps[stepIndex];
    const enchantment = step.enchantments.find(e => e.property.id === propertyId);
    const property = enchantment.property;

    // 获取上一步的属性值
    let previousStepPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = enchantRecord.enchantmentSteps[stepIndex - 1];
        previousStepPropertyValue = previousStep.currentProperties[propertyId] || 0;
    }

    // 获取输入框中的当前值（输入框显示的是实际值，先反查成内部值，再按内部值运算）
    const inputActualValue = parseInt(valueInput.value);
    // 正确处理输入框值为0的情况
    let targetValue = Number.isFinite(inputActualValue)
        ? actualNumToAttrNum(property, inputActualValue)
        : previousStepPropertyValue;

    // 对输入框中的值进行减一操作（按内部值减，实现口径）
    targetValue -= currentQuantity;

    // 根据属性类型限制范围（使用calAttrMaxLimit和calAttrMinLimit函数）
    const minValue = calAttrMinLimit(property, enchantRecord.playerLevel);
    const maxValue = calAttrMaxLimit(property, enchantRecord.playerLevel);
    targetValue = Math.max(targetValue, minValue);
    targetValue = Math.min(targetValue, maxValue);

    // 输入框显示实际值，滑块内部用内部值
    valueInput.value = attrNumToActualNum(property, targetValue);
    valueSlider.value = targetValue;

    // 更新实际属性值显示
    const actualValue = attrNumToActualNum(property, targetValue);
    const actualPreviousStepValue = attrNumToActualNum(property, previousStepPropertyValue);
    document.getElementById('actualValueDisplay').textContent =
        `${property.nameChsFull}${property.isPercentage ? '(%)' : ''} ${actualPreviousStepValue} → ${actualValue}`;

    // 计算属性变化值（目标值 - 上一步中该属性的值）
    const valueChange = targetValue - previousStepPropertyValue;
    // 实时更新属性值
    enchantment.value = valueChange;

    // 重新计算步骤
    enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

// 增加值
function increaseValue() {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const valueInput = document.getElementById('propertyValueInput');
    const valueSlider = document.getElementById('propertyValueSlider');
    const propertyId = selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);
    const step = enchantRecord.enchantmentSteps[stepIndex];
    const enchantment = step.enchantments.find(e => e.property.id === propertyId);
    const property = enchantment.property;

    // 获取上一步的属性值
    let previousStepPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = enchantRecord.enchantmentSteps[stepIndex - 1];
        previousStepPropertyValue = previousStep.currentProperties[propertyId] || 0;
    }

    // 获取输入框中的当前值（输入框显示的是实际值，先反查成内部值，再按内部值运算）
    const inputActualValue = parseInt(valueInput.value);
    // 正确处理输入框值为0的情况
    let targetValue = Number.isFinite(inputActualValue)
        ? actualNumToAttrNum(property, inputActualValue)
        : previousStepPropertyValue;

    // 对输入框中的值进行加一操作（按内部值加，实现口径）
    targetValue += currentQuantity;

    // 根据属性类型限制范围（使用calAttrMaxLimit和calAttrMinLimit函数）
    const minValue = calAttrMinLimit(property, enchantRecord.playerLevel);
    const maxValue = calAttrMaxLimit(property, enchantRecord.playerLevel);
    targetValue = Math.max(targetValue, minValue);
    targetValue = Math.min(targetValue, maxValue);

    // 输入框显示实际值，滑块内部用内部值
    valueInput.value = attrNumToActualNum(property, targetValue);
    valueSlider.value = targetValue;

    // 更新实际属性值显示
    const actualValue = attrNumToActualNum(property, targetValue);
    const actualPreviousStepValue = attrNumToActualNum(property, previousStepPropertyValue);
    document.getElementById('actualValueDisplay').textContent =
        `${property.nameChsFull}${property.isPercentage ? '(%)' : ''} ${actualPreviousStepValue} → ${actualValue}`;

    // 计算属性变化值（目标值 - 上一步中该属性的值）
    const valueChange = targetValue - previousStepPropertyValue;
    // 实时更新属性值
    enchantment.value = valueChange;

    // 重新计算步骤
    enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

// 设置最大值
function setMaxValue() {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const valueInput = document.getElementById('propertyValueInput');
    const valueSlider = document.getElementById('propertyValueSlider');
    const propertyId = selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);
    const step = enchantRecord.enchantmentSteps[stepIndex];
    const enchantment = step.enchantments.find(e => e.property.id === propertyId);
    const property = enchantment.property;

    // 根据属性类型设置最大值（使用calAttrMaxLimit函数）
    const maxValue = calAttrMaxLimit(property, enchantRecord.playerLevel);

    // 输入框显示实际值，滑块内部用内部值
    valueInput.value = attrNumToActualNum(property, maxValue);
    valueSlider.value = maxValue;

    // 更新实际属性值显示
    const actualValue = attrNumToActualNum(property, maxValue);
    // 获取上一步的属性值（用于显示和计算变化值）
    let previousStepPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = enchantRecord.enchantmentSteps[stepIndex - 1];
        previousStepPropertyValue = previousStep.currentProperties[propertyId] || 0;
    }
    const actualPreviousStepValue = attrNumToActualNum(property, previousStepPropertyValue);
    document.getElementById('actualValueDisplay').textContent =
        `${property.nameChsFull}${property.isPercentage ? '(%)' : ''} ${actualPreviousStepValue} → ${actualValue}`;

    // 计算属性变化值（目标值 - 上一步中该属性的值）
    const valueChange = maxValue - previousStepPropertyValue;
    // 实时更新属性值
    enchantment.value = valueChange;

    // 重新计算步骤
    enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

// 删除属性值（还原为上一步结束后的属性值）
function deleteValue() {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const propertyId = selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);
    const step = enchantRecord.enchantmentSteps[stepIndex];
    const enchantment = step.enchantments.find(e => e.property.id === propertyId);

    // 获取上一步的属性值
    let previousStepPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = enchantRecord.enchantmentSteps[stepIndex - 1];
        previousStepPropertyValue = previousStep.currentProperties[propertyId] || 0;
    }

    // 将属性值设置为0（表示没有变化）
    enchantment.value = 0;

    // 重新计算步骤
    enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    // 关闭弹窗
    closeEditPropertyModal();
}

// 输入框输入事件处理
function onPropertyValueInput(event) {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const valueInput = event.target;
    const valueSlider = document.getElementById('propertyValueSlider');
    const propertyId = selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);
    const step = enchantRecord.enchantmentSteps[stepIndex];
    const enchantment = step.enchantments.find(e => e.property.id === propertyId);
    const property = enchantment.property;

    // 获取输入的值（输入框里显示的是实际值）
    const inputActualValue = parseInt(valueInput.value);

    // 输入框被清空（或不是数字）时 parseInt 得到 NaN，而 Math.max(NaN, x) 的结果仍是 NaN，
    // 会把 NaN 写进步骤数据并落盘。这里什么都不做，保持输入框原样等用户继续输入；
    // 若用户就此失焦，由 onPropertyValueChanged 把显示恢复为当前生效的目标值。
    if (!Number.isFinite(inputActualValue)) return;

    // 实际值反查成内部值，之后一律按内部值做范围判断与赋值（实现口径用内部值）
    let targetValue = actualNumToAttrNum(property, inputActualValue);

    // 根据属性类型限制范围（使用calAttrMaxLimit和calAttrMinLimit函数）
    const minValue = calAttrMinLimit(property, enchantRecord.playerLevel);
    const maxValue = calAttrMaxLimit(property, enchantRecord.playerLevel);
    targetValue = Math.max(targetValue, minValue);
    targetValue = Math.min(targetValue, maxValue);

    // 输入过程中不回写输入框：实际值不是每个数都可达（例如体力值上限输入 250 只能落到 200），
    // 边敲边回写会把用户正在输入的内容吃掉；失焦时由 onPropertyValueChanged 统一规范化显示
    valueSlider.value = targetValue;

    // 更新实际属性值显示
    const actualValue = attrNumToActualNum(property, targetValue);
    // 获取上一步的属性值（用于显示和计算变化值）
    let previousStepPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = enchantRecord.enchantmentSteps[stepIndex - 1];
        previousStepPropertyValue = previousStep.currentProperties[propertyId] || 0;
    }
    const actualPreviousStepValue = attrNumToActualNum(property, previousStepPropertyValue);
    document.getElementById('actualValueDisplay').textContent =
        `${property.nameChsFull}${property.isPercentage ? '(%)' : ''} ${actualPreviousStepValue} → ${actualValue}`;

    // 计算属性变化值（目标值 - 上一步中该属性的值）
    const valueChange = targetValue - previousStepPropertyValue;
    // 实时更新属性值
    enchantment.value = valueChange;

    // 重新计算步骤
    enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

// 输入框变化事件处理
function onPropertyValueChanged(event) {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const valueInput = event.target;
    const valueSlider = document.getElementById('propertyValueSlider');
    const propertyId = selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);
    const step = enchantRecord.enchantmentSteps[stepIndex];
    const enchantment = step.enchantments.find(e => e.property.id === propertyId);
    const property = enchantment.property;

    // 获取输入的值（输入框里显示的是实际值）
    const inputActualValue = parseInt(valueInput.value);

    // 获取上一步的属性值（用于显示和计算变化值）
    let previousStepPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = enchantRecord.enchantmentSteps[stepIndex - 1];
        previousStepPropertyValue = previousStep.currentProperties[propertyId] || 0;
    }

    // 输入框为空（或不是数字）时 parseInt 得到 NaN，而 Math.max(NaN, x) 的结果仍是 NaN，
    // 会把 NaN 写进步骤数据并落盘。此时不修改数据，只把输入框/滑块显示恢复为当前生效的目标值
    // （目标值 = 上一步结束值 + 本步变化值）
    if (!Number.isFinite(inputActualValue)) {
        const currentInternalTargetValue = previousStepPropertyValue + (Number.isFinite(enchantment.value) ? enchantment.value : 0);
        valueInput.value = attrNumToActualNum(property, currentInternalTargetValue);
        valueSlider.value = currentInternalTargetValue;
        return;
    }

    // 实际值反查成内部值，之后一律按内部值做范围判断与赋值（实现口径用内部值）
    let targetValue = actualNumToAttrNum(property, inputActualValue);

    // 根据属性类型限制范围（使用calAttrMaxLimit和calAttrMinLimit函数）
    const minValue = calAttrMinLimit(property, enchantRecord.playerLevel);
    const maxValue = calAttrMaxLimit(property, enchantRecord.playerLevel);
    targetValue = Math.max(targetValue, minValue);
    targetValue = Math.min(targetValue, maxValue);

    // 失焦时把输入框规范化成实际值（不可达的输入会收窄到不超过它的最大可达值），滑块内部用内部值
    valueInput.value = attrNumToActualNum(property, targetValue);
    valueSlider.value = targetValue;

    // 更新实际属性值显示
    const actualValue = attrNumToActualNum(property, targetValue);
    const actualPreviousStepValue = attrNumToActualNum(property, previousStepPropertyValue);
    document.getElementById('actualValueDisplay').textContent =
        `${property.nameChsFull}${property.isPercentage ? '(%)' : ''} ${actualPreviousStepValue} → ${actualValue}`;

    // 计算属性变化值（目标值 - 上一步中该属性的值）
    const valueChange = targetValue - previousStepPropertyValue;
    // 实时更新属性值
    enchantment.value = valueChange;

    // 重新计算步骤
    enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

// 滑块变化事件处理
function onPropertyValueSliderChange(event) {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const valueSlider = event.target;
    const valueInput = document.getElementById('propertyValueInput');
    const propertyId = selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(selectedCell.dataset.stepIndex);
    const step = enchantRecord.enchantmentSteps[stepIndex];
    const enchantment = step.enchantments.find(e => e.property.id === propertyId);
    const property = enchantment.property;

    // 获取滑块的值（滑块内部用内部值，这里不需要换算）
    let targetValue = parseInt(valueSlider.value);

    // 滑块取不到数字时 parseInt 得到 NaN，而 Math.max(NaN, x) 的结果仍是 NaN，
    // 会把 NaN 写进步骤数据并落盘。这里直接不处理。
    if (!Number.isFinite(targetValue)) return;

    // 根据属性类型限制范围（使用calAttrMaxLimit和calAttrMinLimit函数）
    const minValue = calAttrMinLimit(property, enchantRecord.playerLevel);
    const maxValue = calAttrMaxLimit(property, enchantRecord.playerLevel);
    targetValue = Math.max(targetValue, minValue);
    targetValue = Math.min(targetValue, maxValue);

    // 输入框显示实际值，滑块内部用内部值
    valueInput.value = attrNumToActualNum(property, targetValue);
    valueSlider.value = targetValue;

    // 更新实际属性值显示
    const actualValue = attrNumToActualNum(property, targetValue);
    // 获取上一步的属性值（用于显示和计算变化值）
    let previousStepPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = enchantRecord.enchantmentSteps[stepIndex - 1];
        previousStepPropertyValue = previousStep.currentProperties[propertyId] || 0;
    }
    const actualPreviousStepValue = attrNumToActualNum(property, previousStepPropertyValue);
    document.getElementById('actualValueDisplay').textContent =
        `${property.nameChsFull}${property.isPercentage ? '(%)' : ''} ${actualPreviousStepValue} → ${actualValue}`;

    // 计算属性变化值（目标值 - 上一步中该属性的值）
    const valueChange = targetValue - previousStepPropertyValue;
    // 实时更新属性值
    enchantment.value = valueChange;

    // 重新计算步骤
    enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}
