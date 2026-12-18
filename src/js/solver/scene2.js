/* ============================================================================
   场景2：「成功率 100% 最少需要多少初始潜力」
     · 已知：装备类型 / 玩家等级 / 基础潜力 / 正属性目标 / 若干负属性（三档同场景1）
     · 未知：初始潜力 P₀（整数，**搜索上限 `opts.p0Max`，默认 200** —— 用户 2026-12-18 起可由界面配置）
     · 求：使「存在合法方案且末步单条成功率 R ≥ 100」成立的**最小 P₀**

   依据（notes/auto-solve-theorems.md + WORKLOG「场景2 预研」）：
     ① **单调性**：「存在 R≥100 的方案」关于 P₀ 向上封闭 ⇒ 二分合法。
        ⚠ 但 **maxR 本身不单调**（实测 P₀=200 → 11430%，P₀=255 → 101%）
          ⇒ 只能拿「是否 ≥100」当谓词，不能按 R 大小二分。
     ② **闭式夹逼**：下界 T5 `P₀ ≥ C/λ − M·G`；上界 = T4 的逆 `P₀ ≥ trunc(M(C−G))/λ ⇒ 一步稳附`。
     ③ 判据必须用 `R >= 100`，**不能用 `ok`**。

   ★★ **谓词的候选名单必须与 P₀ 无关**（用户 2026-12-18 实测 bug）：
     原来每次探针都调 `chooseNegatives(P₀=…)`，而它的候选排名**依赖当前 P₀**
     （代理分是"按这个 P₀ 造一遍方案再模拟"，dump 闭式估计里也有 P₀）
     ⇒ 同一个 P₀ 在不同搜索上限下可能一次判"可行"、一次判"不可行"：
     实测 暴伤+12%｜暴击+31｜原属性｜对火+23% 这题，上限 200 得 **min P₀ = 1**、上限 500 得 **33**
     （同一 P₀=1 一处有一处没有 ⇒ 违背"低潜力可行则高潜力必可行"）。
     ⇒ 现在**只枚举一次候选集**（`candidateSets`，本来就与 P₀ 无关），按与 P₀ 无关的闭式上界
       `dump∞ = 160 + 230·(1 + trunc(M_all·G))`（"把潜力压到 1、末步全押"的极限 R，越大越有潜力）排序，
       取前 `predK` 个作为**整轮搜索都用同一份**的候选名单；自检用更宽的一份 `verifyK`。
       于是「谓词结果」只由（名单, P₀）决定 ⇒ 不随搜索上限变化，也不再依赖路径。
       实测该题：dump∞ 第 1 名在 P₀=1 就到 119%、第 2 名 149% ⇒ 任何上限都给出 min P₀ = 1。

   成本控制（都是"只影响速度、不影响结论"的做法）：
     · 「上次命中的那套负属性」先试（单调性：在更大 P₀ 上可行 ⇒ 在这里也可行）⇒ 后续探针 1 次 solve
     · 候选集全部被 T5/T7 判死 ⇒ 直接否，不用精算
     · 候选名单里逐个 solve、命中就停
     · 异步版 `minInitialPotentialAsync`：每个候选前 `await yieldFn()` 让出主线程
     · **答案自检**：用更宽的名单（`verifyK`）复核 `minP₀−1`，能发现"名单不够宽"导致的假阴性并重搜

   **上限之内到不了 100% 怎么办（用户 2026-12-18）**：只要在 P₀ = 上限处**存在可行解**
     （单条成功率 > 0 的方案），就把它当成结果返回 —— `ok: true` + `stable: false` +
     `upperBound: p0Max`、`res/negatives` 就是上限处的最佳方案；`note` 里写明"不能稳附"。
     连可行解都没有才返回 `ok: false`。

   ★ **摊出来的那套方案要跟场景1 的「优化策略」对齐（用户 2026-12-18 实测）**：
     `minP₀` 只由谓词「是否存在 R ≥ 100 的方案」决定，与优化目标无关；
     但"具体贴哪套方案"两个场景必须同一口径，否则同一道题在
     场景② 得到 2 步 / R=149% 的方案、在场景① 选「仍优化成功率」却得到 21 步 / R=153%
     （两者目标不同，不是矛盾 —— 但用户看到的就是"两边答案不一样"）。
     ⇒ 收尾时按 `opts.planRequireR`（`Infinity` = R 优先线，`100` = 稳附即可线）与
       `opts.planMatOn`（`true` = 素材优先线）再跑一次 `chooseNegatives` 挑方案：
       这样场景② 给出的方案 = 场景① 在同一个 P₀、同一种「优化策略」下给出的方案。
       「上限处的最佳方案」兜底用同一口径。
   ============================================================================ */
