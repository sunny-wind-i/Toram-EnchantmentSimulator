/* ==========================================================================
   附魔计算器 · 「导入公式」—— 把现成的一条附魔公式读成计算器的输入
   --------------------------------------------------------------------------
   解析用 `modules/EnchantImportParser.js` 的 `parseImportText`（**纯数据层**、不碰 DOM）：
   它就是从模拟器 `ui/importExport.js` 的 `tryParseImportText` 抽出来的，所以三种格式和模拟器的
   「导入」完全一致：
     ① 模拟器导出代码（原本格式，`exportCustomData` 出来的那串）
     ② 布偶的魔法书（cyteria）JSON
     ③ 附魔公式文本（模拟器「复制结果」/ 计算器「复制公式」/ 玩家手写）
   ⚠ 2026-12-16 解耦（用户要求）：一开始是直接 import `ui/importExport.js`，那样会把 `ui/` 那整套
     渲染/界面模块（table / propertySelection / basicInfo / enchantmentList / dom / app-state）也打进
     计算器的包（89 KiB → 1.22 MiB）。抽成 modules 里的纯解析器之后，计算器只要「后台数据结构」
     （EnchantRecord + FormulaParser…），不碰对面的渲染。
   ⚠ 解析器要一个 PropertyManager（取属性用）—— 计算器页没有模拟器的 state，这里自己 new 一个。
   读出来填进计算器的：装备类型 · 玩家等级 · 初始潜力 · 基础潜力 ·
   **素材条件（锻冶熟练度 / 铁砧技能总等级 / 理解素材 / 大师级强化技术II → 「角色设定」）** ·
   各属性的最终值（正的进「正属性」、负的进「负属性」）
   ========================================================================== */
import PropertyManager from '../modules/PropertyManager.js';
import EquipmentType from '../modules/EquipmentType.js';
import { parseImportText } from '../modules/EnchantImportParser.js';
import { PM, attrNumToActualNum } from '../solver/enchantModel.js';
import { make, clear, showToast } from './dom.js';

/** 三种格式的中文名（提示用） */
const METHOD_NAME = {
    original: '模拟器导出代码',
    cyteria: '布偶的魔法书 JSON',
    formula: '附魔公式文本',
};

/** 解析要用的属性管理器：计算器页没有模拟器的 state，这里自己备一个（只建一次） */
let propertyManager = null;
function getPropertyManager() {
    if (!propertyManager) {
        try { propertyManager = new PropertyManager(); } catch (e) { /* 忽略：解析器会走别的分支 */ }
    }
    return propertyManager;
}

/**
 * 解析一段文本 → 计算器的输入
 * @param {string} text
 * @returns {{ok:boolean, error?:string, method?:string, methodName?:string,
 *            equipmentType?:string, playerLevel?:number,
 *            equipmentPotential?:number, baseEquipmentPotential?:number,
 *            pos?:Array<{id:string,v:number}>, neg?:Array<{id:string,v:number}>,
 *            steps?:number, warnings?:string[]}}
 */
