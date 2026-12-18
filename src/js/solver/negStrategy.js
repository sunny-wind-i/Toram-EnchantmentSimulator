/* ============================================================================
   ⚠ 本文件由 deepseek-workspace/solver/ 移植而来（2026-12-16），是自动求解（场景1/场景2）的内核。
   ⚠ 修改后必须重跑 deepseek-workspace/solver/verify-all.mjs（它现在 import 的就是本文件）。
   自动选择负属性（场景1）—— 退潜策略 + 负属性集枚举 + 精算

   用户 2026-12-16 确认的设计：
     · 三档输入统一成「在剩余槽位里从候选池补 ≤ s 条」
     · 词条上限 `maxAttrs`（默认 8）= 装备上最多能附几条属性（正 + 负合计）
     · 自动补的负属性一律**退满该等级下限**
       （⚠ 例外：素材优先线 `cfg.matOn` 会在精算之后**少退几档**以省素材 —— 见 `trimNegatives`，2026-12-18）
     · 同组可以取多条（默认每组最多 2 条）
     · 黑名单（= 退潜策略）可叠加、取并集；**只约束自动挑选，不否决用户显式给定的负属性**
     · 线①/线② 由 `requireR` 选择（默认 Infinity = 线②）

   退潜策略（＝"不能退"的黑名单）：
     general      通用策略（**默认启用**）：排除所有非双倍退潜属性 + 物抗%/魔抗% + 速度所有 + 暴击所有 + 属性所有
     physical     物理职业策略：能力数值所有 + 物攻 + 物攻% + 稳定率% + 物理贯穿%
     magical      魔法职业策略：能力数值所有 + 魔攻 + 魔攻% + 稳定率% + 魔法贯穿%
     noMpRecovery 排除魔法自然回复策略：MP自回 + MP自回%
   另有「游戏内根本不能退」的属性（8 种伤害减轻 + 原属性/非原属性）永远不进池。
   ============================================================================ */
import {
    PM, phi, simulate, calAttrMinLimit, checkTarget, multiplierFast, matTable, WEAPON as WEAPON_EQ,
} from './enchantModel.js';
import { buildPlan, solve } from './enchantSolver.js';

const ABILITY_IDS = ['Str', 'StrRate', 'Int', 'IntRate', 'Vit', 'VitRate', 'Agi', 'AgiRate', 'Dex', 'DexRate'];
const SPEED_IDS = ['Aspd', 'AspdRate', 'Cspd', 'CspdRate'];
const CRIT_IDS = ['Critical', 'CriticalRate', 'CriticalDmg', 'CriticalDmgRate'];
const ELEMENT_GROUP = 'ENCHANT_TYPE_8';           // 六抗性 + 六对属
const ELEMENT_ADDITION_GROUP = 'ENCHANT_TYPE_10'; // 属性觉醒（永远不进池）

/**
 * **「尽量不使用」的备用属性**：
 *   目前只剩 **魔法自然回复%（MpRecoveryRate）**。
 *   （物理抗性%/魔法抗性% 在 2026-12-16 被用户改成了独立的「不退双抗策略」，见 `noDoubleResist`。）
 * 规则（用户原话）："尽可能不要使用这些属性，如果能不使用这些属性让成功率达到 100 的情况，
 * 就不要考虑使用这三条属性；如果成功率不满，且加入这三种可以明确提高成功率、明确优于其他方法再使用，否则不使用。"
 * ⇒ 实现成两层：先用**不含这三条**的池子求；**能到 R ≥ 100 就用它**；
 *    只有到不了 100% 时才放开备用池，且**必须严格更优**才采用。
 */
export const SOFT_BAN_IDS = ['MpRecoveryRate'];

const STRATEGY_STATIC = {
    physical: [...ABILITY_IDS, 'Atk', 'AtkRate', 'Sta', 'DefBreaker'],
    magical: [...ABILITY_IDS, 'Matk', 'MatkRate', 'Sta', 'MdefBreaker'],
    noMpRecovery: ['MpRecovery'],          // ⚠ 只禁"魔法自然回复"（数值版）；HP自回%不在此列
    noDoubleResist: ['PowerResist', 'MagicResist'],   // 不退双抗策略（默认启用）
};

export const STRATEGY_INFO = {
    general: '通用策略（默认启用）：排除 非双倍退潜属性 + 不常用属性',
    noDoubleResist: '不退物抗/魔抗（默认启用）：排除 物理抗性% / 魔法抗性%',
    physical: '物理职业策略：排除 物理输出相关',
    magical: '魔法职业策略：排除 魔法输出相关',
    noMpRecovery: '不退数值魔法自然回复：排除 数值魔法自然回复',
};
// ⚠ 「不退双抗策略」**默认打开**（用户 2026-12-16）：默认不考虑退双抗，除非用户把它关掉。
export const DEFAULT_STRATEGIES = ['general', 'noDoubleResist'];

/**
 * 叠加若干退潜策略 → 被禁用的属性 id 集合
 * @param {Object} cfg makeConfig(...)  —— 通用策略依赖装备类型（双倍退潜标记是分武器/服装的）
 * @param {string[]} strategies
 */
