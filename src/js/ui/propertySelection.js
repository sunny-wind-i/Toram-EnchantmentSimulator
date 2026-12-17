/* ==========================================================================
   实现说明：属性选择弹窗：属性列表 / 搜索与别名 / 已选标签与拖拽排序 / 列与步骤的即时应用
   由 EnchantmentSimulator.js 按功能拆出来的模块（纯搬移，逻辑未改）。
   跨模块的可变状态统一放在 app/state.js 的 state 对象里。
   ========================================================================== */

import { state } from '../app/state.js';
import EquipmentType from '../modules/EquipmentType.js';
import { calDoublePotlAttain } from '../modules/PotentialCalculator.js';
import { pinyinInfo, isSubsequence } from '../modules/PinyinTable.js';
import { updateDisplay, updateTableHeader } from './table.js';
import { showMessage } from './dom.js';
import { saveCurrentEnchantment } from './enchantmentList.js';

// 根据导入的数据更新选中属性
export function updateSelectedPropertiesFromImport() {
    // 直接从EnchantRecord中获取选中的属性（保持顺序）
    state.selectedProperties = [...state.enchantRecord.getSelectedProperties()];

    // 更新已选择属性显示
    updateSelectedPropertiesDisplay();

    // 更新表格头部
    updateTableHeader();
}

// 初始化属性别名映射
function initPropertyAliasMap() {
    const allProperties = state.propertyManager.getAllProperties();
    state.propertyAliasMap = {};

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
            const prop = state.propertyManager.getProperty(propId);
            if (prop) {
                addAliasEntry(alias, prop);
            }
        });
    }
}