export function parseFormula(text) {
    const raw = (text || '').trim();
    if (!raw) return { ok: false, error: '请先粘贴附魔公式文本或导入代码' };

    let parsed = null;
    try {
        parsed = parseImportText(raw, { propertyManager: getPropertyManager() });
    } catch (e) {
        return { ok: false, error: `解析失败：${e && e.message ? e.message : e}` };
    }
    if (!parsed || !parsed.record) {
        return {
            ok: false,
            error: '无法识别 —— 支持三种：附魔公式文本 / 模拟器导出代码 / 布偶的魔法书 JSON',
        };
    }

    const record = parsed.record;
    const finals = record.getFinalProperties() || {};
    const pos = [];
    const neg = [];
    for (const [id, internal] of Object.entries(finals)) {
        if (!internal || !PM[id]) continue;
        const actual = attrNumToActualNum(PM[id], internal);
        if (!actual) continue;
        (actual > 0 ? pos : neg).push({ id, v: actual });
    }
    if (!pos.length && !neg.length) {
        return { ok: false, error: '解析出来了，但一条属性都没有（步骤可能全被忽略或无效）' };
    }

    const steps = (record.enchantmentSteps || []).filter(s => s.isValid && !s.isIgnored).length;
    return {
        ok: true,
        method: parsed.method,
        methodName: METHOD_NAME[parsed.method] || '未知格式',
        equipmentType: record.equipmentType === EquipmentType.EQUIPMENT_TYPE_ARMOR ? 'armor' : 'weapon',
        playerLevel: record.playerLevel,
        equipmentPotential: record.equipmentPotential,
        baseEquipmentPotential: record.baseEquipmentPotential,
        // 素材条件（铁砧 / 锻冶 / 理解技能 / 大师级强化技术II）—— 公式里带了就一起填进「角色设定」，
        // 不然计算器显示的总素材消耗会和原公式对不上
        material: {
            anvilLevel: record.anvilLevel,
            smithingLevel: record.smithingLevel,
            masterEnhancement2Level: record.masterEnhancement2Level,
            understandingSkills: record.understandingSkills ? { ...record.understandingSkills } : undefined,
        },
        pos,
        neg,
        steps,
        warnings: parsed.warnings || [],
    };
}

/**
 * 导入弹窗（遮罩 + 对话框，复用 .calc-modal 那套样式）
 * @param {Object} p
 * @param {HTMLElement} p.panel
 * @param {(result:Object) => void} p.onApply 解析成功后把结果交给调用方填表
 */
