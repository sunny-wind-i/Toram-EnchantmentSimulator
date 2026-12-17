/* ============================================================================
   ⚠ 本文件由 deepseek-workspace/solver/ 移植而来（2026-12-16），是自动求解（场景1/场景2）的内核。
   ⚠ 修改后必须重跑 deepseek-workspace/solver/verify-all.mjs（它现在 import 的就是本文件）。
   附魔自动求解器 v1 —— 依据 notes/auto-solve-theorems.md 的定理集构造

   目标函数（字典序）：( min(R_last, needR), −N )    —— needR 默认 100，见 solve() 的 `requireR`
     · 单条成功率 R 是主目标；步数 N 是次级（R 已达标后越少越好）
     · 两条优化线由同一个参数 `requireR` 统一：
         requireR = 100（默认）→ 到 100% 封顶，之后**只比步数**（优化线①）
         requireR = Infinity   → R 不封顶，超过 100% 也继续堆（优化线②）
         0 < requireR < ∞      → "至少 R%，在此前提下最少步数"（余量线）

   用到的定理
     L2  每条属性单调（0 → 目标）
     L6  消耗尽量前移（吃低倍率）；退潜尽量后移（吃高倍率）
     L7  同组内 Φ 大的属性先触碰
     L8  开孔步：用尽量便宜的量去"点火"抬倍率
     L9  退潜推迟的现金流上界：此前耗潜 ≤ P₀ − 1
     L10 末步倍率恒为 M_all；8 条满时末步必含第 8 条属性的全部增量
     T4  一步判据 trunc(M_all·(C−G)) ≤ λ·P₀
     T5  容量上界 C ≤ λ·(P₀ + M_all·G)（违反 ⇒ 必然无解）
     T6  前移阈值 M_all − M_e > 0.26087
     L4/L5 垫片：base=1 属性拆 1 单位步，M<2 时每步省 (M−1)
   ============================================================================ */
import {
    PM, incCost, decGain, phi, multiplier, multiplierFast, singleRate, simulate, checkTarget,
    calAttrMinLimit, calAttrMaxLimit, etKey, multWeight, multOfKey,
} from './enchantModel.js';
import { climb } from './localSearch.js';

/* ⚠ 浏览器里没有 `process` —— 这些只是调试开关（Node 下才生效），
   所以统一走这个别名，避免在浏览器里抛 ReferenceError。 */
const ENV = (typeof process !== 'undefined' && process.env) ? process.env : {};

export const LAMBDA = 290 / 230;      // 末步透支系数：R ≥ 100 ⟺ d ≤ λ·pre
export const MU = LAMBDA - 1;         // 0.26087

/** 计数器（性能剖析用）：{ buildPlan, sim, simSteps } */
export const STATS = { buildPlan: 0, sim: 0, simSteps: 0 };
export const resetStats = () => { STATS.buildPlan = 0; STATS.sim = 0; STATS.simSteps = 0; };
const round2 = (x) => (x < 0 ? -Math.round(-x * 100) : Math.round(x * 100)) / 100;
const TRUNC2 = (x) => Math.trunc(round2(x));   // 同 enchantModel：toFixed 是字符串转换，慢 11 倍

/* ---------------------------- 状态与单步 ---------------------------- */

function newState(ids, cfg) {
    // ⚠ 性能（2026-12-17）：`Object.fromEntries(ids.map(...))` 每次建两个临时对象/数组，
    //   而 newState 每个 buildPlan 都要调一次 ⇒ 改成直接赋值。
    const v = {};
    for (let i = 0; i < ids.length; i++) v[ids[i]] = 0;
    // ⚠ `touchedArr`：`state.touched`（Set）的迭代顺序副本。`for (const x of set)` 每次要建迭代器，
    //   而它在 stepDelta / pickNext / reserveCashExcluding 的每步循环里都要走一遍 ⇒ 用数组遍历更快。
    //   `Set` 仍保留（`.has()` 是 O(1)）；两者保持同序、同内容（pushStep 里同时维护）。
    return { P: cfg.P0, v, touched: new Set(), touchedArr: [], steps: [], retracted: false, lastR: null };
}

/** 复用的「已占位 ∪ 本步移动」缓冲（不重入，可复用 —— 每次用前清空） */
const _setIdsBuf = [];
/** 共用的空集合（`splitSet` 十次有九次是空的 —— 别每次都 new 一个） */
const EMPTY_SET = new Set();
/** 复用缓冲：`reserveCashExcluding` 里"已触碰"集合用（那个集合会随循环增长，所以单独一个） */
const _rcBuf = [];
const _rcBuf2 = [];

/**
 * `state.touched ∪ {id}` 的倍率
 * ⚠ 原来热路径里写的是 `multiplierFast([...new Set([...state.touched, id])])` ——
 *   每次调用要分配 1 个 Set + 2 个展开数组；这一步在 spendOne / pickNext / preRetract 里
 *   每属性每步都要走一遍 ⇒ 换成复用缓冲（`touched` 最多 8 条，`includes` 去重更便宜）。
 *   顺序与 Set 插入顺序一致（`touched` 的顺序 + 新出现的 `id`）。
 */
function multTouchedPlus(state, id) {
    // 倍率键与顺序无关 ⇒ 直接按权重求和（省掉往缓冲里 push）；`touchedArr` 是 touched 的数组副本
    const ta = state.touchedArr;
    let key = 0;
    for (let i = 0; i < ta.length; i++) {
        const w = multWeight(ta[i]);
        if (Number.isNaN(w)) return multTouchedPlusSlow(state, id);
        key += w;
    }
    if (!state.touched.has(id)) {
        const w = multWeight(id);
        if (Number.isNaN(w)) return multTouchedPlusSlow(state, id);
        key += w;
    }
    return multOfKey(key);
}
/** 兜底（有未知 id 时）：拼回 id 列表走 `multiplier`（会像以前一样抛错 / 或按老口径算） */
function multTouchedPlusSlow(state, id) {
    _setIdsBuf.length = 0;
    const ta = state.touchedArr;
    for (let i = 0; i < ta.length; i++) _setIdsBuf.push(ta[i]);
    if (!state.touched.has(id)) _setIdsBuf.push(id);
    return multiplierFast(_setIdsBuf);
}

/** 当前状态下走一步的潜力变化（不判合法性） */
function stepDelta(state, step, cfg, movedIn) {
    const moved = movedIn || Object.keys(step).filter(id => step[id] !== 0);
    // ⚠ 2026-12-17：倍率用「权重键之和」算（`touchedArr` 是 touched 的数组副本，遍历比 Set 快）
    const ta = state.touchedArr;
    let key = 0, keyOK = true;
    for (let i = 0; i < ta.length; i++) {
        const w = multWeight(ta[i]);
        if (Number.isNaN(w)) { keyOK = false; break; }
        key += w;
    }
    if (keyOK) {
        for (let i = 0; i < moved.length; i++) {
            const id = moved[i];
            if (state.touched.has(id)) continue;
            const w = multWeight(id);
            if (Number.isNaN(w)) { keyOK = false; break; }
            key += w;
        }
    }
    let M;
    if (keyOK) M = multOfKey(key);
    else {
        // 兜底（未知 id）：拼回 id 列表走老口径
        _setIdsBuf.length = 0;
        for (let i = 0; i < ta.length; i++) _setIdsBuf.push(ta[i]);
        for (let i = 0; i < moved.length; i++) if (!state.touched.has(moved[i])) _setIdsBuf.push(moved[i]);
        M = multiplierFast(_setIdsBuf);
    }
    let total = 0;
    for (let i = 0; i < moved.length; i++) {
        const id = moved[i];
        const pre = state.v[id] || 0, post = pre + step[id];
        total += post > pre ? -incCost(PM[id], pre, post, cfg.eq) : decGain(PM[id], pre, post, cfg.eq);
    }
    const delta = TRUNC2(total * M);
    return { delta, M, post: state.P + delta };
}

function pushStep(state, step, cfg) {
    const moved = Object.keys(step).filter(id => step[id] !== 0);
    if (!moved.length) return null;
    // ⚠ `moved` 传给 stepDelta 复用 —— 原来这里算一次、stepDelta 里又算一次
    const { delta, M, post } = stepDelta(state, step, cfg, moved);
    // ⚠ `touchedArr` 必须与 `touched`（Set）**同序同内容**：只在 Set 里是新的时候才 push
    for (let i = 0; i < moved.length; i++) {
        const id = moved[i];
        state.v[id] = (state.v[id] || 0) + step[id];
        if (!state.touched.has(id)) { state.touched.add(id); state.touchedArr.push(id); }
    }
    const R = singleRate(state.P, post, cfg.base);
    state.steps.push(step);
    state.P = post;
    state.lastR = R;
    return { delta, M, post, R };
}

/** 当前状态下属性 id 最多能吃多少单位（保持 post > 0，即下一步 pre > 0） */
function affordableUnits(state, id, cap, cfg) {
    const cur = state.v[id] || 0;
    const total = cap - cur;
    if (total <= 0) return 0;
    if (state.P <= 1) return 0;
    // ⚠ 倍率走「权重键之和」（`touchedArr` 遍历比 Set 快）—— 原来 `multiplierFast([...new Set([...touched, id])])`
    const M = multTouchedPlus(state, id);
    let lo = 0, hi = total;
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        const cost = incCost(PM[id], cur, cur + mid, cfg.eq);
        if (state.P + TRUNC2(-cost * M) > 0) lo = mid; else hi = mid - 1;
    }
    return lo;
}

/* ---------------------------- 分析 ---------------------------- */

function analyze(target, cfg) {
    const ids = Object.keys(target);
    const pos = ids.filter(id => target[id] > 0);
    const neg = ids.filter(id => target[id] < 0);
    const C = pos.reduce((a, id) => a + phi(id, target[id], cfg.eq), 0);
    const G = neg.reduce((a, id) => a - phi(id, target[id], cfg.eq), 0);
    return { ids, pos, neg, C, G, M_all: multiplierFast(ids) };
}

