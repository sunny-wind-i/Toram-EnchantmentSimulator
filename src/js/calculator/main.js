/* ==========================================================================
   附魔计算器 · 主流程（初始化 + 事件绑定 + 运行/取消）
   --------------------------------------------------------------------------
   ⚠ 页面会被放进 MediaWiki 里，所以初始化要能被调用多次（幂等），
     而且所有元素都先判空再绑定 —— 元素缺失不能把整页初始化搞死。
   ========================================================================== */
import GameDefaults from '../modules/GameDefaults.js';
import { STRATEGY_INFO, DEFAULT_STRATEGIES } from '../solver/negStrategy.js';
import { el, clear, make, on, readInt } from './dom.js';
import {
    addAttrRow, renderEmptyNotice, readAttrRows, refreshAllHints, resetAttrList,
    pickedIds, rowPropId, focusValue, rangeOf, clampRowsToRange,
} from './attributes.js';
import { createPicker } from './picker.js';
import { createImportModal } from './importer.js';
import { createExportModal } from './exporter.js';
import { createMaterialModal, materialDefaults, normalizeMaterial, materialSummary } from './materialConditions.js';
import { loadSettings, saveSettings } from './storage.js';
import { propName, propLabel } from './format.js';
import { PM, attrNumToActualNum, actualNumToAttrNum } from '../solver/enchantModel.js';
import { buildBaseConfig, runScene1, runScene2, yieldToBrowser, P0_MAX, P0_MAX_LIMIT } from './solver.js';
import { renderScene1Result, renderScene2Result, renderText, mountResult } from './render.js';

/** 退潜策略的显示顺序（默认勾哪些由 DEFAULT_STRATEGIES 决定）
 *  ⚠ 2026-12-18：「尽量不使用备用属性」那套设定已取消（MP自回% 不再被特殊对待），
 *    改为这里一个显式开关「不退魔法自然回复%」（默认不勾）；
 *    同日用户要求把「不退物理相关 / 不退魔法相关」（原物理·魔法职业策略）**挪到最后** ⇒
 *    前面全是「不退…」系，物理/魔法那两条收尾 */
const STRATEGY_ORDER = ['general', 'noDoubleResist', 'noMpRecovery', 'noMpRecoveryRate', 'physical', 'magical'];
const MODE_HINT = {
    scene1: '输入正属性，自动选择负属性退潜，给出成功率最高的方案。负属性可留空、部分指定或全部指定。',
    // 场景② 的搜索上限可配置（用户 2026-12-18）⇒ 这句要跟着输入框里的值走，所以是函数不是字符串
    scene2: () => `输入正属性，反推达到 100% 稳附所需的最小初始潜力（搜索范围 1 ~ ${getP0Max()}）。给出的方案按「优化策略」挑选。`,
};

/** 场景②「潜力搜索上限」：读输入框（默认 200，夹到 1 ~ P0_MAX_LIMIT） */
function getP0Max() {
    return readInt(el('calcP0Max'), P0_MAX, 1, P0_MAX_LIMIT);
}
/** 玩家等级上限 / 黄字警告起点：都取 `GameDefaults`（用户 2026-12-18：310 放开到 500，≥320 给警告） */
const MAX_LEVEL = GameDefaults.MAX_PLAYER_LEVEL;
const LEVEL_WARN_FROM = GameDefaults.LEVEL_WARN_FROM;
/** 潜力类字段（装备初始潜力 / 基础装备潜力）的上限：导出码**版本 B** 起它们各占 2 字节 ⇒ 0~65535
 *  （用户 2026-12-18：原来是 1 字节只到 255，超过会被导出/存档压小；和模拟器保持一致） */
const POTENTIAL_MAX = 65535;

const state = {
    mode: 'scene1',
    running: false,
    token: null,
    lastPct: 0,
    inited: false,
    pickers: { pos: null, neg: null, black: null },
    groups: [],             // 自定义黑名单组：[{ name, ids:[...], enabled }] —— 存在 localStorage 里
    draft: null,            // 黑名单弹窗里正在编辑的草稿（点「完成」才写回组）
    blackNameInput: null,   // 弹窗里的「组名」输入框
    importModal: null,      // 「导入公式」弹窗
    exportModal: null,      // 「导出为…」弹窗
    materialModal: null,    // 「素材条件」弹窗
    // 素材条件（铁砧 / 锻冶 / 6 项理解技能 / 大师级强化技术II）—— 「素材优先」策略要用，存在 localStorage 里
    material: materialDefaults(),
};

/** 取消信号 */
class Cancelled extends Error {
    constructor() { super('已取消'); this.name = 'Cancelled'; }
}

function getLevel() {
    return readInt(el('calcPlayerLevel'), GameDefaults.PLAYER_LEVEL, GameDefaults.MIN_PLAYER_LEVEL, MAX_LEVEL);
}

/**
 * 玩家等级的黄字警告（用户 2026-12-18）：≥ LEVEL_WARN_FROM（320）时提示"超出已核对范围"。
 * 属性上下限是按等级公式外推的，超过国服当前上限 310 之后没有实测数据支撑。
 */
function refreshLevelWarn() {
    const box = el('calcLevelWarn');
    if (!box) return;
    const level = getLevel();
    const on = level >= LEVEL_WARN_FROM;
    box.classList.toggle('is-hidden', !on);
    box.textContent = on
        ? `⚠ 玩家等级 ${level} 已超过国服当前上限 ${GameDefaults.PLAYER_LEVEL}：属性上下限按等级公式外推，数值可能与国际服 / 未来版本的实际有出入，请自行核对。`
        : '';
}

function getMaxAttrs() {
    return readInt(el('calcMaxAttrs'), 8, 1, 8);
}

/**
 * 优化策略（单选、必选，默认「成功率达到 100% 后仍优化成功率」）
 *   · 仍优化成功率 → 线②（`requireR = Infinity`，成功率不封顶，一直往高里算）
 *   · 素材优先     → 线① + 素材：`requireR = 100`，到 100% 之后**先比总素材消耗、再比步数**
 *                    （素材条件见「素材条件」弹窗；`cfg.matOn` 一开，求解器的 key 就多一档 −素材）
 * ⚠ 2026-12-18（用户要求）：**① 与 ② 各一套单选、互不影响** —— 两个模式各记各的，
 *   在哪个模式里选就只影响那个模式的算法（DOM 上是两组 `name` 不同的 radio，切换模式只显示对应那组）。
 * 元素缺失时按默认值（仍优化成功率）走，不抛错。
 */
function optimizeRadioIds(mode) {
    return mode === 'scene2'
        ? ['calcOptimize2Rate', 'calcOptimize2Material']
        : ['calcOptimizeRate', 'calcOptimizeMaterial'];
}

/** 当前（或指定）模式的优化策略是否「素材优先」 */
function optimizeIsMaterial(mode = state.mode) {
    const radio = el(optimizeRadioIds(mode)[1]);
    return !!(radio && radio.checked);
}

