/* ==========================================================================
   附魔计算器 · 属性行（正属性 / 负属性列表里的每一行）
   --------------------------------------------------------------------------
   · 属性是**从属性选择面板（picker.js）点进来的**，这里不再放下拉框
   · 一行 = 属性名（+简称+%）+ 实际值输入框 + 删除按钮 + 一行实时提示
   · 界面上填的是**实际值**，内部用 actualNumToAttrNum 换算
   ========================================================================== */
import {
    PM, attrNumToActualNum, actualNumToAttrNum, calAttrMinLimit, calAttrMaxLimit,
} from '../solver/enchantModel.js';
import { make, clear } from './dom.js';
import { propName } from './format.js';

/** 该属性在当前等级下的内部值范围 */
export function rangeOf(id, level) {
    const prop = PM[id];
    if (!prop) return null;
    return { mn: calAttrMinLimit(prop, level), mx: calAttrMaxLimit(prop, level) };
}

/** 一行里正在用的属性 id */
export function rowPropId(row) {
    return row ? row.dataset.prop || '' : '';
}

/** 列表里已选的属性 id 数组 */
export function pickedIds(container) {
    if (!container) return [];
    return [...container.querySelectorAll('.calc-attr-row')].map(r => rowPropId(r)).filter(Boolean);
}

/**
 * 加一行
 * @param {HTMLElement} container
 * @param {'pos'|'neg'} kind
 * @param {string} propId
 * @param {{actual?:number}} [init] 不给 actual 时**自动填到边界**：
 *        正属性 = 该等级上限（拉满）、负属性 = 该等级下限（退满）—— 用户 2026-12-16 的要求，
 *        因为算的时候正属性通常就是要拉满、退潜通常就是要退到最小。
 * @param {() => number} [getLevel]
 * @param {Function} [onRemove] 删掉以后通知调用方（picker 要刷新勾）
 * @param {Function} [onChange] 数值变了（输入框打字 / 按 ± ）以后通知调用方（存本地设置用）
 * @param {Function} [onFlip]   数值符号和所在列表相反时通知调用方去**搬行**：
 *        `(row, newKind, propId, actual)`（用户 2026-12-16：正属性填成负数就自动进负属性列表，反之亦然；0 不动）
 */