/** 引入顺序候选（L7 + 组间轮转） */
function orderCandidates(ids, target, cfg) {
    const byPhiDesc = (a, b) => Math.abs(phi(b, target[b], cfg.eq)) - Math.abs(phi(a, target[a], cfg.eq));
    const groups = {};
    for (const id of ids) (groups[PM[id].enchantType.toString()] ||= []).push(id);
    for (const g in groups) groups[g].sort(byPhiDesc);
    const rr = [];
    for (let k = 0; ; k++) {
        let any = false;
        for (const g in groups) if (groups[g][k] !== undefined) { rr.push(groups[g][k]); any = true; }
        if (!any) break;
    }
    const outs = [rr, [...ids].sort(byPhiDesc)];   // ⚠ 反转序那版（大 Φ 在最后）实测从未最优，砍掉
    const seen = new Set();
    return outs.filter(o => { const k = o.join(','); if (seen.has(k)) return false; seen.add(k); return true; });
}

/**
 * 引入顺序候选 —— **额外多给一种**：`orderCandidates` 内部把每组按 |Φ| 降序排过，
 * 这里再补一个**组内保留原顺序**的轮转序。
 *
 * 实测（P₀=120 那题，玩家 25 步 100% vs 求解器 99%）：需要让 `暴伤%`(成本 10) 排在 `暴伤`(成本 3)
 * 之前 —— 这样它能在 M=1.0 付掉；按 |Φ| 降序排时它落到后面、被拖到退潜步按 M=1.65 付，多花 6 点潜力。
 * 只在**精修阶段**用（顶多几个种子），不放进主枚举，免得把 fast/wide 的循环撑大。
 */
function orderCandidatesPlus(ids, target, cfg) {
    const outs = orderCandidates(ids, target, cfg);
    const groups = {};
    for (const id of ids) (groups[PM[id].enchantType.toString()] ||= []).push(id);   // 组内保持原顺序
    const plain = [];
    for (let k = 0; ; k++) {
        let any = false;
        for (const g in groups) if (groups[g][k] !== undefined) { plain.push(groups[g][k]); any = true; }
        if (!any) break;
    }
    const seen = new Set(outs.map(o => o.join(',')));
    if (!seen.has(plain.join(','))) outs.push(plain);
    return outs;
}

/* ---------------------------- 构造一个方案 ---------------------------- */

/**
 * 构造一个方案
 * @param {Object} target 目标（内部值）
 * @param {Object} cfg
 * @param {Object} opt {
 *   reserve,                        // 末步保留属性（null = 不保留）
 *   order,                          // 引入/消耗顺序
 *   retractMode: 'late'|'first',    // 退潜时机
 *   shim: {id,k}|null,              // 垫片：k 个 1 单位步
 *   splitPre: boolean,              // 前段消耗是否拆成 1 单位步（吃 L4 取整红利）
 *   openReserveCash: boolean,        // 是否给"后面的属性开孔"预留现金（L8）
 * }
 * @returns {Array} steps
 */
