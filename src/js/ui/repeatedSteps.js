/* ==========================================================================
   实现说明：「编辑重复步骤」弹窗：改重复次数 / 改每步属性点数 / 忽略 / 删除
   由 EnchantmentSimulator.js 按功能拆出来的模块（纯搬移，逻辑未改）。
   跨模块的可变状态统一放在 app/state.js 的 state 对象里。
   ========================================================================== */

import { state } from '../app/state.js';
import { attrNumToActualNum } from '../modules/PotentialCalculator.js';
import { groupRepeatedSteps, updateDisplay } from './table.js';
import { showMessage } from './dom.js';
import { saveCurrentEnchantment } from './enchantmentList.js';

// 重复次数上限（与输入框上的 max="1000" 一致）。
// 必须在这里再卡一道：max 属性只能限制上下箭头，手输 999999 一样进得来，
// 而确认按钮会按次数补建步骤 —— 之前没有上限，输个大数会把内存吃光、页面卡死。
const MAX_REPEAT_COUNT = 1000;

// 显示编辑折叠重复步骤的模态框
export function showEditRepeatedStepsModal(groupIndex) {
    // 获取分组后的步骤
    const groupedSteps = groupRepeatedSteps(state.enchantRecord.enchantmentSteps);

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
    state.currentEditingGroup = {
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
        const property = state.propertyManager.getProperty(enchant.property.id);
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
    // 注意顺序：必须先把"上一次"挂在 document 上的监听器移除，再赋新的函数并绑定。
    // 反过来写（先赋值再 remove 同一个引用）会把刚创建、从未绑定过的函数"移除"掉，
    // 上一次的监听器还留着 → 每打开一次弹窗就多挂一个。
    if (modal._outsideClickHandler) {
        document.removeEventListener('click', modal._outsideClickHandler);
    }
    modal._outsideClickHandler = function (event) {
        if (event.target == modal) {
            modal.classList.add('hidden');
        }
    };
    document.addEventListener('click', modal._outsideClickHandler);

    // 重复次数减少按钮
    decreaseRepeatCountBtn.onclick = function () {
        const currentValue = parseInt(repeatCountInput.value) || 1;
        if (currentValue > 1) {
            repeatCountInput.value = currentValue - 1;
        }
        updateRepeatedStepActualValues();
    };

    // 重复次数增加按钮（加到上限就不再往上走，与输入框 max 一致）
    increaseRepeatCountBtn.onclick = function () {
        const currentValue = parseInt(repeatCountInput.value) || 1;
        repeatCountInput.value = Math.min(MAX_REPEAT_COUNT, currentValue + 1);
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
    if (!state.currentEditingGroup) return;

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
    const isIgnored = state.currentEditingGroup.steps.some(step => step.isIgnored);

    // 组内第一步在整个附魔记录里的实际索引
    const steps = state.enchantRecord.enchantmentSteps;
    const firstIndex = steps.findIndex(step => step.id === state.currentEditingGroup.steps[0].id);

    const lines = [];

    document.querySelectorAll('#repeatedStepProperties .property-value-input').forEach(input => {
        const propertyId = input.dataset.propertyId;
        const property = state.propertyManager.getProperty(propertyId);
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
    if (!state.currentEditingGroup) return;

    // 获取新的重复次数
    // 至少 1 步：输入框的 min 拦不住手输的负数（parseInt('-3') = -3），
    // 不钳制的话下面按 "要删的步数 = 组内步数 - 负数" 去删，会越界取到 undefined 抛错，
    // 而且抛错前已经删掉了组里的步骤。
    // 同时要有上限：确认时会按次数补建步骤，输个大数（max 属性拦不住手输）会把页面卡死
    const repeatCountInput = document.getElementById('repeatCountInput');
    const rawCount = parseInt(repeatCountInput.value) || 1;
    const newCount = Math.min(MAX_REPEAT_COUNT, Math.max(1, rawCount));
    const repeatCountClamped = rawCount > MAX_REPEAT_COUNT;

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
    const groupedSteps = groupRepeatedSteps(state.enchantRecord.enchantmentSteps);
    const group = groupedSteps[state.currentEditingGroup.groupIndex];

    // 获取步骤组中的所有步骤
    const stepsInGroup = group.steps;

    // 调整步骤数量
    if (newCount > stepsInGroup.length) {
        // 需要增加步骤 - 在组末尾插入新步骤
        const stepsToAdd = newCount - stepsInGroup.length;
        const templateStep = stepsInGroup[0];

        // 获取组中最后一个步骤在 enchantRecord.enchantmentSteps 中的索引
        const lastStepInGroup = stepsInGroup[stepsInGroup.length - 1];
        const lastIndex = state.enchantRecord.enchantmentSteps.findIndex(s => s.id === lastStepInGroup.id);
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
            const steps = state.enchantRecord.enchantmentSteps;
            const newStep = {
                // 步骤 id 统一走 EnchantRecord 的生成器（时间戳 + 自增序号，同一毫秒也不会撞号）
                id: state.enchantRecord._generateStepId(),
                enchantments: newStepData.enchantments.map(enchant => ({
                    property: state.enchantRecord.selectedProperties.find(p => p.id === enchant.propertyId),
                    value: enchant.value
                })),
                isIgnored: newStepData.isIgnored !== undefined ? newStepData.isIgnored : false
            };
            steps.splice(insertIndex + i, 0, newStep);
        }

        // 重新计算所有步骤
        state.enchantRecord._recalculateAllSteps();
    } else if (newCount < stepsInGroup.length) {
        // 需要减少步骤
        const stepsToRemove = stepsInGroup.length - newCount;
        // 从组末尾开始删除步骤
        for (let i = 0; i < stepsToRemove; i++) {
            const stepIndex = stepsInGroup.length - 1 - i;
            state.enchantRecord.removeEnchantmentStep(stepsInGroup[stepIndex].id);
        }
    }

    // 更新所有步骤的属性值（包括原有步骤和新增步骤）
    // 重新获取分组后的步骤，因为可能已添加或删除了步骤
    const updatedGroupedSteps = groupRepeatedSteps(state.enchantRecord.enchantmentSteps);
    const updatedGroup = updatedGroupedSteps[state.currentEditingGroup.groupIndex];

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
        state.enchantRecord.updateEnchantmentStep(step.id, step);
    });

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    // 清空当前编辑的组信息
    state.currentEditingGroup = null;

    // 次数被上限钳制过的话，最终提示里要写出来（否则用户只会看到"更新成功"，不知道自己填的数被改了）
    showMessage(repeatCountClamped
        ? `重复次数最多 ${MAX_REPEAT_COUNT}，已按 ${MAX_REPEAT_COUNT} 处理，重复步骤已更新`
        : '重复步骤更新成功');
}

// 切换重复步骤的忽略状态
function toggleIgnoreRepeatedSteps() {
    if (!state.currentEditingGroup) return;

    // 获取分组后的步骤
    const groupedSteps = groupRepeatedSteps(state.enchantRecord.enchantmentSteps);
    const group = groupedSteps[state.currentEditingGroup.groupIndex];

    // 检查是否有被忽略的步骤
    const hasIgnored = group.steps.some(step => step.isIgnored);
    const newIgnoreState = !hasIgnored;

    // 更新所有步骤的忽略状态
    group.steps.forEach(step => {
        state.enchantRecord.setStepIgnored(step.id, newIgnoreState);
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
    if (!state.currentEditingGroup) return;

    // 获取分组后的步骤
    const groupedSteps = groupRepeatedSteps(state.enchantRecord.enchantmentSteps);
    const group = groupedSteps[state.currentEditingGroup.groupIndex];

    // 删除所有步骤
    group.steps.forEach(step => {
        state.enchantRecord.removeEnchantmentStep(step.id);
    });

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    // 清空当前编辑的组信息
    state.currentEditingGroup = null;

    showMessage('重复步骤已删除');
}
