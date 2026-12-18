import { attrNumToActualNum, calAttrMaxLimit, calAttrMinLimit, calDoublePotlAttain } from "./modules/PotentialCalculator.js";
import PropertyManager from "./modules/PropertyManager.js";
import GameDefaults from "./modules/GameDefaults.js";

const PM = new PropertyManager();

// 空值：表格里直接留空（不写占位符，更清晰、也不会出现 null）
const EMPTY = '';

// 百分比属性的数值后面加 %（属性下限/属性上限/衰减阈值/衰减前步进/衰减后步进 这几列用）
function withPercentUnit(property, value) {
    if (value === null || value === undefined || value === '') {
        return EMPTY;
    }
    return property.isPercentage ? `${value}%` : String(value);
}

// 支持 URL 参数：?shot=1 截图模式（隐藏交互控件）、?level=310 指定玩家等级、?date=2026-12-15 指定日期
const urlParams = new URLSearchParams(window.location.search);
const isShotMode = urlParams.get('shot') === '1';
const dateParam = urlParams.get('date');

// 玩家等级（默认取 GameDefaults.PLAYER_LEVEL）
// URL 参数也要求 ≥ 200，和页面上等级输入框的校验保持一致：
// 否则 ?level=0 / 负数 / 200 以下会算出离谱的属性上下限
const levelParam = Number(urlParams.get('level'));
// ⚠ 上限也夹到 MAX_PLAYER_LEVEL（用户 2026-12-18：等级放开到 500；再高属性上下限外推得没意义）
let playerLevel = Number.isFinite(levelParam) && levelParam >= 200
    ? Math.min(GameDefaults.MAX_PLAYER_LEVEL, Math.floor(levelParam))
    : GameDefaults.PLAYER_LEVEL;

// 本地日期 yyyy-MM-dd
function formatToday() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// 表格列定义：表头文字 + 列宽 + 取值函数
// （取自原先的 12 列布局，其中"附魔类型"改成了分组标题行，所以少一列）
// 列宽按内容定（表格总宽约 1176px）：第一列要给宽，因为最长的属性名「敌方周围伤害减轻%」约需 123px；
// 其余列只需要放下表头（最宽的「双倍耗潜部位」约 90px），都适当收窄了。总和 = 100%。
const COLUMNS = [
    {
        title: '属性',
        width: '20%',
        get: (p) => p.nameChsFull + (p.isPercentage ? '%' : '')
    },
    {
        title: '属性下限',
        width: '7.5%',
        get: (p) => withPercentUnit(p, attrNumToActualNum(p, calAttrMinLimit(p, playerLevel)))
    },
    {
        title: '属性上限',
        width: '7.5%',
        get: (p) => withPercentUnit(p, attrNumToActualNum(p, calAttrMaxLimit(p, playerLevel)))
    },
    {
        title: '衰减阈值',
        width: '7.5%',
        get: (p) => p.attenuationThreshold === null || p.attenuationThreshold === undefined
            ? EMPTY
            : withPercentUnit(p, attrNumToActualNum(p, p.attenuationThreshold))
    },
    {
        title: '衰减前步进',
        width: '8.5%',
        get: (p) => withPercentUnit(p, p.preAttenuationIncrement)
    },
    {
        title: '衰减后步进',
        width: '8.5%',
        get: (p) => withPercentUnit(p, p.postAttenuationIncrement)
    },
    {
        title: '基础耗潜',
        width: '7.5%',
        get: (p) => p.basePotentialCost
    },
    {
        title: '双倍耗潜部位',
        width: '10%',
        get: (p) => p.isWeaponDoublePotential ? '武器' : p.isArmorDoublePotential ? '身体装备' : EMPTY
    },
    {
        title: '双倍退潜值',
        width: '8.5%',
        get: (p) => {
            const value = calDoublePotlAttain(p, playerLevel);
            return value === null || value === undefined ? EMPTY : value;
        }
    },
    {
        title: '基础耗材',
        width: '7%',
        get: (p) => p.baseMaterialCost
    },
    {
        title: '素材类型',
        width: '7.5%',
        get: (p) => p.materialType.nameChsFull
    }
];

// 创建元素的小工具
function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) {
        element.className = className;
    }
    if (text !== undefined) {
        element.textContent = text;
    }
    return element;
}

