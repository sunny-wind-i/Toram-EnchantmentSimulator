/* ==========================================================================
   附魔计算器 · 「导出为…」弹窗
   --------------------------------------------------------------------------
   和模拟器的「导出」一致（`ui/importExport.js` 的 exportModal）：
     ① 复制代码（本模拟器格式）—— `EnchantRecord.exportCustomData()` 出来的那串，复制到剪贴板
     ② 布偶的魔法书格式 —— 下载 `<名字>_布偶格式.txt`（JSON）
   ⚠ 两条导出都要一个 **EnchantRecord**：这里用「装备条件 + 角色设定 + 方案步骤」现场拼一个。
   ⚠ 布偶格式的 JSON 构建走 `modules/EnchantExportFormatter.js`（与模拟器同一份实现）；
     有「属性觉醒」词条时布偶只认一个元素 → 弹窗里给 6 个元素选一个（同模拟器的元素弹窗）。
   ========================================================================== */
import EnchantRecord from '../modules/EnchantRecord.js';
import EquipmentType from '../modules/EquipmentType.js';
import GameDefaults from '../modules/GameDefaults.js';
import { PM } from '../solver/enchantModel.js';
import { buildCyteriaExport, checkElementAwakeningInSteps } from '../modules/EnchantExportFormatter.js';
import { make, clear } from './dom.js';
import { copyTextToClipboard } from '../ui/dom.js';

/** 属性觉醒的 6 个元素（与模拟器的「选择属性觉醒元素」弹窗一致） */
const ELEMENTS = [
    ['element_fire', '🔥', '火'], ['element_water', '💧', '水'], ['element_wind', '🌪️', '风'],
    ['element_earth', '🌍', '地'], ['element_light', '☀️', '光'], ['element_dark', '🌑', '暗'],
];

/**
 * 用计算器的输入 + 一套方案拼出 EnchantRecord（导出要用它）
 * @param {Object} p { equipmentLabel, playerLevel, P0, basePotential, material, plan }
 * @returns {Object} EnchantRecord
 */
export function buildExportRecord({ equipmentLabel, playerLevel, P0, basePotential, material, plan }) {
    const m = material || {};
    // ⚠ **必须带上「已选属性列表」**（`selectedProperties`）：
    //   `exportCustomData()` 里每个步骤的属性是**记成「在已选属性列表里的下标」**的，
    //   列表空着 → 下标全是 255 ⇒ 导出的码读不回来，还会刷一堆
    //   「有步骤里的属性不在已选属性列表中」的告警（用户 2026-12-17 就踩到了）。
    //   顺序取「方案里第一次出现」的顺序（和模拟器里"按选择顺序"是一致的）。
    const selected = [];
    const seen = new Set();
    for (const step of (plan || [])) {
        for (const [id, v] of Object.entries(step)) {
            if (v === 0 || !PM[id] || seen.has(id)) continue;
            seen.add(id);
            selected.push(PM[id]);
        }
    }
    const record = new EnchantRecord({
        equipmentType: equipmentLabel === '防具' ? EquipmentType.EQUIPMENT_TYPE_ARMOR : EquipmentType.EQUIPMENT_TYPE_WEAPON,
        playerLevel: playerLevel || GameDefaults.PLAYER_LEVEL,
        equipmentPotential: P0,
        baseEquipmentPotential: basePotential,
        smithingLevel: m.smithingLevel ?? GameDefaults.SMITHING_LEVEL,
        anvilLevel: m.anvilLevel ?? GameDefaults.ANVIL_LEVEL,
        masterEnhancement2Level: m.masterEnhancement2Level ?? GameDefaults.MASTER_ENHANCEMENT_2_LEVEL,
        understandingSkills: m.understandingSkills || undefined,
        selectedProperties: selected.slice(0, 8),
    });
    for (const step of (plan || [])) {
        const enchs = Object.entries(step)
            .filter(([id, v]) => v !== 0 && PM[id])
            .map(([id, v]) => ({ property: PM[id], value: v }));
        if (enchs.length) record.addEnchantmentStep({ enchantments: enchs });
    }
    return record;
}

