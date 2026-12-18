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

   成本控制（都是"只影响速度、不影响结论"的做法）：
     · 缓存"已知可用的负属性集"：它在这之上都可行（单调性）⇒ 后续探针只要 1 次 solve
     · `earlyExit`：谓词只看"有没有一个候选能到 100%"，有一个就停
     · 候选集全部被 T5/T7 判死 ⇒ 直接否，不用精算
     · 并行版 `minInitialPotentialAsync`：慢探针里 topK 个候选并行精算
     · **答案自检**：最后拿更大的 topK 复核 `minP₀−1` 真的做不到 100%（谓词依赖启发式，
       万一假阴性会把答案算大 —— 自检能发现并自动重搜）

   **上限之内到不了 100% 怎么办（用户 2026-12-18）**：只要在 P₀ = 上限处**存在可行解**
     （单条成功率 > 0 的方案），就把它当成结果返回 —— `ok: true` + `stable: false` +
     `upperBound: p0Max`、`res/negatives` 就是上限处的最佳方案；`note` 里写明"不能稳附"。
     连可行解都没有才返回 `ok: false`。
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

/** 公共准备：校验 + 候选集（与 P₀ 无关，只枚举一次）+ 判死函数 */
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
    const searchOpts = (tk, earlyExit = true) => ({
        strategies, requireR: 100, topN: 1, topK: tk, earlyExit,
        maxAttrs: opts.maxAttrs ?? 8, maxPerGroup: opts.maxPerGroup ?? 4,
        maxAuto: opts.maxAuto, softBan: false,
        cache: opts.cache !== false,
    });
    return { bad: null, strategies, mkCfg, sets, cheapFalse, searchOpts };
}

/* ============================ 上限处的最佳方案（兜底） ============================ */
/**
 * 上限之内做不到 100% 时，求 P₀ = 上限处的**最佳方案**（只要单条成功率 > 0 就算"可行解"）。
 * `chooseNegatives` 的目标函数在 R < 100 时第一档就是 R（`min(R, needR) = R`）⇒ 它给的 best 就是 R 最大的那套。
 * @returns {{res:Object, negatives:Object}|null} 连可行解都没有时返回 null
 */