export function buildPlan(target, cfg, opt) {
    STATS.buildPlan++;
    const {
        reserve = null, order, retractMode = 'late', shim = null, shims = null,
        splitIds = [], openReserveCash = true,
        t6 = true, postRetractSweep = false, negPreId = null,
        negPre = null,               // 显式：{id, amount} —— 先退这么多（换现金）
        negPreAfter = 0,             // 第几次花销之后插入这次退潜
        openBeforeRetract = true,    // 主退潜时把还没开孔的正属性各点 1 单位（L8：抬倍率吃退潜）
        openSeparate = false,        // true = 开孔单独成步（old）；false = 并进退潜步（默认，不会因现金不足破产）
        sweepMode = 'greedy',        // 'greedy'（按边际收益挑）| 'order'（按引入顺序）
        tieBreak = 'burn',           // 效率打平时的破平：'burn'（能烧掉的 Φ 多者先，看粒度）| 'order'（按引入顺序）
    } = opt;
    // 垫片：**可以是多条属性**（bug⑩）。
    // 玩家 F-007 公式同时用 `暴击`(19 次) + `攻速%`(20 次) 两条 base=1 属性当垫片；
    // 原来只支持一条 ⇒ 另一条的 20 个单位老老实实按 1.65 倍率进末步，R 从 100 掉到 95。
    const shimList = (shims && shims.length ? shims : (shim && shim.k > 0 ? [shim] : []))
        .filter(s => s && s.k > 0);
    // ⚠ 2026-12-17 性能：`new Set([])` 每个 buildPlan 一次、`leave(id)` 每次调用一个 reduce 闭包 ——
    //   两者都在"每属性每步"的循环里被调，改成「空就共用空集合」+「预先摊平成查表」。
    const splitSet = splitIds.length ? new Set(splitIds) : EMPTY_SET;
    const ids = Object.keys(target);
    const state = newState(ids, cfg);
    const posOrder = order.filter(id => target[id] > 0 && id !== reserve);
    const negs = ids.filter(id => target[id] < 0 && id !== reserve);
    const Mmax = multiplierFast(ids);
    // T6（修正版）：把消耗从末步前移到倍率 M_e 的步骤，净收益 ⟺ M_all > λ·M_e ⟺ M_e < M_all/λ
    const t6Line = Mmax / LAMBDA;
    const retractStep = negs.length ? Object.fromEntries(negs.map(id => [id, target[id]])) : null;

    /** 在指定负属性上退"足够的单位"以凑出 need 点潜力（返回实际退的单位数） */
    const preRetract = (id, need) => {
        const cur = state.v[id] || 0;
        const rem = Math.abs(target[id] - cur);
        if (rem <= 0) return 0;
        const M = multTouchedPlus(state, id);
        let lo = 1, hi = rem, best = 0;
        while (lo <= hi) {
            const mid = Math.floor((lo + hi) / 2);
            const g = TRUNC2(decGain(PM[id], cur, cur - mid, cfg.eq) * M);
            if (g >= need) { best = mid; hi = mid - 1; } else lo = mid + 1;
        }
        if (best <= 0) best = rem;             // 退满都不够 → 全退
        const step = { [id]: -best };
        if (state.P > 0) pushStep(state, step, cfg);
        return best;
    };

    /** 该属性要留多少单位给垫片（不参与前段消耗；多条垫片时累加） */
    // ⚠ 预先摊平成查表：`leave(id)` 在 pickNext / spendOne / affordableK 的循环里被频繁调用，
    //   原来是每次一个 `reduce` 闭包（哪怕 shimList 是空的）。
    const leaveMap = {};
    for (let i = 0; i < shimList.length; i++) {
        const s = shimList[i];
        leaveMap[s.id] = (leaveMap[s.id] || 0) + s.k;
    }
    const leave = (id) => leaveMap[id] || 0;

    /** 此刻开"某属性 1 单位"要花多少潜力（含倍率估算） */
    const openCost = (id) => {
        const cur = state.v[id] || 0;
        const M = multTouchedPlus(state, id);
        return TRUNC2(-incCost(PM[id], cur, cur + 1, cfg.eq) * M);
    };

    /** 消耗一个属性：尽量多，但要给"还没开孔的属性"留 1 单位的钱（L8） */
    const spendOne = (id, idx) => {
        const cap = target[id] - leave(id);
        const rem = cap - (state.v[id] || 0);
        if (rem <= 0) return;
        const M = multTouchedPlus(state, id);
        if (t6 && M >= t6Line) return;         // T6：不值得现在消耗 → 留给末步
        const reserveCashOf = () => reserveCashExcluding(id);
        const affordable = (budget) => {
            const cur = state.v[id] || 0;
            let lo = 0, hi = rem;
            while (lo < hi) {
                const mid = Math.ceil((lo + hi) / 2);
                const cost = incCost(PM[id], cur, cur + mid, cfg.eq);
                if (TRUNC2(-cost * M) >= -budget) lo = mid; else hi = mid - 1;
            }
            return lo;
        };
        let reserveCash = reserveCashOf();
        let budget = state.P - 1 - reserveCash;
        let k = budget > 0 ? affordable(budget) : 0;

        // 现金不够时：可选的"分批退潜"——退够 negPreId 所需单位，把这条属性一次性吃下来
        // （显式给了 negPre 时不用自动逻辑）
        if (!negPre && negPreId && !state.retracted && k < rem && negs.includes(negPreId)) {
            const cur = state.v[id] || 0;
            const needFull = -TRUNC2(-incCost(PM[id], cur, cur + rem, cfg.eq) * M);   // 吃满要多少
            const gap = needFull - (state.P - 1 - reserveCash);
            if (gap > 0 && (state.v[negPreId] || 0) > target[negPreId]) {
                preRetract(negPreId, gap);
                reserveCash = reserveCashOf();
                budget = state.P - 1 - reserveCash;
                k = budget > 0 ? affordable(budget) : k;
            }
        }
        if (k <= 0) return;
        if (splitSet.has(id)) {
            while (k > 0) { pushStep(state, { [id]: 1 }, cfg); k--; }   // 拆 1 单位步（L4）
        } else {
            pushStep(state, { [id]: k }, cfg);
        }
    };

    const sweep = () => {
        for (let i = 0; i < posOrder.length; i++) spendOne(posOrder[i], i);
    };
    /**
     * 贪心扫：每轮挑「每点潜力买到的 margin 最多」的属性来消耗（G1 的修法）
     *   边际收益（T6）：把 r 原始消耗从末步( M_all )搬到本步( M_e ) ⇒ Δmargin = r·(M_all − λ·M_e)
     *   本步花掉的潜力 = 1 单位步的成本 = trunc(M_e · r)
     *   ⇒ 优先级 = (M_all − λ·M_e)·r / trunc(M_e·r)
     * 破平用 order 里的先后（保证确定性）。T6 判据不满足（M_e ≥ M_all/λ）的属性不在此阶段消耗。
     */
    /**
     * 给"除 id 之外还没开孔的属性"留的现金（L8）
     * ⚠ 必须**按开孔顺序累积倍率**：开第 2/3/4 条同类项时倍率分别是 1.2/1.45/1.8，
     *   用"当前倍率"会低估（bug：少留钱 → 这一步吃太干净 → 下一步破产）
     */
    /**
     * 这个属性"点 1 单位"值不值得为它预留现金 —— **静态**规则（bug ⑪）
     *
     * 判据：它的 `enchantType` 组里**目标属性有 ≥2 条**。
     * ⚠ 以前写的是"加上它之后倍率会变大"，那是**动态**的 —— 组里还没有成员时谁都不算"抬倍率"，
     *   于是组的**第一个**成员（恰恰是让后面几条能抬倍率的那条）既不留钱也不提前开孔。
     *   固定用例 F-008：`物攻%`(组2独苗那步) 把 64 点现金全部吃光 → `暴伤%` 只能并进退潜步按 1.85 倍率付
     *   → 退潜只拿到 392 而不是 410 → 末步 R=98（玩家 100）。
     */
    /**
     * 「把某属性从 0 开 1 单位」要花多少潜力 —— **与 state 无关**，每个 buildPlan 只算一次。
     * ⚠ 原来在 `reserveCashExcluding` 的内层循环里每次调 `incCost(PM[jid], 0, 1, cfg.eq)`，
     *   而那个循环在 pickNext 的每个候选上都跑一遍 ⇒ 提出来缓存。
     */
    const openUnitCost = {};
    const openUnit = (jid) => {
        let c = openUnitCost[jid];
        if (c === undefined) { c = incCost(PM[jid], 0, 1, cfg.eq); openUnitCost[jid] = c; }
        return c;
    };

    const groupCount = {};
    for (const id of ids) {
        const g = etKey(id);
        groupCount[g] = (groupCount[g] || 0) + 1;
    }
    const raisesM = (jid) => (groupCount[etKey(jid)] || 0) >= 2;

    const reserveCashExcluding = (id) => {
        if (!openReserveCash) return 0;
        let acc = 0;
        // ⚠ 2026-12-17 性能：原来这里 `new Set([...state.touched, id])`（一次分配 + 两次展开），
        //   内层还 `multiplierFast([...new Set([...sim, jid])])` —— 每个候选 jid 再来一遍。
        //   touched ≤8 条 ⇒ 改成两个复用缓冲数组（含 `includes` 去重，顺序与 Set 版一致）。
        _rcBuf.length = 0;
        let simKey = 0;
        let keyOK = true;
        const ta = state.touchedArr;
        for (let i = 0; i < ta.length; i++) {
            const t = ta[i];
            _rcBuf.push(t);
            const w = multWeight(t);
            if (Number.isNaN(w)) keyOK = false; else simKey += w;
        }
        if (!_rcBuf.includes(id)) {                   // ⚠ `id` 自己也要算进"已触碰"集合（bug⑩ 第五半）
            _rcBuf.push(id);
            const w = multWeight(id);
            if (Number.isNaN(w)) keyOK = false; else simKey += w;
        }
        for (const jid of posOrder) {
            if (jid === id) continue;
            if ((state.v[jid] || 0) !== 0) continue;
            if (target[jid] - leave(jid) <= 0) continue;
            if (!raisesM(jid)) continue;            // 抬不了倍率的开孔不值得留钱
            const had = _rcBuf.includes(jid);
            const w = had ? 0 : multWeight(jid);
            // 倍率 = 键之和的一次查表（未知 id 才退回拼列表）
            let Msim;
            if (keyOK && !Number.isNaN(w)) Msim = multOfKey(simKey + w);
            else {
                _rcBuf2.length = 0;
                for (let q = 0; q < _rcBuf.length; q++) _rcBuf2.push(_rcBuf[q]);
                if (!had) _rcBuf2.push(jid);
                Msim = multiplierFast(_rcBuf2);
            }
            acc += Math.abs(TRUNC2(-openUnit(jid) * Msim));
            if (!had) {
                _rcBuf.push(jid);
                if (Number.isNaN(w)) keyOK = false; else simKey += w;
            }
        }
        return acc;
    };
    /** 当前预算下，属性 id 能吃多少单位 */
    const affordableK = (id, M, budget) => {
        const cur = state.v[id] || 0;
        const rem = target[id] - leave(id) - cur;
        if (rem <= 0 || budget <= 0) return 0;
        // ⚠ 该属性在 splitIds 里时，k 个单位会被拆成 k 个 1 单位步 ⇒ 成本要按"逐步截断"算，
        //    否则会低估可买数量（bug⑩ 的第三半：暴伤 3 个单位合并算 10.8→10 点，
        //    拆开算 3+3+3=9 点，省下的钱本可以再多买 1 个单位）
        const splitIt = splitSet.has(id);
        const costOf = (k) => {
            if (!splitIt) return -TRUNC2(-incCost(PM[id], cur, cur + k, cfg.eq) * M);
            let acc = 0;
            for (let j = 0; j < k; j++) acc += -TRUNC2(-incCost(PM[id], cur + j, cur + j + 1, cfg.eq) * M);
            return acc;
        };
        let lo = 0, hi = rem;
        while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            if (costOf(mid) <= budget) lo = mid; else hi = mid - 1;
        }
        return lo;
    };
    /**
     * 贪心选下一个该消耗的属性（**必须买得起**）；返回 [id, idx] 或 null
     *
     * 排序三级（bug⑨ 引入第 2 级）：
     *   ① 效率 key = (M_max − λ·M_e)·r / trunc(M_e·r) —— 每花 1 点潜力买到的 margin
     *   ② **能烧掉的 Φ 越多越好**：同一个倍率 M_e 下、效率相同的两个属性，
     *      把消耗从末步搬到本步的"搬运量"越大越赚（L6）。
     *      这条在**同组同类项之间必然打平**（r/costUnit 恒等于 1）时决定胜负 ——
     *      而两者的差别只在**粒度**：base=3 的属性一步能烧到 39，base=10 只能烧到 30。
     *      固定用例（scratch/quiz-18）：目标 暴伤%6 暴伤17 暴击17 暴击%13 命中−7 魔攻%−7 / P₀=40 base15
     *      · 先烧 暴伤%(base10) 只能烧 30 → 4 步 R=106
     *      · 先烧 暴伤 (base3) 能烧 39（pre 剩 1）→ **3 步 R=103**（同一字典序下更优）
     *   ③ 引入顺序（保证确定性）
     */
    const pickNext = () => {
        let bestId = null, bestKey = -Infinity, bestBurn = -Infinity, bestIdx = 0;
        for (let i = 0; i < posOrder.length; i++) {
            const id = posOrder[i];
            if ((state.v[id] || 0) >= target[id] - leave(id)) continue;
            const M = multTouchedPlus(state, id);
            if (t6 && M >= t6Line) continue;
            const budget = state.P - 1 - reserveCashExcluding(id);
            if (budget <= 0) continue;
            const k = affordableK(id, M, budget);
            if (k <= 0) continue;                               // 买不起就跳过（否则会白白卡住）
            const cur = state.v[id] || 0;
            const r = incCost(PM[id], cur, cur + 1, cfg.eq);
            const costUnit = TRUNC2(r * M);
            if (costUnit <= 0) continue;
            // ① 效率 key：**每花 1 点潜力能把多少原始消耗从末步搬走**（= M_max·r / trunc(M_e·r)）
            //    由 R = 390 − 230·|A|/pre 推出来：搬走 r（|A| 减 M_max·r、pre 减 c）时
            //    ΔR ∝ M_max·r − (|A|/pre)·c ⇒ 每点潜力的收益 = M_max·r/c − 当前比值。
            //    ⚠ v4 之前写的是 (M_max − λ·M_e)·r/c —— 它多减了一个 λ·M_e 项，
            //      会把"高倍率步"的属性系统性压低（F-007 实测：暴伤@M1.2 被 攻速%@M1 挤掉）。
            const key = Math.round((Mmax * r / costUnit) * 1e9) / 1e9;
            // 破平三种口径（效率 key 相同时才生效，宽扫都会试一遍）
            //   'burn'  —— 这一步能烧掉的 Φ 越多越好（看**粒度**：F-006 要它，base 3 能烧 39、base 10 只能烧 30）
            //   'raw'   —— 单位原始耗潜 r 越大越好（看**机会成本**：raw 3 的属性不进本步就要按 1.65 倍率进末步，
            //              而 raw 1 的属性还能当垫片；F-007 要它）
            //   'order' —— 按引入顺序（旧口径，P₀=115 那道题要它）
            const burn = tieBreak === 'burn' ? incCost(PM[id], cur, cur + k, cfg.eq)
                : tieBreak === 'raw' ? r
                    : -i;
            const better =
                key > bestKey + 1e-12 ||
                (Math.abs(key - bestKey) <= 1e-12 && burn > bestBurn);
            if (better) { bestKey = key; bestBurn = burn; bestId = id; bestIdx = i; }
        }
        return bestId === null ? null : [bestId, bestIdx];
    };
    const sweepGreedy = () => {
        for (let iter = 0; iter < 64; iter++) {
            const pick = pickNext();
            if (!pick) return;
            const before = state.P;
            spendOne(pick[0], pick[1]);
            if (state.P === before) return;      // 花不动了（现金/上限约束）
        }
    };
    /** 显式"先退一部分换现金"（玩家方案：命中−7 插在 暴伤% 之后、暴击 之前） */
    const doNegPre = () => {
        if (!negPre || state.negPreDone || state.P <= 0) return false;
        if (!negs.includes(negPre.id)) return false;
        const cur = state.v[negPre.id] || 0;
        const amt = Math.min(negPre.amount, Math.abs(target[negPre.id] - cur));
        if (amt <= 0) return false;
        pushStep(state, { [negPre.id]: -amt }, cfg);
        state.negPreDone = true;
        return true;
    };
    /** 带"先退潜"钩子的第一段消耗：扫到第 negPreAfter 次花销之后，先退一次钱再继续 */
    const sweepWithHook = () => {
        let spent = 0;
        for (let iter = 0; iter < 64; iter++) {
            if (sweepMode === 'order') {
                // 按引入顺序：一轮走完（每个属性各花一次）
                let any = false;
                for (let i = 0; i < posOrder.length; i++) {
                    const before = state.P;
                    spendOne(posOrder[i], i);
                    if (state.P !== before) { spent++; any = true; }
                    if (spent > negPreAfter && doNegPre()) { /* 退完钱继续 */ }
                }
                if (!any && !doNegPre()) return;
                continue;
            }
            const pick = pickNext();
            if (!pick) return;
            const before = state.P;
            spendOne(pick[0], pick[1]);
            if (state.P !== before) spent++;
            if (spent > negPreAfter && doNegPre()) { /* 退完钱继续扫 */ }
            if (state.P === before && !doNegPre()) return;
        }
    };
    /** 主退潜：把还没退的部分一次性退掉（动态算剩余量——支持"先退一部分"的情况） */
    const doRetract = () => {
        if (state.retracted || state.P <= 0) return false;
        const step = {};
        // L8：退潜前把还没开孔的正属性各点 1 单位 —— 凑齐组内同类项，把倍率抬满再退潜
        // ⚠ 默认**并进退潜这一步**（净额为正、不会因现金不足破产；单独成步会破产——真实用例 P₀=115）
        if (openBeforeRetract && !openSeparate) {
            for (const id of posOrder) {
                if ((state.v[id] || 0) !== 0) continue;
                if (target[id] - leave(id) <= 0) continue;
                if (!raisesM(id)) continue;      // 抬不了倍率的开孔没意义（bug⑩）
                step[id] = (step[id] || 0) + 1;
            }
        } else if (openBeforeRetract && openSeparate) {
            for (const id of posOrder) {
                if ((state.v[id] || 0) !== 0) continue;
                if (target[id] - leave(id) <= 0) continue;
                if (!raisesM(id)) continue;
                if (state.P <= 0) break;
                pushStep(state, { [id]: 1 }, cfg);
            }
        }
        for (const id of negs) {
            const rem = target[id] - (state.v[id] || 0);
            if (rem !== 0) step[id] = rem;
        }
        if (!Object.keys(step).length) { state.retracted = true; return false; }
        pushStep(state, step, cfg);
        state.retracted = true;
        return true;
    };

    if (retractMode === 'first') {
        doRetract(); sweep(); sweep();
    } else {
        sweepWithHook();
        if (retractStep && !state.retracted) {
            doRetract();
            if (postRetractSweep) { sweep(); }
        }
    }
    // 兜底：把剩余正属性一次补齐
    // ⚠ 默认**不做**——退潜后 M 已到 M_all，再消耗会按 T6 判据吃亏（吃掉末步额度）；
    //    剩余量应当留给末步。只有显式要求"退潜后继续消耗"时才执行。
    if (postRetractSweep) {
        for (const id of posOrder) {
            const cap = target[id] - leave(id);
            const rem = cap - (state.v[id] || 0);
            if (rem > 0) pushStep(state, { [id]: rem }, cfg);
        }
    }
    // 垫片步（每步 1 单位，放在末步之前；可以有多条属性 —— bug⑩）
    for (const s of shimList) {
        const sgn = Math.sign(target[s.id]);
        for (let i = 0; i < s.k; i++) pushStep(state, { [s.id]: sgn }, cfg);
    }
    // 末步 = 全部剩余（含 reserve）
    const last = {};
    for (const id of ids) {
        const rem = target[id] - (state.v[id] || 0);
        if (rem !== 0) last[id] = rem;
    }
    if (Object.keys(last).length) pushStep(state, last, cfg);
    return state.steps;
}