/** 把某个模式的优化策略两个单选按「是否素材优先」回填（没存过 → 默认「仍优化成功率」） */
function applyOptimize(isMaterial, mode = state.mode) {
    const [rateId, matId] = optimizeRadioIds(mode);
    const rate = el(rateId);
    const mat = el(matId);
    if (rate) rate.checked = !isMaterial;
    if (mat) mat.checked = !!isMaterial;
}

function setStatus(text, isError) {
    const node = el('calcStatus');
    if (!node) return;
    node.textContent = text || '';
    node.className = isError ? 'calc-status is-error' : 'calc-status';
}

function setProgress(pct) {
    const bar = el('calcProgressBar');
    if (!bar) return;
    const p = Math.max(0, Math.min(100, pct));
    state.lastPct = Math.max(state.lastPct, p);
    bar.style.width = `${state.lastPct}%`;
}

/* ---------------------------- 场景② 的「潜力搜索尺」 ----------------------------
   给玩家看的（用户 2026-12-17）：一条 1~P₀上限 的数轴
     · **蓝色色带** = 还没排除的「可能是多少」区间 —— 每检验一次就平滑地缩窄
     · 轴上的小点 = 已检验的 P₀：绿 = 该 P₀ 有方案可达 100%，红 = 无法达到
     · 最后缩成一个点 + 竖线 = 答案
   ⚠ 文案口径（用户 2026-12-17）：这一块要说**书面话**（「搜索区间 / 已缩小到 / 可达 / 无法达到」），
     原来的「可能是」「就是 162」「能做到 / 做不到」「正在试着…」太口语，已被替换掉。
   ⚠ 以前这里还有一份「文字日志」+「查看详细过程」开关，用户 2026-12-17 说不需要了 ⇒ 已删掉，
     现在场景② 只留这把尺子（场景① 本来就只有进度条 + 状态行）。 */
const ruler = { on: false, p0Max: 0, lo: 1, hi: 0, dots: new Map() };

/** 场景② 求解器的事件 → 搜索尺（只在画尺子，不再写文字日志） */
function traceScene2Event(ev) {
    if (!ev || !ev.type) return;
    if (ev.type === 'probe-start') {
        setRulerNote(`正在检验 P₀=${ev.p0}`);
    } else if (ev.type === 'probe') {
        rulerProbe(ev.p0, ev.ok, ev);
    } else if (ev.type === 'bracket') {
        setRulerNote(`正在检验 P₀=${ev.mid}`);
    } else if (ev.type === 'selfcheck-start') {
        setRulerNote(`自检：复核 P₀=${ev.p0} 是否确实无法达到 100%`);
    } else if (ev.type === 'selfcheck') {
        if (ev.ok) setRulerNote(`自检通过：P₀=${ev.p0} 确实无法达到 100%`);
        else rulerProbe(ev.p0, true, { via: 'selfcheck', R: null, N: null });    // 自检发现它其实可行 → 上界收到这里
    } else if (ev.type === 'restart') {
        setRulerNote('扩大候选集范围后重新搜索');
    }
}

function rulerPct(p0) {
    const span = Math.max(1, ruler.p0Max - 1);
    return Math.max(0, Math.min(100, ((p0 - 1) / span) * 100));
}

function setRulerNote(text) {
    const note = el('calcRulerNote');
    if (note) note.textContent = text || '';
}

/** 区间文字：还没收敛到一点 →「搜索区间 a ~ b」；已收敛 →「已缩小到 x」
 *  ⚠ 收敛后不写「已确定为 x」—— 答案自检还可能把上界往下推（实测 113 → 106），
 *    「已缩小到」只陈述搜索区间当前的状态，不会把过程值说成定论。 */
function rulerRangeText() {
    return ruler.lo >= ruler.hi ? `已缩小到 ${ruler.lo}` : `搜索区间 ${ruler.lo} ~ ${ruler.hi}`;
}

/** 按当前 [lo, hi] 画色带与区间文字 */
function paintRuler() {
    const band = el('calcRulerBand');
    if (!band || !ruler.on) return;
    const left = rulerPct(ruler.lo);
    const right = rulerPct(ruler.hi);
    band.style.left = `${left}%`;
    band.style.width = `${Math.max(0.6, right - left)}%`;
    const range = el('calcRulerRange');
    if (range) range.textContent = rulerRangeText();
}

/** 在轴上打一个「已检验过的点」（同一个 P₀ 只留一个点，重新检验就改颜色） */
function rulerDot(p0, ok) {
    const track = el('calcRulerTrack');
    if (!track || !ruler.on) return;
    const key = String(p0);
    let dot = ruler.dots.get(key);
    if (!dot) {
        dot = make('span', 'calc-ruler-dot');
        dot.style.left = `${rulerPct(p0)}%`;
        track.appendChild(dot);
        ruler.dots.set(key, dot);
    }
    dot.className = `calc-ruler-dot ${ok ? 'is-ok' : 'is-bad'}`;
    dot.title = `P₀=${p0}：${ok ? '可达 100%' : '无法达到 100%'}`;
}

/** 一次检验的结果 → 收窄区间 + 打点 + 更新说明 */
function rulerProbe(p0, ok, ev) {
    if (!ruler.on) return;
    rulerDot(p0, ok);
    if (ok) ruler.hi = Math.min(ruler.hi, p0);
    else ruler.lo = Math.max(ruler.lo, p0 + 1);
    paintRuler();
    const span = rulerRangeText();
    if (ok && ev && ev.R) setRulerNote(`P₀=${p0}：可达 100%（单条成功率 ${ev.R}% ｜ ${ev.N} 步）→ ${span}`);
    else if (ok) setRulerNote(`P₀=${p0}：可达 100% → ${span}`);
    else if (ev && ev.via === 'necessary') setRulerNote(`P₀=${p0}：无法达到 100%（必要条件不满足）→ ${span}`);
    else setRulerNote(`P₀=${p0}：无法达到 100% → ${span}`);
}

/** 开跑时清空搜索尺（场景② 才显示） */
function resetRuler() {
    ruler.on = false; ruler.lo = 1; ruler.hi = 0; ruler.p0Max = 0;
    ruler.dots.clear();
    const box = el('calcRuler');
    if (box) box.classList.add('is-hidden');
    const track = el('calcRulerTrack');
    if (track) for (const d of [...track.querySelectorAll('.calc-ruler-dot, .calc-ruler-pin')]) track.removeChild(d);
}

/** 数轴刻度：上限变了刻度要跟着动（0 → 上界，均匀 5 个；上限很小时去重） */
function rulerTicks(max) {
    const raw = [1, Math.round(max / 4), Math.round(max / 2), Math.round((max * 3) / 4), max];
    return [...new Set(raw.filter(v => v >= 1 && v <= max))].sort((a, b) => a - b);
}

/**
 * 场景② 开跑：铺好搜索尺（数轴刻度 + 整段色带）
 * @param {number} p0Max 搜索上限（用户 2026-12-18：可配置，默认 200）
 */