export function bannedAttributes(cfg, strategies = DEFAULT_STRATEGIES) {
    const set = new Set();
    // ⚠ 按 id 判装备类型（`cfg.eq` 经过 postMessage/JSON 会变成另一个对象，`===` 会静默失效）
    const eqId = cfg.eq && typeof cfg.eq === 'object' ? cfg.eq.id : cfg.eq;
    const isDbl = (p) => (eqId === WEAPON_EQ.id ? p.isWeaponDoublePotential : p.isArmorDoublePotential);
    for (const s of strategies) {
        // 自定义黑名单：直接传 { ids: [...] }（用户自建），与内置策略一样取并集
        if (s && typeof s === 'object' && Array.isArray(s.ids)) {
            for (const id of s.ids) if (PM[id]) set.add(id);
            continue;
        }
        if (s === 'general') {
            for (const [id, p] of Object.entries(PM)) {
                if (!isDbl(p)) set.add(id);                                  // 非双倍退潜 → 排除
                if (p.enchantType.toString() === ELEMENT_GROUP) set.add(id); // 属性所有 → 排除
            }
            for (const id of [...SPEED_IDS, ...CRIT_IDS]) set.add(id);
        } else if (STRATEGY_STATIC[s]) {
            for (const id of STRATEGY_STATIC[s]) set.add(id);
        }
    }
    return set;
}

/** 装备类型（双倍退潜标记分武器/服装两套，必须用真实的 EquipmentType 常量） */

/**
 * 负属性候选池
 * @returns {{pool:Array, all:Array, banned:Set, slots:number}}
 *   `pool` 已经过「组内只留收益最高的 maxPerGroup 条」的**精确降维**：
 *   同组属性对倍率的影响完全相同，组内取收益最大的那条一定不劣 ⇒ 无损。
 */
export function negativePool(target, cfg, { strategies = DEFAULT_STRATEGIES, maxAttrs = 8, maxPerGroup = 4, softBan = false } = {}) {
    const banned = bannedAttributes(cfg, strategies);
    const all = [];
    for (const [id, p] of Object.entries(PM)) {
        if (p.isNegativePossible === false) continue;              // 游戏内退不了（8 种伤害减轻等）
        if (p.enchantType.toString() === ELEMENT_ADDITION_GROUP) continue;   // 属性觉醒
        if (id in target) continue;                                // 不能既是正又是负
        const mn = calAttrMinLimit(p, cfg.level);
        if (mn >= 0) continue;                                     // 该等级下限不是负数 ⇒ 退不了
        const gain = -phi(id, mn, cfg.eq);
        if (gain <= 0) continue;
        if (banned.has(id)) continue;
        if (softBan && SOFT_BAN_IDS.includes(id)) continue;        // 「尽量不使用」的备用属性
        all.push({ id, mn, gain, group: p.enchantType.toString(), name: p.nameChsAbbr || p.nameChsFull });
    }
    const byG = {};
    for (const x of all) (byG[x.group] ||= []).push(x);
    const pool = [];
    // ⚠ 组内降维的排序：**收益大的优先；收益打平时优先"非备用属性"**
    //   （物抗%/魔抗% 与 物防%/魔防% 同组同收益 70，完全可互换 ⇒ 一律优先用不敏感的那两条）
    const rank = (a, b) => (b.gain - a.gain) || ((SOFT_BAN_IDS.includes(a.id) ? 1 : 0) - (SOFT_BAN_IDS.includes(b.id) ? 1 : 0));
    for (const g in byG) pool.push(...byG[g].sort(rank).slice(0, Math.max(1, maxPerGroup)));
    pool.sort(rank);
    return { pool, all, banned, slots: Math.max(0, maxAttrs - Object.keys(target).length) };
}

/* ---------------------------- 枚举 ---------------------------- */

/** 枚举 ≤ maxSize 条的多重集（每组不超过 maxPerGroup 条） */
function enumerateSets(pool, maxSize, maxPerGroup) {
    const out = [];
    const cnt = {};
    const cur = [];
    const dfs = (start) => {
        if (cur.length) out.push([...cur]);
        if (cur.length >= maxSize) return;
        for (let i = start; i < pool.length; i++) {
            const x = pool[i];
            if ((cnt[x.group] || 0) >= maxPerGroup) continue;
            cnt[x.group] = (cnt[x.group] || 0) + 1;
            cur.push(x);
            dfs(i + 1);
            cur.pop();
            cnt[x.group]--;
        }
    };
    dfs(0);
    return out;
}

/* ---------------------------- 代理打分 ---------------------------- */

const phiAbs = (id, tgt, cfg) => Math.abs(phi(id, tgt[id], cfg.eq));

/** round-robin 引入顺序（同组内按 |Φ| 从大到小）—— 与 solve 里 orderCandidates 的第一版一致 */
function rrOrder(ids, tgt, cfg) {
    const groups = {};
    for (const id of ids) (groups[PM[id].enchantType.toString()] ||= []).push(id);
    for (const g in groups) groups[g].sort((a, b) => phiAbs(b, tgt, cfg) - phiAbs(a, tgt, cfg));
    const out = [];
    for (let k = 0; ; k++) {
        let any = false;
        for (const g in groups) if (groups[g][k] !== undefined) { out.push(groups[g][k]); any = true; }
        if (!any) break;
    }
    return out;
}

