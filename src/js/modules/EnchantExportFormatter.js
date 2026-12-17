/* ==========================================================================
   附魔导出格式（**纯数据层**：把 EnchantRecord 变成可导出的文本，不碰 DOM）
   --------------------------------------------------------------------------
   从 `ui/importExport.js` 抽出来的（和之前抽 `EnchantImportParser.js` 同一个理由）：
   **附魔计算器也要导出**（用户 2026-12-17：计算器的「导出为…」要和模拟器的导出一致），
   而 `ui/importExport.js` 里 import 了 table / propertySelection / basicInfo 一堆界面模块，
   计算器去 import 它会把整套模拟器 UI 打进计算器包里。
   这里只放「算字符串」的部分：
     · `buildCyteriaData(record, elementBase)` —— 布偶的魔法书 JSON（对象）
     · `buildCyteriaExport(record, elementBase)` —— { data, json, fileName }
   下载 / 复制 / 弹窗那套 DOM 动作仍留在各自调用方。
   ⚠ 逻辑与抽取前**逐字一致**（重复步骤合并、忽略步骤 hidden、属性觉醒元素 base 的处理）。
   ========================================================================== */
import EquipmentType from './EquipmentType.js';

/**
 * 判断两个步骤是否有相同的附魔变化值（`ui/table.js` 里那份的同一实现，搬来共享）
 * @param {Object} step1
 * @param {Object} step2
 * @returns {boolean}
 */
export function areStepsEqual(step1, step2) {
    if (!step1 || !step2 || !step1.enchantments || !step2.enchantments) return false;
    if (step1.enchantments.length !== step2.enchantments.length) return false;
    // 检查步骤有效性，如果有效性不同，则不视为重复步骤
    if (step1.isValid !== step2.isValid) return false;
    // 检查是否为空步骤（所有属性值都为 0）
    const isStep1Empty = step1.enchantments.every(enchant => enchant.value === 0);
    const isStep2Empty = step2.enchantments.every(enchant => enchant.value === 0);
    if (isStep1Empty || isStep2Empty) return false;
    for (let i = 0; i < step1.enchantments.length; i++) {
        const enchant1 = step1.enchantments[i];
        const enchant2 = step2.enchantments[i];
        if (enchant1.property.id !== enchant2.property.id || enchant1.value !== enchant2.value) {
            return false;
        }
    }
    return true;
}

/**
 * 将连续的重复步骤分组（`ui/table.js` 里那份的同一实现）
 * @param {Array} steps
 * @returns {Array<{steps:Array, isRepeated:boolean, count:number}>}
 */
export function groupRepeatedSteps(steps) {
    if (steps.length === 0) return [];
    const groupedSteps = [];
    let currentGroup = [steps[0]];
    for (let i = 1; i < steps.length; i++) {
        if (areStepsEqual(steps[i], steps[i - 1])) {
            currentGroup.push(steps[i]);
        } else {
            groupedSteps.push({ steps: currentGroup, isRepeated: currentGroup.length > 1, count: currentGroup.length });
            currentGroup = [steps[i]];
        }
    }
    groupedSteps.push({ steps: currentGroup, isRepeated: currentGroup.length > 1, count: currentGroup.length });
    return groupedSteps;
}

/**
 * 检查附魔步骤里有没有「属性觉醒」（原属性 / 非原属性）
 * @param {Object} record EnchantRecord
 * @returns {{hasOriginal:boolean, hasOther:boolean}|null} 没有属性觉醒时返回 null
 */
export function checkElementAwakeningInSteps(record) {
    let hasOriginal = false;
    let hasOther = false;
    const steps = (record && record.enchantmentSteps) || [];
    steps.forEach(step => {
        // 只跳过忽略步骤，无效步骤也需要检查（因为无效步骤仍然有属性觉醒词条）
        if (step.isIgnored) return;
        (step.enchantments || []).forEach(enchant => {
            if (enchant.value === 0) return;
            if (enchant.property.id === 'OriginalElement') hasOriginal = true;
            else if (enchant.property.id === 'OtherElement') hasOther = true;
        });
    });
    if (!hasOriginal && !hasOther) return null;
    return { hasOriginal, hasOther };
}

