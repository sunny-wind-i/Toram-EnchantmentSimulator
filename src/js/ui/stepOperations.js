/* ==========================================================================
   实现说明：步骤级操作：增行 / 删行 / 复制粘贴 / 清空 / 忽略 / 撤销 / 数值 ± 快捷调整
   由 EnchantmentSimulator.js 按功能拆出来的模块（纯搬移，逻辑未改）。
   跨模块的可变状态统一放在 app/state.js 的 state 对象里。
   ========================================================================== */

import { state } from '../app/state.js';
import { showMessage } from './dom.js';
import { updateDisplay } from './table.js';
import { saveCurrentEnchantment } from './enchantmentList.js';

// 一次粘贴最多插入多少个步骤。粘贴是循环插入 + 全表重算，误输入一个很大的数（比如 100000）
// 会把页面卡死并写进 localStorage（这个上限只挡"误输入"，正常使用不会碰到）
const MAX_PASTE_COUNT = 100;

function setQuantity(quantity) {
    state.currentQuantity = quantity;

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

export function showOperationMenu() {
    // 更新忽略/取消忽略按钮文本
    updateIgnoreButton();
    document.getElementById('operationMenuModal').classList.remove('hidden');
}

export function updateIgnoreButton() {
    const toggleIgnoreBtn = document.getElementById('toggleIgnoreBtn');
    if (!state.selectedCell) {
        toggleIgnoreBtn.style.display = 'none';
        return;
    }

    toggleIgnoreBtn.style.display = 'block';
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);
    const step = state.enchantRecord.enchantmentSteps[stepIndex];

    if (step) {
        if (step.isIgnored) {
            toggleIgnoreBtn.textContent = '取消忽略此步骤';
        } else {
            toggleIgnoreBtn.textContent = '忽略此步骤';
        }
    }
}

export function closeOperationMenu() {
    document.getElementById('operationMenuModal').classList.add('hidden');
}

export function closeClearOptions() {
    document.getElementById('clearOptionsModal').classList.add('hidden');
}

export function closeAddStepOptions() {
    document.getElementById('addStepOptionsModal').classList.add('hidden');
}

export function closePasteStepOptions() {
    document.getElementById('pasteStepOptionsModal').classList.add('hidden');
}

export function undoStep() {
    // 检查是否有步骤可以撤销
    if (state.enchantRecord.enchantmentSteps.length === 0) {
        showMessage('没有可以撤销的步骤');
        closeOperationMenu();
        return;
    }

    // 获取最后一个步骤
    const lastStep = state.enchantRecord.enchantmentSteps[state.enchantRecord.enchantmentSteps.length - 1];

    // 删除最后一个步骤
    state.enchantRecord.removeEnchantmentStep(lastStep.id);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeOperationMenu();
}

export function showClearOptions() {
    closeClearOptions();
    document.getElementById('clearOptionsModal').classList.remove('hidden');
}

export function clearCell() {
    if (!state.selectedCell) {
        showMessage('请先选择一个单元格');
        closeClearOptions();
        closeOperationMenu();
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);
    const propertyId = state.selectedCell.dataset.propertyId;

    // 检查是否是属性单元格
    if (propertyId === undefined) {
        showMessage('请选择一个属性单元格');
        closeClearOptions();
        closeOperationMenu();
        return;
    }

    // 获取当前步骤
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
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
    state.enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeClearOptions();
    closeOperationMenu();
}

export function clearStepValues() {
    if (!state.selectedCell) {
        showMessage('请先选择一个单元格');
        closeClearOptions();
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);

    // 获取当前步骤
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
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
    state.enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeClearOptions();
    closeOperationMenu();
}

export function deleteStep() {
    if (!state.selectedCell) {
        showMessage('请先选择一个单元格');
        closeOperationMenu();
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);

    // 获取当前步骤
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
    if (!step) {
        showMessage('未找到选中的步骤');
        closeOperationMenu();
        return;
    }

    // 删除步骤
    state.enchantRecord.removeEnchantmentStep(step.id);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeOperationMenu();
}

export function deleteEmptySteps() {
    // 过滤掉所有空白步骤（所有属性值都为0的步骤）
    const emptySteps = state.enchantRecord.enchantmentSteps.filter(step =>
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
        state.enchantRecord.removeEnchantmentStep(step.id);
    });

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeClearOptions();
    closeOperationMenu();
}