/**
 * 候选方案的排序键（字典序最大化）
 *   · 普通线：`[min(R, needR), −步数]`
 *   · **素材优先线**（`cfg.matOn` ⇒ 每个 `simulate`/`solve` 结果都带 `mat`）：
 *     `[min(R, needR), −总素材消耗, −步数]` —— 到 `needR` 之后先省素材、再省步数
 * @param {number|null} mat 总素材消耗；`null`/`undefined` 表示不算素材（普通线）
 */
const keyOf = (R, N, needR, mat) => (mat === undefined || mat === null)
    ? [Math.min(R, needR), -N]
    : [Math.min(R, needR), -mat, -N];
const keyBetter = (a, b) => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
    return false;
};

/* ---------------------------- solve 结果缓存（跨调用） ----------------------------
   同一个（目标 + 配置 + requireR）的 `solve` 结果完全确定 ⇒ 可以缓存。
   典型命中场景：① 严格层/放宽层会**重复解同一批候选**（放宽层的池子里本来就含着严格层的那些）
                ② 界面里反复查同一个目标；③ 场景2 的多次探针里重复出现的目标。 */
const _solveCache = new Map();
const SOLVE_CACHE_MAX = 512;
export function solveMemo(target, cfg, opts = {}) {
    const key = JSON.stringify([
        Object.entries(target).sort(),
        cfg.eq && typeof cfg.eq === 'object' ? cfg.eq.id : cfg.eq,
        cfg.level, cfg.P0, cfg.base, cfg.m2, opts.requireR ?? 100,
        // 「素材优先」线要把素材条件也算进缓存键，否则素材条件不同的两次求解会互相顶掉
        cfg.matOn === true ? matTable(cfg).key : 0,
    ]);
    const hit = _solveCache.get(key);
    if (hit !== undefined) return hit;
    const v = solve(target, cfg, opts);
    if (_solveCache.size >= SOLVE_CACHE_MAX) _solveCache.delete(_solveCache.keys().next().value);
    _solveCache.set(key, v);
    return v;
}
export function clearSolveCache() { _solveCache.clear(); }

/**
 * **自动选择负属性**（对外入口 —— 两层：先"不用备用属性"，必要时才放开）
 *
 * 「尽量不使用」的备用属性（`SOFT_BAN_IDS`：物抗% / 魔抗% / 魔法自然回复%）规则：
 *   ① 先用**不含这三条**的池子求；**只要能做到 R ≥ 100（稳附）就用它**，绝不启用备用属性。
 *   ② 做不到 100% 时才放开备用池；**只有严格更优（R 更高）才采用**，否则仍然不用。
 *
 * @param {Object} target   已给定的正属性（**不要含要自动挑的负属性**）
 * @param {Object} cfg      makeConfig(...)
 * @param {Object} [opts]
 *   strategies    退潜策略名数组（默认 ['general']）
 *   requireR      100 = 线①，Infinity = 线②（默认）
 *   maxAttrs      词条上限（默认 8）
 *   maxPerGroup   同组最多取几条（默认 2）
 *   maxAuto       自动补的条数上限（默认 = 剩余槽位）
 *   topN          返回前几组方案（默认 5）
 *   topK          用完整 solve 精算的候选数（默认 8）
 *   softMargin    启用备用属性所需的最小 R 提升（默认 0 = 严格更优即可）
 *   softBan       false = 强制放开备用属性（内部也用）
 * @returns {{ok:boolean, best?:Object, candidates?:Array, evaluated:number, note:string,
 *            tier?:'strict'|'relaxed', softUsed?:string[]}}
 */
export function chooseNegatives(target, cfg, opts = {}) {
    const needR = opts.requireR ?? Infinity;
    // ⚠ `opts.softMargin` 不再使用（以前是"备用属性要严格更优才采用"的门槛，现在由排序偏好天然满足）
    // 并行版的两个内部钩子：`__dryRun`（只出候选名单）/`__preSolved`（喂已算好的结果）
    //   → 直接走单层，不套两层逻辑（层由调用方决定传 softBan）
    if (opts.__dryRun || opts.__preSolved) {
        return chooseCore(target, cfg, { ...opts, softBan: opts.softBan !== false });
    }
    // ⚠ 用户 2026-12-16：**不再分两层**（严格层/放宽层各跑一遍，到不了 100% 时白花一倍时间）——
    //   现在只跑一层（池子里含备用属性），"尽量不用备用属性"改由 finalizePicked 的排序偏好实现。
    const res = chooseCore(target, cfg, { ...opts, softBan: false });
    const used = (res.ok && res.best) ? Object.keys(res.best.negatives).filter(id => SOFT_BAN_IDS.includes(id)) : [];
    return { ...res, tier: used.length ? 'relaxed' : 'strict', softUsed: used };
}

/**
 * **异步版** `chooseNegatives` —— 给浏览器界面用：把「精算候选」那一段拆成一片一片，
 * 每解一个候选之前 `await opts.yieldFn()` 让出主线程（一次 `solve` 约 0.6~1.4 s，
 * 所以界面最长的卡顿就是这么久；彻底不卡要等 Web Worker 那一步）。
 *
 * 与同步版逻辑**完全一致**（同样单层、同样的目标函数与排序偏好），只是多让了几次线程。
 * @param {Object} [opts.yieldFn]  () => Promise —— 让出主线程；默认什么都不做
 * @param {Object} [opts.onProgress] (done, total, phase) => void
 */