function showRuler(p0Max) {
    const box = el('calcRuler');
    if (!box) return;
    const max = (Number.isFinite(p0Max) && p0Max >= 1) ? p0Max : P0_MAX;
    ruler.on = true; ruler.p0Max = max; ruler.lo = 1; ruler.hi = max;
    box.classList.remove('is-hidden');
    const scale = el('calcRulerScale');
    if (scale) {
        clear(scale);
        for (const v of rulerTicks(max)) {
            const tick = make('span', 'calc-ruler-tick', String(v));
            tick.style.left = `${rulerPct(v)}%`;
            scale.appendChild(tick);
        }
    }
    paintRuler();
    setRulerNote('搜索开始：先检验上限，再二分缩小范围');
}

/** 场景② 跑完：把答案钉在轴上 */
function finishRuler(result) {
    if (!ruler.on) return;
    const track = el('calcRulerTrack');
    if (result && result.ok && result.stable === false) {
        // 上限之内到不了 100%，但上限处有可行解（用户 2026-12-18）：不钉答案钉，把上限那个点标红并写清楚
        const bound = result.upperBound ?? ruler.p0Max;
        ruler.lo = 1; ruler.hi = bound;
        rulerDot(bound, false);
        paintRuler();
        setRulerNote(`初始潜力 ${bound} 内无法达到 100% 稳附`
            + (result.res ? `；初始潜力上限 ${bound} 处的最佳方案：单条成功率 ${result.res.R}%（${result.res.N} 步）` : ''));
        return;
    }
    if (result && result.ok) {
        ruler.lo = result.minP0; ruler.hi = result.minP0;
        rulerDot(result.minP0, true);
        if (track && !track.querySelector('.calc-ruler-pin')) {
            const pin = make('span', 'calc-ruler-pin');
            pin.style.left = `${rulerPct(result.minP0)}%`;
            track.appendChild(pin);
        }
        paintRuler();
        setRulerNote(`最小初始潜力 = ${result.minP0}${result.res ? `（${result.res.N} 步方案可达 100%）` : ''}`);
    } else {
        setRulerNote((result && result.note) || '搜索范围内未找到可行方案');
    }
}

function setRunning(running) {
    state.running = running;
    const runBtn = el('calcRun');
    const cancelBtn = el('calcCancel');
    if (runBtn) runBtn.disabled = running;
    if (cancelBtn) cancelBtn.disabled = !running;
}

/* ---------------------------- 初始化 ---------------------------- */

function initEquipmentTypes() {
    const sel = el('calcEquipmentType');
    if (!sel) return;
    clear(sel);
    for (const [value, label] of [['weapon', '武器'], ['armor', '身体装备']]) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        sel.appendChild(opt);
    }
}

function initDefaultValues() {
    const set = (id, value) => { const n = el(id); if (n) n.value = String(value); };
    set('calcPlayerLevel', GameDefaults.PLAYER_LEVEL);
    set('calcBasePotential', GameDefaults.BASE_EQUIPMENT_POTENTIAL);
    set('calcP0', GameDefaults.EQUIPMENT_POTENTIAL);
    const lvl = el('calcPlayerLevel');
    if (lvl) lvl.min = String(GameDefaults.MIN_PLAYER_LEVEL);
}

function initStrategies() {
    const box = el('calcStrategies');
    if (!box) return;
    clear(box);
    for (const key of STRATEGY_ORDER) {
        const info = STRATEGY_INFO[key] || key;
        const cut = info.indexOf('：');
        const nameRaw = cut >= 0 ? info.slice(0, cut) : info;
        const desc = cut >= 0 ? info.slice(cut + 1) : '';
        const name = nameRaw.replace(/（默认启用）/, '');

        const label = make('label', 'calc-strategy-item');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = key;
        cb.className = 'calc-strategy-cb';
        cb.checked = DEFAULT_STRATEGIES.includes(key);
        cb.addEventListener('change', refreshPickers);   // 策略变了 → 推荐退潜那批要重算
        const text = make('span', 'calc-strategy-text');
        text.appendChild(make('span', 'calc-strategy-name', name));
        if (desc) text.appendChild(make('span', 'calc-strategy-desc', desc));
        label.appendChild(cb);
        label.appendChild(text);
        box.appendChild(label);
    }
}

function selectedStrategies() {
    const box = el('calcStrategies');
    if (!box) return [...DEFAULT_STRATEGIES];
    const out = [];
    for (const cb of box.querySelectorAll('input[type="checkbox"]')) {
        if (cb.checked) out.push(cb.value);
    }
    return out;
}

function initModeSwitch() {
    const hint = el('calcModeHint');
    const modeHintText = (mode) => (typeof MODE_HINT[mode] === 'function' ? MODE_HINT[mode]() : MODE_HINT[mode]);
    if (hint) hint.textContent = modeHintText(state.mode);

    const apply = (mode) => {
        state.mode = mode;
        for (const m of ['scene1', 'scene2']) {
            const btn = el(m === 'scene1' ? 'calcModeScene1' : 'calcModeScene2');
            if (!btn) continue;
            const on_ = m === mode;
            btn.classList.toggle('is-on', on_);
            btn.setAttribute('aria-selected', on_ ? 'true' : 'false');
        }
        if (hint) hint.textContent = modeHintText(mode);
        // 场景2 里初始潜力是「未知数」，输入框没意义（反推的就是它）
        const p0Field = el('calcP0Field');
        if (p0Field) p0Field.classList.toggle('is-hidden', mode === 'scene2');
        // 反过来：场景② 才显示「潜力搜索上限」（用户 2026-12-18）
        const p0MaxField = el('calcP0MaxField');
        if (p0MaxField) p0MaxField.classList.toggle('is-hidden', mode !== 'scene2');
        // ⚠「优化策略」在场景② **也显示**（用户 2026-12-18）：最小初始潜力本身与它无关，
        //   但摊出来的那套方案按它挑 ⇒ 和场景① 在同一 P₀、同一策略下给出的是同一套方案
        // 两组单选各管一个模式（用户 2026-12-18）：只显示当前模式那一组
        const g1 = el('calcOptimize1');
        if (g1) g1.classList.toggle('is-hidden', mode !== 'scene1');
        const g2 = el('calcOptimize2');
        if (g2) g2.classList.toggle('is-hidden', mode !== 'scene2');
        setStatus('', false);
    };
    on(el('calcModeScene1'), 'click', () => { apply('scene1'); persistSettings(); });
    on(el('calcModeScene2'), 'click', () => { apply('scene2'); persistSettings(); });
    apply(state.mode);
    // 上限输入框改了 → 模式说明里那句「搜索范围 1 ~ N」跟着变；越界值夹回后写回框里
    // （填 999 就是 255、填 0 就是 1 —— 其余输入框是按读取时夹的，只有这里顺手写回，免得用户以为生效了别的数）
    on(el('calcP0Max'), 'change', () => {
        const inp = el('calcP0Max');
        if (inp) inp.value = String(getP0Max());
        if (hint) hint.textContent = modeHintText(state.mode);
    });
}