export function addAttrRow(container, kind, propId, init = {}, getLevel = () => 310, onRemove, onChange, onFlip) {
    const prop = PM[propId];
    if (!container || !prop) return null;

    const row = make('div', 'calc-attr-row');
    row.dataset.kind = kind;
    row.dataset.prop = propId;

    const nameBox = make('div', 'calc-attr-namebox');
    nameBox.appendChild(make('span', 'calc-attr-name', prop.nameChsFull || propId));
    // 不写简称（用户 2026-12-16：为简洁，属性面板和这里的属性行都不写简称）
    if (prop.isPercentage) nameBox.appendChild(make('span', 'calc-attr-pct', '%'));

    const input = make('input', 'calc-input calc-attr-num');
    input.type = 'number';
    input.step = '1';
    input.inputMode = 'decimal';
    input.placeholder = '数值';
    input.setAttribute('aria-label', `${prop.nameChsFull} 的实际值`);

    // 默认值：正属性拉满、负属性退满（想手改再用输入框或 ±）
    const rg = rangeOf(propId, getLevel());
    const boundInternal = kind === 'neg' ? (rg.mn < 0 ? rg.mn : rg.mx) : rg.mx;
    const initialActual = (init.actual !== undefined && init.actual !== null)
        ? init.actual
        : attrNumToActualNum(prop, boundInternal);
    input.value = String(initialActual);

    const stepper = make('div', 'calc-attr-stepper');
    const dec = make('button', 'calc-attr-step', '−');
    dec.type = 'button';
    dec.title = '减少 1 点（长按到最小）';
    dec.setAttribute('aria-label', `${prop.nameChsFull} 减少 1 点，长按到最小`);
    const inc = make('button', 'calc-attr-step', '＋');
    inc.type = 'button';
    inc.title = '增加 1 点（长按到最大）';
    inc.setAttribute('aria-label', `${prop.nameChsFull} 增加 1 点，长按到最大`);
    stepper.appendChild(dec);
    stepper.appendChild(input);
    stepper.appendChild(inc);

    const del = make('button', 'calc-attr-del', '×');
    del.type = 'button';
    del.title = '移除该属性';
    del.setAttribute('aria-label', `移除 ${prop.nameChsFull}`);

    const hint = make('p', 'calc-attr-hint');

    row.appendChild(nameBox);
    row.appendChild(stepper);
    row.appendChild(del);
    row.appendChild(hint);
    container.appendChild(row);

    /** 按 ± 走 1 个**内部单位**（实际值的步长不一定是 1，比如体力值上限是 10/160） */
    const stepBy = (dir) => {
        const level = getLevel();
        const r = rangeOf(propId, level);
        const raw = input.value.trim();
        const parsed = Number(raw);
        let cur;
        if (raw === '' || !Number.isFinite(parsed)) {
            cur = kind === 'neg' ? (r.mn < 0 ? r.mn : r.mx) : r.mx;
        } else {
            cur = actualNumToAttrNum(prop, parsed);
        }
        const next = Math.max(r.mn, Math.min(r.mx, cur + dir));
        input.value = String(attrNumToActualNum(prop, next));
        refreshRow(row, kind, level);
        if (onChange) onChange();
        maybeFlip();
    };
    /** 直接跳到边界（长按 ± 用）：dir < 0 → 该等级的最小值，dir > 0 → 最大值 */
    const jumpToBound = (dir) => {
        const level = getLevel();
        const r = rangeOf(propId, level);
        const next = dir < 0 ? r.mn : r.mx;
        input.value = String(attrNumToActualNum(prop, next));
        refreshRow(row, kind, level);
        if (onChange) onChange();
        maybeFlip();                 // 跳到负数（正属性行）照样会自动搬进负属性列表
    };

    /**
     * **长按 ± 直接到最小 / 最大**（用户 2026-12-16）
     *   · 按住约 0.45 s 还没松手 → 跳到该等级的边界（`r.mn` / `r.mx`）
     *   · 松手后浏览器还会补一个 `click` → 得把它吞掉，否则又走 1 步
     *   · 每次按下都重置 `longFired`，避免"长按后没等到 click"影响下一次普通点击
     */
    const LONG_PRESS_MS = 450;
    let holdTimer = null;
    let longFired = false;
    const cancelHold = () => {
        if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
    };
    const bindHold = (btn, dir) => {
        const start = () => {
            longFired = false;
            cancelHold();
            holdTimer = setTimeout(() => {
                holdTimer = null;
                longFired = true;
                jumpToBound(dir);
            }, LONG_PRESS_MS);
        };
        if (typeof window !== 'undefined' && 'PointerEvent' in window) {
            btn.addEventListener('pointerdown', (e) => {
                if (e.button !== undefined && e.button !== 0) return;      // 只认左键/触摸
                start();
            });
            btn.addEventListener('pointerup', cancelHold);
            btn.addEventListener('pointerleave', cancelHold);
            btn.addEventListener('pointercancel', cancelHold);
        } else {
            // 老浏览器兜底（没有 PointerEvent）
            btn.addEventListener('mousedown', start);
            btn.addEventListener('mouseup', cancelHold);
            btn.addEventListener('mouseleave', cancelHold);
            btn.addEventListener('touchstart', start, { passive: true });
            btn.addEventListener('touchend', cancelHold);
            btn.addEventListener('touchcancel', cancelHold);
        }
    };
    bindHold(dec, -1);
    bindHold(inc, 1);

    // 长按已经跳过了 → 这一次 click 不算数（吞掉），否则会再走 1 点
    dec.addEventListener('click', () => {
        if (longFired) { longFired = false; return; }
        stepBy(-1);
    });
    inc.addEventListener('click', () => {
        if (longFired) { longFired = false; return; }
        stepBy(1);
    });

    input.addEventListener('input', () => {
        refreshRow(row, kind, getLevel());
        if (onChange) onChange();
    });
    // 2026-12-18：「取值范围」平时不占行（CSS 里 `display:none`），聚焦这一行的输入框时才显示
    //   ⇒ 手机上点一下数值框就看得到范围；桌面端还可以直接把鼠标停在数值框上看 `title`
    input.addEventListener('focus', () => row.classList.add('is-focus'));
    input.addEventListener('blur', () => row.classList.remove('is-focus'));
    // ⚠ 符号翻转只在**离开输入框**（change）时才搬行 —— 打字过程中搬的话，输入框被重建、
    //   光标丢失，剩下的字符就打不下去了（用户 2026-12-16 要"变成负数自动进负属性"，这里要手感）
    input.addEventListener('change', () => maybeFlip());

    /**
     * 数值的**符号**和这一行所在的列表相反时 → 让调用方把这一行搬到另一列
     *   · 正属性行填成负数 → 搬进负属性；负属性行填成正数 → 搬进正属性
     *   · **0 不动**（用户 2026-12-16）：0 既不算正也不算负，而且 0 本身是非法目标值（下面那条提示会说）
     *   · 判符号用**内部值**（求解器用的口径），不是界面上那个实际值
     */
    function maybeFlip() {
        if (!onFlip) return;
        const raw = input.value.trim();
        if (raw === '') return;
        const actual = Number(raw);
        if (!Number.isFinite(actual)) return;
        const internal = actualNumToAttrNum(prop, actual);
        if (!Number.isFinite(internal) || internal === 0) return;
        if (kind === 'pos' && internal < 0) onFlip(row, 'neg', propId, actual);
        else if (kind === 'neg' && internal > 0) onFlip(row, 'pos', propId, actual);
    }
    del.addEventListener('click', () => {
        const parent = row.parentNode;
        if (parent) parent.removeChild(row);
        renderEmptyNotice(container, kind);
        if (onRemove) onRemove(propId);
    });

    refreshRow(row, kind, getLevel());
    return row;
}

