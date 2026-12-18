/* ==========================================================================
   实现说明：基础信息区与「更多配置」弹窗：装备类型 / 等级 / 潜力 / 熟练度 / 理解素材
   由 EnchantmentSimulator.js 按功能拆出来的模块（纯搬移，逻辑未改）。
   跨模块的可变状态统一放在 app/state.js 的 state 对象里。
   ========================================================================== */

import { state } from '../app/state.js';
import EquipmentType from '../modules/EquipmentType.js';
import GameDefaults from '../modules/GameDefaults.js';
import { showMessage } from './dom.js';
import { updateDisplay } from './table.js';
import { saveCurrentEnchantment, switchToEnchantment, updateEnchantmentSelector } from './enchantmentList.js';
import { updateResultDisplay } from './result.js';
import { readIntegerInput } from './importExport.js';

// 事件处理函数
export function onEquipmentTypeChange(event) {
    const type = event.target.value;
    state.enchantRecord.setEquipmentType(
        type === 'armor' ? EquipmentType.EQUIPMENT_TYPE_ARMOR : EquipmentType.EQUIPMENT_TYPE_WEAPON
    );
    state.enchantRecord._recalculateAllSteps();
    updateDisplay();
    saveCurrentEnchantment(); // 保存到本地存储
}

// 把某个输入框（含移动端镜像输入框 <id>Mobile）改回指定值。
// 用在"输入不合法"的时候：以前校验不通过就 return，屏幕上却留着那个没生效的数字，
// 看起来像"改成功了但没反应"。镜像输入框（equipmentPotentialMobile 等）也要一起改，否则两台设备显示不一致。
function revertInput(baseId, value) {
    const input = document.getElementById(baseId);
    if (input) input.value = value;
    const mirror = document.getElementById(baseId + 'Mobile');
    if (mirror) mirror.value = value;
}

export function onPlayerLevelChange(event) {
    const level = parseInt(event.target.value);
    if (!isNaN(level) && level >= GameDefaults.MIN_PLAYER_LEVEL && level <= GameDefaults.MAX_PLAYER_LEVEL) {
        state.enchantRecord.playerLevel = level;
        state.enchantRecord._recalculateAllSteps();
        updateDisplay();
        updatePlayerLevelWarn();   // ≥320 的黄字警告（用户 2026-12-18）
        saveCurrentEnchantment(); // 保存到本地存储
    } else if (!isNaN(level) && level > GameDefaults.MAX_PLAYER_LEVEL) {
        // ⚠ 上界也要挡：等级越高属性上下限越大，超过求解器素材前缀和的层数上限会算不动（用户 2026-12-18 放开到 500）
        const current = state.enchantRecord.playerLevel;
        revertInput('playerLevel', current);
        showMessage(`玩家等级不能大于 ${GameDefaults.MAX_PLAYER_LEVEL}，已还原为 ${current}`);
    } else {
        // 输入不合法：把输入框改回当前生效的等级
        const current = state.enchantRecord.playerLevel;
        revertInput('playerLevel', current);
        showMessage(`玩家等级不能小于 ${GameDefaults.MIN_PLAYER_LEVEL}，已还原为 ${current}`);
    }
}

/** 玩家等级 ≥ 这个值时界面给黄字警告（用户 2026-12-18：310 放开到 500，超过 310 的数据属"公式外推"） */
const LEVEL_WARN_FROM = GameDefaults.LEVEL_WARN_FROM;

/**
 * 玩家等级的黄字警告（用户 2026-12-18）
 * ⚠ 线上 HTML 是旧版、没有这个元素 ⇒ **由 JS 注入**（wiki 上只贴 JS/CSS 也能生效），样式在
 *   `EnchantmentSimulator.css` 的 `.level-warn`；注入一次后按当前等级切换 `hidden`。
 */
export function updatePlayerLevelWarn() {
    const input = document.getElementById('playerLevel');
    if (!input) return;
    let box = document.getElementById('playerLevelWarn');
    if (!box) {
        const host = input.parentElement;          // .basic-info-group
        if (!host) return;
        box = document.createElement('div');
        box.id = 'playerLevelWarn';
        box.className = 'level-warn hidden';
        box.setAttribute('role', 'status');
        // 插在输入框所在格子的后面（不塞进 label 里，免得点提示文字就聚焦输入框）
        if (host.parentElement) host.parentElement.insertBefore(box, host.nextSibling);
        else host.appendChild(box);
    }
    const level = state.enchantRecord.playerLevel;
    const on = Number.isFinite(level) && level >= LEVEL_WARN_FROM;
    box.classList.toggle('hidden', !on);
    box.textContent = on
        ? `⚠ 玩家等级 ${level} 已超过国服当前上限 ${GameDefaults.PLAYER_LEVEL}：属性上下限按等级公式外推，数值可能与国际服 / 未来版本的实际有出入，请自行核对。`
        : '';
}