export function createImportModal({ panel, onApply }) {
    if (!panel) return null;

    const backdrop = make('div', 'calc-modal-backdrop');
    const dialog = make('div', 'calc-modal-dialog calc-import-dialog');

    const head = make('div', 'calc-picker-head');
    head.appendChild(make('h3', 'calc-picker-title', '导入公式'));
    const closeBtn = make('button', 'calc-picker-close', '×');
    closeBtn.type = 'button';
    closeBtn.title = '关闭';
    head.appendChild(closeBtn);

    const body = make('div', 'calc-import-body');
    body.appendChild(make('p', 'calc-hint',
        '支持三种格式（与模拟器的「导入」一致）：附魔公式文本 · 模拟器导出代码 · 布偶的魔法书 JSON。' +
        '解析后会把装备类型、等级、初始与基础潜力、素材条件（角色设定）和各属性的正负值填进计算器。'));

    // ── 文本框 + 拖拽区（与模拟器一样：粘贴 / 拖文件 / 浏览文件 三种导入方式） ──
    const dropZone = make('div', 'calc-import-drop');
    const textarea = make('textarea', 'calc-input calc-import-text');
    textarea.rows = 10;
    textarea.placeholder = '在此粘贴文本，或把 .txt / .json 文件拖到此处\n\n附魔公式文本例：\n装备类型｜武器\n初始潜力｜100\n\n1. 附 力量+10｜90pt\n2. 附 …';
    textarea.setAttribute('aria-label', '附魔公式文本');
    dropZone.appendChild(textarea);
    const dropOverlay = make('div', 'calc-import-drop-overlay is-hidden');
    dropOverlay.appendChild(make('span', 'calc-import-drop-icon', '📄'));
    dropOverlay.appendChild(make('span', 'calc-import-drop-text', '释放文件以导入'));
    dropZone.appendChild(dropOverlay);
    body.appendChild(dropZone);

    // 文件选择行：浏览文件 + 已选文件名
    const fileRow = make('div', 'calc-import-file-row');
    const browseBtn = make('button', 'calc-import-browse', '浏览文件');
    browseBtn.type = 'button';
    browseBtn.title = '从本机选择一个 .txt 或 .json 文件';
    const fileInput = make('input', 'calc-import-file');
    fileInput.type = 'file';
    fileInput.accept = '.txt,.json';
    fileInput.style.display = 'none';
    fileInput.setAttribute('aria-label', '选择要导入的文件');
    const fileName = make('span', 'calc-import-filename', '');
    fileRow.appendChild(browseBtn);
    fileRow.appendChild(fileInput);
    fileRow.appendChild(fileName);
    body.appendChild(fileRow);

    const hint = make('p', 'calc-import-hint');
    body.appendChild(hint);

    const foot = make('div', 'calc-picker-foot');
    foot.appendChild(make('span', 'calc-picker-picked', '解析后覆盖当前填写的条件与属性'));
    const applyBtn = make('button', 'calc-picker-done', '解析并填入');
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

    const setHint = (text, kind) => {
        hint.textContent = text || '';
        hint.className = 'calc-import-hint' + (kind === 'bad' ? ' is-bad' : kind === 'ok' ? ' is-ok' : '');
    };

    function open() {
        if (opened) return;
        opened = true;
        panel.classList.remove('is-hidden');
        prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        setHint('');
        fileName.textContent = '';       // 每次打开都从干净状态开始（同模拟器：关窗时清掉已选文件）
        fileInput.value = '';
        dropZone.classList.remove('is-over');
        dropOverlay.classList.add('is-hidden');
        setTimeout(() => { try { textarea.focus(); } catch (e) { /* 忽略 */ } }, 0);
    }
    function close() {
        if (!opened) return;
        opened = false;
        panel.classList.add('is-hidden');
        if (prevOverflow !== null) {
            document.body.style.overflow = prevOverflow;
            prevOverflow = null;
        }
    }

    const doApply = () => {
        const r = parseFormula(textarea.value);
        if (!r.ok) { setHint(r.error, 'bad'); return; }
        // 成功就关窗 → 窗里那行提示用户根本看不到，所以结果用**轻提示**说（同模拟器：导入成功会弹一条，几秒后消失）
        const warn = (r.warnings || []).slice();
        const summary = `${r.steps} 步 ｜ ${r.pos.length} 条正属性 ｜ ${r.neg.length} 条负属性`;
        onApply(r);
        close();
        showToast(`导入成功（${r.methodName}）：${summary}` + (warn.length ? `（注意：${warn.join('；')}）` : ''));
    };

    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', close);
    applyBtn.addEventListener('click', doApply);

    // ── 文件导入：浏览文件 + 拖拽（与模拟器 ui/importExport.js 的做法一致：
    //    读出来的文本**填进文本框**，再由用户点「解析并填入」——顺便能看到文件里的原文）──
    const readFile = (file) => {
        if (!file) return;
        fileName.textContent = file.name;
        const reader = new FileReader();
        reader.onload = (e) => {
            textarea.value = String((e.target && e.target.result) || '');
            setHint(`已读取文件「${file.name}」（${textarea.value.length} 字符）→ 点「解析并填入」导入`, 'ok');
        };
        reader.onerror = () => setHint(`读取文件失败：${file.name}`, 'bad');
        reader.readAsText(file);
        fileInput.value = '';        // 同一个文件再选一次也要能触发 change
    };
    browseBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => readFile(e.target.files && e.target.files[0]));

    // 拖拽：整个正文区都算落点（拖到文本框上最自然），拖进来时把文本框覆盖一层「释放文件以导入」
    body.addEventListener('dragover', (e) => {
        if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
        e.preventDefault();
        dropZone.classList.add('is-over');
        dropOverlay.classList.remove('is-hidden');
    });
    body.addEventListener('dragleave', (e) => {
        // 在正文内部的子元素之间移动也会触发 dragleave → 只有真正离开正文才收起提示
        if (e.relatedTarget && body.contains(e.relatedTarget)) return;
        dropZone.classList.remove('is-over');
        dropOverlay.classList.add('is-hidden');
    });
    body.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('is-over');
        dropOverlay.classList.add('is-hidden');
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) readFile(file);
    });

    document.addEventListener('keydown', (e) => {
        if (opened && e.key === 'Escape') { e.stopPropagation(); close(); }
    });

    panel.classList.add('is-hidden');
    return { open, close, get isOpen() { return opened; } };
}