/* ---------------------------- 属性列表 + 选择面板 ---------------------------- */

function listOf(kind) {
    return el(kind === 'pos' ? 'calcPosList' : 'calcNegList');
}

function refreshPickers() {
    for (const key of ['pos', 'neg', 'black']) {
        if (state.pickers[key]) state.pickers[key].refresh();
    }
}

/** 不能再选的原因（已经从这边选了的不算"被挡"，那是可以点掉取消的） */
function blockedReason(kind, id) {
    const other = listOf(kind === 'pos' ? 'neg' : 'pos');
    if (pickedIds(other).includes(id)) {
        return kind === 'pos' ? '已用于负属性' : '已用于正属性';
    }
    const total = pickedIds(listOf('pos')).length + pickedIds(listOf('neg')).length;
    if (total >= getMaxAttrs()) return '已达词条上限';
    return null;
}

/* ---------------------------- 自定义黑名单组 ---------------------------- */

/**
 * 黑名单**成组**（和上面那排退潜策略一样是方块勾选）：
 *   · 一个组 = { name, ids: [属性 id], enabled }
 *   · 勾上的组里那些属性**不会被自动选作负属性**（手动指定的负属性不受影响）
 *   · 每个启用的组作为一条「自定义策略」`{ ids: [...] }` 并进 strategies ——
 *     求解器的 `bannedAttributes` 本来就支持这种写法（与内置策略取并集）
 *   · 新建/编辑都走同一个弹窗：**先起组名、再挑属性**，点「完成」才真正落盘（点 × 就是放弃）
 *   · ⚠ 挑属性时**不看**正/负属性已经选了什么（用户 2026-12-16）：黑名单是「以后别再自动选我」，
 *     跟当前这一题填了哪些属性无关 → 黑名单弹窗的 `isBlocked` 永远返回 null。
 */

/** 下一个组名：黑名单 N（N = 现有最大编号 + 1，删了中间那个也不会重名） */
function nextGroupName() {
    let max = 0;
    for (const g of state.groups) {
        const m = /黑名单\s*(\d+)/.exec(g.name || '');
        if (m) max = Math.max(max, Number(m[1]));
    }
    return `黑名单 ${max + 1}`;
}

/** 正在编辑的草稿（弹窗里的改动都先落在它身上，点「完成」才写回真正的组） */
function startDraft(group) {
    return group
        ? { name: group.name, ids: [...group.ids], enabled: group.enabled, original: group }
        : { name: nextGroupName(), ids: [], enabled: true, original: null };
}

function openBlackEditor(group) {
    state.draft = startDraft(group);
    if (state.blackNameInput) state.blackNameInput.value = state.draft.name;
    const picker = state.pickers.black;
    if (!picker) return;
    for (const key of ['pos', 'neg']) {
        const other = state.pickers[key];
        if (other && other.isOpen) other.close();
    }
    picker.open();
}

/** 面板里点了一下属性 → 加进/移出草稿 */
function toggleDraftAttr(id) {
    const draft = state.draft;
    if (!draft) return;
    if (draft.ids.includes(id)) {
        draft.ids = draft.ids.filter(x => x !== id);
    } else {
        draft.ids = [...draft.ids, id];
    }
    refreshPickers();
}

/** 点「完成」：把草稿写回（新建就 push，编辑就原地改） */
function commitDraft() {
    const draft = state.draft;
    state.draft = null;
    if (!draft) return;
    const name = (state.blackNameInput && state.blackNameInput.value.trim()) || draft.name || '黑名单';
    if (draft.original) {
        draft.original.name = name;
        draft.original.ids = [...draft.ids];
    } else {
        state.groups.push({ name, ids: [...draft.ids], enabled: draft.enabled !== false });
    }
    renderBlackGroups();
    refreshPickers();
    persistSettings();
}

function cancelDraft() {
    state.draft = null;
    refreshPickers();
}

function removeGroup(group) {
    state.groups = state.groups.filter(g => g !== group);
    if (state.draft && state.draft.original === group) state.draft = null;
    renderBlackGroups();
    refreshPickers();
    persistSettings();
}

/** 组卡片上的属性摘要（「回避、HP自回、物防%」——百分比属性必须带 %，不然和同名的那条分不清） */
function groupSummary(ids) {
    if (!ids.length) return '还没有属性';
    const names = ids.map(propLabel);
    if (names.length <= 8) return names.join('、');
    return `${names.slice(0, 8).join('、')} 等 ${names.length} 条`;
}

function renderBlackGroups() {
    const box = el('calcBlackGroups');
    if (!box) return;
    clear(box);
    if (!state.groups.length) {
        box.appendChild(make('p', 'calc-attr-empty', '还没有黑名单组 —— 点右上角「＋ 新建黑名单组」。'));
        return;
    }
    state.groups.forEach((group) => {
        // 和上面那排退潜策略同一套方块卡：左边勾选 + 名字/摘要，右边两个小按钮
        const card = make('div', 'calc-black-card');
        if (!group.enabled) card.classList.add('is-off');

        const label = make('label', 'calc-black-card-main');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = !!group.enabled;
        cb.addEventListener('change', () => {
            group.enabled = cb.checked;
            card.classList.toggle('is-off', !group.enabled);
            persistSettings();
        });
        label.appendChild(cb);
        const text = make('span', 'calc-black-card-text');
        text.appendChild(make('span', 'calc-black-card-name', group.name));
        text.appendChild(make('span', 'calc-black-card-desc', groupSummary(group.ids)));
        label.appendChild(text);
        card.appendChild(label);

        const acts = make('div', 'calc-black-actions');
        const editBtn = make('button', 'calc-black-mini', '编辑');
        editBtn.type = 'button';
        editBtn.title = '修改组名和属性';
        editBtn.addEventListener('click', () => openBlackEditor(group));
        const delBtn = make('button', 'calc-black-mini calc-black-drop', '删除');
        delBtn.type = 'button';
        delBtn.title = '删除这个黑名单组';
        delBtn.addEventListener('click', () => removeGroup(group));
        acts.appendChild(editBtn);
        acts.appendChild(delBtn);
        card.appendChild(acts);

        box.appendChild(card);
    });
}