export async function chooseNegativesAsync(target, cfg, opts = {}) {
    const needR = opts.requireR ?? Infinity;
    const tick = opts.yieldFn || (() => Promise.resolve());
    const onProgress = opts.onProgress || (() => {});

    // ⚠ 用户 2026-12-16：不再分「严格层 / 放宽层」两遍跑（到不了 100% 时会白花一倍时间）——
    //   只跑一层（池子含备用属性），"尽量不用备用属性"由 finalizePicked 的排序偏好负责。
    // ① 枚举 + 代理排序（~50~150 ms，可接受同步）
    const dry = chooseCore(target, cfg, { ...opts, softBan: false, __dryRun: true });
    // 早退路径（没有槽位 / 候选池为空 / 目标不合法）返回的就是最终结果
    if (dry && !dry.dryRun) {
        const used = (dry.ok && dry.best) ? Object.keys(dry.best.negatives).filter(id => SOFT_BAN_IDS.includes(id)) : [];
        return { ...dry, tier: used.length ? 'relaxed' : 'strict', softUsed: used };
    }
    let res;
    if (!dry || !dry.picked || !dry.picked.length) {
        res = chooseCore(target, cfg, { ...opts, softBan: false });
    } else {
        // ② 逐个精算（**每解一个之前让出主线程 + 报进度**）
        const finalists = [];
        for (let i = 0; i < dry.picked.length; i++) {
            onProgress(i, dry.picked.length, 'single');
            await tick();
            const p = dry.picked[i];
            const one = solve(p.target, cfg, { requireR: needR });
            if (!one || !one.ok) continue;
            // ★「素材优先」线：退潜量精修（与同步版同一套，见 trimNegatives）
            const t = cfg.matOn === true ? trimNegatives(one, p.target, cfg, needR, Object.keys(p.negatives)) : null;
            if (t) finalists.push({ ...p, negatives: t.negatives, target: t.target, res: t.res });
            else finalists.push({ ...p, res: one });
        }
        onProgress(dry.picked.length, dry.picked.length, 'single');
        res = finalizePicked(finalists, dry.meta, needR, opts.topN ?? 5);
    }
    const used = (res.ok && res.best) ? Object.keys(res.best.negatives).filter(id => SOFT_BAN_IDS.includes(id)) : [];
    return { ...res, tier: used.length ? 'relaxed' : 'strict', softUsed: used };
}

