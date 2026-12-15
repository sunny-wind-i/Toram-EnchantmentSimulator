/* ==========================================================================
   实现说明：导入导出：三种格式解析 / 预览字段与实时预览 / 执行导入 / 导出（原本格式与布偶格式）
   由 EnchantmentSimulator.js 按功能拆出来的模块（纯搬移，逻辑未改）。
   跨模块的可变状态统一放在 app/state.js 的 state 对象里。
   ========================================================================== */

import { state } from '../app/state.js';
import EquipmentType from '../modules/EquipmentType.js';
import EnchantRecord from '../modules/EnchantRecord.js';
import EnchantProperties from '../modules/EnchantProperties.js';
import FormulaParser, { MAX_REPEATED_STEPS, MAX_PARSED_STEPS } from '../modules/FormulaParser.js';
import GameDefaults from '../modules/GameDefaults.js';
import { attrNumToActualNum } from '../modules/PotentialCalculator.js';
import EnchantType from '../modules/EnchantType.js';
import { areStepsEqual, groupRepeatedSteps, updateDisplay, updateTableHeader } from './table.js';
import { showMessage, copyTextToClipboard } from './dom.js';
import { saveEnchantmentListToStorage, saveLastSelectedIndexToStorage, updateEnchantmentSelector } from './enchantmentList.js';
import { updateSelectedPropertiesFromImport } from './propertySelection.js';
import { updateBasicInfoDisplay } from './basicInfo.js';

// ==================== 导入导出功能 ====================