/** 面板里点了一下属性：没选过就加一行，选过就把那行删掉（同模拟器的即时生效） */
function toggleProperty(kind, id) {
    const list = listOf(kind);
    if (!list) return;
    const existing = [...list.querySelectorAll('.calc-attr-row')].find(r => rowPropId(r) === id);
    if (existing) {
        const del = existing.querySelector('.calc-attr-del');
        if (del) del.click();          // 复用删除逻辑（会顺带刷新面板 + 存设置）
        return;
    }
    if (blockedReason(kind, id)) return;
    const notice = list.querySelector('.calc-attr-empty');
    if (notice) list.removeChild(notice);
    const row = addAttrRow(list, kind, id, {}, getLevel, onRowRemoved, persistSettings, moveRowAcross);
    // 桌面上把光标放进数值框（加完就能直接打字）；触屏不抢焦点 ——
    // 否则键盘一弹、页面滚到输入框那边，面板被顶走，连加几条属性就很难受。
    // ⚠ 再加一条：**只在输入框已经完整可见时才聚焦** —— 否则 focus() 会把页面滚下去，
    //   上面的属性面板跟着跳走（用户 2026-12-16 反馈的抖动）。
    const finePointer = typeof window !== 'undefined' && window.matchMedia
        && window.matchMedia('(pointer: fine)').matches;
    const input = row ? row.querySelector('.calc-attr-num') : null;
    const rect = input ? input.getBoundingClientRect() : null;
    const inView = !!rect && rect.top >= 0 && rect.bottom <= (window.innerHeight || 0);
    if (finePointer && inView) focusValue(row);
    refreshPickers();
    persistSettings();
}

/** 某一行被删掉之后：面板刷勾 + 存设置 */
function onRowRemoved() {
    refreshPickers();
    persistSettings();
}

/**
 * 一行的数值符号变反了 → 连值一起搬到另一列（用户 2026-12-16）：
 *   正属性填成负数 ⇒ 进负属性列表；负属性填成正数 ⇒ 进正属性列表；**0 不动**（不会走到这里）
 * ⚠ 两列本来就互斥（选择面板里已挡），但恢复存档 / 导入公式这种旁路仍可能撞上 → 目标列已有同一条时只删不加。
 */
function moveRowAcross(row, toKind, propId, actual) {
    // ⚠ 第二参数是**目标**列表的 kind（attributes.js 传的是"该搬去哪"，不是"原来在哪"）——
    //   一开始写反了：正属性填成负数时会"搬"回正属性（自己搬自己），探测脚本抓到的
    const fromKind = toKind === 'pos' ? 'neg' : 'pos';
    const from = listOf(fromKind);
    const to = listOf(toKind);
    if (!from || !to) return;
    const parent = row && row.parentNode;
    if (parent) parent.removeChild(row);
    renderEmptyNotice(from, fromKind);
    if (!pickedIds(to).includes(propId)) {
        addRowClamped(to, toKind, propId, actual);
    }
    refreshPickers();
    persistSettings();
    const label = toKind === 'pos' ? '正属性' : '负属性';
    setStatus(`「${propName(propId)}」的符号与所在列表相反，已移到${label}`, false);
}

function initAttrLists() {
    const posList = el('calcPosList');
    const negList = el('calcNegList');
    if (posList) resetAttrList(posList, 'pos');
    if (negList) resetAttrList(negList, 'neg');

    const equipValue = () => (el('calcEquipmentType') && el('calcEquipmentType').value) || 'weapon';
    // 三个弹窗共用同一套属性面板：正属性 / 负属性 / 黑名单（后两个都是「退潜面板」，过滤规则一样）
    state.pickers.pos = createPicker({
        panel: el('calcPosPicker'),
        kind: 'pos',
        getLevel,
        getEquipmentType: equipValue,
        getStrategies: selectedStrategies,
        isPicked: (id) => pickedIds(listOf('pos')).includes(id),
        isBlocked: (id) => blockedReason('pos', id),
        onToggle: (id) => toggleProperty('pos', id),
    });
    state.pickers.neg = createPicker({
        panel: el('calcNegPicker'),
        kind: 'neg',
        getLevel,
        getEquipmentType: equipValue,
        getStrategies: selectedStrategies,
        isPicked: (id) => pickedIds(listOf('neg')).includes(id),
        isBlocked: (id) => blockedReason('neg', id),
        onToggle: (id) => toggleProperty('neg', id),
    });
    // 黑名单弹窗：头部下面多一行「组名」输入框；点完成才落盘，点 × 就是放弃
    const nameRow = make('div', 'calc-picker-namerow');
    nameRow.appendChild(make('span', 'calc-picker-namelabel', '组名'));
    const nameInput = make('input', 'calc-input calc-picker-nameinput');
    nameInput.type = 'text';
    nameInput.maxLength = 24;
    nameInput.placeholder = '给这个黑名单组起个名字';
    nameInput.setAttribute('aria-label', '黑名单组名');
    nameRow.appendChild(nameInput);
    state.blackNameInput = nameInput;

    state.pickers.black = createPicker({
        panel: el('calcBlackPicker'),
        kind: 'neg',
        title: '黑名单组',
        extraTop: nameRow,
        getLevel,
        getEquipmentType: equipValue,
        getStrategies: selectedStrategies,
        // 编辑中的内容都在 state.draft 里（新建/编辑都先起草稿）
        isPicked: (id) => !!(state.draft && state.draft.ids.includes(id)),
        // 黑名单组挑属性不受「正/负属性已经选了什么」影响（用户 2026-12-16）→ 没有置灰项
        isBlocked: () => null,
        onToggle: (id) => toggleDraftAttr(id),
        onDone: () => commitDraft(),
        onCancel: () => cancelDraft(),
    });

    const bindOpen = (key, btnId) => {
        const btn = el(btnId);
        on(btn, 'click', () => {
            const mine = state.pickers[key];
            if (!mine) return;
            // 一次只开一个弹窗
            for (const otherKey of ['pos', 'neg', 'black']) {
                const other = state.pickers[otherKey];
                if (otherKey !== key && other && other.isOpen) other.close();
            }
            mine.open();
        });
    };
    bindOpen('pos', 'calcAddPos');
    bindOpen('neg', 'calcAddNeg');
    on(el('calcAddBlackGroup'), 'click', () => openBlackEditor(null));   // 新建：先去弹窗里起名+挑属性

    // 「清空」：把那一列属性全删掉（不弹确认 —— 重新挑很快）
    const bindClear = (kind, btnId) => {
        on(el(btnId), 'click', () => {
            const list = listOf(kind);
            if (!list) return;
            resetAttrList(list, kind);
            refreshPickers();
            persistSettings();
        });
    };
    bindClear('pos', 'calcClearPos');
    bindClear('neg', 'calcClearNeg');

    renderBlackGroups();

    const levelInput = el('calcPlayerLevel');
    on(levelInput, 'change', () => {
        const level = getLevel();
        // 越界值写回输入框（200~500）：填 600 就是 500，别让框里和实际生效的对不上（用户 2026-12-18）
        if (levelInput && String(levelInput.value) !== String(level)) levelInput.value = String(level);
        // ⚠ 等级一变，原来填的数值可能超出新范围（31 级上限随等级变）→ 先夹回来，再刷提示，
        //   不然行里立刻变红、点开始还得逐个手改（用户 2026-12-17）
        const clamped = clampRowsToRange(posList, level) + clampRowsToRange(negList, level);
        refreshAllHints(posList, level);
        refreshAllHints(negList, level);
        refreshPickers();
        persistSettings();
        refreshLevelWarn();           // ≥320 的黄字警告（用户 2026-12-18）
        if (clamped) setStatus(`已按新等级把 ${clamped} 条超出范围的数值夹回取值范围`, false);
    });
    const maxAttrsInput = el('calcMaxAttrs');
    on(maxAttrsInput, 'change', () => { refreshPickers(); persistSettings(); });
    // 装备类型 / 退潜策略一变，「推荐退潜」那批属性也会变 → 面板要重画
    const equipInput = el('calcEquipmentType');
    on(equipInput, 'change', () => {
        const level = getLevel();
        const clamped = clampRowsToRange(posList, level) + clampRowsToRange(negList, level);
        refreshAllHints(posList, level);
        refreshAllHints(negList, level);
        refreshPickers();
        persistSettings();
        if (clamped) setStatus(`已按当前条件把 ${clamped} 条超出范围的数值夹回取值范围`, false);
    });
}