/** 单个步骤 → 布偶格式的 stats 数组 */
function convertStepToCyteriaStats(step, elementBase) {
    const stats = [];
    (step.enchantments || []).forEach(enchant => {
        if (enchant.value === 0) return;
        const property = enchant.property;
        const mapping = property.cyteriaMapping;
        if (mapping) {
            // 普通属性，有 cyteriaMapping
            stats.push({ type: mapping.type, value: enchant.value, base: mapping.base });
        } else if (property.id === 'OriginalElement' || property.id === 'OtherElement') {
            // 属性觉醒特殊处理：不管原属性还是非原属性，都使用用户选择的元素 base
            stats.push({ type: 0, value: 1, base: elementBase });
        }
    });
    return stats;
}

/**
 * 构建布偶的魔法书格式 JSON（对象）
 * @param {Object} record EnchantRecord
 * @param {string} [elementBase] 属性觉醒时要写成哪个元素（`element_fire` 等；没有属性觉醒时用不到）
 * @returns {{data:Object, hasElementAwakening:Object|null}}
 */
export function buildCyteriaData(record, elementBase = 'element_fire') {
    const elementAwakening = checkElementAwakeningInSteps(record);
    const data = {
        name: record.getName(),
        equipment: {
            basePotential: record.baseEquipmentPotential,
            originalPotential: record.equipmentPotential,
            fieldType: record.equipmentType === EquipmentType.EQUIPMENT_TYPE_ARMOR ? 1 : 0,
            isOriginalElement: false, // 默认 false
            steps: [],
        },
    };
    // - 没有属性觉醒词条 → false（装备默认视为非原属性）
    // - 有原属性词条 → true
    // - 有非原属性词条 → false
    if (elementAwakening) data.equipment.isOriginalElement = elementAwakening.hasOriginal;

    const groupedSteps = groupRepeatedSteps(record.enchantmentSteps || []);
    groupedSteps.forEach(group => {
        if (group.isRepeated) {
            const firstStep = group.steps[0];
            const nonZeroEnchantments = firstStep.enchantments.filter(e => e.value !== 0);
            if (nonZeroEnchantments.length === 1) {
                // 只有一条属性变化 → 可以合并成布偶的重复步骤（type: 1）
                const enchant = nonZeroEnchantments[0];
                const mapping = enchant.property.cyteriaMapping;
                // 属性觉醒不支持重复步骤
                if (mapping) {
                    const totalValue = enchant.value * group.count;
                    const stepSize = Math.abs(enchant.value);
                    data.equipment.steps.push({
                        type: 1,
                        hidden: false,
                        step: stepSize,
                        stats: [{ type: mapping.type, value: totalValue, base: mapping.base }],
                    });
                    return; // 跳过后续的普通步骤处理
                }
            }
            // 多条属性变化或属性觉醒 → 不能合并，按普通步骤分开导出
            group.steps.forEach(step => {
                if (step.enchantments.every(e => e.value === 0)) return;
                const stats = convertStepToCyteriaStats(step, elementBase);
                if (stats.length > 0) {
                    data.equipment.steps.push({ type: 0, hidden: step.isIgnored, step: 1, stats });
                }
            });
        } else {
            group.steps.forEach(step => {
                if (step.enchantments.every(e => e.value === 0)) return;
                const stats = convertStepToCyteriaStats(step, elementBase);
                if (stats.length > 0) {
                    data.equipment.steps.push({ type: 0, hidden: step.isIgnored, step: 1, stats });
                }
            });
        }
    });
    return { data, hasElementAwakening: elementAwakening };
}

/**
 * 构建布偶格式的导出文本 + 文件名
 * @param {Object} record EnchantRecord
 * @param {string} [elementBase]
 * @returns {{data:Object, json:string, fileName:string, hasElementAwakening:Object|null}}
 */
export function buildCyteriaExport(record, elementBase = 'element_fire') {
    const { data, hasElementAwakening } = buildCyteriaData(record, elementBase);
    return {
        data,
        json: JSON.stringify(data, null, 2),
        fileName: `${record.getName()}_布偶格式.txt`,
        hasElementAwakening,
    };
}