/** 内部：单层求解（`softBan` 决定池子里是否包含「尽量不使用」的属性） */
function chooseCore(target, cfg, opts = {}) {
    const {
        strategies = DEFAULT_STRATEGIES,
        requireR = Infinity,
        maxAttrs = 8,
        maxPerGroup = 4,
        topN = 5,
        topK = 8,
        softBan = false,   // 用户 2026-12-16：备用属性不再从池子里剔掉，只影响排序偏好
        enumLimit = 4000,
    } = opts;
    const needR = requireR;
    // 前置校验：目标本身不合法 / 已给条数超过词条上限 → 直接报清楚，别让调用方以为"无解"
    const bad = checkTarget(target, cfg);
    if (bad) return { ok: false, evaluated: 0, note: `给定目标不合法：${bad}` };
    if (Object.keys(target).length > maxAttrs) {
        return { ok: false, evaluated: 0, note: `已给 ${Object.keys(target).length} 条属性，超过词条上限 ${maxAttrs}` };
    }

    // 枚举量保护：集合数超过 `enumLimit` 时**按收益从尾部截断候选池**，
    // ⚠ 不要降 `maxPerGroup` —— 降到 1 就等于禁止"同组取多条"，
    //   实测（关掉通用策略）会把真冠军 [Flee HpRecovery MpRecovery FleeRate]（T1 取 2、T5 取 2）直接排除，
    //   结果从 76060% 掉到 58350%。
    let mpg = maxPerGroup;
    let poolInfo = negativePool(target, cfg, { strategies, maxAttrs, maxPerGroup: mpg, softBan });
    let pool = poolInfo.pool;
    let sets = enumerateSets(pool, Math.min(opts.maxAuto ?? poolInfo.slots, poolInfo.slots), mpg);
    let truncatedPool = false;
    while (sets.length > enumLimit && pool.length > 2) {
        truncatedPool = true;
        pool = pool.slice(0, Math.max(2, Math.floor(pool.length * 0.8)));   // pool 已按收益降序
        sets = enumerateSets(pool, Math.min(opts.maxAuto ?? poolInfo.slots, poolInfo.slots), mpg);
    }
    const { all, slots } = poolInfo;
    const maxAuto = Math.min(opts.maxAuto ?? slots, slots);
    if (maxAuto <= 0) {
        const r = solve(target, cfg, { requireR: needR });
        return { ok: r.ok, best: r.ok ? { negatives: {}, target, res: r } : null, candidates: r.ok ? [{ negatives: {}, target, res: r }] : [], evaluated: 1, note: '没有剩余槽位，直接求解给定目标' };
    }
    if (!pool.length) {
        const r = solve(target, cfg, { requireR: needR });
        return { ok: r.ok, best: r.ok ? { negatives: {}, target, res: r } : null, candidates: [], evaluated: 1, note: '候选池为空（策略把可选属性全禁了），只能按给定目标求解' };
    }

    // 空集也算一个候选：万一「8 条满」反而更差（第 8 条必须落在末步的占位规则），
    // 或有别的原因不加更好 —— 让目标函数自己决定，而不是硬性要求"必须补"。
    sets.push([]);

    // ── 「全押末步」闭式估算（第二路排序键） ──
    //   形状：先用 P₀ 把正消耗付到潜力 =1，末步一次性放进全部负属性 + 剩余正消耗。
    //   实测拳套P129：真冠军（76060%）在这个估计里排第 1（估 78130%，误差 2.7%），
    //   而"代理计划分"把它排到第 154 —— 两个键必须都用。
    const P0 = cfg.P0;
    const C0 = Object.keys(target).reduce((s, id) => s + (target[id] > 0 ? phi(id, target[id], cfg.eq) : 0), 0);
    const G0 = Object.keys(target).reduce((s, id) => s + (target[id] < 0 ? -phi(id, target[id], cfg.eq) : 0), 0);
    const dumpEstimate = (set) => {
        const tgt = { ...target };
        for (const x of set) tgt[x.id] = x.mn;
        const MAll = multiplierFast(Object.keys(tgt));
        const G = G0 + set.reduce((s, x) => s + x.gain, 0);
        let best = -Infinity;
        if (C0 <= P0 - 1) {                     // 正消耗能全部提前付清
            const pre = P0 - C0;
            best = Math.max(best, 160 + 230 * (pre + Math.trunc(MAll * G)) / pre);
        }
        const x0 = Math.min(C0, P0 - 1);        // 把潜力压到 1
        best = Math.max(best, 160 + 230 * (1 + Math.trunc(MAll * (G - (C0 - x0)))));
        return best;
    };

    // ── 第一步：廉价代理打分（每个集合 1~3 次 buildPlan + simulate，约 0.5 ms） ──
    const scored = [];
    for (const set of sets) {
        const tgt = { ...target };
        for (const x of set) tgt[x.id] = x.mn;
        const ids = Object.keys(tgt);
        const order = rrOrder(ids, tgt, cfg);
        // reserve 候选：单例组的属性（G3 剪枝），外加"不留 reserve"
        const gcount = {};
        for (const id of ids) { const g = PM[id].enchantType.toString(); gcount[g] = (gcount[g] || 0) + 1; }
        const singletons = ids.filter(id => gcount[PM[id].enchantType.toString()] === 1);
        const reserves = [...new Set([null, ...(singletons.length ? singletons : ids)])].slice(0, 4);
        let bestProxy = null;
        for (const reserve of reserves) {
            const steps = buildPlan(tgt, cfg, { reserve, order, shim: null, shims: null });
            const ev = simulate(steps, cfg, tgt);
            if (!ev.ok) continue;
            const k = keyOf(ev.R, ev.N, needR, ev.mat ?? null);
            if (!bestProxy || keyBetter(k, bestProxy.k)) bestProxy = { k, R: ev.R, N: ev.N };
        }
        if (bestProxy) scored.push({ set, tgt, k: bestProxy.k, R: bestProxy.R, N: bestProxy.N, dump: dumpEstimate(set) });
    }
    if (!scored.length) return { ok: false, evaluated: sets.length, note: '所有候选集合都构造不出合法方案' };

    // ⚠ 排序用**两个键**：
    //   ① 代理计划分（真实可执行的方案给出来的 R，但**看不见"压潜型"**——它只会造常规形状）
    //   ② dump 闭式估计（把潜力压到 1、末步一次性全押的 R 估算）
    //   实测（拳套P129、255 个集合）：只按 ① 排，真冠军排第 **154**；只看 ② 排，真冠军排第 **1**。
    //   ⇒ 两路各取 topK 再并集，最后一起精算。
    const byKey = [...scored].sort((a, b) => (keyBetter(a.k, b.k) ? -1 : keyBetter(b.k, a.k) ? 1 : 0));
    const byDump = [...scored].sort((a, b) => (b.dump - a.dump) || (keyBetter(a.k, b.k) ? -1 : 1));
    // ⚠ 精算名额也「不含备用属性的排前面」：池子里放进备用属性后，含它的集合会凭代理分
    //   挤掉本来能进名单的纯集合（实测 topK=8 时真冠军 164150%/2步 被挤出去、只剩 850%/1步）。
    //   这里只调整**入选顺序**，不剔除 —— 纯集合不够 topK 时含备用属性的照样补进来。
    const hasSoft = (s) => s.set.some(x => SOFT_BAN_IDS.includes(x.id));
    const pureFirst = (list) => [...list.filter(s => !hasSoft(s)), ...list.filter(hasSoft)];
    const picked = new Map();
    const addSet = (s) => picked.set(s.set.map(x => x.id).sort().join(','), s);
    for (const s of pureFirst(byKey).slice(0, topK)) addSet(s);
    for (const s of pureFirst(byDump).slice(0, topK)) addSet(s);
    // ⚠ 但**不能因此完全不评估备用属性**：不含备用的集合一多，含它的集合就永远进不了名单，
    //   于是「纯集合到不了 100%、只有含备用的才行」这种情况会漏解。两个排序键各留 SOFT_KEEP 个名额。
    //   ⚠ 名额只在「不含备用的集合做不到 100%」时才花（精算一个候选 0.6~1.4 s）：判据用**代理分**
    //   —— 代理分是"真跑一遍这个集合的模拟方案"得到的 R，是真实 R 的下界（实测 6 个目标上
    //   「代理分 ≥ 100%」与「真解 ≥ 100%」6/6 一致）→ 纯集合的代理分上界 ≥ 100% 时就不用给备用属性留名额了。
    const softKeep = 2;
    const pureEst = scored.reduce((m, s) => (hasSoft(s) ? m : Math.max(m, s.R)), -Infinity);
    if (pureEst < 100) {
        for (const s of byKey.filter(hasSoft).slice(0, softKeep)) addSet(s);
        for (const s of byDump.filter(hasSoft).slice(0, softKeep)) addSet(s);
    }
    scored.sort((a, b) => (keyBetter(a.k, b.k) ? -1 : keyBetter(b.k, a.k) ? 1 : 0));
    const proxyRankOf = (f) => {
        const sig = Object.keys(f.negatives).sort().join(',');
        const i = scored.findIndex(s => s.set.map(x => x.id).sort().join(',') === sig);
        return i < 0 ? null : i + 1;      // 1-based；> topK 就说明"没进精算名单"
    };

    // ⚠ 可互换去重（**精确**）：模型里只用 `enchantType / basePotentialCost / attenuationThreshold /
    //   双倍标记 / 取值` 来决定潜力变化 —— 这五项全同的两条属性在数学上完全一样，
    //    换谁不影响任何结果（物防% 与 魔防% 就是这种）。同一签名只精算一次。
    const icSig = (id) => {
        const p = PM[id];
        return [p.enchantType, p.basePotentialCost, p.attenuationThreshold,
            p.isWeaponDoublePotential ? 1 : 0, p.isArmorDoublePotential ? 1 : 0, calAttrMinLimit(p, cfg.level)].join('/');
    };
    const setSig = (s) => s.set.map(x => icSig(x.id)).sort().join('|');
    const seenSig = new Set();
    const pickedList = [];
    for (const s of picked.values()) {
        const sig = setSig(s);
        if (seenSig.has(sig)) continue;
        seenSig.add(sig);
        pickedList.push(s);
    }

    // ── 第二步：入选的集合跑完整 solve（含精修/合步/爬山） ──
    //     `__dryRun` 只把名单交出去（给并行版用，省掉它再枚举一次）；`__preSolved` 可以直接喂已算好的结果
    const pickedOut = pickedList.map(s => ({
        sig: setSig(s),
        negatives: Object.fromEntries(s.set.map(x => [x.id, x.mn])),
        target: s.tgt,
        proxy: [s.R, s.N],
        dump: s.dump,
    }));
    const meta = {
        evaluated: sets.length,
        ranked: scored.map(s => ({ ids: s.set.map(x => x.id), R: s.R, N: s.N })),
        note: `候选池 ${all.length} 条（${strategies.join('+')} 策略${softBan ? '，不含备用属性' : '，含备用属性'}）→ 降维后 ${pool.length} 条`
            + `${truncatedPool ? '（已按收益截断以控枚举量）' : ''}；枚举 ${sets.length} 个负属性集`,
    };
    if (opts.__dryRun) return { ok: true, dryRun: true, picked: pickedOut, meta };

    const finalists = [];
    const doSolve = opts.cache === false ? (t) => solve(t, cfg, { requireR: needR }) : (t) => solveMemo(t, cfg, { requireR: needR });
    for (const p of pickedOut) {
        const one = (opts.__preSolved && opts.__preSolved.get(p.sig)) || doSolve(p.target);
        if (!one || !one.ok) continue;
        // ★「素材优先」线：退潜量精修（负属性一律退满 ⇒ 只能选"哪几条"、不能选"退多少"）
        let res = one, negatives = p.negatives, target = p.target;
        if (cfg.matOn === true) {
            const t = trimNegatives(one, p.target, cfg, needR, Object.keys(p.negatives));
            if (t) { res = t.res; negatives = t.negatives; target = t.target; }
        }
        finalists.push({ ...p, negatives, target, res });
        // **早退**（`earlyExit`）：只在"存在性判断"（如场景2 的谓词"能不能到 R≥100"）时用。
        //   一旦有候选达到 needR 就可以停 —— 此时返回的**不保证是本 P₀ 下的最优方案**，
        //   但"存在 R≥needR 的方案"这个结论是可靠的（因为任意一个达标的候选就够）。
        if (opts.earlyExit && needR !== Infinity && res.R >= needR && !opts.__preSolved) break;
    }
    return finalizePicked(finalists, meta, needR, topN);
}