/* ---------------------------- 收集输入 ---------------------------- */

function collectInputs() {
    const level = getLevel();
    const posList = el('calcPosList');
    const negList = el('calcNegList');
    const pos = readAttrRows(posList, 'pos', level);
    const neg = readAttrRows(negList, 'neg', level);

    const errors = [...pos.errors, ...neg.errors];
    for (const id of Object.keys(neg.map)) {
        if (id in pos.map) errors.push(`「${propName(id)}」同时出现在正属性与负属性中`);
    }
    const target = { ...pos.map, ...neg.map };
    if (Object.keys(target).length === 0) errors.push('请至少添加一条属性（正属性，或指定的负属性）');

    const maxAttrs = getMaxAttrs();
    if (Object.keys(target).length > maxAttrs) {
        errors.push(`已选 ${Object.keys(target).length} 条属性，超出词条上限 ${maxAttrs}`);
    }

    const equipmentType = (el('calcEquipmentType') && el('calcEquipmentType').value) || 'weapon';
    const basePotential = readInt(el('calcBasePotential'), GameDefaults.BASE_EQUIPMENT_POTENTIAL, 1, POTENTIAL_MAX);
    const P0 = readInt(el('calcP0'), GameDefaults.EQUIPMENT_POTENTIAL, 1, POTENTIAL_MAX);
    const materialFirst = optimizeIsMaterial();      // 优化策略 = 素材优先

    return {
        errors, target, level, maxAttrs, equipmentType, basePotential, P0, materialFirst,
        strategies: usedStrategies(),
        material: { ...normalizeMaterial(state.material), materialOn: materialFirst },
        cond: {
            equipmentLabel: equipmentType === 'armor' ? '防具' : '武器',
            P0, basePotential, equipmentType, playerLevel: level,
            material: normalizeMaterial(state.material),
        },
    };
}

/** 交给求解器的策略表 = 勾选的内置策略 + **每个启用的黑名单组**（`{ids:[...]}` 求解器本来就认） */
function usedStrategies() {
    const list = selectedStrategies();
    for (const group of state.groups) {
        if (group.enabled && group.ids.length) list.push({ ids: [...group.ids] });
    }
    return list;
}

/* ---------------------------- 本地存储 ---------------------------- */

/** 把某个列表里的行读成可存的样子（属性 id + **实际值**，就是输入框里那个数） */
function collectRows(container) {
    if (!container) return [];
    const out = [];
    for (const row of container.querySelectorAll('.calc-attr-row')) {
        const id = rowPropId(row);
        const raw = row.querySelector('.calc-attr-num').value.trim();
        const v = Number(raw);
        if (!id || raw === '' || !Number.isFinite(v) || v === 0) continue;
        out.push({ id, v });
    }
    return out;
}

/** 加一行「按当前等级夹过范围」的属性（恢复存档 / 导入公式都用它，免得进来一个越界值） */
function addRowClamped(container, kind, id, v) {
    const prop = PM[id];
    if (!prop) return null;
    const rg = rangeOf(id, getLevel());
    if (!rg) return null;
    const internal = Math.max(rg.mn, Math.min(rg.mx, actualNumToAttrNum(prop, v)));
    const actual = attrNumToActualNum(prop, internal);
    if (!actual) return null;
    return addAttrRow(container, kind, id, { actual }, getLevel, onRowRemoved, persistSettings, moveRowAcross);
}

/** 把存下来的行放回列表里（用户 2026-12-16：选的属性也要记住） */
function restoreRows(container, kind, rows) {
    if (!container || !Array.isArray(rows)) return;
    for (const r of rows) {
        if (!r) continue;
        const v = Number(r.v);
        if (!Number.isFinite(v) || v === 0) continue;
        addRowClamped(container, kind, r.id, v);
    }
    renderEmptyNotice(container, kind);
}

/* ---------------------------- 导入公式 ---------------------------- */

/** 把「导入公式」解析出来的东西填进计算器（覆盖当前的条件与属性） */
function applyImportedFormula(r) {
    const setValue = (id, value) => { const n = el(id); if (n && value !== undefined && value !== null) n.value = String(value); };
    const equip = el('calcEquipmentType');
    if (equip && (r.equipmentType === 'weapon' || r.equipmentType === 'armor')) equip.value = r.equipmentType;
    if (Number.isFinite(r.playerLevel)) {
        setValue('calcPlayerLevel', Math.max(GameDefaults.MIN_PLAYER_LEVEL, Math.min(MAX_LEVEL, r.playerLevel)));
    }
    if (Number.isFinite(r.equipmentPotential)) setValue('calcP0', Math.max(1, Math.min(POTENTIAL_MAX, r.equipmentPotential)));
    if (Number.isFinite(r.baseEquipmentPotential)) setValue('calcBasePotential', Math.max(1, Math.min(POTENTIAL_MAX, r.baseEquipmentPotential)));
    // 词条上限至少要装得下导入的属性
    const need = (r.pos ? r.pos.length : 0) + (r.neg ? r.neg.length : 0);
    if (need > getMaxAttrs()) setValue('calcMaxAttrs', Math.min(8, need));
    // 公式里带的素材条件 → 填进「角色设定」（不然显示的总素材消耗会和原公式对不上）
    if (r.material) {
        state.material = normalizeMaterial({
            anvilLevel: r.material.anvilLevel,
            smithingLevel: r.material.smithingLevel,
            masterEnhancement2Level: r.material.masterEnhancement2Level,
            understandingSkills: r.material.understandingSkills,
        });
        // 按钮摘要（含基础装备潜力 / 词条上限）由下面 persistSettings() 里的 refreshMatBtnTitle() 刷新
    }

    const posList = el('calcPosList');
    const negList = el('calcNegList');
    resetAttrList(posList, 'pos');
    resetAttrList(negList, 'neg');
    // 装备类型 / 等级刚改过 → 夹范围用的是新条件，所以顺序必须是「先改条件再加行」
    for (const row of (r.pos || [])) addRowClamped(posList, 'pos', row.id, row.v);
    for (const row of (r.neg || [])) addRowClamped(negList, 'neg', row.id, row.v);
    renderEmptyNotice(posList, 'pos');
    renderEmptyNotice(negList, 'neg');
    refreshPickers();
    persistSettings();
    refreshLevelWarn();               // 导入的等级可能是 ≥320（用户 2026-12-18）
    setStatus(`已导入公式：${r.steps} 步 ｜ ${(r.pos || []).length} 条正属性 ｜ ${(r.neg || []).length} 条负属性`, false);
}