/* ---------------------------- 主入口 ---------------------------- */

/**
 * 「潜力引擎」自动挑选（G5，**可选、默认关闭**）
 *
 * 玩家写的公式常常只列**正属性**，负属性是他们自己挑的"借钱工具"（退潜换现金）。
 * 想让求解器"只给正属性也能算"，就得会挑引擎。规矩：
 *   ① 引擎不能和目标里任何属性**同一个 `enchantType` 组** —— 否则组内 ≥2 条会把倍率抬起来（越退越亏）
 *   ② 不能是属性觉醒（组 10，且身体装备禁用）
 *   ③ 退得越满越好（收益 ∝ 层数），但受该等级的**下限**限制
 *   ④ 最多 8 条总属性 ⇒ 引擎位 = 8 − |目标|
 *   ⑤ 按"退到底的收益"从大到小取
 */
export function autoEngines(target, cfg, maxSlots = 8) {
    const ids = Object.keys(target);
    let slots = maxSlots - ids.length;
    if (slots <= 0) return {};
    const usedGroups = new Set(ids.map(id => PM[id].enchantType.toString()));
    const cands = [];
    for (const id of Object.keys(PM)) {
        if (id in target) continue;
        const p = PM[id];
        const g = p.enchantType.toString();
        if (g === 'ENCHANT_TYPE_10') continue;                 // 属性觉醒
        const mn = calAttrMinLimit(p, cfg.level);
        if (mn >= 0) continue;
        const gain = -phi(id, mn, cfg.eq);
        if (gain <= 0) continue;
        cands.push({ id, mn, gain, g, clash: usedGroups.has(g) });
    }
    cands.sort((a, b) => b.gain - a.gain);
    const out = {};
    const taken = new Set();                                   // ⚠ 引擎彼此也不能同组（否则互相抬倍率）
    for (const c of cands) {
        if (Object.keys(out).length >= slots) break;
        if (taken.has(c.g)) continue;
        taken.add(c.g);
        out[c.id] = c.mn;
    }
    return out;
}

/**
 * 引擎候选集（**多套**，都交给 solve 试，取最优）—— bug ⑬
 *
 * 上面的 `autoEngines` 一条硬规则「引擎不能和目标同组」太严：F-008 那类目标里
 * `物攻%` 在组 2，而收益最高的引擎 `物贯%`（收益 85）也在组 2 —— 被挡掉之后只能退而求其次
 * 拿 `力量`(38)。可实际上「多花 0.2 倍率换 85 点收益」往往更划算（M 抬高同时放大收益与成本，
 * 而 G 变大时 T5 容量 `λ(P₀+M·G)` 反而更宽松）。
 * ⇒ 出三套：①只不撞组 ②撞组也允许（纯按收益） ③先装满不撞组的、再用撞组的补位。
 */
export function autoEngineSets(target, cfg, maxSlots = 8) {
    const ids = Object.keys(target);
    const slots = maxSlots - ids.length;
    if (slots <= 0) return [];
    const usedGroups = new Set(ids.map(id => PM[id].enchantType.toString()));
    const cands = [];
    for (const id of Object.keys(PM)) {
        if (id in target) continue;
        const p = PM[id];
        const g = p.enchantType.toString();
        if (g === 'ENCHANT_TYPE_10') continue;
        const mn = calAttrMinLimit(p, cfg.level);
        if (mn >= 0) continue;
        const gain = -phi(id, mn, cfg.eq);
        if (gain <= 0) continue;
        cands.push({ id, mn, gain, g, clash: usedGroups.has(g) });
    }
    cands.sort((a, b) => b.gain - a.gain);
    const pick = (order, onePerGroup = true) => {
        const out = {}, seen = new Set();
        for (const c of order) {
            if (Object.keys(out).length >= slots) break;
            if (onePerGroup && seen.has(c.g)) continue;         // 同一组只取一条
            seen.add(c.g);
            out[c.id] = c.mn;
        }
        return out;
    };
    const sets = [];
    const dedup = (s) => sets.every(x => JSON.stringify(x) !== JSON.stringify(s));
    const add = (s) => { if (Object.keys(s).length && dedup(s)) sets.push(s); };
    // ① 只不撞目标组 + 每组一条（最"干净"）
    add(pick(cands.filter(c => !c.clash), true));
    // ② 纯按收益、每组一条（允许撞目标组）
    add(pick(cands, true));
    // ③ 纯按收益、**允许多条同组** —— bug ⑬：
    //    护甲上最强的两个引擎 `物贯%`(85) 与 `魔贯%`(85) 同在组 2，只能取一条就少 85 点收益。
    //    实测 TapTap #17（P₀=44）：取一条时可行上界 `(C−x)/G = 382/273 = 1.40 > λ`，怎么都到不了 100%；
    //    两条都取 → G=317、M=1.65 → 382/317 = 1.205 ≤ λ ⇒ 期望 100% 可达。
    add(pick(cands, false));
    // ④ 先装不撞组的，再用撞组的补位（每组一条）
    add(pick([...cands.filter(c => !c.clash), ...cands.filter(c => c.clash)], true));
    return sets;
}

/**
 * @param {Object} target 目标（内部值；id → 非零整数）
 * @param {Object} cfg    makeConfig(...)
 * @param {Object} [opts] { maxShim=24, collect=false, engines='auto'|undefined, requireR=100 }
 *   `requireR` —— **目标单条成功率阈值**，把"两条优化线"统一成一个参数：
 *     · `requireR = 100`（默认，优化线①）：目标函数 `(min(R,100), −N)`
 *       → R 只要到 100%（必定成功）就不再涨，**步数成为决定性的**。
 *     · `requireR = Infinity`（优化线②）：目标函数 `(R, −N)`
 *       → 先把单条成功率堆到最高，同 R 才比步数（超过 100% 也继续优化）。
 *     · 中间值 `requireR = 120`（余量线）：目标函数 `(min(R,120), −N)`
 *       → "至少留 20% 余量，在此前提下最少步数"。
 * @returns {{ok:boolean, steps?:Array, R?:number, N?:number, finalP?:number, expected?:number, note:string}}
 */