export function deleteAllSteps() {
    // 确认是否删除所有步骤
    if (!confirm('确定要删除所有步骤吗？此操作无法撤销！')) {
        closeClearOptions();
        closeOperationMenu();
        return;
    }

    // 删除所有步骤
    while (state.enchantRecord.enchantmentSteps.length > 0) {
        const lastStep = state.enchantRecord.enchantmentSteps[state.enchantRecord.enchantmentSteps.length - 1];
        state.enchantRecord.removeEnchantmentStep(lastStep.id);
    }

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeClearOptions();
    closeOperationMenu();
}

export function showAddStepOptions() {
    closeAddStepOptions();
    document.getElementById('addStepOptionsModal').classList.remove('hidden');
}

export function addStepAbove() {
    if (!state.selectedCell) {
        showMessage('请先选择一个单元格');
        closeAddStepOptions();
        closeOperationMenu();
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);

    // 创建一个新的附魔步骤
    const newStep = {
        enchantments: state.selectedProperties.map(property => ({
            property: property,
            value: 0
        }))
    };

    // 在指定位置插入新步骤
    const steps = state.enchantRecord.enchantmentSteps;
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
    while (state.enchantRecord.enchantmentSteps.length > 0) {
        const lastStep = state.enchantRecord.enchantmentSteps[state.enchantRecord.enchantmentSteps.length - 1];
        state.enchantRecord.removeEnchantmentStep(lastStep.id);
    }

    // 重新添加步骤
    stepsData.forEach(stepData => {
        state.enchantRecord.addEnchantmentStep(stepData);
    });

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeAddStepOptions();
    closeOperationMenu();
}

export function addStepBelow() {
    if (!state.selectedCell) {
        showMessage('请先选择一个单元格');
        closeAddStepOptions();
        closeOperationMenu();
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);

    // 创建一个新的附魔步骤
    const newStep = {
        enchantments: state.selectedProperties.map(property => ({
            property: property,
            value: 0
        }))
    };

    // 在指定位置插入新步骤（下方）
    const steps = state.enchantRecord.enchantmentSteps;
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
    while (state.enchantRecord.enchantmentSteps.length > 0) {
        const lastStep = state.enchantRecord.enchantmentSteps[state.enchantRecord.enchantmentSteps.length - 1];
        state.enchantRecord.removeEnchantmentStep(lastStep.id);
    }

    // 重新添加步骤
    stepsData.forEach(stepData => {
        state.enchantRecord.addEnchantmentStep(stepData);
    });

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closeAddStepOptions();
    closeOperationMenu();
}