/** 要记住的东西：初始条件 + 退潜策略 + 自定义黑名单组 + 当前模式 + **已选的正/负属性** */
function collectSettings() {
    const equip = el('calcEquipmentType');
    return {
        equipmentType: (equip && equip.value) || 'weapon',
        playerLevel: getLevel(),
        basePotential: readInt(el('calcBasePotential'), GameDefaults.BASE_EQUIPMENT_POTENTIAL, 1, POTENTIAL_MAX),
        P0: readInt(el('calcP0'), GameDefaults.EQUIPMENT_POTENTIAL, 1, POTENTIAL_MAX),
        p0Max: getP0Max(),
        maxAttrs: getMaxAttrs(),
        // 优化策略：`optimize` = 场景① 的（新字段，'rate' | 'material'）；`optimize2` = 场景② 的（2026-12-18 起独立）；
        // `preferMinSteps` 继续写，一是兼容老版本页面读到的数据，二是老数据里只有它（true ⇒ 素材优先线的前身）
        optimize: optimizeIsMaterial('scene1') ? 'material' : 'rate',
        optimize2: optimizeIsMaterial('scene2') ? 'material' : 'rate',
        preferMinSteps: optimizeIsMaterial('scene1'),
        material: normalizeMaterial(state.material),
        strategies: selectedStrategies(),
        groups: state.groups.map(g => ({ name: g.name, ids: [...g.ids], enabled: !!g.enabled })),
        mode: state.mode,
        pos: collectRows(el('calcPosList')),
        neg: collectRows(el('calcNegList')),
    };
}

function persistSettings() {
    saveSettings(collectSettings());
    refreshMatBtnTitle();
}

/**
 * 「角色设定」按钮的悬停摘要
 * ⚠ 弹窗里现在除了素材条件，还放着「基础装备潜力」「词条上限」（用户 2026-12-17）——
 *   这两个不放正文摘要，但写进 title，免得没人知道它们在弹窗里
 */
function refreshMatBtnTitle() {
    const btn = el('calcMatBtn');
    if (!btn) return;
    const base = readInt(el('calcBasePotential'), GameDefaults.BASE_EQUIPMENT_POTENTIAL, 1, POTENTIAL_MAX);
    btn.title = `${materialSummary(state.material)} ｜ 基础装备潜力 ${base} ｜ 词条上限 ${getMaxAttrs()}`;
}

/** 把存下来的设置套回去（读不到的字段一律保持默认值，不报错） */
function applySettings(saved) {
    if (!saved) return;
    const setValue = (id, value) => { const n = el(id); if (n && value !== undefined && value !== null) n.value = String(value); };
    const equip = el('calcEquipmentType');
    if (equip && (saved.equipmentType === 'weapon' || saved.equipmentType === 'armor')) equip.value = saved.equipmentType;
    setValue('calcPlayerLevel', saved.playerLevel);
    setValue('calcBasePotential', saved.basePotential);
    setValue('calcP0', saved.P0);
    setValue('calcP0Max', saved.p0Max);
    setValue('calcMaxAttrs', saved.maxAttrs);
    // 优化策略：优先读新字段 `optimize`，没有就退回老的 `preferMinSteps`（v2 数据）
    const savedMaterial1 = saved.optimize === 'material' || (!saved.optimize && !!saved.preferMinSteps);
    applyOptimize(savedMaterial1, 'scene1');
    // 场景② 是 2026-12-18 才独立出来的字段；老存档没有 `optimize2` ⇒ 跟场景① 同值（和以前一致）
    applyOptimize(saved.optimize2 !== undefined ? saved.optimize2 === 'material' : savedMaterial1, 'scene2');
    // 素材条件（铁砧 / 锻冶 / 理解技能 / 大师级强化技术II）
    state.material = normalizeMaterial(saved.material);

    const box = el('calcStrategies');
    if (box && Array.isArray(saved.strategies)) {
        const want = new Set(saved.strategies.filter(s => typeof s === 'string'));
        for (const cb of box.querySelectorAll('input[type="checkbox"]')) {
            cb.checked = want.has(cb.value);
        }
    }
    if (Array.isArray(saved.groups)) {
        state.groups = saved.groups
            .filter(g => g && Array.isArray(g.ids))
            .map(g => ({
                name: typeof g.name === 'string' && g.name ? g.name : '黑名单',
                ids: g.ids.filter(id => PM[id]),        // 只认认识的属性 id
                enabled: g.enabled !== false,
            }));
    }
    if (saved.mode === 'scene1' || saved.mode === 'scene2') state.mode = saved.mode;
}

/* ---------------------------- 运行 ---------------------------- */

/**
 * 进度文案
 *   · `phase === 'single'`（场景① 逐个候选精算，`chooseNegativesAsync` 传出来的内部相位名）
 *     → **不把 'single' 这种内部代号写到界面上**（用户 2026-12-16 反馈），只报进度数字
 *   · 场景② 的 phase 本身就是中文说明（「试 P₀=120（严格层）」/「二分区间 [1, 200]」/「自检 P₀=…」）→ 直接用
 */
function progressText(done, total, phase) {
    if (!phase || phase === 'single') return `正在精算 ${done}/${total} 个候选`;
    return `正在计算　${phase}`;
}

/**
 * 算完了：结果面板要是还在屏幕外就平滑滚过去
 * （手机上「计算结果」在输入面板下面很远，不滚的话用户以为没反应；已经看得见就不动，免得跳）
 */