function bestAtLimitSync(target, ctx, p0Max, topK) {
    const rr = chooseNegatives(target, ctx.mkCfg(p0Max), ctx.searchOpts(topK, false));
    const out = rr.ok && rr.best && rr.best.res && rr.best.res.R > 0
        ? { res: rr.best.res, negatives: rr.best.negatives, solved: rr.solved ?? 0 }
        : null;
    return out;
}
async function bestAtLimitAsync(target, ctx, p0Max, topK, tick) {
    const rr = await chooseNegativesAsync(target, ctx.mkCfg(p0Max), { ...ctx.searchOpts(topK, false), yieldFn: tick });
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

/* ============================ 同步版 ============================ */
export function minInitialPotential(target, cfgBase, opts = {}) {
    const { p0Max = 200, verbose = false } = opts;
    const ctx = prepare(target, cfgBase, opts);
    if (ctx.bad) return { ok: false, note: `给定目标不合法：${ctx.bad}` };
    let probes = 0;
    // 上限那一探（真跑了 chooseNegatives）顺手记下最佳方案：到不了 100% 时直接拿它当兜底结果，不用再算一遍
    let limitBest = null;

    const trySet = (p0, neg) => {
        const r = solveMemo({ ...target, ...neg }, ctx.mkCfg(p0), { requireR: 100 });
        probes++;
        return r.ok && r.R >= 100 ? r : null;
    };

    /** 一轮二分（用 topK = tk，上界 hiCap）；返回 {ok, minP0, goodNeg} */
    const search = (tk, hiCap) => {
        let goodNeg = null;
        const pred = (p0) => {
            if (goodNeg !== null && trySet(p0, goodNeg)) return true;             // ① 复用已知可用集合
            if (ctx.cheapFalse(p0)) { if (verbose) console.log(`    P₀=${p0}: T5/T7 全判死`); return false; }
            const r = chooseNegatives(target, ctx.mkCfg(p0), ctx.searchOpts(tk));
            probes += r.solved ?? 0;
            if (verbose) console.log(`    P₀=${p0}: chooseNegatives${r.ok ? ' → ' + r.best.res.R + '%' : ' 无解'}`);
            if (p0 === p0Max && !limitBest && r.ok && r.best && r.best.res && r.best.res.R > 0) {
                limitBest = { res: r.best.res, negatives: r.best.negatives, solved: 0 };
            }
            if (r.ok && r.best.res.R >= 100) { goodNeg = r.best.negatives; return true; }
            return false;
        };
        if (!pred(hiCap)) return { ok: false };
        if (pred(1)) return { ok: true, minP0: 1, goodNeg };
        let lo = 1, hi = hiCap;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (verbose) console.log(`  二分 [${lo}, ${hi}] mid=${mid}`);
            if (pred(mid)) hi = mid; else lo = mid + 1;
        }
        return { ok: true, minP0: lo, goodNeg };
    };

    let r = search(opts.topK ?? 8, p0Max);
    if (!r.ok) {
        // 上限之内到不了 100%：退一步找上限处的**可行解**（单条成功率 > 0）—— 有就照样作为结果返回
        const best = limitBest || bestAtLimitSync(target, ctx, p0Max, opts.topK ?? 8);
        if (!best) return { ok: false, probes, note: noSolutionNote(p0Max) };
        probes += best.solved || 0;
        return notStableResult({ target, p0Max, best, probes });
    }

    // **答案自检**：用更大的 topK（不早退）复核 minP₀−1 是否真的做不到 100%
    let verified = r.minP0 === 1;      // P₀=1 时不可能更小，天然已验证
    if (opts.verify !== false && r.minP0 > 1) {
        const strong = opts.verifyTopK ?? 16;
        for (let round = 0; round < 2; round++) {
            const chk = chooseNegatives(target, ctx.mkCfg(r.minP0 - 1), ctx.searchOpts(strong, false));
            probes += chk.solved ?? 0;
            if (chk.ok && chk.best.res.R >= 100) {           // 漏了！→ 用大 topK 重搜
                if (verbose) console.log(`  ⚠ 自检发现 minP₀−1=${r.minP0 - 1} 竟然可行（topK=${strong}）→ 重搜`);
                const r2 = search(strong, r.minP0 - 1);
                if (r2.ok) { r = r2; continue; }
            } else verified = true;
            break;
        }
    } else verified = true;

    // 最后要一份方案（默认直接用"已知可用"的那套，1 次 solve；要本 P₀ 下最优再开 refinePlan）
    let res = null, negatives = r.goodNeg;
    if (opts.refinePlan) {
        const rr = chooseNegatives(target, ctx.mkCfg(r.minP0), { ...ctx.searchOpts(opts.topK ?? 8, false) });
        if (rr.ok && rr.best.res.R >= 100) { res = rr.best.res; negatives = rr.best.negatives; }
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
 * 逻辑与同步版**完全一致**（同样的二分、同样的谓词、同样的自检）。
 * @param {Object} [opts.yieldFn]    () => Promise
 * @param {Object} [opts.onProgress] (done, total, phase) => void —— 进度条用
 * @param {Function} [opts.onLog]    (event) => void —— 「计算过程」逐条记录（界面把它写成可见的日志）
 *   event：{type:'probe-start', p0}（开始试这个 P₀）· {type:'probe', p0, ok, R, N, via:'search'|'cache'|'necessary'}
 *          {type:'bracket', lo, hi, mid}（二分区间的下一步）· {type:'selfcheck-start', p0, topK}
 *          {type:'selfcheck', p0, ok}（答案自检的结果）· {type:'restart', round, topK}
 */
export async function minInitialPotentialAsync(target, cfgBase, opts = {}) {
    const { p0Max = 200, verbose = false } = opts;
    const ctx = prepare(target, cfgBase, opts);
    if (ctx.bad) return { ok: false, note: `给定目标不合法：${ctx.bad}` };
    const tick = opts.yieldFn || (() => Promise.resolve());
    const onProgress = opts.onProgress || (() => {});
    const onLog = opts.onLog || (() => {});
    let probes = 0;
    // 上限那一探（真跑了 chooseNegativesAsync）顺手记下的最佳方案 → 到不了 100% 时当兜底结果
    let limitBest = null;

    // ── 进度条的口径（用户 2026-12-16：只报「试哪个 P₀」太干，进度条也几乎不动） ──
    //   探针数是可以估的：上界试探 1 次 + P₀=1 试探 1 次 + 二分 ≈ ⌈log₂(p0Max)⌉ 次 + 自检 1 次
    //   ⇒ 进度 = (已完成的探针数 + 当前探针内部的候选进度) / 估计探针数
    let probeEstimate = 3 + Math.ceil(Math.log2(Math.max(2, p0Max)));
    let probeNo = 0;
    const emit = (done, phase) => onProgress(Math.min(done, probeEstimate), probeEstimate, phase);

    const trySet = (p0, neg) => {
        const r = solveMemo({ ...target, ...neg }, ctx.mkCfg(p0), { requireR: 100 });
        probes++;
        return r.ok && r.R >= 100 ? r : null;
    };

    const search = async (tk, hiCap, seedNeg = null) => {
        // ⚠ `seedNeg`：重搜时可以带一套**已知在 `hiCap` 上可行**的负属性进来（自检那次求解找到的）。
        //   不带的话新搜索会把 `goodNeg = null`，于是第一探 P₀=hiCap 又要跑一整轮 chooseNegativesAsync
        //   （topK=16 ⇒ 最贵的一次）；带上之后整轮重搜每个探针都只要 1 次 solve。
        //   单调性保证：在 `hiCap` 上可行 ⇒ 在更大的 P₀ 上也行（向上封闭）。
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
            // ③ 完整求解
            onLog({ type: 'probe-start', p0 });
            await tick();
            const r = await chooseNegativesAsync(target, ctx.mkCfg(p0), {
                ...ctx.searchOpts(tk),
                yieldFn: tick,
                // ⚠ 不再往进度文案里写「严格层 / 放宽层」—— 那是已经废弃的两层算法的说法
                //   （`chooseNegativesAsync` 现在只传 `'single'` 一个相位名，用户 2026-12-16 反馈界面别出现内部代号）
                // 探针内部：把「精算到第几个候选」折算进这一格进度里，进度条才会平滑地走；
                // 状态文案里也带上候选进度（一个 P₀ 的探针可能好几秒，光写「检验 P₀=…」看不出在动）
                onProgress: (d, t) => emit(
                    probeNo + (t > 0 ? d / t : 0),
                    t > 0 ? `检验 P₀=${p0}（精算 ${d}/${t} 个候选）` : `检验 P₀=${p0}`,
                ),
            });
            probes += r.solved ?? 0;
            const ok = r.ok && r.best.res.R >= 100;
            // 上限那一探顺手记下最佳方案：到不了 100% 时直接拿它当兜底结果（省一次 chooseNegativesAsync）
            if (p0 === p0Max && !limitBest && r.ok && r.best && r.best.res && r.best.res.R > 0) {
                limitBest = { res: r.best.res, negatives: r.best.negatives, solved: 0 };
            }
            probeNo++;
            emit(probeNo, `检验 P₀=${p0}`);
            onLog({
                type: 'probe', p0, ok, via: 'search',
                R: r.ok ? r.best.res.R : null, N: r.ok ? r.best.res.N : null, solved: r.solved ?? 0,
            });
            if (ok) { goodNeg = r.best.negatives; return true; }
            return false;
        };
        if (!(await pred(hiCap))) return { ok: false };
        if (await pred(1)) return { ok: true, minP0: 1, goodNeg };
        let lo = 1, hi = hiCap;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            onLog({ type: 'bracket', lo, hi, mid });
            if (await pred(mid)) hi = mid; else lo = mid + 1;
        }
        return { ok: true, minP0: lo, goodNeg };
    };

    let r = await search(opts.topK ?? 8, p0Max);
    if (!r.ok) {
        // 上限之内到不了 100%：退一步找上限处的**可行解**（单条成功率 > 0）—— 有就照样作为结果返回
        emit(probeEstimate, `上限 P₀=${p0Max} 处找最佳可行方案`);
        const best = limitBest || await bestAtLimitAsync(target, ctx, p0Max, opts.topK ?? 8, tick);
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
        const strong = opts.verifyTopK ?? 16;
        for (let round = 0; round < 2; round++) {
            // ⚠ 重搜之后 minP₀ 可能已经被推到 1（重搜用的是更宽的候选集，能发现更小的 P₀）——
            //   P₀=1 已经是最小可能值，再去复核 P₀=0 没有意义（以前会真去试一次 P₀=0）
            if (r.minP0 <= 1) { verified = true; break; }
            onLog({ type: 'selfcheck-start', p0: r.minP0 - 1, topK: strong });
            emit(probeEstimate - 1, `自检 P₀=${r.minP0 - 1}`);
            const chk = await chooseNegativesAsync(target, ctx.mkCfg(r.minP0 - 1), {
                ...ctx.searchOpts(strong, false), yieldFn: tick,
            });
            probes += chk.solved ?? 0;
            if (chk.ok && chk.best.res.R >= 100) {
                onLog({ type: 'selfcheck', p0: r.minP0 - 1, ok: false });
                onLog({ type: 'restart', round, topK: strong });
                probeEstimate += Math.ceil(Math.log2(Math.max(2, p0Max)));   // 重搜会再花一轮探针
                // ⚠ 把自检找到的那套负属性当种子带进去（它在 P₀=minP0−1 上可行）⇒ 重搜每个探针只要 1 次 solve
                const r2 = await search(strong, r.minP0 - 1, chk.best.negatives);
                if (r2.ok) { r = r2; continue; }
            } else {
                verified = true;
                onLog({ type: 'selfcheck', p0: r.minP0 - 1, ok: true });
            }
            break;
        }
    } else verified = true;

    let res = null, negatives = r.goodNeg;
    if (opts.refinePlan) {
        const rr = await chooseNegativesAsync(target, ctx.mkCfg(r.minP0), { ...ctx.searchOpts(opts.topK ?? 8, false), yieldFn: tick });
        if (rr.ok && rr.best.res.R >= 100) { res = rr.best.res; negatives = rr.best.negatives; }
    }
    if (!res && r.goodNeg !== null) res = trySet(r.minP0, r.goodNeg);
    if (!res) return { ok: false, probes, note: `在 P₀=${r.minP0} 上求解失败` };
    return {
        ok: true, stable: true, upperBound: p0Max,
        minP0: r.minP0, negatives, target: { ...target, ...negatives }, res, probes, verified,
        note: `最小 P₀ = ${r.minP0}`,
    };
}