export function solve(target, cfg, opts = {}) {
    const { maxShim = 40, collect = false, engines = null, requireR = 100 } = opts;
    // 单条成功率阈值的统一记号：目标函数第一项 = min(R, needR)。
    // `needR = Infinity` 时 min(R,∞) = R ⇒ 退化成"最大化单条成功率"（优化线②）。
    const needR = requireR;
    // `engines:'auto'` —— 目标只给了正属性时，自动补"潜力引擎"负属性（G5；默认不启用，保持"目标精确等于"语义）
    if (engines === 'auto') {
        const sets = autoEngineSets(target, cfg);
        // 容量大的先跑（T5 上界 = λ(P₀ + M_all·G)，越大越可能做到 R≥100）
        const capOf = (extra) => {
            const aug = { ...target, ...extra };
            const a = analyze(aug, cfg);
            return LAMBDA * (cfg.P0 + a.M_all * a.G);
        };
        sets.sort((x, y) => capOf(y) - capOf(x));
        let bestRes = null;
        for (const extra of sets) {
            // ⚠ 剪枝：已经拿到"期望 100%"之后，**容量上界连 C 都够不着**的引擎集不可能更优 → 跳过
            //   （只在 needR ≤ 100 时成立：needR > 100 时 R≥100 根本没到头，不能剪）
            if (needR <= 100 && bestRes && (bestRes.expected ?? 0) >= 100) {
                const a = analyze({ ...target, ...extra }, cfg);
                if (a.C > LAMBDA * (cfg.P0 + a.M_all * a.G)) continue;
            }
            const aug = { ...target, ...extra };
            const res = solve(aug, cfg, { ...opts, engines: null });
            if (!res.ok) continue;
            const k = [Math.min(res.R, needR), -(res.N ?? 1e9)];
            if (!bestRes || k[0] > Math.min(bestRes.R, needR) ||
                (k[0] === Math.min(bestRes.R, needR) && -k[1] > -(bestRes.N ?? 1e9))) {
                bestRes = res;
                bestRes.engines = extra;
                bestRes.targetAugmented = aug;
            }
            // 1 步是步数下界 ⇒ 只有"R 已经到顶"时才能提前收工（needR > 100 时 R 还能再涨）
            if (needR <= 100 && (bestRes.expected ?? 0) >= 100 && (bestRes.N ?? 99) <= 1) break;
        }
        return bestRes || { ok: false, note: '自动引擎：所有候选集都不可行' };
    }
    const bad = checkTarget(target, cfg);
    if (bad) return { ok: false, note: bad };

    // ⚠ 2026-12-17 性能：搜索阶段**不要逐步 trace**（`cfg.noTrace`）——
    //   每个候选方案都要 simulate 一次，而 trace 每步要 new 一个对象 + moved 数组，全是短命对象。
    //   需要 trace 的三处（两处精修内部判据、收尾给最优方案补一份）各自再 simulate 一遍（每次调用就 1~几十次）。
    const cfgTrace = cfg;
    const cfgT = cfg.noTrace === true ? cfg : { ...cfg, noTrace: true };
    cfg = cfgT;
    /** 拿一份「逐步 trace」：候选结果里没有就现场 simulate 一遍 */
    const traceOf = (plan, ev) => {
        if (ev && ev.trace && ev.trace.length) return ev.trace;
        const t = simulate(plan, cfgTrace, target);
        return t.ok ? t.trace : [];
    };
    const { ids, pos, neg, C, G, M_all } = analyze(target, cfg);

    // T4：一步判据
    // ⚠ 只在 `needR ≤ 100` 时能直接收工：那时"R ≥ 100 且 N = 1"已是字典序最优（步数下界）。
    //   `needR > 100` 时一步方案的 R 未必是最大的（末步留一步"退潜"能把 R 顶到很高）
    //   ⇒ 必须走完整搜索，让枚举自己挑。
    const c1 = -TRUNC2(M_all * (G - C));
    if (needR <= 100 && (c1 <= 0 || c1 <= LAMBDA * cfg.P0)) {
        const steps = [Object.fromEntries(ids.map(id => [id, target[id]]))];
        const ev = simulate(steps, cfg, target);
        if (ev.ok) return { ...ev, trace: traceOf(steps, ev), note: '一步方案（T4 判据命中）', C, G, M_all };
    }

    // T5：容量上界。违反只能断言「R ≥ 100 不可达」，**不能**断言无解——
    // 目标函数是 (min(R,100), −N)，做不到 100 时要退而求其次：给出 R 最大的方案。
    const capacity = LAMBDA * (cfg.P0 + M_all * G);
    const t5ok = C <= capacity;

    /**
     * **T7（第 12 轮新推的必要条件，比 T5 紧得多）**
     *
     * 记 M = M_all、C = 正属性一次性总耗潜、G = 负属性一次性总收益、P₀ = 初始潜力。
     * 设末步之前"已经花掉的原始耗潜"为 x。则：
     *   · 末步前潜力 `pre ≤ P₀ + M·G − x`（收益最多按 M 倍拿，且现金 ≥ 原始耗潜）
     *   · 末步消耗 `|Δ| ≥ M·(C − x) − 1`（截断往零方向最多丢 1）
     *   · `R ≥ 100 ⟺ |Δ| ≤ λ·pre`（λ = 290/230）
     * 代入得 **`M·C − 1 − λ·(P₀ + M·G) ≤ (M − λ)·x`**，而 `0 ≤ x ≤ P₀ + M·G`：
     *   · **M < λ** 时右边 ≤ 0 ⇒ 只要 `M·C − 1 − λ(P₀+M·G) > 0` 就**必然到不了 100%**；
     *   · **M > λ** 时取 x 上界 ⇒ `C ≤ P₀ + M·G + 1/M`。
     * 实测：F-010（武 P₀=115）M=1.20 < λ、`M·C−1−λ(P₀+MG) = 17.25 > 0` ⇒ **证明 R≥100 不可达**
     * （T5 的容量 591 > C=508 判不出来）。这条只当提示用，不影响搜索。
     */
    const t7num = M_all * C - 1 - LAMBDA * (cfg.P0 + M_all * G);
    const t7ok = M_all < LAMBDA ? t7num <= 0 : C <= cfg.P0 + M_all * G + 1 / M_all;
    const capacityOK = t5ok && t7ok;
    const capacityNote = capacityOK ? ''
        : (!t5ok
            ? `（T5：C=${C} > λ(P₀+M_all·G)=${capacity.toFixed(1)} ⇒ R≥100 不可达，以下为 R 最大的方案）`
            : `（T7：M=${M_all.toFixed(2)}${M_all < LAMBDA ? `<λ 且 M·C−1−λ(P₀+M·G)=${t7num.toFixed(1)}>0` : ` 且 C=${C} > P₀+M·G+1/M=${(cfg.P0 + M_all * G + 1 / M_all).toFixed(1)}`} ⇒ R≥100 不可达，以下为 R 最大的方案）`);

    const candidates = [];
    const seenPlan = new Set();
    /**
     * simulate 的记忆化（G3 性能）：不同的 opt 常产出**同一份方案**，而 tuneShim.evalK
     * 在查重之前就调了 simulate（每次 0.027 ms，是 buildPlan 的 2/3 成本）⇒ 白算。
     */
    const simCache = new Map();
    /**
     * 方案签名（**性能**）：原来是
     *   `steps.map(s => Object.entries(s).sort().map(([k,v]) => k+v).join('+')).join('|')`
     * —— 每一步都要 Object.entries + sort + map + join 四次分配，而方案常有 20~46 步、
     * 且大多数步只动 1 条属性（垫片步）。改成手写循环 + **单属性快路径**（V8 采样里
     * `ArrayPrototypeJoin` 占 6.3%）。语义完全不变：步内按属性名排序、属性名+增量拼 '+', 步间 '|'。
     */
    const planSig = (steps) => {
        let out = '';
        for (let i = 0; i < steps.length; i++) {
            const s = steps[i];
            if (i) out += '|';
            const ks = Object.keys(s);
            if (ks.length === 1) { out += ks[0] + s[ks[0]]; continue; }
            ks.sort();
            for (let j = 0; j < ks.length; j++) out += (j ? '+' : '') + ks[j] + s[ks[j]];
        }
        return out;
    };
    const simMemo = (steps, sigIn) => {
        // ⚠ `consider` 已经算过 sig ⇒ 传进来复用（原来对同一份方案算了两遍 planSig）
        const sig = sigIn !== undefined ? sigIn : planSig(steps);
        let ev = simCache.get(sig);
        if (ev === undefined) { ev = simulate(steps, cfg, target); simCache.set(sig, ev); }
        return ev;
    };
    const consider = (steps, tag, opt) => {
        if (!steps || !steps.length) return null;
        const sig = planSig(steps);
        if (seenPlan.has(sig)) return null;
        seenPlan.add(sig);
        const ev = simMemo(steps, sig);
        if (!ev.ok) return null;
        const cand = { ...ev, plan: steps, tag, opt };
        candidates.push(cand);
        return cand;
    };

    // reserve：8 条时末步必含第 8 条属性的全部增量 ⇒ 必须留一条；不足 8 条也试"留/不留"
    // ⚠ G3 剪枝（第 11 轮）：8 条满时**未必要把 8 个 reserve 全试一遍**。
    //   把 R 留到末步 ⇒ 退潜前它的组少一个人 ⇒ 那一步的倍率 M 更低。
    //   若 R 是"组内独苗"（该 enchantType 组里目标只有它一条），**留它不损失任何倍率**
    //   （n=1 本来就不贡献 0.05n²）；若 R 在多人组里，留它就把 M 拉低了。
    //   实测 22 个"8 条满"目标的**最优 reserve 有 20 个是独苗**
    //   ⇒ 只枚举"独苗属性"当 reserve（没有独苗才退回全部）。
    const _gc = {};
    for (const id of ids) { const g = PM[id].enchantType.toString(); _gc[g] = (_gc[g] || 0) + 1; }
    const singletonReserves = ids.filter(id => _gc[PM[id].enchantType.toString()] === 1);
    const reserves = ids.length >= 8
        ? (ENV.NOSINGLE ? ids : (singletonReserves.length ? singletonReserves : ids))
        : [null, ...ids];

    /**
     * `buildPlan` 记忆化（G3 性能）：枚举里有大量**等价 opt**（不同 reserve / order / 开关组合
     * 常产出同一份方案，refine 与主枚举也会重复撞）。实测 F-015 一次 solve 要调 **25 万次**
     * buildPlan（每次 0.14 ms ≈ 35 s），重复率很高 → 缓存后直接砍掉一大截。
     */
    const planCache = new Map();
    const optSig = (opt) => [
        opt.reserve, Array.isArray(opt.order) ? opt.order.join('>') : opt.order,
        opt.retractMode, opt.openReserveCash, opt.openSeparate, opt.t6, opt.postRetractSweep,
        opt.tieBreak, opt.sweepMode, (opt.splitIds || []).join('+'),
        (opt.shims || []).map(s => s.id + 'x' + s.k).join('+'),
        opt.shim ? opt.shim.id + 'x' + opt.shim.k : '-',
        opt.negPre ? opt.negPre.id + 'x' + opt.negPre.amount : '-', opt.negPreAfter,
        opt.openBeforeRetract,
    ].join('|');
    const buildPlanMemo = (opt) => {
        const sig = optSig(opt);
        let v = planCache.get(sig);
        if (v === undefined) { v = buildPlan(target, cfg, opt); planCache.set(sig, v); }
        return v;
    };

    /**
     * 对给定结构参数，"求解"垫片步数 k（**支持多条属性同时当垫片** —— bug⑩）：
     * R 随 k 大致单调（k 把消耗从末步挪到垫片步，取整红利见 L4/L5）⇒ 二分找最小的 k 使 R ≥ 100，
     * 找不到就扫一遍取 R 最大者（再在答案附近 ±2 补验，防 ceil 抖动）。
     *
     * 候选单位怎么排：把"末步本来要吃的"每个 1 单位拆出来单独成步。
     * ⚠ 排序**不能**按"绝对省下的 frac(M·r)" —— 那会挑错（bug⑩的第二半）：
     *   记 `pre` = 末步前的潜力、`|A|` = 末步消耗。此时 `R = 390 − 230·|A|/pre`，
     *   所以 R 只取决于**比值** `|A|/pre`，当前值 = `(390−R)/230`（R<100 时 > 1.26）。
     *   把一个原始耗潜 r 的单位挪出来：`|A|` 减少 ≈ M·r，`pre` 减少 `trunc(M·r)`，
     *   比值变小 ⟺ **`M·r / trunc(M·r) > |A|/pre`**。
     *   · M=1.65：r=1 → 1.65/1 = **1.65**（最赚）；`暴伤` r=3 → 4.95/4 = **1.2375 < 1.26 ⇒ 越垫越差！**
     *   （实测：按 frac 排序时求解器去垫 `暴伤`(frac 0.95 最大)，结果 R 只有 98；
     *     按比值排序时垫 `暴击`/`攻速%` 的 r=1 单位，才对得上玩家的 100%）
     * ⇒ 按 `M·r / trunc(M·r)` 从大到小排。
     */
    const tuneShim = (optBase, shimId, tagBase, baseStepsIn, baseEvIn) => {
        // ① 先建一次"无垫片"的基准方案，拿到末步内容
        //    调用方已经算过"无垫片 + 无拆分"的基准方案时可以复用（省掉 ~1/13 的 buildPlan）
        const reusable = baseStepsIn && !(optBase.splitIds || []).length && !optBase.shims && !optBase.shim;
        const base0 = reusable ? baseStepsIn : buildPlan(target, cfg, { ...optBase, shim: null, shims: null });
        const ev0 = (reusable && baseEvIn) ? baseEvIn : simulate(base0, cfg, target);
        const queue = [];
        const tr0 = ev0.ok ? traceOf(base0, ev0) : [];
        if (tr0.length) {
            const last = tr0[tr0.length - 1];
            const M = last.M;
            const lastStep = base0[base0.length - 1] || {};
            for (const id of last.moved) {
                const post = target[id];
                const pre = post - (lastStep[id] || 0);       // 末步这一步的区间 [pre, post)
                if (post <= pre) continue;
                for (let v = pre; v < post; v++) {
                    const r = incCost(PM[id], v, v + 1, cfg.eq);
                    const c = TRUNC2(M * r);
                    if (c <= 0) continue;
                    const eff = Math.round((M * r / c) * 1e6) / 1e6;   // 比值效率（越大越赚）
                    queue.push({ id, eff });
                }
            }
            queue.sort((a, b) => b.eff - a.eff || (a.id < b.id ? -1 : 1));
        }
        // ② 退化情形（基准方案不可行）：退回老办法，只试单条属性
        if (!queue.length) {
            const kmax = Math.min(Math.abs(target[shimId]) - 1, maxShim);
            if (kmax < 1) return;
            const evalOne = (k) => {
                const opt = { ...optBase, shim: k === 0 ? null : { id: shimId, k }, shims: null };
                const steps = buildPlanMemo(opt);
                const ev = simMemo(steps);
                if (ev.ok) {
                    const sig = steps.map(s => Object.entries(s).sort().map(([q, v]) => q + v).join('+')).join('|');
                    if (!seenPlan.has(sig)) { seenPlan.add(sig); candidates.push({ ...ev, plan: steps, tag: `${tagBase}|shim ${shimId}×${k}`, opt }); }
                }
                return ev.ok ? ev : null;
            };
            for (let k = 1; k <= kmax; k++) evalOne(k);
            return;
        }
        // ③ 按队列顺序分配 k 个单位（多条属性自动混用）
        const kmax = Math.min(queue.length, maxShim);
        const distOf = (k) => {
            const m = new Map();
            for (let i = 0; i < k; i++) m.set(queue[i].id, (m.get(queue[i].id) || 0) + 1);
            return [...m].map(([id, kk]) => ({ id, k: kk }));
        };
        const evalK = (k) => {
            const opt = { ...optBase, shim: null, shims: k === 0 ? null : distOf(k) };
            const steps = buildPlanMemo(opt);
            const ev = simMemo(steps);
            if (ev.ok) {
                const sig = steps.map(s => Object.entries(s).sort().map(([q, v]) => q + v).join('+')).join('|');
                if (!seenPlan.has(sig)) {
                    seenPlan.add(sig);
                    candidates.push({ ...ev, plan: steps, tag: `${tagBase}|shim ${distOf(k).map(s => s.id + '×' + s.k).join('+') || '-'}`, opt });
                }
            }
            return ev.ok ? ev : null;
        };
        let lo = 0, hi = kmax, best = -1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            const ev = evalK(mid);
            if (ev && ev.R >= needR) { best = mid; hi = mid - 1; } else lo = mid + 1;
        }
        if (best >= 0) {
            for (let k = Math.max(0, best - 2); k <= Math.min(kmax, best + 2); k++) evalK(k);   // ±2 补验（实测 ±1 与 ±2 耗时无差别，留宽一点兜底）
        } else {
            // 没有任何 k 能让 R ≥ needR（needR = Infinity 时永远走这条）⇒ 要的是"R 最大的 k"。
            // ⚠ 以前是 `for k = 0..kmax` 全扫（最多 41 次 eval）—— 这一类目标是全语料里最慢的。
            //   R(k) 是**单峰**的：每加一个垫片，|A| 减 M·r、pre 减 trunc(M·r)，
            //   只要 `M·r/trunc(M·r)` 还大于当前比值 |A|/pre 就单调上升，越过就越垫越差
            //   ⇒ 用三分搜索（≈2·log₁.₅(40) ≈ 12 次）替代全扫，再在峰附近 ±2 补验。
            let a = 0, b = kmax;
            const Rof = (k) => { const ev = evalK(k); return ev ? ev.R : -1; };
            while (b - a > 6) {
                const m1 = a + Math.floor((b - a) / 3), m2 = b - Math.floor((b - a) / 3);
                if (Rof(m1) < Rof(m2)) a = m1 + 1; else b = m2 - 1;
            }
            for (let k = Math.max(0, a - 2); k <= Math.min(kmax, b + 2); k++) evalK(k);
        }
    };

    /**
     * 负属性"先退多少"的候选值。**分粗细两档**（G3 性能）：
     *   · 细档（`negPreChoices`）—— 主枚举用；实测 4 条负属性 × 5 档 × 2 = 41 个，
     *     把快扫撑到 10 万次 buildPlan（占一半耗时）
     *   · 粗档（`negPreCoarse`）—— 只留「不先退」+ 每条的「1 单位」和「一半」，
     *     完整的扫由**精修阶段**（对最好的 12 个候选做全量 negPre 扫描，见下 ①）负责
     */
    const negPreChoices = [null];
    const negPreCoarse = [null];
    for (const id of neg) {
        const mag = Math.abs(target[id]);
        const amts = new Set([1, Math.ceil(mag / 4), Math.ceil(mag / 2), Math.ceil(mag * 3 / 4), mag - 1]);
        for (const a of [...amts].sort((x, y) => x - y)) {
            if (a >= 1 && a < mag) for (const after of [0, 1]) negPreChoices.push({ id, amount: a, after });
        }
        for (const a of new Set([1, Math.ceil(mag / 2)])) {
            if (a >= 1 && a < mag) for (const after of [0, 1]) negPreCoarse.push({ id, amount: a, after });
        }
    }
    /** 垫片属性的候选：单位原始代价最小的前两条正属性（L5：base 小的才吃得下 1 单位步） */
    const unitCost = (id) => incCost(PM[id], 0, 1, cfg.eq);
    const shimIds = (reserve) => pos.filter(id => id !== reserve && Math.abs(target[id]) >= 2)
        .sort((a, b) => unitCost(a) - unitCost(b)).slice(0, 2);

    /**
     * 一轮枚举。三个档：
     *   `'fast'`  —— 按定理取默认开关（主枚举，配粗档 negPre）
     *   `'wide'`  —— 放开 `openReserveCash / openSeparate / t6 / tieBreak` 四个维度
     *   `'full'`  —— `wide` 再加 `retractMode='first'` / `postRetractSweep` / `tieBreak='order'`（兜底）
     *
     * ⚠ G3 剪枝（实测 24 个目标的"最优方案开关"统计）：
     *   · `retractMode='first'` 24/24 从未最优 · `postRetractSweep=true` 24/24 从未最优 ·
     *     `tieBreak='order'` 24/24 从未最优（'burn' 20 次、'raw' 2 次）
     *   ⇒ 把这三个挪进 `'full'` 档，只在「快+宽扫都没拿到期望 100%」时才跑 —— 常见情形省 4 倍
     */
    const runPass = (mode) => {
        const _b0 = STATS.buildPlan;
        try {
        const wide = mode !== 'fast';
        const full = mode === 'full';
        for (const reserve of reserves) {
            const rest = ids.filter(id => id !== reserve);
            for (const order of orderCandidates(rest, target, cfg)) {
                for (const retractMode of (full ? ['late', 'first'] : ['late'])) {
                    for (const openReserveCash of (wide ? [true, false] : [true])) {
                        // bug⑩：`openSeparate`（L8 开孔单独成步、排在退潜**之前**）以前从来没被枚举过。
                        // 它只有在"预留了开孔现金"（openReserveCash）时才有意义 —— 否则会破产（bug⑦）。
                        // 单独成步的好处：开孔的原始耗潜按当时的低倍率算；并进退潜步则会被 M_all 放大。
                        // 固定用例（F-007）：并进 → 退潜只得 371；单独成步 → 376（+5），末步 R 从 99 变 100。
                        for (const openSeparate of (full && openReserveCash ? [false, true] : [false])) {
                        for (const t6 of (wide ? [true, false] : [true])) {
                            for (const prs of (full ? [false, true] : [false])) {
                              for (const tieBreak of (full ? ['burn', 'raw', 'order'] : (wide ? ['burn', 'raw'] : ['burn']))) {
                              for (const pre of [null]) {   // ⚠ 见上：negPre 的探索全部交给精修阶段（那里对 12 个种子全量扫）
                                const negPre = pre ? { id: pre.id, amount: pre.amount } : null;
                                const negPreAfter = pre ? pre.after : 0;
                                const baseOpt = { reserve, order, retractMode, openReserveCash, openSeparate, t6, postRetractSweep: prs, tieBreak, negPre, negPreAfter };
                                const preTag = pre ? `pre=${pre.id}×${pre.amount}@${pre.after}` : 'pre=-';
                                const baseSteps = buildPlanMemo(baseOpt);
                                const baseEv = consider(baseSteps, `r=${reserve}|${retractMode}|${preTag}|base`, baseOpt);
                                // 可拆属性：基准方案里在 M>1 下被消耗、单位数 ≥2 的正属性（L4）
                                // ⚠ 再加一条**剪枝**：只有当"单位原始耗潜 r × 倍率 M"有**小数**时，
                                //   拆成 1 单位步才赚得到（`trunc(M·r) < M·r`）。M·r 是整数时拆步毫无收益
                                //   （例：F-015 里 `物攻%` r=20、M=1.85 → 37.0 整数 ⇒ 拆了也白拆）→ 直接剔出候选。
                                let eligible = [];
                                if (baseEv) {
                                    const setM = new Map();
                                    for (const tr of traceOf(baseEv.plan, baseEv)) {
                                        if (tr.M > 1.0001) for (const id of tr.moved) if (!setM.has(id)) setM.set(id, tr.M);
                                    }
                                    eligible = [...setM.keys()].filter(id => {
                                        if (target[id] <= 1 || id === reserve) return false;
                                        const M = setM.get(id) || 1;
                                        for (let v = Math.max(0, (baseEv.plan ? 0 : 0)); v < Math.min(target[id], 4); v++) {
                                            const r = incCost(PM[id], v, v + 1, cfg.eq);
                                            if (M * r - TRUNC2(M * r) > 1e-6) return true;
                                        }
                                        return false;
                                    });
                                }
                                const subsets = [[]];
                                // ⚠ 实测 24 个目标的最优方案里，被拆的属性**最多 1 条**（split=CriticalDmg 8 次、其余 16 次不拆）
                                //   ⇒ 只取前 2 条做子集（子集数 8 → 4）；需要更多时走 ull 档
                                for (const id of eligible.slice(0, 2)) for (const s of [...subsets]) subsets.push([...s, id]);
                                for (const splitIds of subsets) {
                                    const opt = { ...baseOpt, splitIds };
                                    const tagBase = `r=${reserve}|${retractMode}|${preTag}|split=${splitIds.join('+') || '-'}`;
                                    consider(buildPlanMemo(opt), tagBase, opt);
                                    // ⚠ 只调一次 tuneShim：它现在内部自己按 `M·r/trunc(M·r)` 排"可垫片队列"（bug⑩-2），
                                    // 与旧版传进来的 shimId 无关 —— 以前对每条 sid 都调一次，等于白跑一遍（2 倍浪费）
                                    tuneShim(opt, shimIds(reserve)[0], tagBase, baseSteps, baseEv);
                                }
                              }
                              }
                            }
                        }
                        }
                    }
                }
            }
        }
        } finally { STATS['pass_' + mode] = (STATS['pass_' + mode] || 0) + (STATS.buildPlan - _b0); }
    };

    runPass('fast');
    // ⚠ bug⑨：宽扫**必须无条件跑**。它探索的是和快扫完全不同的结构开关
    //   （openReserveCash / openSeparate / t6 / tieBreak）。
    //   以前写成「快扫没有 R≥100 才跑宽扫」→ 一旦快扫凑出 R=106/4 步，宽扫就被跳过，
    //   而目标函数是字典序 (min(R,100), −N)：R 封顶 100 以后**步数才是决定性的**，
    //   宽扫给出的 R=103/3 步明显更优。固定用例见 scratch/quiz-18。
    //   唯一能省掉的情形：快扫已经给出 1 步方案（步数下界，不可能更好）。
    const bestN0 = candidates.reduce((m, c) => Math.min(m, c.N), Infinity);
    if (bestN0 > 1) runPass('wide');
    // `full` 档（retractMode='first' / postRetractSweep / tieBreak='order'）只在
    // 「快 + 宽」都没拿到期望 100% 时才跑（实测这三维在 24/24 个目标上从未最优）
    const bestExp = candidates.reduce((m, c) => Math.max(m, c.expected ?? 0), 0);
    // ⚠ 触发条件收紧：只在「快扫+宽扫**一个可行候选都没有**」或「期望 100% 没拿到 **且** 候选很少」时才跑 full。
    //   实测（24 目标 + 50 个随机目标对照，见 scratch/cmp-full.mjs）：ull 的三个专属开关
    //   （retractMode='first' / postRetractSweep / tieBreak='order' / openSeparate）在 24 个已知目标上**从未**进最优；
    //   但在随机目标里**有 1 例**（{AtkRate:7,Str:8,DefBreaker:-4}@P0=77）关掉 full 就变成**无解**
    //   ⇒ 所以 full 不能删，只是不该「只要没拿到期望 100% 就无脑跑」。
    if (ENV.NOFULL) { /* skip */ } else if (!candidates.length) runPass('full');

    // 目标函数：字典序 ( min(R, needR), −N )，再破平：单条成功率更高者优（**免费余量**），最后终态潜力
    //   needR = 100（默认）⇒ 优化线①：到 100% 就封顶，步数优先
    //   needR = Infinity  ⇒ 优化线②：单条成功率不封顶，超过 100% 继续优化
    //   `cfg.matOn`     ⇒ 优化线①的变体：封顶之后先比**总素材消耗**，再比步数（见下）
    //   ⚠ 第三项 `c.R`：步数打平时选 R 更大的那个 —— 步数相同、必定成功的保证相同，
    //     但 R 高一点能吸收玩家手工操作的小误差（"余量"），**不花任何额外代价**。
    //     （实测 F-018：线①原本给 3 步 R=100，加这一项后同 3 步 R=101）
    // ⚠ 「素材优先」线（`cfg.matOn`，用户 2026-12-16）：到 `needR` 之后**先比素材消耗**、再比步数。
    //   代价只有 `simulate` 里那几个加法（前缀和查表），所以直接放进同一个 key，不另写一套搜索。
    const matOn = cfg.matOn === true;
    const key = matOn
        ? (c) => [Math.min(c.R, needR), -(c.mat ?? 0), -c.N, c.R, c.finalP]
        : (c) => [Math.min(c.R, needR), -c.N, c.R, c.finalP];
    const better = (a, b) => {
        const ka = key(a), kb = key(b);
        for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] > kb[i];
        return false;
    };
    /**
     * 候选排序（**性能**）：原来写成
     *   `candidates.sort((a,b) => better(a,b) ? -1 : better(b,a) ? 1 : 0)`
     * —— 每次比较最多要算 **4 次 `key()`**（每次分配一个数组），而候选有几千个、整轮要排 5 遍
     * （V8 采样里 `ArrayTimSort` 占 8.5%）。这里改成"装饰-排序"：
     * 每个候选的 key 只算一次、挂在 `_k` 上（候选对象只在本次 solve 内存在，key 也不会变）。
     */
    const sortCandidates = () => {
        for (const c of candidates) if (c._k === undefined) c._k = key(c);
        candidates.sort((a, b) => {
            const ka = a._k, kb = b._k;
            for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] > kb[i] ? -1 : 1;
            return 0;
        });
    };

    // ── 局部精修：围绕当前最好的若干个候选，扫三个参数 ──
    //    ① 「先退多少」（negPre：选哪条负属性、退几单位换现金）
    //    ② 垫片步数 k（±1..3）
    //    ③ 拆分集合（逐条增/减）
    if (candidates.length) {
        sortCandidates();
        const seedCount = Math.min(12, candidates.length);
        const seeds = candidates.slice(0, seedCount);
        for (let seedIdx = 0; seedIdx < seeds.length; seedIdx++) {
            const seed = seeds[seedIdx];
            if (!seed.opt) continue;
            const base = seed.opt;
            // ① 先退多少 + 插在哪一步
            if (neg.length) {
                const nPos = Math.max(0, pos.filter(p => p !== base.reserve).length - 1);
                for (const id of neg) {
                    for (let amt = 1; amt <= Math.abs(target[id]) - 1; amt++) {
                        for (let after = 0; after <= Math.min(nPos, 3); after++) {
                            const opt = { ...base, negPre: { id, amount: amt }, negPreId: null, negPreAfter: after };
                            consider(buildPlanMemo(opt), `refine:neg ${id}×${amt}@${after}`, opt);
                        }
                    }
                }
            }
            // ② 垫片步数微调（多条垫片时逐条 ±3）
            if (base.shims && base.shims.length) {
                for (const s of base.shims) {
                    for (let d = -3; d <= 3; d++) {
                        const k = s.k + d;
                        if (k < 0) continue;
                        const shims = base.shims
                            .map(x => (x.id === s.id ? { id: s.id, k } : x))
                            .filter(x => x.k > 0);
                        const opt = { ...base, shim: null, shims: shims.length ? shims : null };
                        consider(buildPlanMemo(opt),
                            `refine:shim ${shims.map(x => x.id + '×' + x.k).join('+') || '-'}`, opt);
                    }
                }
            }
            // ③ 拆分集合微调（逐条增/减）
            for (const id of pos.filter(p => p !== base.reserve)) {
                if (Math.abs(target[id]) < 2) continue;
                const cur = new Set(base.splitIds || []);
                const add = [...cur, id];
                const del = [...cur].filter(x => x !== id);
                consider(buildPlan(target, cfg, { ...base, splitIds: add }), `refine:split+${id}`, { ...base, splitIds: add });
                consider(buildPlan(target, cfg, { ...base, splitIds: del }), `refine:split-${id}`, { ...base, splitIds: del });
            }
            // ④ 换 reserve / 换顺序 / 开关翻转（结构性扰动，用来跳出现有档位）
            for (const reserve of reserves) {
                if (reserve === base.reserve) continue;
                const rest2 = ids.filter(id => id !== reserve);
                for (const order of orderCandidatesPlus(rest2, target, cfg)) {
                    const opt = { ...base, reserve, order };
                    consider(buildPlanMemo(opt), `refine:reserve=${reserve}`, opt);
                }
            }
            // ⑤ 开关 + 扫法（+ 另一个引入顺序）的全组合
            //   ⚠ 精修**一次只翻一个维度**（② 垫片 / ③ 拆分 / ④ reserve+order / ⑤ 开关+扫法），
            //     各变体都基于同一个种子 ⇒ **两个维度同时变**的组合不会被生成。
            //     实测（P₀=120 那题，真值 100% vs 求解器 99%）：需要
            //     `reserve=AtkRate + 轮转序order + split=CriticalDmg + openReserveCash=false
            //      + sweepMode=order + 垫片 k=17` —— 种子是「|Φ| 降序 order + k=14」，
            //     ④ 只换 order（仍 cash=true）、⑤ 只翻 cash/扫法（仍用旧 order）⇒ 永远凑不齐。
            //   ⇒ ⑤ 里把 `orderCandidates` 的另一个序也带上，并顺带粗调垫片 k（±3/±6）。
            const seedShims = base.shims && base.shims.length ? base.shims : (base.shim ? [base.shim] : null);
            const altOrders = orderCandidatesPlus(ids.filter(id => id !== base.reserve), target, cfg)
                .filter(o => o.join(',') !== (base.order || []).join(','));
            const orderList = [base.order, ...altOrders];
            const flagNames = ['openReserveCash', 't6', 'postRetractSweep', 'openBeforeRetract'];
            const TOP_SEEDS = 4;      // 只有最好的几个种子做这套组合（控成本）
            for (let mask = 0; mask < (1 << flagNames.length); mask++) {
                for (const sweepMode of ['greedy', 'order']) {
                    for (let oi = 0; oi < orderList.length; oi++) {
                        if (oi > 0 && seedIdx >= TOP_SEEDS) break;
                        const opt = { ...base, sweepMode, order: orderList[oi] };
                        for (let b = 0; b < flagNames.length; b++) opt[flagNames[b]] = !!(mask & (1 << b));
                        consider(buildPlanMemo(opt),
                            `refine:flags=${mask}|sweep=${sweepMode}${oi ? '|ord' + oi : ''}`, opt);
                        if (seedShims && seedIdx < TOP_SEEDS) {
                            const k0 = seedShims[0].k;
                            for (const dk of [-3, 3, 6]) {
                                const k = k0 + dk;
                                if (k < 0) continue;
                                const shims = seedShims.map((s, q) => ({ id: s.id, k: q === 0 ? k : s.k }));
                                const opt2 = { ...opt, shim: null, shims };
                                consider(buildPlanMemo(opt2),
                                    `refine:flags=${mask}|sweep=${sweepMode}${oi ? '|ord' + oi : ''}|shim${dk > 0 ? '+' : ''}${dk}`, opt2);
                            }
                        }
                    }
                }
            }
        }
        sortCandidates();
    }

    if (!candidates.length) {
        return {
            ok: false, C, G, M_all, capacity,
            note: '构造出的候选全部不可行（目标可能无法达成，或需要超出当前结构族的方案）',
        };
    }

    /**
     * 相邻步合并（bug ⑫ —— 步数瘦身）
     *
     * 构造器一次只动一条属性（`pickNext` 每次只返回一个 id），可有些相邻两步的**倍率是一样的**
     * （例如 `暴伤+7` 与 `物攻%+1` 各自都在组内独苗 ⇒ 都是 M=1），合并后 trunc 也不再分开做，
     * 于是**白赚一步**。固定用例 F-015：玩家 22 步、求解器 23 步，差的正是这一步。
     *
     * 只在目标函数 `(min(R,100), −N)` **不变差**时才接受合并（倍率可能被抬高，R 可能掉下来）。
     */
    const mergeSteps = (plan) => {
        let cur = plan.map(s => ({ ...s }));
        let improved = true;
        while (improved) {
            improved = false;
            const evCur = simulate(cur, cfg, target);
            if (!evCur.ok) return cur;
            for (let i = 0; i + 1 < cur.length; i++) {
                const merged = { ...cur[i] };
                for (const [k, v] of Object.entries(cur[i + 1])) {
                    const nv = (merged[k] || 0) + v;
                    if (nv === 0) delete merged[k]; else merged[k] = nv;
                }
                if (!Object.keys(merged).length) continue;
                const trial = [...cur.slice(0, i), merged, ...cur.slice(i + 2)];
                const ev = simulate(trial, cfg, target);
                if (!ev.ok) continue;
                if (Math.min(ev.R, needR) < Math.min(evCur.R, needR)) continue;   // 主目标不许掉
                cur = trial;
                improved = true;
                break;
            }
        }
        return cur;
    };

    // 对当前最好的若干个候选做一次合步瘦身，再重新排序
    sortCandidates();
    {
        const top = candidates.slice(0, 12);
        for (const c of top) {
            if (!c.plan || c.plan.length < 2) continue;
            const merged = mergeSteps(c.plan);
            if (merged.length < c.plan.length) {
                const ev = simulate(merged, cfg, target);
                if (ev.ok) {
                    const sig = merged.map(s => Object.entries(s).sort().map(([q, v]) => q + v).join('+')).join('|');
                    if (!seenPlan.has(sig)) {
                        seenPlan.add(sig);
                        candidates.push({ ...ev, plan: merged, tag: `${c.tag}|合步 ${c.plan.length}→${merged.length}`, opt: c.opt });
                    }
                }
            }
        }
        sortCandidates();
    }

    /**
     * 局部搜索收尾（bug ⑭）—— **随机爬山打磨最优方案**
     *
     * 构造器是"一次只动一条属性"的流水线，可有些更优方案要靠"少开一个孔、把它塞进退潜步"
     * 这类**跨步搬动**才想得到（例：题① P₀=70 求解器 6 步 R=53 → 爬山 5 步 R=55）。
     * 用 `local-search.mjs` 的变异算子（拆步/并步/挪 1 单位/换序/提前）在**合步之后**的最优方案上爬山：
     * 实测 iters=8000 × 8 种子 ≈ 1 s，能抓到 题①P70 的 R 改进 与 配置_3 的 45→44。
     * ⚠ 必须放在**合步之后**（合步前的方案爬山爬不到合步后的那些邻域）。
     */
    if (candidates.length && !ENV.NOPOLISH) {
        for (let round = 0; round < 2; round++) {
            const seedC = candidates[0];
            if (!seedC || !seedC.plan || seedC.plan.length < 2) break;
            let any = false;
            for (let seed = 1; seed <= 8; seed++) {
                const res = climb(seedC.plan, target, cfg, { iters: Number(ENV.PITERS || 1000), seed, requireR: needR });   // ⚠ 1000 就够（实测 24 目标 + 160 随机目标与 8000 完全一致），8000 时爬山占了 70~84% 的运行时间
                if (res.best && better(res.best.ev, seedC)) {
                    const sig = res.best.plan.map(s => Object.entries(s).sort().map(([q, v]) => q + v).join('+')).join('|');
                    if (!seenPlan.has(sig)) {
                        seenPlan.add(sig);
                        candidates.push({ ...res.best.ev, plan: res.best.plan, tag: `${seedC.tag}|爬山打磨${round + 1}`, opt: seedC.opt });
                        any = true;
                    }
                }
            }
            sortCandidates();
            // ⚠ 这一轮什么都没找到 ⇒ 起点没变、种子没变，再跑一遍结果必然一样 → 直接收工（省一半爬山）
            if (!any) break;
        }
    }

    const best = candidates[0];
    const out = {
        ...best, C, G, M_all, capacity, capacityOK,
        // 收尾给最优方案补一份逐步 trace（搜索阶段是 noTrace，候选身上没有）
        trace: traceOf(best.plan, best),
        note: `候选 ${candidates.length} 个；最优：${best.tag}${capacityNote}`,
    };
    if (collect) out.candidates = candidates.slice(0, 20);
    return out;
}