/* ---------------------------- 「素材优先」线的退潜量精修 ---------------------------- */
/**
 * 把每条负属性**往 0 方向少退**，只要还保得住 `R ≥ needR`、且总素材更少就继续。
 *
 * 背景（用户 2026-12-18 实测）：自动补的负属性**一律退满该等级下限** ⇒ 「素材优先」能挑的只有
 * "用哪几条属性"、**"每条退多少"从不优化**。实测 暴伤+12%｜暴击+31｜原属性｜对火+23%
 * （武器 Lv310、P₀=1、锻冶 250、铁砧 40、理解全 10）：
 *   退满那套（回避%−7、物防%−13、魔防%−13、HP自回%−10）→ R=118% / 素材 116378；
 *   把物防% 改成 **−12%** → R=115% / 素材 **113184** —— 仍然稳附，但便宜 3194。
 *
 * 做法：不动步骤结构，只把「某条负属性在某一步里少附 1 点」逐个试（`simulate` 很便宜，不开 solve），
 * 按"素材最少 → 步数最少 → R 最高 → 终态潜力最高"取每轮最好的那一手，直到没有能改进的走法。
 * 退到 0 就整条去掉（等价于"这条负属性根本不用"）。
 * ⚠ 只在 `cfg.matOn`（素材优先线）调用：其它线的目标函数只看 (R, 步数)，负属性本来就该退满。
 * ⚠⚠ **只精修「自动补的」那几条**（`trimmable`）：玩家手动指定的负属性值是**题目的一部分**，一律不动。
 * @param {Object} res  solve 的结果（需带 `plan` 与 `mat`）
 * @param {Object} tgt  该候选的目标（正属性 + 玩家指定的负属性 + 自动补的负属性）
 * @param {string[]} [trimmable] 可以往下退的属性 id（默认 = tgt 里所有负值属性）
 * @returns {{res:Object, target:Object, negatives:Object}|null} 没有可改进的走法时返回 null
 */