import { solve, LAMBDA } from './enchantSolver.js';
import { chooseNegatives, chooseNegativesAsync, candidateSets, DEFAULT_STRATEGIES, solveMemo } from './negStrategy.js';
import { phi, multiplierFast, checkTarget } from './enchantModel.js';

/** T5 + T7 的必要条件（"这个目标在 P₀ 下能不能出 R≥100" 的廉价判死） */
export function passNecessary(target, cfg, P0) {
    const ids = Object.keys(target);
    let C = 0, G = 0;
    for (const id of ids) { const v = phi(id, target[id], cfg.eq); if (v > 0) C += v; else G += -v; }
    const M = multiplierFast(ids);
    if (C > LAMBDA * (P0 + M * G)) return false;                                  // T5
    return M < LAMBDA ? (M * C - 1 - LAMBDA * (P0 + M * G)) <= 0
        : C <= P0 + M * G + 1 / M;                                                // T7
}

/**
 * 与 P₀ 无关的候选排序键：`dump∞` = "把潜力压到 1、末步一次性放进全部负属性 + 剩余正消耗" 的极限单条成功率
 * （和 `negStrategy` 里 `dumpEstimate` 的 P₀→∞ 项同一个式子）。只用来排序，不参与判定。
 */
function dumpInfOf(target, cfgBase, set) {
    let G = 0;
    for (const [id, v] of Object.entries(target)) if (v < 0) G += -phi(id, v, cfgBase.eq);
    for (const [id, v] of Object.entries(set.negatives || {})) G += -phi(id, v, cfgBase.eq);
    const M = multiplierFast(Object.keys(set.target));
    return 160 + 230 * (1 + Math.trunc(M * G));
}

/** 公共准备：校验 + 候选集（与 P₀ 无关，只枚举一次）+ 判死函数 + **固定候选名单** */
export function prepare(target, cfgBase, opts) {   // ⚠ 导出：工作区的并行版要复用它
    const bad = checkTarget(target, cfgBase);
    if (bad) return { bad };
    const strategies = opts.strategies ?? DEFAULT_STRATEGIES;
    const mkCfg = (p0) => ({ ...cfgBase, P0: p0 });
    const sets = candidateSets(target, cfgBase, {
        strategies, maxAttrs: opts.maxAttrs ?? 8, maxPerGroup: opts.maxPerGroup ?? 4,
        softBan: false, maxAuto: opts.maxAuto,   // 备用属性不再从池子里剔掉（2026-12-16）
    });
    const cheapFalse = (p0) => sets.every(s => !passNecessary(s.target, cfgBase, p0));
    const searchOpts = (tk, earlyExit = true, requireR = 100) => ({
        strategies, requireR, topN: 1, topK: tk, earlyExit,
        maxAttrs: opts.maxAttrs ?? 8, maxPerGroup: opts.maxPerGroup ?? 4,
        maxAuto: opts.maxAuto, softBan: false,
        cache: opts.cache !== false,
    });

    // ★ 固定候选名单（见文件头说明）：按与 P₀ 无关的 dump∞ 降序，同分保持枚举顺序
    const predK = Math.max(1, opts.predK ?? 8);
    const verifyK = Math.max(predK, opts.verifyK ?? 16);
    const ranked = sets
        .map((s, i) => ({ negatives: s.negatives, target: s.target, i, score: dumpInfOf(target, cfgBase, s) }))
        .sort((a, b) => (b.score - a.score) || (a.i - b.i));
    const predList = ranked.slice(0, predK);
    const verifyList = ranked.slice(0, verifyK);

    return { bad: null, strategies, mkCfg, sets, cheapFalse, searchOpts, predList, verifyList };
}

