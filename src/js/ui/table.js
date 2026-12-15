/* ==========================================================================
   实现说明：附魔表格：渲染（含重复步骤分组 / 折叠 / 展开）、单元格选中、右键与双击、视图模式
   由 EnchantmentSimulator.js 按功能拆出来的模块（纯搬移，逻辑未改）。
   跨模块的可变状态统一放在 app/state.js 的 state 对象里。
   ========================================================================== */

import { state } from '../app/state.js';
import { attrNumToActualNum } from '../modules/PotentialCalculator.js';
import EnchantType from '../modules/EnchantType.js';
import { updateResultDisplay, updateSuccessRate } from './result.js';
import { addNewStepAtEnd, showOperationMenu, updateIgnoreButton } from './stepOperations.js';
import { showEditRepeatedStepsModal } from './repeatedSteps.js';
import { showEditPropertyModal } from './editPropertyModal.js';

// 更新表格头部
export function updateTableHeader() {
    const thead = document.querySelector('#enchantTable thead tr');
    if (!thead) return;   // 页面里没有表格（DOM 还没就位）→ 跳过，别抛错把后面的初始化带崩
    thead.innerHTML = '<th>潜力</th>';

    state.selectedProperties.forEach(property => {
        const th = document.createElement('th');
        th.textContent = `${property.nameChsAbbr}${property.isPercentage ? '(%)' : ''}`;
        thead.appendChild(th);
    });
}

// 更新显示
export function updateDisplay() {
    updateTableContent();
    updateSuccessRate();
    updateTableSuccessRate(); // 更新表格下方的成功率显示
    updateResultDisplay();
}