/**
 * 导出弹窗
 * @param {Object} p
 * @param {HTMLElement} p.panel 弹窗容器（`.calc-modal is-hidden`）
 */
export function createExportModal({ panel }) {
    if (!panel) return null;

    const backdrop = make('div', 'calc-modal-backdrop');
    const dialog = make('div', 'calc-modal-dialog calc-import-dialog');

    const head = make('div', 'calc-picker-head');
    head.appendChild(make('h3', 'calc-picker-title', '导出方案'));
    const closeBtn = make('button', 'calc-picker-close', '×');
    closeBtn.type = 'button';
    closeBtn.title = '关闭';
    closeBtn.setAttribute('aria-label', '关闭');
    head.appendChild(closeBtn);

    const body = make('div', 'calc-import-body');
    body.appendChild(make('p', 'calc-hint',
        '与模拟器的「导出」一致：① 复制代码（本模拟器格式，可粘回模拟器继续改）② 下载布偶的魔法书格式（.txt）。'));

    // ① 模拟器导出代码
    const card1 = make('div', 'calc-export-card');
    card1.appendChild(make('span', 'calc-export-icon', '📋'));
    const info1 = make('div', 'calc-export-info');
    info1.appendChild(make('span', 'calc-export-title', '复制代码（本模拟器格式）'));
    info1.appendChild(make('span', 'calc-export-desc', '导出为模拟器专用代码，复制到剪贴板'));
    card1.appendChild(info1);
    const copyBtn = make('button', 'calc-picker-done calc-export-act', '复制');
    copyBtn.type = 'button';
    card1.appendChild(copyBtn);
    body.appendChild(card1);

    // ② 布偶的魔法书格式
    const card2 = make('div', 'calc-export-card');
    card2.appendChild(make('span', 'calc-export-icon', '💾'));
    const info2 = make('div', 'calc-export-info');
    info2.appendChild(make('span', 'calc-export-title', '布偶的魔法书格式'));
    info2.appendChild(make('span', 'calc-export-desc', '导出为布偶的魔法书兼容的 JSON（.txt 下载）'));
    card2.appendChild(info2);
    const cyteriaBtn = make('button', 'calc-picker-done calc-export-act', '下载');
    cyteriaBtn.type = 'button';
    card2.appendChild(cyteriaBtn);
    body.appendChild(card2);

    // 属性觉醒元素选择（只有方案里带属性觉醒时才出现；同模拟器的元素弹窗）
    const elemRow = make('div', 'calc-export-elements is-hidden');
    elemRow.appendChild(make('span', 'calc-export-elem-label', '属性觉醒写成哪个元素'));
    const elemBtns = new Map();
    let pickedElement = 'element_fire';
    for (const [value, icon, name] of ELEMENTS) {
        const btn = make('button', 'calc-export-elem', `${icon} ${name}`);
        btn.type = 'button';
        btn.dataset.element = value;
        btn.addEventListener('click', () => {
            pickedElement = value;
            for (const [v, b] of elemBtns) b.classList.toggle('is-on', v === value);
        });
        elemBtns.set(value, btn);
        elemRow.appendChild(btn);
    }
    body.appendChild(elemRow);
    elemBtns.get('element_fire').classList.add('is-on');

    const hint = make('p', 'calc-import-hint');
    body.appendChild(hint);

    // 复制失败时的兜底：把代码放进可选中的文本框
    const fallback = make('textarea', 'calc-input calc-import-text calc-export-fallback is-hidden');
    fallback.rows = 6;
    fallback.readOnly = true;
    fallback.setAttribute('aria-label', '导出代码');
    body.appendChild(fallback);

    const foot = make('div', 'calc-picker-foot');
    const footText = make('span', 'calc-picker-picked', '');
    foot.appendChild(footText);
    const doneBtn = make('button', 'calc-picker-done', '关闭');
    doneBtn.type = 'button';
    foot.appendChild(doneBtn);

    dialog.appendChild(head);
    dialog.appendChild(body);
    dialog.appendChild(foot);
    clear(panel);
    panel.classList.add('calc-modal');
    panel.appendChild(backdrop);
    panel.appendChild(dialog);

    let opened = false;
    let prevOverflow = null;
    let currentRecord = null;

    const setHint = (text, kind) => {
        hint.textContent = text || '';
        hint.className = 'calc-import-hint' + (kind === 'bad' ? ' is-bad' : kind === 'ok' ? ' is-ok' : '');
    };

    function open(info) {
        if (opened) return;
        currentRecord = buildExportRecord(info);
        if (checkElementAwakeningInSteps(currentRecord)) {
            elemRow.classList.remove('is-hidden');
        } else {
            elemRow.classList.add('is-hidden');
        }
        // 页脚写这套方案的摘要（原来那句「导出的就是上面这套方案」太绕，用户 2026-12-17 提过）
        const bits = [];
        if (Number.isFinite(info.steps)) bits.push(`${info.steps} 步`);
        if (Number.isFinite(info.rate)) bits.push(`单条成功率 ${Math.round(info.rate)}%`);
        if (info.equipmentLabel) bits.push(info.equipmentLabel);
        if (Number.isFinite(info.P0)) bits.push(`初始潜力 ${info.P0}`);
        footText.textContent = bits.length ? `将导出这套方案：${bits.join(' ｜ ')}` : '';
        setHint('');
        fallback.classList.add('is-hidden');
        fallback.value = '';
        opened = true;
        panel.classList.remove('is-hidden');
        prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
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

    // ① 复制模拟器导出代码（写法与模拟器 exportOriginalAndCopy 一致：成功了就说一句，失败给手动复制的框）
    copyBtn.addEventListener('click', () => {
        if (!currentRecord) return;
        let code;
        try {
            code = currentRecord.exportCustomData();
        } catch (e) {
            setHint(`导出失败：${e && e.message ? e.message : e}`, 'bad');
            return;
        }
        const warns = currentRecord.lastExportWarnings || [];
        // 告警直接列出来（模拟器那边写的是「…超出可保存范围」，但告警类别不止一种，
        // 这里不套那句尾巴，免得把别的告警也说成"超出范围"）
        const warnNote = warns.length ? `（注意：${warns.join('；')}）` : '';
        copyTextToClipboard(code).then((ok) => {
            if (ok) {
                setHint(`导出代码已复制到剪贴板${warnNote}`, 'ok');
            } else {
                setHint('复制失败，请在下面的框里手动全选复制', 'bad');
                fallback.value = code;
                fallback.classList.remove('is-hidden');
                try { fallback.focus(); fallback.select(); } catch (e) { /* 忽略 */ }
            }
        });
    });

    // ② 下载布偶的魔法书格式
    cyteriaBtn.addEventListener('click', () => {
        if (!currentRecord) return;
        try {
            const awake = checkElementAwakeningInSteps(currentRecord);
            if (awake && awake.hasOriginal && awake.hasOther) {
                setHint('方案里同时有「原属性」和「非原属性」，布偶格式无法导出（与模拟器一致）', 'bad');
                return;
            }
            const { json, fileName } = buildCyteriaExport(currentRecord, pickedElement);
            const blob = new Blob([json], { type: 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = fileName;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            setHint(`布偶的魔法书格式已下载：${fileName}`, 'ok');
        } catch (e) {
            setHint(`导出失败：${e && e.message ? e.message : e}`, 'bad');
        }
    });

    closeBtn.addEventListener('click', close);
    doneBtn.addEventListener('click', close);
    backdrop.addEventListener('click', close);
    document.addEventListener('keydown', (e) => {
        if (opened && e.key === 'Escape') { e.stopPropagation(); close(); }
    });

    panel.classList.add('is-hidden');
    return { open, close, get isOpen() { return opened; } };
}