export function onEquipmentPotentialChange(event) {
    const potential = parseInt(event.target.value);
    if (!isNaN(potential) && potential > 0) {
        state.enchantRecord.equipmentPotential = potential;

        // 同步更新所有设备上的装备潜力显示
        // document.getElementById('equipmentPotential').value = potential;

        // const mobileEquipmentPotential = document.getElementById('equipmentPotentialMobile');
        // if (mobileEquipmentPotential) {
        //     mobileEquipmentPotential.value = potential;
        // }

        state.enchantRecord._recalculateAllSteps();
        updateDisplay();
        saveCurrentEnchantment(); // 保存到本地存储
    } else {
        // 输入不合法：把输入框改回当前生效的潜力值
        const current = state.enchantRecord.equipmentPotential;
        revertInput('equipmentPotential', current);
        showMessage(`装备潜力必须大于 0，已还原为 ${current}`);
    }
}

export function onSmithingLevelChange(event) {
    const level = parseInt(event.target.value);
    if (!isNaN(level) && level >= 0) {
        state.enchantRecord.smithingLevel = level;
        state.enchantRecord._recalculateAllSteps();
        updateDisplay();
        saveCurrentEnchantment(); // 保存到本地存储
    } else {
        // 输入不合法：把输入框改回当前生效的熟练度
        const current = state.enchantRecord.smithingLevel;
        revertInput('smithingLevel', current);
        showMessage(`锻冶熟练度不能为负数，已还原为 ${current}`);
    }
}

// 附魔名称更改事件
export function onEnchantmentNameChange() {
    const newName = document.getElementById('enchantmentName').value.trim() || '未命名附魔';

    // 查重：列表里已经有别的附魔叫这个名字时不允许改名（否则选择器里会出现两个一模一样的选项，分不清谁是谁）。
    // 导入那条路是"问要不要覆盖"，改名不是覆盖、只是重名 → 这里直接拒绝并还原输入框更安全。
    const duplicated = state.enchantmentList.some((item, index) =>
        index !== state.currentEnchantmentIndex && item.name === newName);
    if (duplicated) {
        const currentName = state.enchantRecord.getName();
        revertInput('enchantmentName', currentName);
        showMessage(`已存在名为「${newName}」的附魔，请换一个名字`);
        return;
    }

    state.enchantRecord.setName(newName);
    // 输入框回写：留空时会自动变成"未命名附魔"，让屏幕上显示的就是真正生效的名字
    revertInput('enchantmentName', newName);

    // 更新列表中的名称
    if (state.currentEnchantmentIndex >= 0 && state.currentEnchantmentIndex < state.enchantmentList.length) {
        state.enchantmentList[state.currentEnchantmentIndex].name = newName;
        updateEnchantmentSelector();
    }

    // 更新结果展示
    updateResultDisplay();

    // 保存到本地存储
    saveCurrentEnchantment();
}