function addAliasEntry(alias, prop) {
    const key = alias.toLowerCase().trim();
    if (!state.propertyAliasMap[key]) {
        state.propertyAliasMap[key] = [];
    }
    if (!state.propertyAliasMap[key].some(p => p.id === prop.id)) {
        state.propertyAliasMap[key].push(prop);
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
    const equipType = state.enchantRecord ? state.enchantRecord.equipmentType : EquipmentType.EQUIPMENT_TYPE_WEAPON;
    const ids = equipType === EquipmentType.EQUIPMENT_TYPE_WEAPON
        ? RECOMMEND_RETREAT_WEAPON
        : RECOMMEND_RETREAT_ARMOR;
    return ids.map(id => state.propertyManager.getProperty(id)).filter(p => p);
}

/**
 * 拼音索引（懒建一次）：属性 id → { fulls: [全拼, 多音字备选…], initials: 首字母 }
 * 中文全名 + 简称都算（`力量` → liliang / ll；`HP自回` → hpzihui / hpzh）
 */
let _pinyinIndex = null;
function getPinyinIndex() {
    if (_pinyinIndex) return _pinyinIndex;
    const map = new Map();
    for (const prop of state.propertyManager.getAllProperties()) {
        const sources = [prop.nameChsFull, prop.nameChsAbbr].filter(Boolean);
        const fulls = [];
        const initials = [];
        for (const src of sources) {
            const info = pinyinInfo(src);
            fulls.push(...info.fulls);
            initials.push(info.initials);
        }
        map.set(prop.id, { fulls, initials });
    }
    _pinyinIndex = map;
    return map;
}

// 搜索属性（匹配名称、简称、别名、**拼音**）
function searchProperties(query) {
    if (!query || query.trim() === '') {
        return state.propertyManager.getAllProperties();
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
    const allProps = state.propertyManager.getAllProperties();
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
    for (const [alias, props] of Object.entries(state.propertyAliasMap)) {
        matchQueries.forEach(q => {
            // alias.includes(q)：查询是别名的子串（输入 "cd" 命中别名 "cd"）
            // q.includes(alias)：查询里包含完整别名（输入 "暴击伤害" 命中别名 "暴击"）
            //   反向匹配要求别名至少 2 个字符，否则单字符别名（如 "c"）会命中任意含该字母的查询
            if (alias.includes(q) || (alias.length >= 2 && q.includes(alias))) {
                props.forEach(prop => matchedIds.add(prop.id));
            }
        });
    }

    // 3. **拼音**匹配（2026-12-17 新增；规则与附魔计算器的属性搜索一致）
    //    只有「查询是纯英文字母」时才走这条（中文串没必要），避免误伤原来的搜索行为：
    //      · liliang / ll      → 力量（全拼 / 首字母 以它开头）
    //      · liang / wlgj      → 包含（包含全拼或首字母片段）
    //      · lgj（间断 2+ 字母）→ 首字母的子序列（wlgj → 物攻%）
    //      · lil / lliang（间断 3+）→ 全拼的子序列
    if (matchQueries.some(q => /^[a-z]+$/.test(q))) {
        const index = getPinyinIndex();
        const latinQueries = matchQueries.filter(q => /^[a-z]+$/.test(q));
        for (const prop of allProps) {
            const info = index.get(prop.id);
            if (!info) continue;
            for (const q of latinQueries) {
                let hit = false;
                for (let k = 0; k < info.fulls.length && !hit; k++) {
                    const full = info.fulls[k];
                    const ini = info.initials[Math.min(k, info.initials.length - 1)] || '';
                    if (full.startsWith(q) || ini.startsWith(q)) hit = true;
                    else if (full.includes(q) || ini.includes(q)) hit = true;
                    else if (q.length >= 2 && isSubsequence(q, ini)) hit = true;
                    else if (q.length >= 3 && isSubsequence(q, full)) hit = true;
                }
                if (hit) { matchedIds.add(prop.id); break; }
            }
        }
    }

    return allProps.filter(prop => matchedIds.has(prop.id));
}

// 加载紧凑属性列表
export function loadPropertyCompactList() {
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
        properties = state.propertyManager.getAllProperties();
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
        const equipType = state.enchantRecord ? state.enchantRecord.equipmentType : EquipmentType.EQUIPMENT_TYPE_WEAPON;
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

            const isSelected = state.selectedProperties.some(p => p.id === prop.id);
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
                    const doublePot = calDoublePotlAttain(prop, state.enchantRecord.playerLevel);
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
    const property = state.propertyManager.getProperty(propertyId);

    if (checkbox.checked) {
        // 检查属性是否已经选择
        const isAlreadySelected = state.selectedProperties.some(p => p.id === propertyId);

        // 添加到已选择属性
        if (!isAlreadySelected && state.selectedProperties.length < 8) {
            state.selectedProperties.push(property);
            // 同时更新EnchantRecord中的selectedProperties
            state.enchantRecord.addSelectedProperty(property);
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
        const index = state.selectedProperties.findIndex(p => p.id === propertyId);
        if (index !== -1) {
            state.selectedProperties.splice(index, 1);
            // 同时更新EnchantRecord中的selectedProperties
            state.enchantRecord.removeSelectedProperty(property);
        }
    }

    // 即时生效：立刻重建表格列与步骤
    applySelectedProperties();

    // 更新已选择属性显示
    updateSelectedPropertiesDisplay();
}

// 显示属性选择弹窗
export function showPropertySelection() {
    // 初始化别名映射（如果尚未初始化）
    if (Object.keys(state.propertyAliasMap).length === 0) {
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
export function closePropertySelection() {
    document.getElementById('propertySelectionModal').classList.add('hidden');
}

// 恢复之前的选择状态
export function restorePreviousSelections() {
    // 为已选择的属性勾选复选框（紧凑列表里复选框的 id 是 cprop_<属性id>）
    state.selectedProperties.forEach(property => {
        const checkbox = document.querySelector(`#cprop_${property.id}`);
        if (checkbox) {
            checkbox.checked = true;
        }
    });

    // 更新已选择属性显示
    updateSelectedPropertiesDisplay();
}

// 把「已选属性」应用到表格列与步骤上
// 勾选/取消勾选、拖拽排序都是即时生效的（不需要再点确认），每次改动都走这里
function applySelectedProperties() {
    if (!state.enchantRecord) return;

    // 记下这次应用的属性顺序（拖拽排序靠它判断是否需要重建）
    state.appliedPropertyOrder = state.selectedProperties.map(p => p.id).join(',');

    // 保存当前步骤数据（步骤 id 与忽略状态都要保留 —— 重复步骤的展开状态是按步骤 id 记的）
    const previousSteps = JSON.parse(JSON.stringify(state.enchantRecord.enchantmentSteps.map(step => ({
        id: step.id,
        isIgnored: step.isIgnored, // 保存忽略状态
        enchantments: step.enchantments.map(enchant => ({
            propertyId: enchant.property.id,
            value: enchant.value
        }))
    }))));

    // 更新EnchantRecord中的selectedProperties
    state.enchantRecord.setSelectedProperties(state.selectedProperties);

    // 更新表格头部
    updateTableHeader();

    // 重新创建步骤，保持原有数据
    if (previousSteps.length > 0) {
        // 清空现有步骤
        while (state.enchantRecord.enchantmentSteps.length > 0) {
            const lastStep = state.enchantRecord.enchantmentSteps[state.enchantRecord.enchantmentSteps.length - 1];
            state.enchantRecord.removeEnchantmentStep(lastStep.id);
        }

        // 重新添加步骤
        previousSteps.forEach(stepData => {
            const newStep = {
                id: stepData.id,
                isIgnored: stepData.isIgnored, // 恢复忽略状态
                enchantments: state.selectedProperties.map(property => {
                    // 查找原有数据
                    const existingEnchant = stepData.enchantments.find(e => e.propertyId === property.id);
                    return {
                        property: property,
                        value: existingEnchant ? existingEnchant.value : 0
                    };
                })
            };
            state.enchantRecord.addEnchantmentStep(newStep);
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
    if (!state.enchantRecord) return 0;
    return state.enchantRecord.enchantmentSteps.filter(step =>
        step.enchantments.some(enchant => enchant.property.id === propertyId && enchant.value !== 0)
    ).length;
}

// 拖拽排序后调用：顺序真的变了才重新应用（拖拽过程中会反复重排，不能每下都重建表格）
function applyPropertyOrderIfChanged() {
    const order = state.selectedProperties.map(p => p.id).join(',');
    if (order === state.appliedPropertyOrder) return;
    applySelectedProperties();
}

// 更新已选择属性显示（带拖拽排序 - 实时重排，无延迟）
export function updateSelectedPropertiesDisplay() {
    const selectedCountElement = document.getElementById('selectedCount');
    const selectedPropertiesDisplay = document.getElementById('selectedPropertiesDisplay');
    // 页面里没有已选属性区（DOM 还没就位）→ 跳过，别抛错把后面的初始化带崩
    if (!selectedCountElement || !selectedPropertiesDisplay) return;

    selectedCountElement.textContent = state.selectedProperties.length;

    // 使用文档片段批量操作，减少重排
    const fragment = document.createDocumentFragment();
    state.selectedProperties.forEach((property, index) => {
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
            state.dragSourcePropertyId = this.dataset.propertyId;
            state.dragSourceElement = this;
            state.isDragging = true;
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
            state.dragSourcePropertyId = null;
            state.dragSourceElement = null;
            state.dragOverTarget = null;
            state.isDragging = false;
        });

        tag.addEventListener('dragover', function (e) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';

            if (!state.dragSourcePropertyId) return;

            const currentPropertyId = this.dataset.propertyId;
            if (currentPropertyId === state.dragSourcePropertyId) return;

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
            if (state.dragOverTarget && state.dragOverTarget !== this) {
                state.dragOverTarget.classList.remove('drag-over', 'drag-over-top', 'drag-over-bottom');
            }
            state.dragOverTarget = this;

            // 立即执行重排，无延迟
            const currentDragSourceIndex = state.selectedProperties.findIndex(p => p.id === state.dragSourcePropertyId);
            const targetIdx = state.selectedProperties.findIndex(p => p.id === currentPropertyId);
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
                const item = state.selectedProperties.splice(currentDragSourceIndex, 1)[0];
                state.selectedProperties.splice(adjustedTargetIndex, 0, item);

                // 列顺序也是即时生效的（applySelectedProperties 不动标签 DOM，所以拖拽不会被它打断）
                applyPropertyOrderIfChanged();

                // 更新显示（保持拖拽状态）
                updateSelectedPropertiesDisplay();

                // 恢复拖拽源的拖拽状态
                const newDragEl = document.querySelector(`.selected-property-tag[data-property-id="${state.dragSourcePropertyId}"]`);
                if (newDragEl) {
                    newDragEl.classList.add('dragging');
                }
                // 重排后悬停目标已变，重置缓存
                state.dragOverTarget = null;
            }
        });

        tag.addEventListener('dragleave', function (e) {
            // 只有当真正离开这个元素时才清除样式
            if (e.currentTarget === this) {
                this.classList.remove('drag-over', 'drag-over-top', 'drag-over-bottom');
                if (state.dragOverTarget === this) {
                    state.dragOverTarget = null;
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
            state.dragSourcePropertyId = null;
            state.dragSourceElement = null;
            state.dragOverTarget = null;
            state.isDragging = false;
        });

        // 移动端触摸拖拽事件
        tag.addEventListener('touchstart', function (e) {
            // 如果点击的是移除按钮，不启动拖拽
            if (e.target.closest('.remove-property')) return;

            const touch = e.touches[0];
            state.touchDragStartY = touch.clientY;
            state.touchDragStartX = touch.clientX;
            state.touchDragSourceId = this.dataset.propertyId;
            state.touchDragInitialIndex = parseInt(this.dataset.index);
            state.isTouchDragging = false;

            // 延迟启动拖拽，避免与滚动冲突
            this._touchDragTimer = setTimeout(() => {
                if (!state.isTouchDragging) {
                    state.isTouchDragging = true;
                    this.classList.add('dragging');

                    // 创建拖拽克隆元素
                    state.touchDragClone = this.cloneNode(true);
                    state.touchDragClone.classList.add('touch-drag-clone');
                    state.touchDragClone.style.position = 'fixed';
                    state.touchDragClone.style.width = this.offsetWidth + 'px';
                    state.touchDragClone.style.pointerEvents = 'none';
                    state.touchDragClone.style.zIndex = '9999';
                    state.touchDragClone.style.opacity = '0.8';
                    state.touchDragClone.style.transform = 'scale(1.05)';
                    state.touchDragClone.style.left = (touch.clientX - this.offsetWidth / 2) + 'px';
                    state.touchDragClone.style.top = (touch.clientY - this.offsetHeight / 2) + 'px';
                    document.body.appendChild(state.touchDragClone);
                }
            }, 200);
        }, { passive: true });

        tag.addEventListener('touchmove', function (e) {
            if (!state.isTouchDragging) {
                // 如果移动距离超过阈值，取消长按启动拖拽
                const touch = e.touches[0];
                const deltaX = Math.abs(touch.clientX - state.touchDragStartX);
                const deltaY = Math.abs(touch.clientY - state.touchDragStartY);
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
            if (state.touchDragClone) {
                state.touchDragClone.style.left = (touch.clientX - state.touchDragClone.offsetWidth / 2) + 'px';
                state.touchDragClone.style.top = (touch.clientY - state.touchDragClone.offsetHeight / 2) + 'px';
            }

            // 查找当前触摸位置下的目标元素
            const elements = document.elementsFromPoint(touch.clientX, touch.clientY);
            let targetTag = null;
            for (const el of elements) {
                if (el.classList.contains('selected-property-tag') && el.dataset.propertyId !== state.touchDragSourceId) {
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
                const currentIdx = state.selectedProperties.findIndex(p => p.id === state.touchDragSourceId);
                const targetIdx = state.selectedProperties.findIndex(p => p.id === targetTag.dataset.propertyId);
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
                        const item = state.selectedProperties.splice(currentIdx, 1)[0];
                        state.selectedProperties.splice(adjustedTargetIndex, 0, item);
                        // 列顺序即时生效
                        applyPropertyOrderIfChanged();
                        updateSelectedPropertiesDisplay();

                        // 恢复拖拽源的拖拽样式
                        const newDragEl = document.querySelector(`.selected-property-tag[data-property-id="${state.touchDragSourceId}"]`);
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

            if (state.isTouchDragging) {
                // 清除所有样式
                document.querySelectorAll('.selected-property-tag').forEach(t => {
                    t.classList.remove('dragging', 'drag-over-top', 'drag-over-bottom');
                });

                // 移除克隆元素
                if (state.touchDragClone && state.touchDragClone.parentNode) {
                    state.touchDragClone.parentNode.removeChild(state.touchDragClone);
                }
                state.touchDragClone = null;
                state.isTouchDragging = false;
                state.touchDragSourceId = null;
                state.touchDragInitialIndex = -1;
            }
        });

        fragment.appendChild(tag);
    });

    // 清空并一次性添加所有标签
    selectedPropertiesDisplay.innerHTML = '';
    selectedPropertiesDisplay.appendChild(fragment);

    // 如果正在拖拽中，恢复拖拽源的样式
    if (state.isDragging && state.dragSourcePropertyId) {
        const newDragEl = document.querySelector(`.selected-property-tag[data-property-id="${state.dragSourcePropertyId}"]`);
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
            const property = state.propertyManager.getProperty(propertyId);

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
            const index = state.selectedProperties.findIndex(p => p.id === propertyId);
            if (index !== -1) {
                state.selectedProperties.splice(index, 1);
                if (property) {
                    state.enchantRecord.removeSelectedProperty(property);
                }
                // 即时生效：立刻重建表格列与步骤
                applySelectedProperties();
                updateSelectedPropertiesDisplay();
            }
        });
        selectedPropertiesDisplay._removeDelegate = true;
    }
}