/* ============================ 收尾方案的口径（与场景1「优化策略」一致） ============================ */
/**
 * 收尾挑方案用的 `(cfg, opts)`：
 *   · `opts.planRequireR` —— `Infinity`（成功率达到 100% 后仍优化成功率）/ `100`（稳附即可），默认 `100`
 *   · `opts.planMatOn`    —— `true` = 素材优先线（`cfg.matOn` ⇒ 排序键多一档「−总素材消耗」）
 * ⚠ 只影响"贴哪套方案"，不影响 `minP₀`（那是谓词定的）。
 */
function planCfgOpts(ctx, p0, o = {}) {
    const requireR = o.planRequireR ?? 100;
    const cfg = { ...ctx.mkCfg(p0), matOn: o.planMatOn === true };
    return { cfg, opts: { ...ctx.searchOpts(o.topK ?? 8, false), requireR } };
}

/* ============================ 上限处的最佳方案（兜底） ============================ */
/**
 * 上限之内做不到 100% 时，求 P₀ = 上限处的**最佳方案**（只要单条成功率 > 0 就算"可行解"）。
 * `chooseNegatives` 的目标函数在 R < 100 时第一档就是 R（`min(R, needR) = R`）⇒ 它给的 best 就是 R 最大的那套。
 * ⚠ 这里只是"尽力给一套"，不参与二分判定 ⇒ 用 `chooseNegatives` 的 P₀ 相关排名没问题。
 * @returns {{res:Object, negatives:Object}|null} 连可行解都没有时返回 null
 */
function bestAtLimitSync(target, ctx, p0Max, o = {}) {
    const po = planCfgOpts(ctx, p0Max, o);
    const rr = chooseNegatives(target, po.cfg, po.opts);
    return rr.ok && rr.best && rr.best.res && rr.best.res.R > 0
        ? { res: rr.best.res, negatives: rr.best.negatives, solved: rr.solved ?? 0 }
        : null;
}
async function bestAtLimitAsync(target, ctx, p0Max, o = {}, tick) {
    const po = planCfgOpts(ctx, p0Max, o);
    const rr = await chooseNegativesAsync(target, po.cfg, { ...po.opts, yieldFn: tick });
    return rr.ok && rr.best && rr.best.res && rr.best.res.R > 0
        ? { res: rr.best.res, negatives: rr.best.negatives, solved: rr.solved ?? 0 }
        : null;
}

/** 「到不了 100%」的两个返回：有可行解 → ok:true + stable:false；连可行解都没有 → ok:false */
function notStableResult({ target, p0Max, best, probes }) {
    return {
        ok: true, stable: false, upperBound: p0Max, minP0: null,
        negatives: best.negatives, target: { ...target, ...best.negatives },
        res: best.res, probes, verified: false,
        note: `初始潜力 ${p0Max} 内无法达到 100% 稳附；初始潜力上限 ${p0Max} 处的最佳方案：单条成功率 ${best.res.R}%（${best.res.N} 步）（已用 ${probes} 次求解）`,
    };
}
function noSolutionNote(p0Max) {
    return `初始潜力 ${p0Max} 内没有可行方案（连单条成功率 > 0 的方案也不存在）`;
}