// 附魔选择器更改事件
export function onEnchantmentSelectorChange() {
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
export function updateBasicInfoDisplay() {
    document.getElementById('equipmentType').value = state.enchantRecord.equipmentType === EquipmentType.EQUIPMENT_TYPE_WEAPON ? 'weapon' : 'armor';
    document.getElementById('playerLevel').value = state.enchantRecord.playerLevel;
    document.getElementById('equipmentPotential').value = state.enchantRecord.equipmentPotential;
    document.getElementById('smithingLevel').value = state.enchantRecord.smithingLevel;
    document.getElementById('enchantmentName').value = state.enchantRecord.getName();

    // 更新移动端元素
    const mobileEnchantmentName = document.getElementById('enchantmentNameMobile');
    if (mobileEnchantmentName) {
        mobileEnchantmentName.value = state.enchantRecord.getName();
    }

    const mobileEquipmentPotential = document.getElementById('equipmentPotentialMobile');
    if (mobileEquipmentPotential) {
        mobileEquipmentPotential.value = state.enchantRecord.equipmentPotential;
    }

    const mobileSmithingLevel = document.getElementById('smithingLevelMobile');
    if (mobileSmithingLevel) {
        mobileSmithingLevel.value = state.enchantRecord.smithingLevel;
    }

    // 更新更多配置显示
    document.getElementById('baseEquipmentPotential').value = state.enchantRecord.baseEquipmentPotential;
    document.getElementById('anvilLevel').value = state.enchantRecord.anvilLevel;
    document.getElementById('masterEnhancement2Level').value = state.enchantRecord.masterEnhancement2Level;
    document.getElementById('understandingMetal').value = state.enchantRecord.understandingSkills.metal;
    document.getElementById('understandingCloth').value = state.enchantRecord.understandingSkills.cloth;
    document.getElementById('understandingBeast').value = state.enchantRecord.understandingSkills.beast;
    document.getElementById('understandingWood').value = state.enchantRecord.understandingSkills.wood;
    document.getElementById('understandingMedicine').value = state.enchantRecord.understandingSkills.medicine;
    document.getElementById('understandingMana').value = state.enchantRecord.understandingSkills.mana;

    // 玩家等级 ≥ 320 的黄字警告（用户 2026-12-18）：换存档 / 导入公式后也要跟着变
    updatePlayerLevelWarn();

    // 更新附魔选择器
    // updateEnchantmentSelector();
}

export function showMoreConfig() {
    // 填充当前配置值
    document.getElementById('baseEquipmentPotential').value = state.enchantRecord.baseEquipmentPotential;
    document.getElementById('anvilLevel').value = state.enchantRecord.anvilLevel;
    document.getElementById('masterEnhancement2Level').value = state.enchantRecord.masterEnhancement2Level;
    document.getElementById('understandingMetal').value = state.enchantRecord.understandingSkills.metal;
    document.getElementById('understandingCloth').value = state.enchantRecord.understandingSkills.cloth;
    document.getElementById('understandingBeast').value = state.enchantRecord.understandingSkills.beast;
    document.getElementById('understandingWood').value = state.enchantRecord.understandingSkills.wood;
    document.getElementById('understandingMedicine').value = state.enchantRecord.understandingSkills.medicine;
    document.getElementById('understandingMana').value = state.enchantRecord.understandingSkills.mana;

    document.getElementById('moreConfigModal').classList.remove('hidden');
}

export function closeMoreConfig() {
    document.getElementById('moreConfigModal').classList.add('hidden');
}

export function saveConfig() {
    // 保存配置
    const oldConfig = {
        baseEquipmentPotential: state.enchantRecord.baseEquipmentPotential,
        anvilLevel: state.enchantRecord.anvilLevel,
        masterEnhancement2Level: state.enchantRecord.masterEnhancement2Level,
        understandingSkills: { ...state.enchantRecord.understandingSkills }
    };

    // 下面统一用 readIntegerInput(输入框id, 当前值) 读取：输入框被清空或填了非数字时保留原值。
    // 不能直接 parseInt —— Math.max(0, Math.min(40, NaN)) 的结果还是 NaN，
    // 把 NaN 写进配置会让之后所有潜力、耗材计算全变 NaN
    state.enchantRecord.baseEquipmentPotential = readIntegerInput('baseEquipmentPotential', state.enchantRecord.baseEquipmentPotential);

    // 铁砧技能等级范围校验：0-40
    state.enchantRecord.anvilLevel = Math.max(0, Math.min(40, readIntegerInput('anvilLevel', state.enchantRecord.anvilLevel)));

    // 大师II等级范围校验：0-10
    state.enchantRecord.masterEnhancement2Level = Math.max(0, Math.min(10, readIntegerInput('masterEnhancement2Level', state.enchantRecord.masterEnhancement2Level)));

    // 理解技能等级范围校验：0-10（假设最大值也是10）
    state.enchantRecord.understandingSkills.metal = Math.max(0, Math.min(10, readIntegerInput('understandingMetal', state.enchantRecord.understandingSkills.metal)));
    state.enchantRecord.understandingSkills.cloth = Math.max(0, Math.min(10, readIntegerInput('understandingCloth', state.enchantRecord.understandingSkills.cloth)));
    state.enchantRecord.understandingSkills.beast = Math.max(0, Math.min(10, readIntegerInput('understandingBeast', state.enchantRecord.understandingSkills.beast)));
    state.enchantRecord.understandingSkills.wood = Math.max(0, Math.min(10, readIntegerInput('understandingWood', state.enchantRecord.understandingSkills.wood)));
    state.enchantRecord.understandingSkills.medicine = Math.max(0, Math.min(10, readIntegerInput('understandingMedicine', state.enchantRecord.understandingSkills.medicine)));
    state.enchantRecord.understandingSkills.mana = Math.max(0, Math.min(10, readIntegerInput('understandingMana', state.enchantRecord.understandingSkills.mana)));

    // 检查配置是否发生变化
    const configChanged =
        oldConfig.baseEquipmentPotential !== state.enchantRecord.baseEquipmentPotential ||
        oldConfig.anvilLevel !== state.enchantRecord.anvilLevel ||
        oldConfig.masterEnhancement2Level !== state.enchantRecord.masterEnhancement2Level ||
        oldConfig.understandingSkills.metal !== state.enchantRecord.understandingSkills.metal ||
        oldConfig.understandingSkills.cloth !== state.enchantRecord.understandingSkills.cloth ||
        oldConfig.understandingSkills.beast !== state.enchantRecord.understandingSkills.beast ||
        oldConfig.understandingSkills.wood !== state.enchantRecord.understandingSkills.wood ||
        oldConfig.understandingSkills.medicine !== state.enchantRecord.understandingSkills.medicine ||
        oldConfig.understandingSkills.mana !== state.enchantRecord.understandingSkills.mana;

    if (configChanged) {
        state.enchantRecord._recalculateAllSteps();
    }

    closeMoreConfig();
    updateDisplay();
    saveCurrentEnchantment(); // 保存到本地存储
}
