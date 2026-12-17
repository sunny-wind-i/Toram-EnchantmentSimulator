/* ==========================================================================
   实现说明：「编辑属性值」弹窗：输入框 / 滑块 / ± 按钮 / 显示实际值
   由 EnchantmentSimulator.js 按功能拆出来的模块（纯搬移，逻辑未改）。
   跨模块的可变状态统一放在 app/state.js 的 state 对象里。
   ========================================================================== */

import { state } from '../app/state.js';
import { attrNumToActualNum, calAttrMinLimit, calAttrMaxLimit, actualNumToAttrNum } from '../modules/PotentialCalculator.js';
import { showMessage } from './dom.js';
import { updateDisplay } from './table.js';
import { saveCurrentEnchantment } from './enchantmentList.js';
import { closeOperationMenu } from './stepOperations.js';

// 往「操作菜单」里插一条「编辑属性值」
// 为什么用 JS 插而不是写进 HTML：wiki 上的 HTML 是旧版，只有 JS 是最新的；用 JS 插两边都生效。
// 为什么要有这个入口：桌面端现在只能"双击单元格"打开编辑弹窗（工具条上的 ✎ 按钮被样式藏起来了），
// 手机上没有"双击"这个直觉提示，操作菜单是最容易被找到的地方（长按单元格 / 点 … 按钮都能打开它）。
export function setupEditPropertyMenuEntry() {
    const menuList = document.querySelector('#operationMenuModal ul');
    if (!menuList) return;   // 页面里没有操作菜单 → 跳过（比如只加载了部分 DOM）
    if (document.getElementById('editPropertyFromMenu')) return;   // 幂等：重复调用不再插

    const item = document.createElement('li');
    item.id = 'editPropertyFromMenu';
    item.textContent = '编辑属性值';

    // 放在「忽略/取消忽略」之前，跟「复制步骤 / 粘贴步骤」挨在一起
    const ignoreItem = document.getElementById('toggleIgnoreBtn');
    if (ignoreItem && ignoreItem.parentElement === menuList) {
        menuList.insertBefore(item, ignoreItem);
    } else {
        menuList.appendChild(item);
    }

    item.addEventListener('click', function () {
        closeOperationMenu();
        showEditPropertyModal();
    });
}