/** 目标函数比较（与 negStrategy 的 keyOf 同口径）：[min(R, 100), −步数, R] 字典序，a 更好返回 true */
function betterResult(a, b) {
    if (!b) return true;
    if (!a) return false;
    const ka = [Math.min(a.R, 100), -a.N, a.R];
    const kb = [Math.min(b.R, 100), -b.N, b.R];
    for (let i = 0; i < 3; i++) {
        if (ka[i] !== kb[i]) return ka[i] > kb[i];
    }
    return false;
}

/* ============================ 同步版 ============================ */
export function minInitialPotential(target, cfgBase, opts = {}) {
    const { p0Max = 200, verbose = false } = opts;
    const ctx = prepare(target, cfgBase, opts);
    if (ctx.bad) return { ok: false, note: `给定目标不合法：${ctx.bad}` };
    let probes = 0;
    // 上限那一探顺手记下「上限处 R>0 的最佳方案」：到不了 100% 时直接拿它兜底（不用再跑一遍）
    let limitBest = null;

    const solveSet = (p0, neg) => {
        probes++;
        return solveMemo({ ...target, ...neg }, ctx.mkCfg(p0), { requireR: 100 });
    };
    const trySet = (p0, neg) => {
        const r = solveSet(p0, neg);
        return r.ok && r.R >= 100 ? r : null;
    };
    /** 在上限处顺便记下最好的一套（给"到不了 100%"的兜底用） */
    const noteLimit = (p0, neg, r) => {
        if (p0 !== p0Max || !r || !r.ok || !(r.R > 0)) return;
        if (!limitBest || betterResult(r, limitBest.res)) limitBest = { res: r, negatives: neg, solved: 0 };
    };

    /** 一轮二分（上界 hiCap、候选名单 list、可带种子）；返回 {ok, minP0, goodNeg, list} */
    const search = (hiCap, seedNeg = null, list = ctx.predList) => {
        let goodNeg = seedNeg;
        const pred = (p0) => {
            // ① 上次命中的那套先试（单调性）⇒ 1 次 solve
            if (goodNeg !== null) {
                const hit = trySet(p0, goodNeg);
                if (hit) return true;
            }
            // ② T5/T7 必要条件全判死 ⇒ 直接否（不算）
            if (ctx.cheapFalse(p0)) { if (verbose) console.log(`    P₀=${p0}: T5/T7 全判死`); return false; }
            // ③ 固定候选名单逐个 solve，命中就停（**名单与 P₀ 无关** ⇒ 结果不随搜索上限漂移）
            for (const c of list) {
                const r = solveSet(p0, c.negatives);
                noteLimit(p0, c.negatives, r);
                if (r.ok && r.R >= 100) {
                    if (verbose) console.log(`    P₀=${p0}: 名单命中 → ${r.R}%（${r.N} 步）`);
                    goodNeg = c.negatives;
                    return true;
                }
            }
            return false;
        };
        if (!pred(hiCap)) return { ok: false };
        if (pred(1)) return { ok: true, minP0: 1, goodNeg, list };
        let lo = 1, hi = hiCap;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (verbose) console.log(`  二分 [${lo}, ${hi}] mid=${mid}`);
            if (pred(mid)) hi = mid; else lo = mid + 1;
        }
        return { ok: true, minP0: lo, goodNeg, list };
    };

    let r = search(p0Max);
    if (!r.ok) {
        // 上限之内到不了 100%：退一步找上限处的**可行解**（单条成功率 > 0）—— 有就照样作为结果返回
        // ⚠ 先按「优化策略」的口径找一遍（与场景① 一致）；它给不出可行解时再用探针顺手记下的那套
        const best = bestAtLimitSync(target, ctx, p0Max, opts) || limitBest;
        if (!best) return { ok: false, probes, note: noSolutionNote(p0Max) };
        probes += best.solved || 0;
        return notStableResult({ target, p0Max, best, probes });
    }

    // **答案自检**：用更宽的名单（verifyList）复核 minP₀−1 —— 名单不够宽导致假阴性时自动重搜
    let verified = r.minP0 === 1;      // P₀=1 时不可能更小，天然已验证
    if (opts.verify !== false && r.minP0 > 1) {
        for (let round = 0; round < 2; round++) {
            if (r.minP0 <= 1) { verified = true; break; }
            let hitNeg = null;
            for (const c of ctx.verifyList) {
                if (trySet(r.minP0 - 1, c.negatives)) { hitNeg = c.negatives; break; }
            }
            if (hitNeg) {                                  // 更宽的名单在 minP₀−1 上也能成 → 用宽名单重搜
                if (verbose) console.log(`  ⚠ 自检发现 minP₀−1=${r.minP0 - 1} 可行（宽名单）→ 重搜`);
                const r2 = search(r.minP0 - 1, hitNeg, ctx.verifyList);
                if (r2.ok) { r = r2; continue; }
            } else verified = true;
            break;
        }
    } else verified = true;

    // 收尾要一份方案：按「优化策略」的口径（`planRequireR` / `planMatOn`）在 minP₀ 上再挑一遍
    //   ⇒ 与场景① 在同一 P₀、同一优化策略下给出的方案一致；跑不动（或 R < 100）才退回固定名单里挑
    let res = null, negatives = r.goodNeg;
    if (opts.refinePlan !== false) {
        const po = planCfgOpts(ctx, r.minP0, opts);
        const rr = chooseNegatives(target, po.cfg, po.opts);
        if (rr.ok && rr.best && rr.best.res && rr.best.res.R >= 100) { res = rr.best.res; negatives = rr.best.negatives; }
    }
    if (!res && opts.polish !== false && r.list) {
        for (const c of r.list) {
            const rr = trySet(r.minP0, c.negatives);
            if (rr && betterResult(rr, res)) { res = rr; negatives = c.negatives; }
        }
    }
    if (!res && r.goodNeg !== null) res = trySet(r.minP0, r.goodNeg);
    if (!res) return { ok: false, probes, note: `在 P₀=${r.minP0} 上求解失败` };
    return {
        ok: true, stable: true, upperBound: p0Max,
        minP0: r.minP0, negatives, target: { ...target, ...negatives }, res, probes, verified,
        note: `最小 P₀ = ${r.minP0}（上界 ${p0Max}，用了 ${probes} 次求解${verified ? '' : '，⚠ 自检未通过'}）`,
    };
}