export function trimNegatives(res, tgt, cfg, needR, trimmable = null) {
    if (cfg.matOn !== true || !res || !res.ok || !res.plan || res.mat === undefined) return null;
    const negIds = (trimmable || Object.keys(tgt)).filter(id => tgt[id] < 0);
    if (!negIds.length) return null;
    const better = (a, b) => {
        if (a.mat !== b.mat) return a.mat < b.mat;
        if (a.N !== b.N) return a.N < b.N;
        if (a.R !== b.R) return a.R > b.R;
        return (a.finalP ?? 0) > (b.finalP ?? 0);
    };
    let plan = res.plan.map(s => ({ ...s }));
    let target = { ...tgt };
    let cur = res;
    let finalEv = null;
    for (let round = 0; round < 512; round++) {
        let move = null;
        for (const id of negIds) {
            if (!(target[id] < 0)) continue;
            for (let i = 0; i < plan.length; i++) {
                const v = plan[i][id];
                if (v === undefined || v === 0) continue;
                const nv = v - Math.sign(v);                       // 往 0 方向少 1 点
                const cand = plan.map(s => ({ ...s }));
                if (nv === 0) delete cand[i][id]; else cand[i][id] = nv;
                const steps = Object.keys(cand[i]).length ? cand : cand.filter((_, j) => j !== i);   // 空步直接删
                const t2 = { ...target, [id]: target[id] - (v - nv) };
                if (t2[id] === 0) delete t2[id];
                const ev = simulate(steps, cfg, t2);
                if (!ev.ok || ev.R < needR) continue;
                if (!better(ev, cur)) continue;
                if (!move || better(ev, move.ev)) move = { steps, t2, ev };
            }
        }
        if (!move) break;
        plan = move.steps; target = move.t2; cur = move.ev; finalEv = move.ev;
    }
    if (!finalEv) return null;
    // ⚠ 只报「自动补的」那几条（`negIds`）—— 玩家手动指定的负属性不算"新增"
    const negatives = {};
    for (const id of negIds) if (target[id] < 0) negatives[id] = target[id];
    return { res: { ...res, ...finalEv, plan, trace: finalEv.trace }, target, negatives };
}

/**
 * 收尾：把「入选集合 + 各自 solve 结果」排序、去重、包装成返回结构。
 * 抽出来是为了让**并行版**在算完以后直接收尾，不必再枚举一次（省 50~150 ms）。
 * @param {Array} finalists [{negatives, target, sig, proxy, dump, res}]
 * @param {Object} meta {evaluated, ranked, note}
 */