// 导入数据 - 打开导入弹窗
export function importData() {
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
export function closeImportModal() {
    document.getElementById('importModal').classList.add('hidden');
}

// 导出数据 - 打开导出弹窗
export function exportData() {
    const modal = document.getElementById('exportModal');
    modal.classList.remove('hidden');
}

// 关闭导出弹窗
export function closeExportModal() {
    document.getElementById('exportModal').classList.add('hidden');
}

// ==================== 导入解析逻辑 ====================

/**
 * 尝试解析导入的文本，按顺序尝试三种解析方式
 * @param {string} text - 要解析的文本
 * @returns {Object|null} 解析结果对象，如果全部失败则返回null
 */
export function tryParseImportText(text) {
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
            // 解析过程中的提醒（截断之类），会跟解析结果一起返回、显示在导入预览里
            const importWarnings = [];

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
                        let stepsCount = Math.ceil(targetValue / stepSize);
                        // 步数上限：JSON 里 value 写得很大、或 step 写得很小（比如 0.001）时 stepsCount 会变成天文数字，
                        // 原来的 for 循环会生成海量步骤把标签页拖死（实测内存溢出）→ 截断并提示
                        if (!Number.isFinite(stepsCount) || stepsCount > MAX_REPEATED_STEPS) {
                            importWarnings.push(`布偶格式里有一项需要 ${stepsCount} 步，已只保留前 ${MAX_REPEATED_STEPS} 步`);
                            stepsCount = MAX_REPEATED_STEPS;
                        }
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
            const selectedIdSet = new Set();
            const droppedProps = [];
            allPropertyIds.forEach(propId => {
                const prop = state.propertyManager.getProperty(propId);
                if (!prop) return;
                // 跟公式文本那条路一样：模拟器最多 8 个属性，多出来的既看不到也存不进存档
                // （留在步骤里会导致导出码写索引 255 → 值被静默丢掉）
                if (selectedProps.length >= 8) {
                    droppedProps.push(prop.nameChsFull + (prop.isPercentage ? '(%)' : ''));
                    return;
                }
                selectedProps.push(prop);
                selectedIdSet.add(prop.id);
            });
            if (droppedProps.length > 0) {
                importWarnings.push(`这份数据有超过 8 个属性，模拟器最多支持 8 个，已忽略：${droppedProps.join('、')}`);
            }
            tempRecord.setSelectedProperties(selectedProps);

            // 添加步骤
            // 总步数也限流（上面每项最多 MAX_REPEATED_STEPS，但一项接一项累加还是可能很多）
            let addedSteps = 0;
            let stepsTruncated = false;
            stepDataList.forEach(stepEnchantments => {
                if (addedSteps >= MAX_PARSED_STEPS) {
                    stepsTruncated = true;
                    return;
                }
                const stepData = {
                    // 只保留已选中的属性（超出 8 个被忽略的、以及找不到属性的，都不要再塞进步骤）
                    enchantments: stepEnchantments
                        .map(e => ({ property: state.propertyManager.getProperty(e.propertyId), value: e.value }))
                        .filter(e => e.property && selectedIdSet.has(e.property.id))
                };
                tempRecord.addEnchantmentStep(stepData);
                addedSteps++;
            });
            if (stepsTruncated) {
                importWarnings.push(`这份数据里的步骤太多（超过 ${MAX_PARSED_STEPS} 步），只导入了前面的部分`);
            }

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
                rawData: parsed,
                warnings: importWarnings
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

                // 解析出来但"没定位到属性"的条目（比如属性觉醒没写 ｜NNpt、判不出原/非原）：
                // 以前它的 propertyId 是 null，映射成 undefined 再交给 addEnchantmentStep，会在 MaterialCalculator 里抛
                // TypeError，整条导入以"无法识别格式"告终。这里先挑出来，跳过并提示用户。
                const unresolvedElementAwakening = parseResult.unresolvedElementAwakening;
                const warningList = [];

                const selectedProps = [];
                const selectedIdSet = new Set();
                const droppedProps = [];
                allPropertyIds.forEach(propId => {
                    const prop = state.propertyManager.getProperty(propId);
                    if (!prop) return;
                    // 模拟器最多只支持 8 个属性（setSelectedProperties 会截断），
                    // 超出的属性既看不到、也存不进存档；以前它们会留在步骤里 → 导出码写索引 255 → 值被静默丢掉
                    if (selectedProps.length >= 8) {
                        droppedProps.push(prop.nameChsFull + (prop.isPercentage ? '(%)' : ''));
                        return;
                    }
                    selectedProps.push(prop);
                    selectedIdSet.add(prop.id);
                });
                if (droppedProps.length > 0) {
                    warningList.push(`这份数据有超过 8 个属性，模拟器最多支持 8 个，已忽略：${droppedProps.join('、')}`);
                }
                if (unresolvedElementAwakening) {
                    warningList.push('有一项属性觉醒没写「｜NNpt」，无法判断是原属性还是非原属性；请导入后手动补上');
                }
                tempRecord.setSelectedProperties(selectedProps);

                // 添加步骤（只保留已选中的属性；没定位到属性的条目跳过）
                config.stepData.forEach(stepData => {
                    const enchantments = [];
                    stepData.enchantments.forEach(e => {
                        const property = state.propertyManager.getProperty(e.propertyId);
                        if (!property) return;                          // propertyId 为 null / 不存在
                        if (!selectedIdSet.has(property.id)) return;    // 超出 8 个被忽略的属性
                        enchantments.push({ property, value: e.value });
                    });
                    const step = { enchantments };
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
                    rawData: text,
                    // 解析器截断步骤时的提醒 + 上面"属性超过 8 个 / 属性觉醒未判定"的提醒，都交给导入预览显示
                    warnings: [...(parseResult.warnings || []), ...warningList]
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
export function fillImportPreview(parseResult) {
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

        // 解析/截断提醒：写进预览文本末尾，让用户知道有内容被截掉了（不然会以为导入的是完整数据）
        const warnings = (parseResult && Array.isArray(parseResult.warnings)) ? parseResult.warnings : [];
        if (warnings.length > 0) {
            resultText += '\n\n⚠️ ' + warnings.join('\n⚠️ ');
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
export function readIntegerInput(elementId, defaultValue) {
    const element = document.getElementById(elementId);
    const parsed = element ? parseInt(element.value, 10) : NaN;
    return Number.isFinite(parsed) ? parsed : defaultValue;
}

// 导入预览里「理解技能等级」的快捷填充：一键把 6 个素材技能等级改成 0 或 10
// 按钮由 JS 动态插进那个小节的标题行（wiki 上的 HTML 是旧版、没有这段标记，用 JS 插才能一起生效）
export function setupImportUnderstandingQuickFill() {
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
    while (state.enchantmentList.some(item => item.name === name)) {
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
        // 玩家等级要与主界面同口径钳制（≥ MIN_PLAYER_LEVEL）：属性上下限公式以 200 级为起点，
        // 低于它算出来的上限会小于下限（例如填 0 时会得到 上限 −4 / 下限 +4）
        const playerLevel = Math.max(GameDefaults.MIN_PLAYER_LEVEL, readIntegerInput('importPreviewPlayerLevel', GameDefaults.PLAYER_LEVEL));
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
export function executeImport() {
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
    // 与预览计算、主界面同口径钳制玩家等级（≥ MIN_PLAYER_LEVEL），避免低于 200 级让上下限倒置
    const playerLevel = Math.max(GameDefaults.MIN_PLAYER_LEVEL, readIntegerInput('importPreviewPlayerLevel', GameDefaults.PLAYER_LEVEL));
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
        const existingIndex = state.enchantmentList.findIndex(item => item.name === finalName);

        if (existingIndex >= 0) {
            const shouldOverwrite = confirm(`已存在名为"${finalName}"的附魔，是否要覆盖它？`);
            if (!shouldOverwrite) {
                showMessage('请修改附魔名称以避免冲突');
                return;
            }
        }

        // 导入数据到当前记录
        state.enchantRecord = newRecord;

        // 更新选中属性
        state.selectedProperties = [...state.enchantRecord.getSelectedProperties()];

        // 重置展开的重复步骤组状态
        state.expandedGroups = {};

        // 先更新列表，再更新UI
        if (existingIndex >= 0) {
            state.enchantmentList[existingIndex] = {
                name: finalName,
                data: state.enchantRecord.exportCustomData()
            };
            state.currentEnchantmentIndex = existingIndex;
        } else {
            state.enchantmentList.push({
                name: finalName,
                data: state.enchantRecord.exportCustomData()
            });
            state.currentEnchantmentIndex = state.enchantmentList.length - 1;
        }

        saveEnchantmentListToStorage();
        saveLastSelectedIndexToStorage();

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
export function exportOriginalAndCopy() {
    let exportedData;
    try {
        exportedData = state.enchantRecord.exportCustomData();
    } catch (error) {
        alert('导出失败: ' + error.message);
        return;
    }

    // 编码里有 1 字节上限的字段：超出范围的值会被写小 → 导出时也要说清楚，别让分享出去的码悄悄缩水
    const exportWarnings = state.enchantRecord.lastExportWarnings || [];
    const warningNote = exportWarnings.length > 0
        ? `（注意：${exportWarnings.join('、')} 超出可保存范围，已按上限写入）`
        : '';

    // 复制交给统一的 copyTextToClipboard（内部会先试 Clipboard API，再退回 execCommand，并告诉我们到底成没成）
    copyTextToClipboard(exportedData).then(copied => {
        if (copied) {
            showMessage('导出代码已复制到剪贴板' + warningNote);
            closeExportModal();
        } else {
            // 复制没成功时不要关弹窗，也别谎报成功
            showMessage('复制失败，请手动复制：可在下方文本框里选中代码');
            showExportCodeManually(exportedData);
        }
    });
}

/**
 * 自动复制失败时的兜底：把导出代码放进弹窗里一个可选中的文本框，让用户手动复制
 * @param {string} exportedData - 导出的代码
 */
function showExportCodeManually(exportedData) {
    const modal = document.getElementById('exportModal');
    const content = modal ? modal.querySelector('.modal-content') : null;
    if (!content) return;

    let textarea = document.getElementById('exportCodeFallback');
    if (!textarea) {
        textarea = document.createElement('textarea');
        textarea.id = 'exportCodeFallback';
        textarea.readOnly = true;
        textarea.rows = 4;
        textarea.style.width = '100%';
        textarea.style.marginTop = '12px';
        content.appendChild(textarea);
    }
    textarea.value = exportedData;
    textarea.focus();
    textarea.select();
}

/**
 * 检查附魔步骤中是否包含属性觉醒
 * @returns {Object|null} 返回 { hasOriginal: boolean, hasOther: boolean } 或 null（如果没有属性觉醒）
 */
function checkElementAwakeningInSteps() {
    let hasOriginal = false;
    let hasOther = false;

    state.enchantRecord.enchantmentSteps.forEach(step => {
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
                base: state._cyteriaExportElementBase
            });
        }
    });

    return stats;
}

/**
 * 执行布偶格式导出（在用户选择元素后调用）
 * @param {string} elementBase - 用户选择的元素base
 */
export function doExportCyteriaFormat(elementBase) {
    try {
        // 存储用户选择的元素base，供 convertStepToCyteriaStats 使用
        state._cyteriaExportElementBase = elementBase;

        // 检查属性觉醒情况
        const elementAwakening = checkElementAwakeningInSteps();

        // 如果同时有原属性和非原属性，提示无法导出（双重保险）
        if (elementAwakening && elementAwakening.hasOriginal && elementAwakening.hasOther) {
            alert('附魔步骤中同时包含"原属性"和"非原属性"词条，无法导出为布偶的魔法书格式。\n请移除其中一个词条后再试。');
            return;
        }

        // 构建布偶的魔法书格式JSON
        const cyteriaData = {
            name: state.enchantRecord.getName(),
            equipment: {
                basePotential: state.enchantRecord.baseEquipmentPotential,
                originalPotential: state.enchantRecord.equipmentPotential,
                fieldType: state.enchantRecord.equipmentType === EquipmentType.EQUIPMENT_TYPE_ARMOR ? 1 : 0,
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
        const groupedSteps = groupRepeatedSteps(state.enchantRecord.enchantmentSteps);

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
        a.download = `${state.enchantRecord.getName()}_布偶格式.txt`;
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
export function exportCyteriaFormat() {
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