/* ============================ 异步版（浏览器用） ============================ */
/**
 * `minInitialPotential` 的异步版：每个探针之间、以及探针内部"每解一个候选"之前
 * 都会 `await opts.yieldFn()` 让出主线程 —— 界面不会整段冻住（最长卡顿 = 一次 `solve`，约 0.6~1.4 s）。
 * 逻辑与同步版**完全一致**（同样的二分、同样的谓词、同样的自检、同一份固定名单）。
 * @param {Object} [opts.yieldFn]    () => Promise
 * @param {Object} [opts.onProgress] (done, total, phase) => void —— 进度条用
 * @param {Function} [opts.onLog]    (event) => void —— 「计算过程」逐条记录（界面把它写成可见的日志）
 *   event：{type:'probe-start', p0}（开始试这个 P₀）· {type:'probe', p0, ok, R, N, via:'cache'|'necessary'|'list'}
 *          {type:'bracket', lo, hi, mid}（二分区间的下一步）· {type:'selfcheck-start', p0}
 *          {type:'selfcheck', p0, ok}（答案自检的结果）· {type:'restart', round}
 */
export async function minInitialPotentialAsync(target, cfgBase, opts = {}) {
    const { p0Max = 200, verbose = false } = opts;
    const ctx = prepare(target, cfgBase, opts);
    if (ctx.bad) return { ok: false, note: `给定目标不合法：${ctx.bad}` };
    const tick = opts.yieldFn || (() => Promise.resolve());
    const onProgress = opts.onProgress || (() => {});
    const onLog = opts.onLog || (() => {});
    let probes = 0;
    // 上限那一探顺手记下的「上限处 R>0 最佳方案」→ 到不了 100% 时当兜底结果
    let limitBest = null;

    // ── 进度条的口径（用户 2026-12-16：只报「试哪个 P₀」太干，进度条也几乎不动） ──
    //   探针数是可以估的：上界试探 1 次 + P₀=1 试探 1 次 + 二分 ≈ ⌈log₂(p0Max)⌉ 次 + 自检 1 次
    //   ⇒ 进度 = (已完成的探针数 + 当前探针内部的候选进度) / 估计探针数
    let probeEstimate = 3 + Math.ceil(Math.log2(Math.max(2, p0Max)));
    let probeNo = 0;
    const emit = (done, phase) => onProgress(Math.min(done, probeEstimate), probeEstimate, phase);

    const solveSet = (p0, neg) => {
        probes++;
        return solveMemo({ ...target, ...neg }, ctx.mkCfg(p0), { requireR: 100 });
    };
    const trySet = (p0, neg) => {
        const r = solveSet(p0, neg);
        return r.ok && r.R >= 100 ? r : null;
    };
    const noteLimit = (p0, neg, r) => {
        if (p0 !== p0Max || !r || !r.ok || !(r.R > 0)) return;
        if (!limitBest || betterResult(r, limitBest.res)) limitBest = { res: r, negatives: neg, solved: 0 };
    };

    const search = async (hiCap, seedNeg = null, list = ctx.predList) => {
        // ⚠ `seedNeg`：重搜时可以带一套**已知在 `hiCap` 上可行**的负属性进来（自检那次找到的）⇒
        //   重搜的第一探就不用再扫一遍名单。
        let goodNeg = seedNeg;
        const pred = async (p0) => {
            // ① 已经知道某套负属性在更大的 P₀ 上可用（单调性）⇒ 1 次 solve 就能判
            if (goodNeg !== null) {
                const hit = trySet(p0, goodNeg);
                probeNo++;
                emit(probeNo, `检验 P₀=${p0}`);
                onLog({ type: 'probe', p0, ok: !!hit, R: hit ? hit.R : null, N: hit ? hit.N : null, via: 'cache' });
                return !!hit;
            }
            // ② T5/T7 必要条件直接判死（不算）
            if (ctx.cheapFalse(p0)) {
                probeNo++;
                emit(probeNo, `检验 P₀=${p0}`);
                onLog({ type: 'probe', p0, ok: false, via: 'necessary' });
                return false;
            }
            // ③ 固定候选名单逐个 solve（每解一个之前让出主线程；命中就停）
            onLog({ type: 'probe-start', p0 });
            let bestR = null, bestN = null, hit = null;
            for (let i = 0; i < list.length; i++) {
                await tick();
                const r = solveSet(p0, list[i].negatives);
                if (r.ok && (bestR === null || r.R > bestR)) { bestR = r.R; bestN = r.N; }
                noteLimit(p0, list[i].negatives, r);
                if (r.ok && r.R >= 100) { hit = { neg: list[i].negatives, r }; break; }
                emit(probeNo + (i + 1) / list.length, `检验 P₀=${p0}（精算 ${i + 1}/${list.length} 个候选）`);
            }
            probeNo++;
            emit(probeNo, `检验 P₀=${p0}`);
            onLog({ type: 'probe', p0, ok: !!hit, R: hit ? hit.r.R : bestR, N: hit ? hit.r.N : bestN, via: 'list' });
            if (hit) { goodNeg = hit.neg; return true; }
            return false;
        };
        if (!(await pred(hiCap))) return { ok: false };
        if (await pred(1)) return { ok: true, minP0: 1, goodNeg, list };
        let lo = 1, hi = hiCap;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            onLog({ type: 'bracket', lo, hi, mid });
            if (await pred(mid)) hi = mid; else lo = mid + 1;
        }
        return { ok: true, minP0: lo, goodNeg, list };
    };

    let r = await search(p0Max);
    if (!r.ok) {
        // 上限之内到不了 100%：退一步找上限处的**可行解**（单条成功率 > 0）—— 有就照样作为结果返回
        emit(probeEstimate, `上限 P₀=${p0Max} 处找最佳可行方案`);
        // ⚠ 先按「优化策略」的口径找一遍（与场景① 一致）；它给不出可行解时再用探针顺手记下的那套
        const best = (await bestAtLimitAsync(target, ctx, p0Max, opts, tick)) || limitBest;
        if (!best) {
            onLog({ type: 'no-feasible', p0Max });
            return { ok: false, probes, note: noSolutionNote(p0Max) };
        }
        probes += best.solved || 0;
        onLog({ type: 'not-stable', p0Max, R: best.res.R, N: best.res.N });
        return notStableResult({ target, p0Max, best, probes });
    }

    let verified = r.minP0 === 1;
    if (opts.verify !== false && r.minP0 > 1) {
        for (let round = 0; round < 2; round++) {
            // ⚠ 重搜之后 minP₀ 可能已经被推到 1（宽名单能发现更小的 P₀）——
            //   P₀=1 已经是最小可能值，再去复核 P₀=0 没有意义（以前会真去试一次 P₀=0）
            if (r.minP0 <= 1) { verified = true; break; }
            onLog({ type: 'selfcheck-start', p0: r.minP0 - 1 });
            emit(probeEstimate - 1, `自检 P₀=${r.minP0 - 1}`);
            let hitNeg = null;
            for (const c of ctx.verifyList) {
                await tick();
                if (trySet(r.minP0 - 1, c.negatives)) { hitNeg = c.negatives; break; }
            }
            if (hitNeg) {
                onLog({ type: 'selfcheck', p0: r.minP0 - 1, ok: false });
                onLog({ type: 'restart', round });
                probeEstimate += Math.ceil(Math.log2(Math.max(2, p0Max)));   // 重搜会再花一轮探针
                // ⚠ 把自检找到的那套负属性当种子带进去（它在 P₀=minP0−1 上可行）⇒ 重搜每个探针只要 1 次 solve
                const r2 = await search(r.minP0 - 1, hitNeg, ctx.verifyList);
                if (r2.ok) { r = r2; continue; }
            } else {
                verified = true;
                onLog({ type: 'selfcheck', p0: r.minP0 - 1, ok: true });
            }
            break;
        }
    } else verified = true;

    // 收尾要一份方案：按「优化策略」的口径（`planRequireR` / `planMatOn`）在 minP₀ 上再挑一遍
    //   ⇒ 与场景① 在同一 P₀、同一优化策略下给出的方案一致；跑不动（或 R < 100）才退回固定名单里挑
    let res = null, negatives = r.goodNeg;
    if (opts.refinePlan !== false) {
        emit(probeEstimate, `在 P₀=${r.minP0} 处挑选方案`);
        const po = planCfgOpts(ctx, r.minP0, opts);
        const rr = await chooseNegativesAsync(target, po.cfg, { ...po.opts, yieldFn: tick });
        if (rr.ok && rr.best && rr.best.res && rr.best.res.R >= 100) { res = rr.best.res; negatives = rr.best.negatives; }
    }
    if (!res && opts.polish !== false && r.list) {
        emit(probeEstimate, `在 P₀=${r.minP0} 处挑选方案`);
        for (const c of r.list) {
            await tick();
            const rr = trySet(r.minP0, c.negatives);
            if (rr && betterResult(rr, res)) { res = rr; negatives = c.negatives; }
        }
    }
    if (!res && r.goodNeg !== null) res = trySet(r.minP0, r.goodNeg);
    if (!res) return { ok: false, probes, note: `在 P₀=${r.minP0} 上求解失败` };
    return {
        ok: true, stable: true, upperBound: p0Max,
        minP0: r.minP0, negatives, target: { ...target, ...negatives }, res, probes, verified,
        note: `最小 P₀ = ${r.minP0}`,
    };
}
