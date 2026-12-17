/* ==========================================================================
   导入解析（**纯数据层**）：三种格式 → EnchantRecord
   --------------------------------------------------------------------------
   从 ui/importExport.js 的 `tryParseImportText` 抽出来的（2026-12-16，用户要求解耦）：
   逻辑一字未改，只是把"界面侧的东西"留在 ui 里：
     · 不再读全局 `state.propertyManager` → 由调用方传 `propertyManager`
     · 不再写 `window._importParsedUnderstandingSkills` → 把原始 understandingSkills 交回调用方写
   ⇒ 附魔计算器要做「导入公式」时只要 import 这个模块 + `modules/` 里的数据结构，
     不必把 `ui/` 那一整套渲染/界面模块拖进包里。

   三种格式（顺序与模拟器一致）：
     ① 模拟器导出代码（原本格式，importCustomData 解出来的）
     ② 布偶的魔法书（cyteria）JSON
     ③ 附魔公式文本
   ========================================================================== */
import EquipmentType from './EquipmentType.js';
import EnchantRecord from './EnchantRecord.js';
import EnchantProperties from './EnchantProperties.js';
import FormulaParser, { MAX_REPEATED_STEPS, MAX_PARSED_STEPS } from './FormulaParser.js';
import GameDefaults from './GameDefaults.js';

/**
 * 导入数据的默认值（界面预览与三种解析共用）
 * @returns {Object} 默认配置对象
 */
export function getImportDefaultConfig() {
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
 * 尝试解析导入的文本，按顺序尝试三种解析方式
 * @param {string} text 要解析的文本
 * @param {Object} deps
 * @param {Object} deps.propertyManager 取属性要用的 PropertyManager（界面侧传 state.propertyManager）
 * @returns {Object|null} 解析结果；全部失败返回 null
 *   `{ method, record, hasFullInfo, missingFields, warnings, rawData, rawUnderstandingSkills }`
 *   ⚠ method === 'formula' 时 rawUnderstandingSkills 是解析到的（含 null 的）理解素材，
 *     界面要把它写到 `window._importParsedUnderstandingSkills`（预览逐字段判断「缺没缺」用）。
 */
export function parseImportText(text, { propertyManager } = {}) {
    // ==================== 方法1: 原本方法（自定义编码格式） ====================
    try {
        const tempRecord = new EnchantRecord({});
        tempRecord.importCustomData(text);
        // 解析成功，返回结果
        console.log('方法1 解析成功');
        return {
            method: 'original',
            record: tempRecord,
            hasFullInfo: true, // 原本方法包含所有信息
            missingFields: [],
            warnings: [],
        };
    } catch (e) {
        // 解析失败，继续尝试下一种方法
        console.log('方法1 解析失败:', e.message);
    }

    // ==================== 方法2: 布偶的魔法书 JSON 格式 ====================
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
                const prop = propertyManager.getProperty(propId);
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
                        .map(e => ({ property: propertyManager.getProperty(e.propertyId), value: e.value }))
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

    // ==================== 方法3: 附魔公式文本 ====================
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
                    const prop = propertyManager.getProperty(propId);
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
                        const property = propertyManager.getProperty(e.propertyId);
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
                // ⚠ 界面侧原本直接写 window._importParsedUnderstandingSkills，这里改成交回给调用方写
                const rawUnderstandingSkills = parseResult.understandingSkills;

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
                    rawUnderstandingSkills,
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