// 更新副标题（玩家等级 + 日期）
function updateSubtitle() {
    const subtitle = document.getElementById('pt-sub');
    if (subtitle) {
        subtitle.textContent = `玩家等级 ${playerLevel}　｜　生成日期 ${dateParam || formatToday()}`;
    }
}

// 重建表格内容（按附魔类型分组显示）
function updateTable() {
    const tbody = document.getElementById('pt-tbody');
    if (!tbody) return;
    tbody.textContent = '';

    const properties = PM.getAllProperties();

    // 先按附魔类型分组，同时保持原有顺序
    const groups = [];
    properties.forEach((property) => {
        const typeName = property.enchantType.nameChsFull;
        let group = groups[groups.length - 1];
        if (!group || group.typeName !== typeName) {
            group = { typeName, properties: [] };
            groups.push(group);
        }
        group.properties.push(property);
    });

    // 数据行斑马纹开关（每组重新开始，视觉上更整齐）
    groups.forEach((group) => {
        // 分组标题行
        const groupRow = createElement('tr', 'pt-group-row');
        const groupCell = createElement('td', null, group.typeName);
        groupCell.colSpan = COLUMNS.length;
        groupRow.appendChild(groupCell);
        tbody.appendChild(groupRow);

        // 该分组内的数据行
        group.properties.forEach((property, index) => {
            const row = createElement('tr');
            if (index % 2 === 1) {
                row.className = 'pt-row-alt';
            }
            COLUMNS.forEach((column) => {
                const value = column.get(property);
                // 空值（null / undefined / 空串）一律留空单元格
                const text = value === null || value === undefined ? EMPTY : String(value);
                row.appendChild(createElement('td', null, text));
            });
            tbody.appendChild(row);
        });
    });
}

// 初始化页面
function init() {
    document.body.classList.toggle('pt-shot', isShotMode);

    // 页面骨架
    const page = createElement('div', 'pt-page');

    // 标题区
    const header = createElement('header', 'pt-header');
    header.appendChild(createElement('h1', 'pt-title', '托拉姆物语 · 附魔属性表'));
    const subtitle = createElement('p', 'pt-sub');
    subtitle.id = 'pt-sub';
    header.appendChild(subtitle);
    page.appendChild(header);

    // 玩家等级控件（截图模式下由 CSS 隐藏）
    const controls = createElement('div', 'pt-controls');
    const levelLabel = createElement('label', null, '玩家等级');
    levelLabel.htmlFor = 'player-level';
    controls.appendChild(levelLabel);
    const levelInput = document.createElement('input');
    levelInput.type = 'number';
    levelInput.id = 'player-level';
    levelInput.min = '200';
levelInput.max = String(GameDefaults.MAX_PLAYER_LEVEL);
    levelInput.step = '10';
    levelInput.value = String(playerLevel);
    controls.appendChild(levelInput);
    controls.appendChild(createElement('span', 'pt-controls-hint', '修改等级会联动更新属性上下限与双倍退潜值'));
    page.appendChild(controls);

    // 表格
    const table = createElement('table');
    table.id = 'properties-table';

    // 列宽（配合 CSS 的 table-layout: fixed 使用）
    const colgroup = document.createElement('colgroup');
    COLUMNS.forEach((column) => {
        const col = document.createElement('col');
        col.style.width = column.width;
        colgroup.appendChild(col);
    });
    table.appendChild(colgroup);

    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    COLUMNS.forEach((column) => {
        headerRow.appendChild(createElement('th', null, column.title));
    });
    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    tbody.id = 'pt-tbody';
    table.appendChild(tbody);
    page.appendChild(table);

    // 页脚
    page.appendChild(createElement('footer', 'pt-footer', '托拉姆物语附魔模拟器 · by 晴风烟云'));

    document.body.appendChild(page);

    // 首次渲染
    updateSubtitle();
    updateTable();

    // 等级变化时重新渲染
    levelInput.addEventListener('input', () => {
        const newLevel = parseInt(levelInput.value, 10);
        if (!isNaN(newLevel) && newLevel >= 200 && newLevel <= GameDefaults.MAX_PLAYER_LEVEL) {
            playerLevel = newLevel;
            updateSubtitle();
            updateTable();
        }
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
