/* ==========================================================================
   附魔计算器 · 「素材条件」弹窗
   --------------------------------------------------------------------------
   为什么要这些：优化策略选「素材优先」时要最小化**总素材消耗**，而素材消耗除了目标属性本身，
   还取决于这几项（全部是模拟器「素材条件」里的同一批）：
     · 铁砧技能等级（0~40，300 级附魔新特性：按 基础素材消耗×铁砧/100×2 向下取整到 0.5 折减）
     · 锻冶熟练度（每 10 级 −1%，每 50 级再 −1%）
     · 理解技能等级 × 6（金属 / 布料 / 兽品 / 木材 / 药品 / 魔素，每级 −1%）
     · 大师级强化技术II（只影响**期望成功率**的显示，不影响潜力/素材 —— 一起在这里配，公式文本才完整）
   默认值取 `modules/GameDefaults.js`（与模拟器一致：40 / 0 / 全 10 / 10）。
   填法用**弹窗**（用户 2026-12-16）：平时不占版面，也不用一排输入框压在上面；值存进 localStorage。
   ⚠ 2026-12-17（用户）：**「基础装备潜力」「词条上限」也搬进这个弹窗**（调整得少，不该占「初始条件」的版面）。
     它们是**装备参数不是素材条件** ⇒ 不进 `materialDefaults/normalizeMaterial/materialSummary`，
     也不走 fill()/read()；main.js 照旧按 id（`calcBasePotential` / `calcMaxAttrs`）读写与存盘。
   ⚠ 2026-12-17（用户）：**改成即时生效** —— 改一个框就立刻套用并存盘，不用按「完成」
     （「完成」现在只是关窗）；越界值照旧夹回合法范围（读的时候夹，失焦/关窗时还会写回输入框）。
   ========================================================================== */
import GameDefaults from '../modules/GameDefaults.js';
import { make, clear, on, readInt } from './dom.js';

/** 六项理解技能（键 = 素材键，顺序即输入顺序） */
const UNDERSTANDING_FIELDS = [
    ['metal', '理解金属'],
    ['cloth', '理解布料'],
    ['beast', '理解兽品'],
    ['wood', '理解木材'],
    ['medicine', '理解药品'],
    ['mana', '理解魔素'],
];
const ANVIL_MAX = 40;
const UNDERSTANDING_MAX = 10;
/**
 * 锻冶熟练度上限：素材折减 = `floor(锻冶/10) + floor(锻冶/50)` 个百分点，
 * 到 840 正好 84+16 = 100%（素材消耗降到 0）；再往上折减就 >100%、素材消耗会算成**负数**，
 * 界面上显示出来很怪。⇒ 输入框夹到 840（模拟器那边没有上限，但游戏里也不会超过 100%）。
 */
const SMITHING_MAX = 840;
const MASTER2_MAX = 10;
/**
 * 装备那两个参数（用户 2026-12-17：调整得少 ⇒ 一并收进这个弹窗，别在「初始条件」里占版面）：
 *   · 基础装备潜力 1~65535（导出码**版本 B** 起占 2 字节，上限同 main.js 的 `POTENTIAL_MAX`；
 *     2026-12-18 之前是 1 字节 255）
 *   · 词条上限 1~8
 * ⚠ id 沿用 `calcBasePotential` / `calcMaxAttrs` —— main.js 全是按 id 取值/存盘，不再关心它在哪个版面。
 */
const BASE_POTENTIAL_MAX = 65535;
const MAX_ATTRS_MAX = 8;

/** 默认素材条件（与模拟器 / GameDefaults 一致） */
export function materialDefaults() {
    return {
        anvilLevel: GameDefaults.ANVIL_LEVEL,
        smithingLevel: GameDefaults.SMITHING_LEVEL,
        understandingSkills: {
            metal: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
            cloth: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
            beast: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
            wood: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
            medicine: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
            mana: GameDefaults.UNDERSTANDING_SKILL_LEVEL,
        },
        masterEnhancement2Level: GameDefaults.MASTER_ENHANCEMENT_2_LEVEL,
    };
}

/** 把读到的（可能残缺的）素材条件补成完整的一份，并把数值夹进合法范围 */
export function normalizeMaterial(raw) {
    const d = materialDefaults();
    const src = raw && typeof raw === 'object' ? raw : {};
    const und = src.understandingSkills && typeof src.understandingSkills === 'object' ? src.understandingSkills : {};
    const clamp = (v, def, max) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return def;
        return Math.max(0, Math.min(max, Math.round(n)));
    };
    const out = {
        anvilLevel: clamp(src.anvilLevel, d.anvilLevel, ANVIL_MAX),
        smithingLevel: clamp(src.smithingLevel, d.smithingLevel, SMITHING_MAX),
        masterEnhancement2Level: clamp(src.masterEnhancement2Level, d.masterEnhancement2Level, MASTER2_MAX),
        understandingSkills: {},
    };
    for (const [key] of UNDERSTANDING_FIELDS) {
        out.understandingSkills[key] = clamp(und[key], d.understandingSkills[key], UNDERSTANDING_MAX);
    }
    return out;
}