/** 刷新一行：提示文字 + ± 到边界了就把那一侧按钮禁用 */
function refreshRow(row, kind, level) {
    updateHint(row, level, kind);
    const id = rowPropId(row);
    const prop = PM[id];
    const input = row.querySelector('.calc-attr-num');
    if (!prop || !input) return;
    const rg = rangeOf(id, level);
    const raw = input.value.trim();
    const parsed = Number(raw);
    const internal = (raw !== '' && Number.isFinite(parsed)) ? actualNumToAttrNum(prop, parsed) : null;
    const steps = row.querySelectorAll('.calc-attr-step');
    if (steps.length < 2) return;
    steps[0].disabled = internal !== null && internal <= rg.mn;   // −
    steps[1].disabled = internal !== null && internal >= rg.mx;   // ＋
}

/** 列表空了就放一句提示（不然用户看不出这是空列表） */
export function renderEmptyNotice(container, kind) {
    if (!container) return;
    const hasRow = !!container.querySelector('.calc-attr-row');
    const notice = container.querySelector('.calc-attr-empty');
    if (hasRow) {
        if (notice) container.removeChild(notice);
        return;
    }
    if (notice) return;
    container.appendChild(make('p', 'calc-attr-empty', kind === 'pos'
        ? '尚未添加正属性，点击下方按钮从属性列表中选择。'
        : '未指定负属性，全部由程序自动选择。'));
}

/** 刷新一行的提示文字（该等级可填范围；不显示内部值） */
export function updateHint(row, level, kind) {
    const hint = row.querySelector('.calc-attr-hint');
    const id = rowPropId(row);
    const input = row.querySelector('.calc-attr-num');
    const raw = input.value.trim();
    hint.className = 'calc-attr-hint';
    const prop = PM[id];
    if (!prop) { hint.textContent = ''; return; }

    const rg = rangeOf(id, level);
    const mnA = attrNumToActualNum(prop, rg.mn), mxA = attrNumToActualNum(prop, rg.mx);
    const suffix = prop.isPercentage ? '%' : '';
    const rangeText = `取值范围 ${mnA}${suffix} ~ ${mxA > 0 ? '+' : ''}${mxA}${suffix}`;
    // 2026-12-18：范围这行平时不显示（见 CSS）⇒ 挂到数值框的 title 上，桌面端悬停也能看到
    input.title = rangeText;

    if (kind === 'neg' && rg.mn >= 0) {
        hint.className = 'calc-attr-hint is-bad';
        hint.textContent = `${propName(id)} 在该等级不能为负`;
        return;
    }
    if (raw === '') { hint.textContent = rangeText; return; }

    const actual = Number(raw);
    if (!Number.isFinite(actual) || !Number.isInteger(actual) || actual === 0) {
        hint.className = 'calc-attr-hint is-bad';
        hint.textContent = '请填入非零整数';
        return;
    }
    const internal = actualNumToAttrNum(prop, actual);
    const back = attrNumToActualNum(prop, internal);
    if (back !== actual) {
        hint.className = 'calc-attr-hint is-bad';
        hint.textContent = `${propName(id)} 不存在 ${actual}${suffix} 该取值（最接近为 ${back}${suffix}）；${rangeText}`;
        return;
    }
    if (actual > mxA || actual < mnA) {
        hint.className = 'calc-attr-hint is-bad';
        hint.textContent = `${actual}${suffix} 超出范围；${rangeText}`;
        return;
    }
    if (kind === 'neg' && actual > 0) {
        hint.className = 'calc-attr-hint is-bad';
        hint.textContent = '负属性不能为正；离开输入框后会自动移到正属性';
        return;
    }
    if (kind === 'pos' && actual < 0) {
        hint.className = 'calc-attr-hint is-bad';
        hint.textContent = '正属性不能为负；离开输入框后会自动移到负属性';
        return;
    }
    hint.textContent = rangeText;      // 不显示内部值（用户 2026-12-16）；措辞用「取值范围」
}

