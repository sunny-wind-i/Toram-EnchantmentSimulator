/* ==========================================================================
   实现说明：结果区与成功率显示、复制结果
   由 EnchantmentSimulator.js 按功能拆出来的模块（纯搬移，逻辑未改）。
   跨模块的可变状态统一放在 app/state.js 的 state 对象里。
   ========================================================================== */

import { state } from '../app/state.js';
import { attrNumToActualNum } from '../modules/PotentialCalculator.js';
import EnchantType from '../modules/EnchantType.js';
import { areStepsEqual } from './table.js';
import { showMessage, copyTextToClipboard } from './dom.js';

/**
 * 把「负属性」排到后面（同组内保持原顺序）—— 用户 2026-12-18：
 * 「导出的公式也优先将负属性放在后面」（和计算器页面上的口径一致）。
 * @param {Array} items
 * @param {Function} signOf (item) => 该条目显示出来的数值（内部值），< 0 即负属性
 */
function negLast(items, signOf) {
    return items
        .map((it, i) => ({ it, i, neg: signOf(it) < 0 ? 1 : 0 }))
        .sort((a, b) => (a.neg - b.neg) || (a.i - b.i))
        .map(x => x.it);
}

// 更新成功率显示
export function updateSuccessRate() {
    const successRateElement = document.getElementById('successRateValue');
    if (!successRateElement) return;   // 页面里没有这个显示位（DOM 还没就位）→ 跳过
    if (state.enchantRecord.finalSingleSuccessRate !== null) {
        const rate = Math.round(state.enchantRecord.finalSingleSuccessRate);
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
export function updateResultDisplay() {
    const resultDisplay = document.getElementById('resultDisplay');
    const includeExportData = document.getElementById('includeExportData').checked;

    // 如果没有步骤，显示默认信息
    if (state.enchantRecord.enchantmentSteps.length === 0) {
        resultDisplay.textContent = '暂无附魔结果';
        return;
    }

    // 构建结果文本
    let resultText = '';

    // 顶部属性总览（使用中文简写名）
    // 按用户选择的属性顺序显示，但**负属性排到最后**（用户 2026-12-18）
    const finalProperties = state.enchantRecord.getFinalProperties();
    let propertyOverview = '附魔结果';
    const shownProps = state.selectedProperties
        .map(property => ({ property, value: finalProperties[property.id] }))
        .filter(x => x.value !== 0);          // 只显示非零属性
    for (const { property, value } of negLast(shownProps, x => x.value)) {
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
    resultText += propertyOverview + '\n\n';

    // 基础信息
    resultText += `装备类型｜${state.enchantRecord.equipmentType.nameChsFull}\n`;
    resultText += `初始潜力｜${state.enchantRecord.equipmentPotential}\n`;

    // 只有非默认值才显示
    if (state.enchantRecord.baseEquipmentPotential !== 1) {
        resultText += `基础潜力｜${state.enchantRecord.baseEquipmentPotential}\n`;
    }

    if (state.enchantRecord.smithingLevel !== 0) {
        resultText += `锻冶熟练度｜${state.enchantRecord.smithingLevel}\n`;
    }

    // 铁砧等级改为一直显示
    // if (enchantRecord.anvilLevel !== 40) {
    //     resultText += `铁砧等级｜${enchantRecord.anvilLevel}\n`;
    // }
    resultText += `铁砧技能总等级｜Lv.${state.enchantRecord.anvilLevel}\n`;

    // 理解技能等级（只有非默认值才显示）
    const understandingSkills = state.enchantRecord.understandingSkills;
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

    if (state.enchantRecord.masterEnhancement2Level !== 10) {
        resultText += `大师级强化技术II｜Lv.${state.enchantRecord.masterEnhancement2Level}\n`;
    }

    resultText += '\n';

    // 素材消耗
    resultText += '素材消耗';
    const totalMaterialCosts = state.enchantRecord.finalTotalMaterialCosts;
    if (totalMaterialCosts.metal > 0) resultText += `｜金属${totalMaterialCosts.metal}`;
    if (totalMaterialCosts.beast > 0) resultText += `｜兽品${totalMaterialCosts.beast}`;
    if (totalMaterialCosts.wood > 0) resultText += `｜木材${totalMaterialCosts.wood}`;
    if (totalMaterialCosts.cloth > 0) resultText += `｜布料${totalMaterialCosts.cloth}`;
    if (totalMaterialCosts.medicine > 0) resultText += `｜药品${totalMaterialCosts.medicine}`;
    if (totalMaterialCosts.mana > 0) resultText += `｜魔素${totalMaterialCosts.mana}`;
    resultText += '\n';

    // 步骤数（用户 2026-12-17：紧跟在「素材消耗」下面、空行上面）
    //   口径 = **原子步骤数**：有效 + 未被忽略 + 确实有变化。
    //   ⚠ 它和下面显示的"行号"不一定相等 —— 连续相同的步骤会被聚合成一行「分次附」，
    //     那 1 行其实做了 N 次附魔（玩家真正要操作的次数 = 这里的步骤数）。
    const stepCount = state.enchantRecord.enchantmentSteps.filter(
        step => step.isValid && !step.isIgnored && step.enchantments
            && step.enchantments.some(enchant => enchant.value !== 0)
    ).length;
    resultText += `步骤数｜${stepCount}\n`;
    resultText += '\n';

    // 附魔步骤
    let validStepIndex = 1;

    // 使用预读方式处理步骤显示，解决重复步骤聚合问题
    let i = 0;
    while (i < state.enchantRecord.enchantmentSteps.length) {
        const currentStep = state.enchantRecord.enchantmentSteps[i];

        // 跳过空步骤、无效步骤和被忽略的步骤
        if (!currentStep.isValid || currentStep.enchantments.every(e => e.value === 0) || currentStep.isIgnored) {
            i++;
            continue;
        }

        // 预读后续步骤，查找连续的重复步骤
        let repeatCount = 1;
        let j = i + 1;

        // 查找连续的重复步骤
        while (j < state.enchantRecord.enchantmentSteps.length) {
            const nextStep = state.enchantRecord.enchantmentSteps[j];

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

            // 获取当前步骤的附魔属性（所有重复步骤应该相同）—— 负属性排最后（用户 2026-12-18）
            const enchantments = negLast(
                currentStep.enchantments.filter(enchant => enchant.value !== 0),
                enchant => enchant.value
            );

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
                const step = state.enchantRecord.enchantmentSteps[k];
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

            // 显示该步骤附魔后的当前总属性（而非变化值）—— 负属性排最后（用户 2026-12-18）
            const enchantments = negLast(
                currentStep.enchantments.filter(enchant => enchant.value !== 0),
                enchant => (currentStep.currentProperties[enchant.property.id] || 0)
            );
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
    if (state.enchantRecord.finalSingleSuccessRate !== null) {
        let singleRateText = Math.round(state.enchantRecord.finalSingleSuccessRate);
        if (singleRateText > 999) {
            singleRateText = '>999';
        }
        resultText += `单条成功率｜${singleRateText}%\n`;
    } else {
        resultText += `单条成功率｜N/A\n`;
    }

    if (state.enchantRecord.finalExpectedSuccessRate !== null) {
        // 保留2位小数
        let expectedRateText = parseFloat(state.enchantRecord.finalExpectedSuccessRate.toFixed(2));
        resultText += `期望成功率｜${expectedRateText}%\n`;
    } else {
        resultText += `期望成功率｜N/A\n`;
    }

    // 如果用户选择了包含导出数据，则在结果后添加导出代码
    if (includeExportData) {
        try {
            const exportedData = state.enchantRecord.exportCustomData();
            resultText += '\n' + exportedData;
        } catch (error) {
            console.error('导出数据时出错:', error);
            resultText += '\n代码生成失败\n';
        }
    }

    resultDisplay.textContent = resultText;
}

export function copyResult() {
    const resultDisplay = document.getElementById('resultDisplay');
    if (!resultDisplay) {
        showMessage('找不到结果区');
        return;
    }

    // 统一走 copyTextToClipboard（Clipboard API 优先、失败退回 execCommand，并返回真实结果）：
    // 原来直接用 execCommand 且不看返回值 → 手机上复制失败也会提示"已复制到剪贴板"
    copyTextToClipboard(resultDisplay.textContent).then(copied => {
        showMessage(copied ? '结果已复制到剪贴板' : '复制失败，请长按结果区手动选择复制');
    });
}