export function finalizePicked(finalists, meta, needR, topN = 5) {
    if (!finalists.length) return { ok: false, evaluated: meta.evaluated, note: '精算阶段全部失败' };

    // ⚠ 候选的结果里带 `mat` 就是「素材优先」线（`cfg.matOn`）⇒ 排序键自动多一档「−素材消耗」
    const kOf = (f) => keyOf(f.res.R, f.res.N, needR, f.res.mat ?? null);
    finalists.sort((a, b) => (keyBetter(kOf(a), kOf(b)) ? -1 : keyBetter(kOf(b), kOf(a)) ? 1 : 0));

    /**
     * **「尽量不用备用属性」的排序偏好**（用户 2026-12-16 改法）：
     * 原来分**两层**各跑一遍（先不含备用的池子求一次；到不了 100% 再放开备用属性重跑）——
     * 只有"严格层到不了 100%"时才会多花一倍时间，但那一倍很实在（场景2 的每次探针都会踩）。
     * 现在**只跑一层**（池子里就含备用属性），只在收尾排序时把「不含备用属性」的方案挑到前面：
     *   · 若能靠不含备用的方案做到 min(R,needR) 不比含备用的差（或本来就做到 100%）→ 不含备用的排前面；
     *   · 否则（不含备用的普遍做不到 100%、含备用的才行）→ 含备用的才是首选，如实排前面。
     * 这样和旧的两层**首选结果一致**，但候选列表里还能看到另一种（以前完全看不到）。
     */
    const isSoftHit = (f) => Object.keys(f.negatives || {}).some(id => SOFT_BAN_IDS.includes(id));
    const capped = (f) => Math.min(f.res.R, needR);
    const pure = finalists.filter(f => !isSoftHit(f));
    const tainted = finalists.filter(isSoftHit);      // 两个 filter 都保持上面排好的顺序
    const pureBest = pure.length ? capped(pure[0]) : -Infinity;
    const taintedBest = tainted.length ? capped(tainted[0]) : -Infinity;
    const preferPure = pure.length > 0 && (pureBest >= 100 || pureBest >= taintedBest);
    const ordered = preferPure ? [...pure, ...tainted] : [...tainted, ...pure];

    // ── 去重（① 同 (R,N) 只留一条 ② 被自己子集支配的超集丢掉） ──
    const kept = [];
    for (const f of ordered) {
        const kf = kOf(f);
        if (kept.some(x => { const kx = kOf(x); return kx[0] === kf[0] && kx[1] === kf[1]; })) continue;
        const dominated = kept.some((x) => {
            const xs = Object.keys(x.negatives).length, fs = Object.keys(f.negatives).length;
            if (xs >= fs) return false;
            return Object.keys(x.negatives).every(id => f.negatives[id] !== undefined)   // x ⊂ f
                && keyBetter(kOf(x), kf);
        });
        if (dominated) continue;
        kept.push(f);
    }
    const rankOf = (f) => {
        const sig = Object.keys(f.negatives).sort().join(',');
        const i = meta.ranked.findIndex(s => s.ids.slice().sort().join(',') === sig);
        return i < 0 ? null : i + 1;
    };

    return {
        ok: true,
        best: kept[0],
        candidates: kept.slice(0, topN),
        evaluated: meta.evaluated,
        solved: finalists.length,
        proxyRank: rankOf(kept[0]),
        proxyRankedList: meta.ranked,
        note: `${meta.note}，精算 ${finalists.length} 个`,
    };
}

/** 给调用方看的：当前策略下的候选池摘要（softBan=false 可看"含备用属性"的那一档） */
export function describePool(target, cfg, opts = {}) {
    const { pool, all, banned, slots } = negativePool(target, cfg, opts);
    return { bannedCount: banned.size, poolCount: pool.length, allCount: all.length, slots, pool };
}

/**
 * **把所有候选负属性集枚举出来**（与 `chooseNegatives` 内部同一套规则，但**不做代理打分、与 P₀ 无关**）。
 * 场景2（求最小 P₀）要用它：候选集合本身与 P₀ 无关，只用它算 T5/T7 必要条件做廉价判死。
 * @returns {Array<{negatives:Object, target:Object}>}
 */
export function candidateSets(target, cfg, opts = {}) {
    const {
        strategies = DEFAULT_STRATEGIES, maxAttrs = 8, maxPerGroup = 4,
        softBan = false, maxAuto: maxAutoOpt, enumLimit = 4000,
    } = opts;
    const poolInfo = negativePool(target, cfg, { strategies, maxAttrs, maxPerGroup, softBan });
    const slots = poolInfo.slots;
    const maxAuto = Math.min(maxAutoOpt ?? slots, slots);
    if (maxAuto <= 0) return [{ negatives: {}, target: { ...target } }];
    let pool = poolInfo.pool;
    let sets = enumerateSets(pool, maxAuto, maxPerGroup);
    while (sets.length > enumLimit && pool.length > 2) {
        pool = pool.slice(0, Math.max(2, Math.floor(pool.length * 0.8)));
        sets = enumerateSets(pool, maxAuto, maxPerGroup);
    }
    sets.push([]);                                  // 空集也算（万一不补更好）
    // 可互换去重（同 chooseCore）
    const icSig = (id) => {
        const p = PM[id];
        return [p.enchantType, p.basePotentialCost, p.attenuationThreshold,
            p.isWeaponDoublePotential ? 1 : 0, p.isArmorDoublePotential ? 1 : 0, calAttrMinLimit(p, cfg.level)].join('/');
    };
    const seen = new Set();
    const out = [];
    for (const s of sets) {
        const sig = s.map(x => icSig(x.id)).sort().join('|');
        if (seen.has(sig)) continue;
        seen.add(sig);
        const negatives = {};
        for (const x of s) negatives[x.id] = x.mn;
        out.push({ negatives, target: { ...target, ...negatives } });
    }
    return out;
}

/** 备用属性里，哪些在当前策略/装备下确实可退（用来给用户解释"为什么考虑了这三条"） */
export function availableSoftIds(target, cfg, { strategies = DEFAULT_STRATEGIES } = {}) {
    return negativePool(target, cfg, { strategies, softBan: false }).all
        .filter(x => SOFT_BAN_IDS.includes(x.id)).map(x => x.id);
}