/** 一句话摘要（按钮旁边 / 提示里用） */
export function materialSummary(m) {
    const v = normalizeMaterial(m);
    const und = UNDERSTANDING_FIELDS.map(([k]) => v.understandingSkills[k]);
    const undText = und.every(x => x === und[0]) ? `理解素材 全 ${und[0]}` : `理解素材 ${und.join('/')}`;
    return `铁砧 ${v.anvilLevel} ｜ 锻冶 ${v.smithingLevel} ｜ ${undText} ｜ 大师II ${v.masterEnhancement2Level}`;
}

/**
 * 素材条件弹窗（遮罩 + 对话框，复用 .calc-modal 那套样式）
 * @param {Object} p
 * @param {HTMLElement} p.panel      弹窗容器（`.calc-modal is-hidden`）
 * @param {() => Object} p.getValues 取当前值（打开时填表用）
 * @param {(values:Object) => void} p.onApply 每次修改就回调（已夹过范围；即时生效，见文件头说明）
 */
export function createMaterialModal({ panel, getValues, onApply }) {
    if (!panel) return null;

    const backdrop = make('div', 'calc-modal-backdrop');
    const dialog = make('div', 'calc-modal-dialog calc-import-dialog');

    const head = make('div', 'calc-picker-head');
    head.appendChild(make('h3', 'calc-picker-title', '角色设定'));
    const closeBtn = make('button', 'calc-picker-close', '×');
    closeBtn.type = 'button';
    closeBtn.title = '关闭';
    closeBtn.setAttribute('aria-label', '关闭');
    head.appendChild(closeBtn);

    const body = make('div', 'calc-import-body');
    // ⚠ 这里原来有一段说明（素材消耗与铁砧/锻冶/理解技能有关、大师II 只影响期望成功率、装备参数为何在这…）——
    //   用户 2026-12-17：这些大家都懂，不用写 ⇒ 整段删掉，弹窗直接从「素材基础」那组开始

    const inputs = {};
    /** 建一个输入分组（标题 + 若干输入框）—— 手机上分成两组才好读（原来 9 个框排成一长条）
     *  defs 每项 = `[id, label, min, max, 默认值?]`；默认值可省（素材那 9 个框的值由 fill() 填） */
    const addGroup = (title, defs) => {
        body.appendChild(make('h4', 'calc-material-sub', title));
        const grid = make('div', 'calc-grid calc-material-grid');
        for (const [id, label, min, max, def] of defs) {
            const wrap = make('label', 'calc-field');
            wrap.appendChild(make('span', 'calc-field-label', label));
            const input = make('input', 'calc-input');
            input.type = 'number';
            input.id = id;
            input.min = String(min);
            input.max = String(max);
            input.step = '1';
            input.inputMode = 'numeric';
            if (def !== undefined) input.value = String(def);
            wrap.appendChild(input);
            grid.appendChild(wrap);
            inputs[id] = input;
        }
        body.appendChild(grid);
    };
    addGroup('素材基础', [
        ['calcMatAnvil', '铁砧技能等级', 0, ANVIL_MAX],
        ['calcMatSmith', '锻冶熟练度', 0, SMITHING_MAX],
        ['calcMatMaster2', '大师级强化技术II', 0, MASTER2_MAX],
    ]);
    addGroup('理解技能等级', UNDERSTANDING_FIELDS.map(([key, label]) => [
        `calcMatUnd_${key}`, label, 0, UNDERSTANDING_MAX,
    ]));
    // 装备参数（基础装备潜力 / 词条上限）：**不是素材条件**，只是借这个弹窗放（用户 2026-12-17）。
    // 它们的值不走下面的 fill()/read()（那是素材条件专用的），main.js 照旧直接按 id 读写 + 存盘。
    addGroup('装备参数', [
        ['calcBasePotential', '基础装备潜力', 1, BASE_POTENTIAL_MAX, GameDefaults.BASE_EQUIPMENT_POTENTIAL],
        ['calcMaxAttrs', '词条上限', 1, MAX_ATTRS_MAX, MAX_ATTRS_MAX],
    ]);
    const hint = make('p', 'calc-import-hint');
    body.appendChild(hint);

    const foot = make('div', 'calc-picker-foot');
    // ⚠ 即时生效（用户 2026-12-17）：改一个框就立刻套用并存盘，**不用按「完成」**（有人填完就直接关窗）。
    //   所以底栏这句不再是"点完成才保存"，按钮也只是「完成 = 关窗」。限制照旧：越界值读的时候夹回去、
    //   失焦（change）时还会把夹好的值写回输入框。
    foot.appendChild(make('span', 'calc-picker-picked', '修改即时生效，保存在本机浏览器'));
    const applyBtn = make('button', 'calc-picker-done', '完成');
    applyBtn.type = 'button';
    foot.appendChild(applyBtn);

    dialog.appendChild(head);
    dialog.appendChild(body);
    dialog.appendChild(foot);
    clear(panel);
    panel.classList.add('calc-modal');
    panel.appendChild(backdrop);
    panel.appendChild(dialog);

    let opened = false;
    let prevOverflow = null;

    /** 装备参数那两格（不是素材条件，值由 main.js 按 id 读）—— 这里只管把越界值夹回来 */
    const EQUIP_FIELDS = [
        ['calcBasePotential', GameDefaults.BASE_EQUIPMENT_POTENTIAL, 1, BASE_POTENTIAL_MAX],
        ['calcMaxAttrs', MAX_ATTRS_MAX, 1, MAX_ATTRS_MAX],
    ];

    /**
     * 读一个输入框：读不到合法数字就用默认值，越界的夹进 [min, max]
     * @param {boolean} writeBack true = 顺手把夹好的值写回输入框（失焦/关窗时用；
     *        打字过程中不写回 —— 否则敲 "4" 想敲 "40" 时会被打断）
     */
    const readField = (input, fallback, min, max, writeBack) => {
        const n = readInt(input, fallback, min, max);
        if (writeBack && input && String(input.value) !== String(n)) input.value = String(n);
        return n;
    };

    /** 把当前值填进输入框 */
    function fill() {
        const v = normalizeMaterial(getValues ? getValues() : null);
        inputs.calcMatAnvil.value = String(v.anvilLevel);
        inputs.calcMatSmith.value = String(v.smithingLevel);
        inputs.calcMatMaster2.value = String(v.masterEnhancement2Level);
        for (const [key] of UNDERSTANDING_FIELDS) {
            inputs[`calcMatUnd_${key}`].value = String(v.understandingSkills[key]);
        }
        writeBackEquip();
    }

    /** 装备参数两格夹回合法范围并写回（它们的值是 main.js 直接按 id 读的，不在这里改） */
    function writeBackEquip() {
        for (const [id, fallback, min, max] of EQUIP_FIELDS) {
            readField(inputs[id], fallback, min, max, true);
        }
    }

    /** 把输入框读成一份素材条件（夹过范围） */
    function read(writeBack) {
        const und = {};
        for (const [key] of UNDERSTANDING_FIELDS) {
            und[key] = readField(inputs[`calcMatUnd_${key}`], GameDefaults.UNDERSTANDING_SKILL_LEVEL, 0, UNDERSTANDING_MAX, writeBack);
        }
        return normalizeMaterial({
            anvilLevel: readField(inputs.calcMatAnvil, GameDefaults.ANVIL_LEVEL, 0, ANVIL_MAX, writeBack),
            smithingLevel: readField(inputs.calcMatSmith, GameDefaults.SMITHING_LEVEL, 0, SMITHING_MAX, writeBack),
            masterEnhancement2Level: readField(inputs.calcMatMaster2, GameDefaults.MASTER_ENHANCEMENT_2_LEVEL, 0, MASTER2_MAX, writeBack),
            understandingSkills: und,
        });
    }

    /**
     * 套用当前输入（即时生效）
     * @param {boolean} writeBack 见 readField（change 事件 / 关窗时为 true）
     */
    function applyNow(writeBack) {
        const v = read(writeBack);
        if (writeBack) writeBackEquip();
        if (onApply) onApply(v);
        if (writeBack) {
            hint.textContent = '已保存';
            hint.className = 'calc-import-hint is-ok';
        }
    }

    function open() {
        if (opened) return;
        opened = true;
        panel.classList.remove('is-hidden');
        prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        hint.textContent = '';
        hint.className = 'calc-import-hint';
        fill();
    }
    function close() {
        if (!opened) return;
        // 关窗时把还没失焦的输入一并夹好并套用（万一有人改完直接点 × / 点遮罩 / 按 Esc）
        applyNow(true);
        opened = false;
        panel.classList.add('is-hidden');
        if (prevOverflow !== null) {
            document.body.style.overflow = prevOverflow;
            prevOverflow = null;
        }
    }

    // 即时生效：input（打字）→ 立刻套用但不改用户正在编辑的文字；
    //           change（失焦 / 回车）→ 再夹一遍并把越界值写回框里。
    // ⚠ 别只挂 change：有人填完不点别处就直接关窗，change 可能还没触发。
    for (const id of Object.keys(inputs)) {
        on(inputs[id], 'input', () => applyNow(false));
        on(inputs[id], 'change', () => applyNow(true));
    }

    on(closeBtn, 'click', close);
    on(backdrop, 'click', close);
    // 「完成」现在只是关窗（值早已生效）
    on(applyBtn, 'click', close);
    document.addEventListener('keydown', (e) => {
        if (opened && e.key === 'Escape') { e.stopPropagation(); close(); }
    });

    panel.classList.add('is-hidden');
    return { open, close, get isOpen() { return opened; } };
}