// 检查两个步骤是否具有相同的附魔变化值
export function areStepsEqual(step1, step2) {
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
export function groupRepeatedSteps(steps) {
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

// 更新表格内容
function updateTableContent() {
    // 保存当前选中的单元格信息
    let selectedCellInfo = null;
    if (state.selectedCell) {
        selectedCellInfo = {
            stepIndex: state.selectedCell.dataset.stepIndex,
            propertyId: state.selectedCell.dataset.propertyId,
            columnType: state.selectedCell.dataset.columnType
        };
    }

    const tbody = document.querySelector('#enchantTable tbody');
    if (!tbody) return;   // 页面里没有表格（DOM 还没就位）→ 跳过，别抛错把后面的初始化带崩
    tbody.innerHTML = '';

    // 对步骤进行分组，将连续的重复步骤合并
    const groupedSteps = groupRepeatedSteps(state.enchantRecord.enchantmentSteps);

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
            controlCell.colSpan = state.selectedProperties.length + 1;
            controlCell.classList.add('repeat-control-cell');
            controlCell.style.textAlign = 'center';
            controlCell.style.cursor = 'pointer';
            // 颜色交给 CSS（.repeat-control-row[.invalid|.has-ignored-steps] td），
            // 这里不再写内联样式，否则主题层盖不住（内联样式优先级最高）
            controlCell.dataset.groupIndex = groupIndex;

            // 检查是否展开显示
            // 展开状态按"组内步骤 id"记：组下标会随增删/粘贴步骤而变化，
            // 用组下标做 key 会让展开状态指到别的组（展开的组自己收起、没点过的组突然展开）
            const isExpanded = group.steps.some(step => state.expandedGroups[step.id]);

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
                const wasExpanded = group.steps.some(step => state.expandedGroups[step.id]);
                group.steps.forEach(step => {
                    if (wasExpanded) {
                        delete state.expandedGroups[step.id];
                    } else {
                        state.expandedGroups[step.id] = true;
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
                    state.selectedProperties.forEach(property => {
                        const cell = document.createElement('td');
                        cell.dataset.stepIndex = actualIndex; // 使用实际索引
                        cell.dataset.actualIndex = actualIndex; // 保存实际索引
                        cell.dataset.propertyId = property.id;

                        switch (state.currentViewMode) {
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
                                    const stepIndexInRecord = state.enchantRecord.enchantmentSteps.findIndex(s => s.id === step.id);
                                    if (stepIndexInRecord > 0) {
                                        const previousStep = state.enchantRecord.enchantmentSteps[stepIndexInRecord - 1];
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
                                            const sign = actualCurrentValue > 0 ? '+' : '';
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
                state.selectedProperties.forEach(property => {
                    const cell = document.createElement('td');
                    cell.dataset.groupIndex = groupIndex;
                    // 保存第一个和最后一个步骤的实际索引
                    cell.dataset.firstIndex = actualIndex;
                    cell.dataset.lastIndex = actualIndex + group.steps.length - 1;
                    // 与普通行、展开行保持一致：单元格都带 data-property-id
                    // （折叠行不能选中，所以以前没写；但统一数据集契约更不容易出错，也方便样式/调试）
                    cell.dataset.propertyId = property.id;

                    switch (state.currentViewMode) {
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
                                    // 正数显示+号（与重复展开行、普通行的「属性值」视图保持一致）
                                    const sign = actualValue > 0 ? '+' : '';
                                    cell.textContent = `${sign}${actualValue}`;
                                }
                            } else {
                                // 属性值没有变化（含"有附魔变化但最终值相同"的情况）→ 什么都不显示
                                cell.textContent = '';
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
                state.selectedProperties.forEach(property => {
                    const cell = document.createElement('td');
                    cell.dataset.stepIndex = actualIndex; // 使用实际索引
                    cell.dataset.actualIndex = actualIndex; // 保存实际索引
                    cell.dataset.propertyId = property.id;

                    switch (state.currentViewMode) {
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
                                const stepIndexInRecord = state.enchantRecord.enchantmentSteps.findIndex(s => s.id === step.id);
                                if (stepIndexInRecord > 0) {
                                    const previousStep = state.enchantRecord.enchantmentSteps[stepIndexInRecord - 1];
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
                                        // 正数显示+号（与重复展开行、折叠行的「属性值」视图保持一致）
                                        const sign = actualCurrentValue > 0 ? '+' : '';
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
                                break;
                            }
                    }

                    row.appendChild(cell);
                });

                tbody.appendChild(row);
                actualIndex++; // 增加实际索引
            });
        }
    });

    // 添加新步骤按钮行（移到最后）
    const addRow = document.createElement('tr');
    const addCell = document.createElement('td');
    addCell.colSpan = state.selectedProperties.length + 1;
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
                state.selectedCell = cell;
                selectionRestored = true;
            }
        });
    }

    // 表格已重建但找不到对应单元格（步骤被删除、属性列被移除、步骤被折叠等）：
    // 必须清空 selectedCell，否则它仍指向已被移除的旧 DOM 节点，
    // 后续“删除/上移/下移/复制/粘贴步骤”会读到过期的 stepIndex，操作到错误的步骤上
    if (!selectionRestored) {
        state.selectedCell = null;
    }
}

// 更新表格下方的成功率显示
function updateTableSuccessRate() {
    const successRateElement = document.getElementById('tableSuccessRateValue');
    if (successRateElement && state.enchantRecord.finalSingleSuccessRate !== null) {
        const rate = Math.round(state.enchantRecord.finalSingleSuccessRate);
        if (rate > 999) {
            successRateElement.textContent = '>999';
        } else {
            successRateElement.textContent = rate;
        }
    } else if (successRateElement) {
        successRateElement.textContent = 'N/A';
    }
}

// 表格点击事件处理
export function onTableClick(event) {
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
    if (state.selectedCell) {
        state.selectedCell.classList.remove('selected');
    }

    // 添加选中样式
    cell.classList.add('selected');
    state.selectedCell = cell;

    // 更新忽略按钮文本
    updateIgnoreButton();
}

// 表格右键菜单事件处理
export function onTableContextMenu(event) {
    const cell = event.target;
    if (cell.tagName !== 'TD') return;

    // "添加新步骤"那一行不是步骤，右键/双击/触摸都不要当成单元格处理
    if (cell.textContent === '+ 添加新步骤') return;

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
    if (state.selectedCell) {
        state.selectedCell.classList.remove('selected');
    }

    // 添加选中样式
    cell.classList.add('selected');
    state.selectedCell = cell;

    // 更新忽略按钮文本
    updateIgnoreButton();

    // 显示操作菜单
    showOperationMenu();
}

const longPressDuration = 500;

const touchMoveThreshold = 10;

// 表格双击事件处理
export function onTableDblClick(event) {
    const cell = event.target;
    if (cell.tagName !== 'TD') return;

    // "添加新步骤"那一行不是步骤，右键/双击/触摸都不要当成单元格处理
    if (cell.textContent === '+ 添加新步骤') return;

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
    if (state.selectedCell) {
        state.selectedCell.classList.remove('selected');
    }

    // 添加选中样式
    cell.classList.add('selected');
    state.selectedCell = cell;

    // 更新忽略按钮文本
    updateIgnoreButton();

    // 如果是属性单元格，则打开属性编辑弹窗
    if (state.selectedCell.dataset.propertyId !== undefined) {
        showEditPropertyModal();
    }
}

// 表格触摸事件处理（用于移动端双击和长按支持）
export function onTableTouchStart(event) {
    const cell = event.target;
    if (cell.tagName !== 'TD') return;

    // "添加新步骤"那一行不是步骤，右键/双击/触摸都不要当成单元格处理
    if (cell.textContent === '+ 添加新步骤') return;

    // 记录触摸开始位置
    if (event.touches && event.touches.length > 0) {
        state.touchStartX = event.touches[0].clientX;
        state.touchStartY = event.touches[0].clientY;
    }

    // 清除之前的定时器
    if (state.longPressTimer) {
        clearTimeout(state.longPressTimer);
        state.longPressTimer = null;
    }

    // 设置长按定时器
    state.longPressTimer = setTimeout(() => {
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
        if (state.selectedCell) {
            state.selectedCell.classList.remove('selected');
        }

        // 添加选中样式
        cell.classList.add('selected');
        state.selectedCell = cell;

        // 更新忽略按钮文本
        updateIgnoreButton();

        // 显示操作菜单
        showOperationMenu();
    }, longPressDuration);
}

// 添加触摸移动事件处理函数
export function onTableTouchMove(event) {
    // 如果没有长按定时器，直接返回
    if (!state.longPressTimer) return;

    // 获取当前触摸位置
    if (event.touches && event.touches.length > 0) {
        const touchCurrentX = event.touches[0].clientX;
        const touchCurrentY = event.touches[0].clientY;

        // 计算移动距离
        const deltaX = Math.abs(touchCurrentX - state.touchStartX);
        const deltaY = Math.abs(touchCurrentY - state.touchStartY);

        // 如果移动距离超过阈值，取消长按定时器
        if (deltaX > touchMoveThreshold || deltaY > touchMoveThreshold) {
            clearTimeout(state.longPressTimer);
            state.longPressTimer = null;
        }
    }
}

export function onTableTouchEnd(event) {
    const cell = event.target;
    if (cell.tagName !== 'TD') return;

    // "添加新步骤"那一行不是步骤，右键/双击/触摸都不要当成单元格处理
    if (cell.textContent === '+ 添加新步骤') return;

    // 清除长按定时器
    if (state.longPressTimer) {
        clearTimeout(state.longPressTimer);
        state.longPressTimer = null;
    }

    const currentTime = new Date().getTime();
    const tapLength = currentTime - state.lastTap;

    // 检查是否为同一单元格且时间间隔小于300ms
    if (state.lastTapCell === cell && tapLength < 300 && tapLength > 0) {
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
        if (state.selectedCell) {
            state.selectedCell.classList.remove('selected');
        }

        // 添加选中样式
        cell.classList.add('selected');
        state.selectedCell = cell;

        // 更新忽略按钮文本
        updateIgnoreButton();

        // 如果是属性单元格，则打开属性编辑弹窗
        if (state.selectedCell.dataset.propertyId !== undefined) {
            showEditPropertyModal();
        }

        // 重置计时器
        state.lastTap = 0;
        state.lastTapCell = null;
    } else {
        // 单击处理
        state.lastTap = currentTime;
        state.lastTapCell = cell;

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
        if (state.selectedCell) {
            state.selectedCell.classList.remove('selected');
        }

        // 添加选中样式
        cell.classList.add('selected');
        state.selectedCell = cell;

        // 更新忽略按钮文本
        updateIgnoreButton();
    }
}

export function switchViewMode() {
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
                <li data-mode="value" class="viewModeText ${state.currentViewMode === 'value' ? 'active' : ''}">属性值</li>
                <li data-mode="change" class="viewModeText ${state.currentViewMode === 'change' ? 'active' : ''}">属性变化</li>
                <li data-mode="potential" class="viewModeText ${state.currentViewMode === 'potential' ? 'active' : ''}">潜力</li>
                <li data-mode="material" class="viewModeText ${state.currentViewMode === 'material' ? 'active' : ''}">素材</li>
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
            state.currentViewMode = item.dataset.mode;
            updateDisplay();
            modal.classList.add('hidden');
        });
    });

    return modal;
}