/**
 * **「属性还能再拉高吗」探测（线② 研究模式的第二个问题）**
 *
 * 玩家写附魔公式时问的两件事其实是两个不同的问题：
 *   ① 「这么附，单条成功率最高能到多少？」 → `solve(target, cfg, { requireR: Infinity })`
 *   ② 「某些属性是不是能再拉高？」          → **本函数**
 * ②不是"max R"，而是：**保持其它属性和目标不变、仍保证 R ≥ needR 的前提下，
 * 单看这一条属性最多能推到多少**（正属性 → 往上顶到上限；负属性 → 往下顶到下限）。
 *
 * 负属性：退得越多、末步拿到的潜力越多 ⇒ 只会更好，所以基本都能顶到该等级的下限。
 * 正属性：靠二分（可行性随目标值单调变差）。每一步都是一次完整 solve，慢但可信。
 *
 * @param {Object} target  原始目标
 * @param {Object} cfg     makeConfig(...)
 * @param {Object} [opts]  { requireR=100, ids=null（只探这几条） }
 * @returns {{ok:boolean, note?:string, base?:Object, rows:Array<{id, from, to, gain, proven:boolean}>}}
 */
export function attrCapacity(target, cfg, opts = {}) {
    const { requireR = 100, ids = null, maxExtra = 12 } = opts;
    const base = solve(target, cfg, { requireR });
    if (!base.ok) return { ok: false, note: `原目标就做不到 R≥${needRText(requireR)}：${base.note}`, rows: [] };
    const rows = [];
    const list = ids || Object.keys(target);
    for (const id of list) {
        const dir = target[id] > 0 ? 1 : -1;
        const lim = dir > 0 ? calAttrMaxLimit(PM[id], cfg.level) : calAttrMinLimit(PM[id], cfg.level);
        const span = Math.abs(lim - target[id]);
        // 可行(v) = 把这条属性的目标改成 v 之后，仍能达成 R ≥ gate
        //   ⚠ 不能只看 `r.ok`：R≥100 不可达时 solve 仍会返回"R 最大的方案"（ok=true，R 可能只有 10）
        //   ⇒ 必须直接比 R。`requireR = Infinity` 时没有阈值可比，改用"不低于原目标的最大 R"。
        const gate = requireR === Infinity ? base.R : requireR;
        const feasible = (v) => {
            const t = { ...target, [id]: v };
            const r = solve(t, cfg, { requireR });
            return r.ok && r.R >= gate ? r.R : null;
        };
        let best = target[id], proven = false;
        if (span === 0) {
            proven = true;                       // 已经在等级上下限上，没法再推
        } else if (span <= maxExtra) {
            // 小跨度直接线性扫（不依赖单调性假设）
            for (let k = 1; k <= span; k++) {
                const v = target[id] + dir * k;
                if (feasible(v) === null) { proven = true; break; }
                best = v;
            }
            if (best === lim) proven = true;
        } else {
            let lo = 0, hi = span;                // lo 可行、hi 待测
            while (lo < hi) {
                const mid = Math.ceil((lo + hi) / 2);
                if (feasible(target[id] + dir * mid) === null) hi = mid - 1; else lo = mid;
            }
            best = target[id] + dir * lo;
            proven = feasible(target[id] + dir * Math.min(span, lo + 1)) === null;
        }
        rows.push({ id, from: target[id], to: best, gain: Math.abs(best - target[id]), limit: lim, proven });
    }
    rows.sort((a, b) => b.gain - a.gain);
    return { ok: true, base, rows };
}

const needRText = (x) => (x === Infinity ? '∞' : String(x));

export { newState, pushStep, stepDelta, affordableUnits };