export function addNewStepAtEnd() {
    // 创建一个新的附魔步骤
    const newStep = {
        enchantments: state.selectedProperties.map(property => ({
            property: property,
            value: 0
        }))
    };

    // 添加步骤到附魔记录中
    state.enchantRecord.addEnchantmentStep(newStep);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

export function copyStep() {
    if (!state.selectedCell) {
        showMessage('请先选择一个单元格');
        closeOperationMenu();
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);

    // 获取当前步骤
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
    if (!step) {
        showMessage('未找到选中的步骤');
        closeOperationMenu();
        return;
    }

    // 保存步骤数据用于粘贴，包括 isIgnored 状态
    state.copiedStepData = {
        enchantments: step.enchantments.map(enchant => ({
            propertyId: enchant.property.id,
            value: enchant.value
        })),
        isIgnored: step.isIgnored
    };

    showMessage('步骤已复制');
    closeOperationMenu();
}

export function showPasteStepOptions() {
    if (!state.copiedStepData) {
        showMessage('没有复制的步骤数据');
        closeOperationMenu();
        return;
    }

    closeOperationMenu();
    document.getElementById('pasteStepOptionsModal').classList.remove('hidden');
}

export function pasteStepAbove() {
    if (!state.selectedCell) {
        showMessage('请先选择一个单元格');
        closePasteStepOptions();
        return;
    }

    if (!state.copiedStepData) {
        showMessage('没有复制的步骤数据');
        closePasteStepOptions();
        return;
    }

    // 获取粘贴次数（超过上限按上限处理，避免误输入大数把页面卡死）
    const rawPasteCount = parseInt(document.getElementById('pasteCount').value);
    if (isNaN(rawPasteCount) || rawPasteCount <= 0) {
        showMessage('粘贴次数必须为正整数');
        return;
    }
    const pasteCount = Math.min(rawPasteCount, MAX_PASTE_COUNT);
    if (rawPasteCount > MAX_PASTE_COUNT) {
        showMessage(`一次最多粘贴 ${MAX_PASTE_COUNT} 次，已按 ${MAX_PASTE_COUNT} 次处理`);
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);

    // 获取现有步骤
    const steps = state.enchantRecord.enchantmentSteps;

    // 创建要粘贴的步骤数据
    const stepsToPaste = [];
    for (let i = 0; i < pasteCount; i++) {
        const newStep = {
            enchantments: state.selectedProperties.map(property => {
                const copiedEnchant = state.copiedStepData.enchantments.find(e => e.propertyId === property.id);
                return {
                    property: property,
                    value: copiedEnchant ? copiedEnchant.value : 0
                };
            }),
            isIgnored: state.copiedStepData.isIgnored || false // 使用复制的忽略状态，默认为 false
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
    while (state.enchantRecord.enchantmentSteps.length > 0) {
        const lastStep = state.enchantRecord.enchantmentSteps[state.enchantRecord.enchantmentSteps.length - 1];
        state.enchantRecord.removeEnchantmentStep(lastStep.id);
    }

    // 重新添加步骤
    stepsData.forEach(stepData => {
        state.enchantRecord.addEnchantmentStep(stepData);
    });

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closePasteStepOptions();
}

export function pasteStepBelow() {
    if (!state.selectedCell) {
        showMessage('请先选择一个单元格');
        closePasteStepOptions();
        return;
    }

    if (!state.copiedStepData) {
        showMessage('没有复制的步骤数据');
        closePasteStepOptions();
        return;
    }

    // 获取粘贴次数（超过上限按上限处理，避免误输入大数把页面卡死）
    const rawPasteCount = parseInt(document.getElementById('pasteCount').value);
    if (isNaN(rawPasteCount) || rawPasteCount <= 0) {
        showMessage('粘贴次数必须为正整数');
        return;
    }
    const pasteCount = Math.min(rawPasteCount, MAX_PASTE_COUNT);
    if (rawPasteCount > MAX_PASTE_COUNT) {
        showMessage(`一次最多粘贴 ${MAX_PASTE_COUNT} 次，已按 ${MAX_PASTE_COUNT} 次处理`);
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);

    // 获取现有步骤
    const steps = state.enchantRecord.enchantmentSteps;

    // 创建要粘贴的步骤数据
    const stepsToPaste = [];
    for (let i = 0; i < pasteCount; i++) {
        const newStep = {
            enchantments: state.selectedProperties.map(property => {
                const copiedEnchant = state.copiedStepData.enchantments.find(e => e.propertyId === property.id);
                return {
                    property: property,
                    value: copiedEnchant ? copiedEnchant.value : 0
                };
            }),
            isIgnored: state.copiedStepData.isIgnored || false // 使用复制的忽略状态，默认为 false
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
    while (state.enchantRecord.enchantmentSteps.length > 0) {
        const lastStep = state.enchantRecord.enchantmentSteps[state.enchantRecord.enchantmentSteps.length - 1];
        state.enchantRecord.removeEnchantmentStep(lastStep.id);
    }

    // 重新添加步骤
    stepsData.forEach(stepData => {
        state.enchantRecord.addEnchantmentStep(stepData);
    });

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    closePasteStepOptions();
}

export function toggleIgnoreStep() {
    if (!state.selectedCell) {
        showMessage('请先选择一个单元格');
        closeOperationMenu();
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);

    // 获取当前步骤
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
    if (!step) {
        showMessage('未找到选中的步骤');
        closeOperationMenu();
        return;
    }

    // 切换忽略状态
    const result = state.enchantRecord.setStepIgnored(step.id, !step.isIgnored);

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

export function onAddStep() {
    if (!state.selectedCell) {
        showMessage('请先选择一个单元格');
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);
    const propertyId = state.selectedCell.dataset.propertyId;

    // 检查是否是属性单元格
    if (propertyId === undefined) {
        showMessage('请选择一个属性单元格');
        return;
    }

    // 获取当前步骤
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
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
    state.enchantRecord.updateEnchantmentStep(step.id, step);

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
                state.selectedCell = cell;
            }
        });
    }, 0);
}

export function onSubtractStep() {
    if (!state.selectedCell) {
        showMessage('请先选择一个单元格');
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);
    const propertyId = state.selectedCell.dataset.propertyId;

    // 检查是否是属性单元格
    if (propertyId === undefined) {
        showMessage('请选择一个属性单元格');
        return;
    }

    // 获取当前步骤
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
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
    state.enchantRecord.updateEnchantmentStep(step.id, step);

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
                state.selectedCell = cell;
            }
        });
    }, 0);
}