function revealResult(panel) {
    if (!panel || typeof panel.scrollIntoView !== 'function') return;
    const rect = panel.getBoundingClientRect();
    const vh = (typeof window !== 'undefined' && window.innerHeight) || 0;
    if (vh && rect.top >= 0 && rect.top < vh * 0.65) return;      // 已经看得见
    try { panel.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    catch (e) { try { panel.scrollIntoView(); } catch (e2) { /* 忽略 */ } }
}

async function run() {
    if (state.running) return;
    const input = collectInputs();
    if (input.errors.length) {
        setStatus(input.errors[0], true);
        return;
    }

    const token = { cancelled: false };
    state.token = token;
    state.lastPct = 0;
    setProgress(0);
    setRunning(true);
    setStatus('正在计算…', false);

    // ⚠ 一按「开始计算」就把上一次的结果清掉（用户 2026-12-16）：不清的话，算的过程中下面还挂着旧结果，
    //   容易把上一轮的方案当成这一轮的（尤其是取消/出错时）。
    const panel = el('calcResultPanel');
    const body = el('calcResultBody');
    if (body) clear(body);
    if (panel) panel.classList.add('is-hidden');
    resetRuler();
    const t0 = Date.now();

    const yieldFn = async () => {
        if (token.cancelled) throw new Cancelled();
        await yieldToBrowser();
    };
    const onProgress = (done, total, phase) => {
        if (total > 0) setProgress((done / total) * 100);
        setStatus(progressText(done, total, phase), false);
    };

    // 场景② 的搜索上限：用户可在「初始条件」里改（用户 2026-12-18，默认 200）
    const p0Max = getP0Max();
    const ctx = {
        cond: input.cond,
        p0Max,
        // 方案卡片上的「导出」→ 打开导出弹窗（和模拟器的导出一样：代码 / 布偶格式）
        onExport: (info) => { if (state.exportModal) state.exportModal.open(info); },
    };

    try {
        if (state.mode === 'scene1') {
            const cfg = buildBaseConfig({
                equipmentType: input.equipmentType,
                playerLevel: input.level,
                basePotential: input.basePotential,
                P0: input.P0,
                // ⚠ 素材条件 + 「素材优先」开关（cfg.matOn）都在 material 里 —— 求解器看到 matOn
                //   就会把「−总素材消耗」放进目标函数的第二档
                material: input.material,
            });
            const result = await runScene1({
                target: input.target,
                cfg,
                strategies: input.strategies,
                maxAttrs: input.maxAttrs,
                materialFirst: input.materialFirst,
                yieldFn,
                onProgress,
            });
            mountResult(panel, body, renderScene1Result(result, ctx));
            revealResult(panel);
            setStatus(result.ok ? `计算完成（${((Date.now() - t0) / 1000).toFixed(1)} s）` : (result.note || '未找到可用方案'), !result.ok);
        } else {
            const cfgBase = buildBaseConfig({
                equipmentType: input.equipmentType,
                playerLevel: input.level,
                basePotential: input.basePotential,
                P0: input.P0,
                // 场景2 只反推最小初始潜力，**不按素材排序**（素材条件还是要给：结果显示/方案文本要用）
                material: { ...input.material, materialOn: false },
            });
            showRuler(p0Max);             // 场景② 才铺「潜力搜索尺」（数轴 + 缩窄色带 + 探针点）
            const result = await runScene2({
                target: input.target,
                cfgBase,
                strategies: input.strategies,
                maxAttrs: input.maxAttrs,
                p0Max,
                materialFirst: input.materialFirst,   // 摊出来的方案按同一个「优化策略」口径挑
                yieldFn,
                onProgress,
                onLog: traceScene2Event,      // 二分探针、区间收窄、自检 → 一行行写进「详细过程」
            });
            mountResult(panel, body, renderScene2Result(result, ctx));
            finishRuler(result);          // 把答案钉在数轴上
            revealResult(panel);
            setStatus(result.ok
                ? `计算完成（${((Date.now() - t0) / 1000).toFixed(1)} s）`
                : (result.note || '未找到答案'), !result.ok);
        }
        setProgress(100);
    } catch (e) {
        if (e instanceof Cancelled) {
            setStatus('已取消', false);
            if (body && !body.firstChild) mountResult(panel, body, renderText('已取消计算。'));
        } else {
            console.error('[附魔计算器] 计算出错', e);
            setStatus(`计算出错：${e && e.message ? e.message : e}`, true);
            if (body) mountResult(panel, body, renderText(`计算出错：${e && e.message ? e.message : e}`, true));
        }
    } finally {
        setRunning(false);
        state.token = null;
    }
}

/** 初始化（可重复调用 —— 用 inited 防止重复绑事件） */
export function initializeCalculator() {
    if (state.inited) return;
    if (!el('calcRun')) return;            // 页面上没有计算器的 DOM（比如别的页面）→ 什么都不做
    state.inited = true;

    initEquipmentTypes();
    initDefaultValues();
    initStrategies();
    // 先建「角色设定」弹窗，再套用存下来的设置 ——
    // ⚠ 顺序要紧：「基础装备潜力」「词条上限」两个输入框现在**建在这个弹窗里**（用户 2026-12-17），
    //   applySettings 里的 setValue 得先能找到它们，不然刷新后这两个值读不回来
    state.materialModal = createMaterialModal({
        panel: el('calcMatModal'),
        getValues: () => state.material,
        onApply: (values) => {
            state.material = normalizeMaterial(values);
            persistSettings();
            refreshMatBtnTitle();
        },
    });
    // 先套用上次存下来的设置（装备条件 / 策略 / 黑名单 / 模式），再建面板 ——
    // 面板要用到「装备类型 + 策略」去算推荐退潜，顺序反了会先画一遍错的
    const saved = loadSettings();
    applySettings(saved);
    initModeSwitch();
    initAttrLists();
    renderEmptyNotice(el('calcPosList'), 'pos');
    renderEmptyNotice(el('calcNegList'), 'neg');
    // ⚠ 已选属性要等 initAttrLists（里面会 resetAttrList 清空）之后才放回去
    restoreRows(el('calcPosList'), 'pos', saved && saved.pos);
    restoreRows(el('calcNegList'), 'neg', saved && saved.neg);
    refreshPickers();

    // 条件/模式/策略/优化策略一变就记下来（优化策略两组都挂：① 与 ② 各自独立）
    for (const id of ['calcBasePotential', 'calcP0', 'calcP0Max',
        'calcOptimizeRate', 'calcOptimizeMaterial', 'calcOptimize2Rate', 'calcOptimize2Material']) {
        on(el(id), 'change', persistSettings);
    }
    const stratBox = el('calcStrategies');
    if (stratBox) on(stratBox, 'change', persistSettings);

    // 导入公式：弹窗里粘文本 → 解析 → 回填条件与属性
    state.importModal = createImportModal({
        panel: el('calcImportModal'),
        onApply: applyImportedFormula,
    });
    on(el('calcImportBtn'), 'click', () => {
        if (state.importModal) state.importModal.open();
    });

    // 导出弹窗（方案卡片上的「导出为…」用它）
    state.exportModal = createExportModal({ panel: el('calcExportModal') });

    // 素材条件弹窗（铁砧 / 锻冶 / 6 项理解技能 / 大师级强化技术II + 装备参数）已在 init 开头建好，
    // 这里只补按钮的点击与悬停摘要
    on(el('calcMatBtn'), 'click', () => {
        if (state.materialModal) state.materialModal.open();
    });
    refreshMatBtnTitle();
    refreshLevelWarn();          // 存档里可能是 ≥320 的等级 → 打开页面就把黄字警告显示出来

    on(el('calcRun'), 'click', run);
    on(el('calcCancel'), 'click', () => {
        if (state.token) state.token.cancelled = true;
        setStatus('正在取消…', false);
    });
    setStatus('', false);
}