// 显示属性编辑弹窗
export function showEditPropertyModal() {
    if (!state.selectedCell) {
        showMessage('请先选择一个单元格');
        return;
    }

    // 获取选中单元格的信息
    const stepIndex = parseInt(state.selectedCell.dataset.actualIndex !== undefined ?
        state.selectedCell.dataset.actualIndex :
        state.selectedCell.dataset.stepIndex);
    const propertyId = state.selectedCell.dataset.propertyId;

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
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
    if (!step) {
        showMessage('未找到选中的步骤');
        return;
    }

    // 查找对应的附魔属性
    // step 本身也可能取不到（索引过期）→ 一并做安全取值，别再抛未捕获异常
    const enchantment = step ? step.enchantments.find(e => e.property.id === propertyId) : undefined;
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

    // 根据属性类型设置最大值和最小值（使用calAttrMaxLimit和calAttrMinLimit函数）
    const minValue = calAttrMinLimit(property, state.enchantRecord.playerLevel);
    const maxValue = calAttrMaxLimit(property, state.enchantRecord.playerLevel);

    // ⚠ **必须先设 min/max 再设 value**（用户 2026-12-17 报「双击改值，下方滑块位置有时不对」）：
    //   `<input type=range>` 赋值时会按**当时**的 min/max 夹一次 —— 如果先写 value：
    //     · 第一次打开时 min/max 还是 HTML 默认的 0~100 ⇒ 负值被夹成 0；
    //     · 换一个属性时 min/max 还是**上一个属性**的范围 ⇒ 超出旧范围的值被夹成旧端点；
    //   之后再改 min/max 也不会把被夹掉的值找回来，滑块就停在错的位置上。
    valueSlider.min = minValue;
    valueSlider.max = maxValue;
    valueSlider.value = currentPropertyValue;

    // 设置滑块标签（显示实际值）
    document.getElementById('minSliderValue').textContent = attrNumToActualNum(property, minValue);
    document.getElementById('maxSliderValue').textContent = attrNumToActualNum(property, maxValue);

    // 显示变化量范围
    // 获取上一步的属性值
    let previousPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = state.enchantRecord.enchantmentSteps[stepIndex - 1];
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
export function closeEditPropertyModal() {
    document.getElementById('editPropertyModal').classList.add('hidden');
}

// 设置最小值
export function setMinValue() {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!state.selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const valueInput = document.getElementById('propertyValueInput');
    const valueSlider = document.getElementById('propertyValueSlider');
    const propertyId = state.selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
    // step 本身也可能取不到（索引过期）→ 一并做安全取值，别再抛未捕获异常
    const enchantment = step ? step.enchantments.find(e => e.property.id === propertyId) : undefined;
    // 选中的单元格可能已经「过期」了（切换附魔 / 导入 / 取消勾选属性之后，这一步里已经没有这个属性）
    // 以前这里直接 enchantment.property 会抛未捕获异常，现在安静地关掉弹窗
    if (!enchantment) {
        closeEditPropertyModal();
        return;
    }
    const property = enchantment.property;

    // 根据属性类型设置最小值（使用calAttrMinLimit函数）
    const minValue = calAttrMinLimit(property, state.enchantRecord.playerLevel);

    // 输入框显示实际值，滑块内部用内部值
    valueInput.value = attrNumToActualNum(property, minValue);
    valueSlider.value = minValue;

    // 更新实际属性值显示
    const actualValue = attrNumToActualNum(property, minValue);
    // 获取上一步的属性值（用于显示和计算变化值）
    let previousStepPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = state.enchantRecord.enchantmentSteps[stepIndex - 1];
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
    state.enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

// 减少值
export function decreaseValue() {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!state.selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const valueInput = document.getElementById('propertyValueInput');
    const valueSlider = document.getElementById('propertyValueSlider');
    const propertyId = state.selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
    // step 本身也可能取不到（索引过期）→ 一并做安全取值，别再抛未捕获异常
    const enchantment = step ? step.enchantments.find(e => e.property.id === propertyId) : undefined;
    // 选中的单元格可能已经「过期」了（切换附魔 / 导入 / 取消勾选属性之后，这一步里已经没有这个属性）
    // 以前这里直接 enchantment.property 会抛未捕获异常，现在安静地关掉弹窗
    if (!enchantment) {
        closeEditPropertyModal();
        return;
    }
    const property = enchantment.property;

    // 获取上一步的属性值
    let previousStepPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = state.enchantRecord.enchantmentSteps[stepIndex - 1];
        previousStepPropertyValue = previousStep.currentProperties[propertyId] || 0;
    }

    // 获取输入框中的当前值（输入框显示的是实际值，先反查成内部值，再按内部值运算）
    const inputActualValue = parseInt(valueInput.value);
    // 正确处理输入框值为0的情况
    let targetValue = Number.isFinite(inputActualValue)
        ? actualNumToAttrNum(property, inputActualValue)
        : previousStepPropertyValue;

    // 对输入框中的值进行减一操作（按内部值减，实现口径）
    targetValue -= state.currentQuantity;

    // 根据属性类型限制范围（使用calAttrMaxLimit和calAttrMinLimit函数）
    const minValue = calAttrMinLimit(property, state.enchantRecord.playerLevel);
    const maxValue = calAttrMaxLimit(property, state.enchantRecord.playerLevel);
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
    state.enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

// 增加值
export function increaseValue() {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!state.selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const valueInput = document.getElementById('propertyValueInput');
    const valueSlider = document.getElementById('propertyValueSlider');
    const propertyId = state.selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
    // step 本身也可能取不到（索引过期）→ 一并做安全取值，别再抛未捕获异常
    const enchantment = step ? step.enchantments.find(e => e.property.id === propertyId) : undefined;
    // 选中的单元格可能已经「过期」了（切换附魔 / 导入 / 取消勾选属性之后，这一步里已经没有这个属性）
    // 以前这里直接 enchantment.property 会抛未捕获异常，现在安静地关掉弹窗
    if (!enchantment) {
        closeEditPropertyModal();
        return;
    }
    const property = enchantment.property;

    // 获取上一步的属性值
    let previousStepPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = state.enchantRecord.enchantmentSteps[stepIndex - 1];
        previousStepPropertyValue = previousStep.currentProperties[propertyId] || 0;
    }

    // 获取输入框中的当前值（输入框显示的是实际值，先反查成内部值，再按内部值运算）
    const inputActualValue = parseInt(valueInput.value);
    // 正确处理输入框值为0的情况
    let targetValue = Number.isFinite(inputActualValue)
        ? actualNumToAttrNum(property, inputActualValue)
        : previousStepPropertyValue;

    // 对输入框中的值进行加一操作（按内部值加，实现口径）
    targetValue += state.currentQuantity;

    // 根据属性类型限制范围（使用calAttrMaxLimit和calAttrMinLimit函数）
    const minValue = calAttrMinLimit(property, state.enchantRecord.playerLevel);
    const maxValue = calAttrMaxLimit(property, state.enchantRecord.playerLevel);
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
    state.enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

// 设置最大值
export function setMaxValue() {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!state.selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const valueInput = document.getElementById('propertyValueInput');
    const valueSlider = document.getElementById('propertyValueSlider');
    const propertyId = state.selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
    // step 本身也可能取不到（索引过期）→ 一并做安全取值，别再抛未捕获异常
    const enchantment = step ? step.enchantments.find(e => e.property.id === propertyId) : undefined;
    // 选中的单元格可能已经「过期」了（切换附魔 / 导入 / 取消勾选属性之后，这一步里已经没有这个属性）
    // 以前这里直接 enchantment.property 会抛未捕获异常，现在安静地关掉弹窗
    if (!enchantment) {
        closeEditPropertyModal();
        return;
    }
    const property = enchantment.property;

    // 根据属性类型设置最大值（使用calAttrMaxLimit函数）
    const maxValue = calAttrMaxLimit(property, state.enchantRecord.playerLevel);

    // 输入框显示实际值，滑块内部用内部值
    valueInput.value = attrNumToActualNum(property, maxValue);
    valueSlider.value = maxValue;

    // 更新实际属性值显示
    const actualValue = attrNumToActualNum(property, maxValue);
    // 获取上一步的属性值（用于显示和计算变化值）
    let previousStepPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = state.enchantRecord.enchantmentSteps[stepIndex - 1];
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
    state.enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

// 删除属性值（还原为上一步结束后的属性值）
export function deleteValue() {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!state.selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const propertyId = state.selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
    // step 本身也可能取不到（索引过期）→ 一并做安全取值，别再抛未捕获异常
    const enchantment = step ? step.enchantments.find(e => e.property.id === propertyId) : undefined;
    // 选中的单元格可能已经「过期」了（切换附魔 / 导入 / 取消勾选属性之后，这一步里已经没有这个属性）
    // 以前这里直接 enchantment.property 会抛未捕获异常，现在安静地关掉弹窗
    if (!enchantment) {
        closeEditPropertyModal();
        return;
    }

    // 获取上一步的属性值
    let previousStepPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = state.enchantRecord.enchantmentSteps[stepIndex - 1];
        previousStepPropertyValue = previousStep.currentProperties[propertyId] || 0;
    }

    // 将属性值设置为0（表示没有变化）
    enchantment.value = 0;

    // 重新计算步骤
    state.enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();

    // 关闭弹窗
    closeEditPropertyModal();
}

// 输入框输入事件处理
export function onPropertyValueInput(event) {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!state.selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const valueInput = event.target;
    const valueSlider = document.getElementById('propertyValueSlider');
    const propertyId = state.selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
    // step 本身也可能取不到（索引过期）→ 一并做安全取值，别再抛未捕获异常
    const enchantment = step ? step.enchantments.find(e => e.property.id === propertyId) : undefined;
    // 选中的单元格可能已经「过期」了（切换附魔 / 导入 / 取消勾选属性之后，这一步里已经没有这个属性）
    // 以前这里直接 enchantment.property 会抛未捕获异常，现在安静地关掉弹窗
    if (!enchantment) {
        closeEditPropertyModal();
        return;
    }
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
    const minValue = calAttrMinLimit(property, state.enchantRecord.playerLevel);
    const maxValue = calAttrMaxLimit(property, state.enchantRecord.playerLevel);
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
        const previousStep = state.enchantRecord.enchantmentSteps[stepIndex - 1];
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
    state.enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

// 输入框变化事件处理
export function onPropertyValueChanged(event) {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!state.selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const valueInput = event.target;
    const valueSlider = document.getElementById('propertyValueSlider');
    const propertyId = state.selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
    // step 本身也可能取不到（索引过期）→ 一并做安全取值，别再抛未捕获异常
    const enchantment = step ? step.enchantments.find(e => e.property.id === propertyId) : undefined;
    // 选中的单元格可能已经「过期」了（切换附魔 / 导入 / 取消勾选属性之后，这一步里已经没有这个属性）
    // 以前这里直接 enchantment.property 会抛未捕获异常，现在安静地关掉弹窗
    if (!enchantment) {
        closeEditPropertyModal();
        return;
    }
    const property = enchantment.property;

    // 获取输入的值（输入框里显示的是实际值）
    const inputActualValue = parseInt(valueInput.value);

    // 获取上一步的属性值（用于显示和计算变化值）
    let previousStepPropertyValue = 0;
    if (stepIndex > 0) {
        const previousStep = state.enchantRecord.enchantmentSteps[stepIndex - 1];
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
    const minValue = calAttrMinLimit(property, state.enchantRecord.playerLevel);
    const maxValue = calAttrMaxLimit(property, state.enchantRecord.playerLevel);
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
    state.enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

// 滑块变化事件处理
export function onPropertyValueSliderChange(event) {
    // 表格重建后选中单元格可能已经不存在（步骤被折叠/删除、属性列被移除等）→ selectedCell 为 null，
    // 这里直接关掉编辑弹窗，避免对空引用取 dataset 报错
    if (!state.selectedCell) {
        closeEditPropertyModal();
        return;
    }

    const valueSlider = event.target;
    const valueInput = document.getElementById('propertyValueInput');
    const propertyId = state.selectedCell.dataset.propertyId;

    // 获取当前步骤和属性
    const stepIndex = parseInt(state.selectedCell.dataset.stepIndex);
    const step = state.enchantRecord.enchantmentSteps[stepIndex];
    // step 本身也可能取不到（索引过期）→ 一并做安全取值，别再抛未捕获异常
    const enchantment = step ? step.enchantments.find(e => e.property.id === propertyId) : undefined;
    // 选中的单元格可能已经「过期」了（切换附魔 / 导入 / 取消勾选属性之后，这一步里已经没有这个属性）
    // 以前这里直接 enchantment.property 会抛未捕获异常，现在安静地关掉弹窗
    if (!enchantment) {
        closeEditPropertyModal();
        return;
    }
    const property = enchantment.property;

    // 获取滑块的值（滑块内部用内部值，这里不需要换算）
    let targetValue = parseInt(valueSlider.value);

    // 滑块取不到数字时 parseInt 得到 NaN，而 Math.max(NaN, x) 的结果仍是 NaN，
    // 会把 NaN 写进步骤数据并落盘。这里直接不处理。
    if (!Number.isFinite(targetValue)) return;

    // 根据属性类型限制范围（使用calAttrMaxLimit和calAttrMinLimit函数）
    const minValue = calAttrMinLimit(property, state.enchantRecord.playerLevel);
    const maxValue = calAttrMaxLimit(property, state.enchantRecord.playerLevel);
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
        const previousStep = state.enchantRecord.enchantmentSteps[stepIndex - 1];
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
    state.enchantRecord.updateEnchantmentStep(step.id, step);

    // 更新显示
    updateDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}
