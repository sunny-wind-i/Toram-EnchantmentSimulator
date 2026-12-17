/* ============================================================================
   ⚠ 本文件由 deepseek-workspace/solver/ 移植而来（2026-12-16），是自动求解（场景1/场景2）的内核。
   ⚠ 修改后必须重跑 deepseek-workspace/solver/verify-all.mjs（它现在 import 的就是本文件）。
   随机局部搜索验证器 —— 用来"挑求解器的刺"
   ----------------------------------------------------------------------------
   目的：求解器 v6 的结构族是**手工设计的**，可能仍然漏解（历史上 G1/G6 都是这么被抓出来的）。
   这里做一个**与求解器无关**的搜索：直接在"步骤序列"上做随机变异 + 爬山，
   只要它能找到比求解器更好的方案，就是求解器的反例。
   目标函数与求解器一致：字典序 ( min(R_last,100), −N, finalP )。

   变异算子（都保持每条属性单调：只朝目标值方向走）：
     M1 拆步：把某步里某属性的 k 单位拆到新的一步（插在相邻位置）
     M2 并步：把相邻两步合并
     M3 挪单位：把某属性在步 i 的 1 个单位挪到步 j
     M4 换序：交换两个相邻步
     M5 重开：把某属性在末步的部分单位提前到某个随机步
   ============================================================================ */
import { simulate } from './enchantModel.js';

/** 把方案规整：删空步、合并同向同属性的相邻步（不在这里做，交给变异） */
export function normalize(plan) {
    return plan.filter(s => Object.keys(s).length).map(s => ({ ...s }));
}

const rnd = (seedRef) => {
    seedRef.s = (seedRef.s * 1103515245 + 12345) & 0x7fffffff;
    return seedRef.s / 0x7fffffff;
};
const pick = (arr, r) => arr[Math.floor(rnd(r) * arr.length)];

/** 方案里所有"出现过的属性"
 *  变异只在目标属性集合内进行 */
function propsOf(plan) {
    const s = new Set();
    for (const st of plan) for (const k of Object.keys(st)) s.add(k);
    return [...s];
}

export function mutate(plan, target, cfg, r) {
    const p = plan.map(s => ({ ...s }));
    const ids = propsOf(p);
    if (!ids.length) return p;
    const op = 1 + Math.floor(rnd(r) * 5);
    const li = p.length - 1;                       // 末步索引

    if (op === 1 && p.length < 80) {               // M1 拆步
        const i = Math.floor(rnd(r) * p.length);
        const st = p[i];
        const keys = Object.keys(st);
        if (!keys.length) return p;
        const k = pick(keys, r);
        const v = st[k];
        if (Math.abs(v) < 2) return p;
        const cut = 1 + Math.floor(rnd(r) * (Math.abs(v) - 1));
        const d = Math.sign(v);
        st[k] = v - d * cut;
        const ns = { [k]: d * cut };
        p.splice(i + (rnd(r) < 0.5 ? 0 : 1), 0, ns);
        return p;
    }
    if (op === 2 && p.length > 1) {                // M2 并步
        const i = Math.floor(rnd(r) * (p.length - 1));
        const merged = { ...p[i] };
        for (const [k, v] of Object.entries(p[i + 1])) merged[k] = (merged[k] || 0) + v;
        p.splice(i, 2, merged);
        return p;
    }
    if (op === 3 && p.length > 1) {                // M3 挪 1 个单位
        const i = Math.floor(rnd(r) * p.length);
        const k = pick(Object.keys(p[i]).filter(x => Math.abs(p[i][x]) >= 1), r);
        if (!k) return p;
        const d = Math.sign(p[i][k]);
        p[i][k] -= d;
        if (p[i][k] === 0) delete p[i][k];
        const j = Math.floor(rnd(r) * (p.length + 1));
        if (j === p.length) p.push({ [k]: d });
        else p[Math.min(j, p.length - 1)][k] = (p[j < p.length ? j : p.length - 1][k] || 0) + d;
        return normalize(p);
    }
    if (op === 4 && p.length > 2) {                // M4 换序
        const i = 1 + Math.floor(rnd(r) * (p.length - 2));
        [p[i], p[i - 1]] = [p[i - 1], p[i]];
        return p;
    }
    // M5 把末步的若干单位提前
    if (p.length >= 2) {
        const k = pick(Object.keys(p[li] || {}), r);
        if (!k) return p;
        const v = p[li][k];
        if (Math.abs(v) < 1) return p;
        const cut = 1 + Math.floor(rnd(r) * Math.abs(v));
        const d = Math.sign(v);
        p[li][k] -= d * cut;
        if (p[li][k] === 0) delete p[li][k];
        const j = Math.floor(rnd(r) * li);
        p[j][k] = (p[j][k] || 0) + d * cut;
        return normalize(p);
    }
    return p;
}

/**
 * 从求解器给出的方案出发爬山
 * @returns {{best, improved:boolean, iters:number}}
 */
export function climb(plan, target, cfg, { iters = 20000, seed = 1, requireR = 100 } = {}) {
    const r = { s: seed };
    // `requireR` 与 solve() 同义：100 = 优化线①（到 100% 封顶），Infinity = 优化线②（R 不封顶）
    // `cfg.matOn` = 「素材优先」线：封顶之后先比总素材消耗，再比步数（与 solve() 的 key 完全一致）
    // ⚠ 2026-12-17 性能：原来是「先建 key 数组再逐项比」—— 每次迭代要分配 2 个数组
    //   （26 目标 × 30000 次爬山 ⇒ 几十万个短命数组）。改成**直接比标量**，语义逐项一致。
    const matOn = cfg.matOn === true;
    const better = (a, b) => {
        const ra = a.R ?? -1e9, rb = b.R ?? -1e9;
        const ca = ra < requireR ? ra : requireR, cb = rb < requireR ? rb : requireR;
        if (ca !== cb) return ca > cb;
        if (matOn) {
            const ma = a.mat ?? 0, mb = b.mat ?? 0;
            if (ma !== mb) return ma < mb;               // 素材越少越好
        }
        const na = a.N ?? 1e9, nb = b.N ?? 1e9;
        if (na !== nb) return na < nb;                   // 步数越少越好
        if (ra !== rb) return ra > rb;
        return (a.finalP ?? -1e9) > (b.finalP ?? -1e9);
    };

    let cur = normalize(plan);
    let evCur = simulate(cur, cfg, target);
    if (!evCur.ok) return { best: null, improved: false, iters: 0 };
    let best = { plan: cur, ev: evCur };
    for (let it = 0; it < iters; it++) {
        const cand = mutate(cur, target, cfg, r);
        const ev = simulate(cand, cfg, target);
        if (!ev.ok) continue;
        if (better(ev, evCur) || (rnd(r) < 0.02 && ev.N <= evCur.N + 2)) {
            cur = cand; evCur = ev;
            if (better(ev, best.ev)) best = { plan: cand, ev };
        }
    }
    return { best, improved: better(best.ev, simulate(normalize(plan), cfg, target)), iters };
}