/** 等级变了：所有行的范围提示 + ± 边界状态都要重算 */
export function refreshAllHints(container, level) {
    if (!container) return;
    for (const row of container.querySelectorAll('.calc-attr-row')) {
        refreshRow(row, row.dataset.kind, level);
    }
}

/**
 * 等级 / 装备类型变了以后：把**超出新取值范围**的数值夹回范围（用户 2026-12-17）
 *   · 改等级会让「力量 +31」在 200 级变成非法值（该等级上限只有 20）—— 不夹的话行里立刻变红、
 *     点「开始计算」直接报错，得手改每一条；夹一下更顺手（`restoreRows` 读存档时也是这么干的）
 *   · 只动**越界**的行，没越界的一个数都不碰
 * @returns {number} 被夹过的行数
 */
export function clampRowsToRange(container, level) {
    if (!container) return 0;
    let changed = 0;
    for (const row of container.querySelectorAll('.calc-attr-row')) {
        const id = rowPropId(row);
        const prop = PM[id];
        const input = row.querySelector('.calc-attr-num');
        if (!prop || !input) continue;
        const raw = input.value.trim();
        if (raw === '') continue;
        const actual = Number(raw);
        if (!Number.isFinite(actual)) continue;
        const rg = rangeOf(id, level);
        const internal = actualNumToAttrNum(prop, actual);
        const clamped = Math.max(rg.mn, Math.min(rg.mx, internal));
        const clampedActual = attrNumToActualNum(prop, clamped);
        // 只在「夹完不一样」时改写（含"该取值不存在"的情况：落到最接近的合法值）
        const back = attrNumToActualNum(prop, internal);
        if (back === actual && clamped === internal) continue;
        input.value = String(clampedActual);
        changed++;
    }
    if (changed) refreshAllHints(container, level);
    return changed;
}

/**
 * 读出列表里的属性
 * @returns {{map:Object, errors:string[]}} map 是「属性 id → 内部值」
 */
export function readAttrRows(container, kind, level) {
    const map = {};
    const errors = [];
    if (!container) return { map, errors };
    const label = kind === 'pos' ? '正属性' : '负属性';
    for (const row of container.querySelectorAll('.calc-attr-row')) {
        const id = rowPropId(row);
        const raw = row.querySelector('.calc-attr-num').value.trim();
        if (!id) continue;
        const prop = PM[id];
        if (raw === '') { errors.push(`${label}「${propName(id)}」未填数值`); continue; }
        const actual = Number(raw);
        if (!Number.isFinite(actual) || !Number.isInteger(actual) || actual === 0) {
            errors.push(`${label}「${propName(id)}」的数值须为非零整数`); continue;
        }
        const internal = actualNumToAttrNum(prop, actual);
        const back = attrNumToActualNum(prop, internal);
        if (back !== actual) {
            errors.push(`${label}「${propName(id)}」不存在 ${actual} 该取值（最接近为 ${back}）`); continue;
        }
        const rg = rangeOf(id, level);
        if (internal > rg.mx || internal < rg.mn) {
            errors.push(`${label}「${propName(id)}」的 ${actual} 超出取值范围`); continue;
        }
        if (kind === 'neg' && internal > 0) { errors.push(`负属性「${propName(id)}」须填负数`); continue; }
        if (kind === 'pos' && internal < 0) { errors.push(`正属性「${propName(id)}」须填正数`); continue; }
        map[id] = internal;
    }
    return { map, errors };
}

/** 清空列表并放回空提示 */
export function resetAttrList(container, kind) {
    clear(container);
    renderEmptyNotice(container, kind);
}

/** 把光标放进某一行的数值框（刚加完属性就想直接打字） */
export function focusValue(row) {
    const input = row ? row.querySelector('.calc-attr-num') : null;
    if (input) input.focus();
}
