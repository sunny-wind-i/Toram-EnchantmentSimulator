/* ============================================================================
   附魔「快模型」—— 只算潜力 / 倍率 / 成功率 / 校验，与 EnchantRecord 逐位一致
   （已用 9449 个步骤结果做过差分：0 处不一致，见 scratch/probe-opt-03）
   用途：求解器内部的评估内核。最终方案仍应回放一遍真实 EnchantRecord 做真值校验。
   ============================================================================ */
import EnchantProperties from '../modules/EnchantProperties.js';
import EquipmentType from '../modules/EquipmentType.js';
import GameDefaults from '../modules/GameDefaults.js';
import {
    calAttrMaxLimit, calAttrMinLimit, attrNumToActualNum, actualNumToAttrNum,
} from '../modules/PotentialCalculator.js';

export const PM = EnchantProperties.getProperties();
export const WEAPON = EquipmentType.EQUIPMENT_TYPE_WEAPON;
export const ARMOR = EquipmentType.EQUIPMENT_TYPE_ARMOR;

/**
 * ⚠ **`eq` 必须按 id 判，不能按对象身份 `===`**（2026-12-16 踩的坑）：
 * `cfg` 一旦经过 `postMessage` / `JSON` / 深拷贝，`cfg.eq` 就变成**另一个对象**（内容相同），
 * 而 `eq === WEAPON` 会静默变 false ⇒ 双倍退潜标记全部丢失、收益直接砍半，
 * 而且**不报错**（worker 里实测：同一目标主线程 76060% → worker 16030%）。
 * 所以这里统一用 `eqId` 判，并保留原常量做兼容。
 */
const eqIdOf = (eq) => (eq && typeof eq === 'object' ? eq.id : eq);
const isWeaponEq = (eq) => eqIdOf(eq) === WEAPON.id;
const isArmorEq = (eq) => eqIdOf(eq) === ARMOR.id;

/* ⚠ 性能：x.toFixed(2) 是字符串转换，比数值运算慢 ~11 倍（实测 300 万次：419 ms vs 36 ms），
   而它是求值内核里**最高频**的操作（每步 incCost/decGain 各一次）。这里换成数值版：
     先四舍五入到 2 位（负数用"远离零"的口径，与 toFixed 一致），再截成整数。
   200 万个随机值抽样对比 0 处不一致；全部语料的真值回放（verify-solver / verify-edges / batch2-verify）
   结果逐位不变。 */
const round2 = (x) => (x < 0 ? -Math.round(-x * 100) : Math.round(x * 100)) / 100;
const trunc2 = (x) => Math.trunc(round2(x));

/** 单属性增耗（与 PotentialCalculator.calculateIncreasePotentialCost 逐位一致） */
export function incCost(property, pre, post, eq) {
    if (post <= pre) return 0;
    const dbl = (isWeaponEq(eq) && property.isWeaponDoublePotential) || (isArmorEq(eq) && property.isArmorDoublePotential);
    let cost;
    const thr = property.attenuationThreshold;
    const b = property.basePotentialCost;
    if (thr === null) cost = (post - pre) * b;
    else if (pre <= thr) {
        cost = post <= thr ? (post - pre) * b : (thr - pre) * b + (post - thr) * b * 2;
    } else cost = (post - pre) * b * 2;
    if (dbl) cost *= 2;
    return trunc2(cost);
}

/** 单属性退潜收益 */
export function decGain(property, pre, post, eq) {
    if (post >= pre) return 0;
    const dbl = (isWeaponEq(eq) && property.isWeaponDoublePotential) || (isArmorEq(eq) && property.isArmorDoublePotential);
    let g;
    const thr = property.attenuationThreshold;
    const b = property.basePotentialCost;
    if (thr === null) g = (pre - post) * b * 0.305;
    else if (pre >= -thr) {
        g = post >= -thr ? (pre - post) * b * 0.305 : (pre + thr) * b * 0.305 + (-thr - post) * b * 0.305 * 0.5;
    } else g = (pre - post) * b * 0.305 * 0.5;
    if (dbl) g *= 2;
    return trunc2(g);
}

/** 势函数：单属性 0 → v 的一次性代价（v>0 耗潜；v<0 取负 = 收益） */
export function phi(id, v, eq) {
    if (v === 0) return 0;
    return v > 0 ? incCost(PM[id], 0, v, eq) : -decGain(PM[id], 0, v, eq);
}

/**
 * 倍率：只由「已占位集合」决定；同 enchantType 且 k≥2 才计入
 *   `M = 1 + Σ_{n>1} 0.05·n²  =  (20 + Σ_{n>1} n²) / 20`
 * ⚠ 两种写法数学上等价，但**浮点结果不一定逐位相同**：
 *   `1 + 0.05·4 + 0.05·9` 与 `1 + 0.05·9 + 0.05·4` 的累加顺序不同，最后一位可能差 1 ULP
 *   （实测最大差 4.44e-16）。也就是说老写法「同一集合换个遍历顺序可能给出两个不同的倍率」。
 *   ⇒ 这里统一改成**整数相加再除一次**：`Σ n²` 是精确整数、`(20+Σn²)/20` 是正确舍入值，
 *     **与顺序无关**，也与 `modules/PotentialCalculator.calculateMultiplier`（已同步改成同一写法）逐位一致。
 *   （用户 2026-12-17：「改或不改都行，如果改就要改完全」⇒ 三处实现全部对齐到这一写法。）
 */
export function multiplier(ids) {
    const key = multKeyOf(ids);
    // 不认识的 id（或属性太多）→ 走老写法：对未知 id 会像以前一样抛错
    if (Number.isNaN(key)) return multiplierSlow(ids);
    return multOfKey(key);
}

/** 老写法（只做兜底：未知 id / id 太多）。逐字保留 —— 未知 id 时它照样抛 TypeError。 */
function multiplierSlow(ids) {
    const groups = {};
    for (const id of ids) (groups[etKey(id)] ||= []).push(id);
    let sq = 0;
    for (const t in groups) { const n = groups[t].length; if (n > 1) sq += n * n; }
    return (20 + sq) / 20;
}

/**
 * 属性 id → enchantType 的字符串键（`'ENCHANT_TYPE_2'` 这种）
 * ⚠ `property.enchantType.toString()` 每次都要**新建一个字符串**（模板串），而它在求值热路径里
 *   （分组计数、raisesM、pickNext…）被反复调用 ⇒ 缓存住。值本身不变，行为与直接调用 `toString()` 一致。
 */
const _etKeyCache = {};
export function etKey(id) {
    let s = _etKeyCache[id];
    if (s === undefined) { s = PM[id].enchantType.toString(); _etKeyCache[id] = s; }
    return s;
}

/* ── 性能：`multiplier` 的记忆化 ────────────────────────────────────────────
   求值内核里 `multiplier` 是最高频调用（每步 simulate 一次 + 构造器里每次 affordableK/pickNext 一次）。
   **倍率本身只看「每个 enchantType 组里各有几条」**，与"具体是哪几条属性"无关 ⇒
   把「id 集合」压成「11 个组的计数向量」：
     给每个属性预先算一个权重 `W[id] = 16^组下标`，那么
         **key = Σ W[id]**           （一次求和：不排序、不建数组、不拼字符串）
     就是「各组件数」的 base-16 打包（组数 11、每组 ≤15 条 ⇒ key ≤ 16^11 = 2^44 < 2^53，双精度精确）。
   ⚠ 2026-12-17 CPU 采样：最开始那版（字符串键）自身占 **29.7%**，改「下标排序 + base-96 数值键」后仍占 10.7%；
     这一版把「Map.get + 插入排序 + 位打包」换成「对象查权重 + 一次加法」。
   ⚠ 现在 `multiplier(ids)`、`multiplierFast(ids)`、`multOfKey(key)` 三者**逐位相同**
     （都 = `(20 + Σn²)/20`），`verify-multfast` 用严格 `===` 对撞（含 >8 条同组属性）。 */
const _multCache = new Map();
let _multW = null;                        // id → 16^(组下标)；懒建一次
function buildMultWeights() {
    const seen = [];
    const gIdx = {};
    for (const id of Object.keys(PM)) {
        const g = PM[id].enchantType.toString();
        if (gIdx[g] === undefined) { gIdx[g] = seen.length; seen.push(g); }
    }
    const pow = [1];
    for (let i = 1; i <= seen.length; i++) pow[i] = pow[i - 1] * 16;
    const w = {};
    for (const id of Object.keys(PM)) w[id] = pow[gIdx[PM[id].enchantType.toString()]];
    _multW = w;
}
/** 单个属性的倍率权重（`16^组下标`）；不认识的 id 返回 NaN */
export function multWeight(id) {
    if (_multW === null) buildMultWeights();
    const w = _multW[id];
    return typeof w === 'number' ? w : NaN;
}

/**
 * 「已占位集合」的倍率键 = Σ 权重（= 各 enchantType 组计数的 base-16 打包）
 * 值的两个好处：① 与顺序无关 ⇒ **可以在循环里增量累加**（`touched` 的键之和算一次，之后每步只加新属性）；
 *              ② `multOfKey(key)` 是一次数值 Map 查表（未命中时用 base-16 位解码出组件数）。
 * @returns {number} NaN 表示有未知 id（或 id 太多，超过 15 条/组时进位会串位）
 */
export function multKeyOf(ids) {
    if (ids.length > 15) return NaN;            // 游戏里目标最多 8 条，这只是保险
    if (_multW === null) buildMultWeights();
    let key = 0;
    for (let i = 0; i < ids.length; i++) {
        const w = _multW[ids[i]];
        if (typeof w !== 'number') return NaN;
        key += w;
    }
    return key;
}

/** 由 `multKeyOf` 得到的键求倍率（缓存命中直接返回；未命中解码组件数并写回缓存） */
export function multOfKey(key) {
    let v = _multCache.get(key);
    if (v === undefined) {
        // base-16 位解码：第 g 位就是「第 g 个 enchantType 组里有几条」（每组 ≤15 ⇒ 不会进位串位）
        let sq = 0;
        let k = key;
        while (k > 0) {
            const n = k % 16;
            k = (k - n) / 16;
            if (n > 1) sq += n * n;
        }
        v = (20 + sq) / 20;                     // = 1 + Σ 0.05·n²，整数相加后只除一次 ⇒ 正确舍入、与顺序无关
        _multCache.set(key, v);
    }
    return v;
}

export function multiplierFast(ids) {
    const n = ids.length;
    if (n <= 1) return 1;
    const key = multKeyOf(ids);
    // 不认识的 id（或撞上 Object.prototype 的属性名）→ 直接算：`multiplier` 会像以前一样抛错
    if (Number.isNaN(key)) return multiplier(ids);
    return multOfKey(key);
}

/** 单条成功率（与 SuccessCalculator.calSingleSuccessRate 一致） */
export function singleRate(pre, post, base) {
    const r = pre < base ? 160 + 230 / base * post : 160 + 230 / pre * post;
    return Math.floor(r);
}

/* ── 性能：属性上下限的缓存 ──────────────────────────────────────────────────
   `simulate` 每一步、对**每条移动的属性**都要查一次上下限，而仓库的
   `calAttrMinLimit/calAttrMaxLimit` 内部用了 `.toFixed(2)`（字符串转换，慢）+ `Math.floor`
   —— V8 采样里 `MathFloor` 占了 ~21%。它们只是 (属性, 等级) 的纯函数 ⇒ 缓存住。 */
const _limByLevel = new Map();           // level → { id: [mn, mx] }（按等级整表缓存，省掉每次拼字符串键 + Map 查表）
export function limitsFor(level) {
    let tbl = _limByLevel.get(level);
    if (tbl === undefined) {
        tbl = {};
        for (const id of Object.keys(PM)) tbl[id] = [calAttrMinLimit(PM[id], level), calAttrMaxLimit(PM[id], level)];
        _limByLevel.set(level, tbl);
    }
    return tbl;
}
export function limitsOf(id, level) { return limitsFor(level)[id]; }

/** 配置对象 */
export function makeConfig({
    equipmentType = WEAPON, playerLevel = 310, equipmentPotential = 100,
    baseEquipmentPotential = 1, masterEnhancement2Level = 10,
    // ── 素材条件（做「素材优先」优化时才用得到，默认值与模拟器一致） ──
    anvilLevel = GameDefaults.ANVIL_LEVEL,
    smithingLevel = GameDefaults.SMITHING_LEVEL,
    understandingSkills = null,
    materialOn = false,
} = {}) {
    return {
        eq: equipmentType, level: playerLevel, P0: equipmentPotential, base: baseEquipmentPotential, m2: masterEnhancement2Level,
        anvil: anvilLevel, smith: smithingLevel, und: understandingSkills || defaultUnderstanding(),
        matOn: materialOn === true,
    };
}

/* ══════════════════════════════════════════════════════════════════════════
   素材消耗（**精确**，与 modules/MaterialCalculator.js 逐位一致）
   --------------------------------------------------------------------------
   逐层公式（`calculateLayerMaterialCost`）：
       n = 铁砧折减后的基础素材消耗
           = baseMaterialCost − floor(baseMaterialCost · 铁砧等级/100 · 2) / 2
       original = floor(n · L²)                         L = 层数（= 属性值的绝对值）
       after    = original − floor(original · U / 100)   U = 理解技能等级（每级 −1%）
       final    = floor(after · (100 − S) / 100)         S = floor(锻冶/10) + floor(锻冶/50)
   关键观察：**每一层的花费只取决于层数 L，与「从哪一层走到哪一层」无关** ⇒
     把 1..MAX 的前缀和先算好（每个属性、每套素材条件算一次并缓存住），
     任意一次 a → b 的素材量就是前缀和之差（同号）或两段之和（跨 0），
     **不需要在求值内核里反复取整**（取整只在建表时对每一层做一次）。
   ⇒ 「素材优先」这条线**不用近似公式**：精确值的代价只是每次属性变化 2 次查表 + 1 次加法。
   ⚠ 前缀和只在「单调走」时等于 MaterialCalculator；正↔负 跨 0 必须两段相加（公式里已按符号分支）。
   ══════════════════════════════════════════════════════════════════════════ */

/** 六种素材（下标 = MaterialType 的 id：metal=0 cloth=1 beast=2 wood=3 medicine=4 mana=5） */
export const MATERIAL_KEYS = ['metal', 'cloth', 'beast', 'wood', 'medicine', 'mana'];
/** 理解技能的六个键（与理解技能对象 / GameDefaults 的写法一致） */
export const UNDERSTANDING_KEYS = MATERIAL_KEYS;

export function defaultUnderstanding() {
    const v = GameDefaults.UNDERSTANDING_SKILL_LEVEL;
    return { metal: v, cloth: v, beast: v, wood: v, medicine: v, mana: v };
}

/**
 * 前缀和表最多建到第几层（层数 = 属性值的绝对值）
 * 等级 L 时所有属性的上下限绝对值约为 floor(L/10)：310 级 ≤31、**500 级 ≤50**（用户 2026-12-18 把等级上限
 * 从 310 放开到 500）⇒ 留足余量取 **128**（够用到 Lv1000 以上；`matCost` 里对越界还有兜底）。
 */
const MAT_MAX_LEVEL = 128;
const _matTables = new Map();

/**
 * 素材前缀和表（按素材条件缓存；与玩家等级无关 —— 素材只看层数）
 * @returns {{byProp: Object<string, {type:number, prefix:number[]}>, key:string}}
 */
export function matTable(cfg) {
    const und = cfg.und || defaultUnderstanding();
    const anvil = cfg.anvil ?? GameDefaults.ANVIL_LEVEL;
    const smith = cfg.smith ?? GameDefaults.SMITHING_LEVEL;
    const key = `${anvil}|${smith}|${UNDERSTANDING_KEYS.map(k => und[k] ?? 0).join(',')}`;
    let tbl = _matTables.get(key);
    if (tbl) return tbl;

    // 锻冶熟练度折减（百分比）：每 10 级 −1%，每 50 级再 −1%
    const smithingReduction = Math.floor(Number((smith / 10).toFixed(5))) + Math.floor(Number((smith / 50).toFixed(5)));
    const byProp = {};
    for (const id of Object.keys(PM)) {
        const p = PM[id];
        const base = p.baseMaterialCost;
        // 铁砧折减：300 级附魔新特性（与 MaterialCalculator 同一行同一口径）
        const anvilReduction = Math.floor(Number((base * anvil / 100 * 2).toFixed(5))) / 2;
        const n = base - anvilReduction;
        const matKey = MATERIAL_KEYS[p.materialType.id];
        const U = und[matKey] ?? 0;
        const uRed = U * 1;                       // 每级 −1%
        const prefix = new Array(MAT_MAX_LEVEL + 1);
        prefix[0] = 0;
        let sum = 0;
        for (let L = 1; L <= MAT_MAX_LEVEL; L++) {
            const original = Math.floor(Number((n * L * L).toFixed(4)));
            const afterUnd = original - Math.floor(Number((original * uRed / 100).toFixed(4)));
            const layer = Math.floor(Number((afterUnd * (100 - smithingReduction) / 100).toFixed(4)));
            sum += layer;
            prefix[L] = sum;
        }
        byProp[id] = { type: p.materialType.id, prefix };
    }
    tbl = { byProp, key };
    _matTables.set(key, tbl);
    return tbl;
}

/**
 * 一次属性变化（pre → post，内部值）的素材消耗量 —— **精确**，等于 MaterialCalculator
 * @returns {number} 该属性对应的那一种素材的消耗量
 */
export function matCost(id, pre, post, tbl) {
    if (pre === post) return 0;
    const e = tbl.byProp[id];
    if (!e) return 0;
    const a = pre < 0 ? -pre : pre;
    const b = post < 0 ? -post : post;
    if (a > MAT_MAX_LEVEL || b > MAT_MAX_LEVEL) return 0;      // 超出表（正常到不了）
    // 同号（含 0）→ 前缀和之差（不取绝对值：锻冶折减 > 100% 时逐层花费本身是负的，
    //   那边 MaterialCalculator 也照样返回负值，取绝对值就会对不上）；
    // 跨 0 → 两段之和（MaterialCalculator 的"先回到 0 再过去"）
    if ((pre >= 0) === (post >= 0)) {
        return a >= b ? e.prefix[a] - e.prefix[b] : e.prefix[b] - e.prefix[a];
    }
    return e.prefix[a] + e.prefix[b];
}

/**
 * 一整套方案的素材消耗（六种 + 合计），**精确**
 * @param {Array} steps [{id: delta}] 方案（内部值增量）
 * @returns {{total:number, byMaterial:Object<string,number>}}
 */
export function planMaterial(steps, cfg) {
    const tbl = matTable(cfg);
    const v = {};
    const byMaterial = {};
    for (const k of MATERIAL_KEYS) byMaterial[k] = 0;
    let total = 0;
    for (const st of (steps || [])) {
        for (const id of Object.keys(st)) {
            const d = st[id];
            if (!d || !PM[id]) continue;
            const pre = v[id] || 0;
            const post = pre + d;
            const c = matCost(id, pre, post, tbl);
            if (c) {
                byMaterial[MATERIAL_KEYS[tbl.byProp[id].type]] += c;
                total += c;
            }
            v[id] = post;
        }
    }
    return { total, byMaterial };
}

/**
 * 回放一个方案（steps = [{id: delta}]），返回逐步结果与最终指标；不合法则 ok=false
 * 校验顺序与 EnchantRecord._checkStepValidity 一致（这里只做与求解相关的那些条）
 */
/** 复用的「已占位 ∪ 本步移动」缓冲（`simulate` 不重入，可以复用 —— 每次调用会先 `length = 0`） */
const _setIdsBuf = [];
/** 复用的「本步移动的属性」缓冲（只在 `noTrace` 时用 —— 那时没人会留住这个数组） */
const _movedBuf = [];
/** 复用的「已占位属性」缓冲（同样只在 `noTrace` 时用） */
const _touchedBuf = [];
/** `noTrace` 时返回的空 trace（每次 `simulate` 都新建一个空数组没意义，共用同一个即可 —— 没人会往里写） */
const _EMPTY_TRACE = [];

/** 稀有兜底：遇到未知 id 时把「已占位 ∪ 本步移动」拼回 id 列表（顺序同 Set 插入序） */
function fallbackSetIds(touchedArr, moved) {
    _setIdsBuf.length = 0;
    for (let k = 0; k < touchedArr.length; k++) _setIdsBuf.push(touchedArr[k]);
    for (let k = 0; k < moved.length; k++) if (!touchedArr.includes(moved[k])) _setIdsBuf.push(moved[k]);
    return _setIdsBuf;
}

export function simulate(steps, cfg, target) {
    // ⚠ `cfg.noTrace`（2026-12-17 性能）：搜索阶段的方案评估只要 R / 步数 / 终值，不看逐步 trace。
    //   trace 每步都要 new 一个对象 `{pre,post,delta,M,R,moved}`（+ moved 数组）⇒ 几千个候选 × 几十步
    //   全是短命对象（GC 占比 9%）。开了 `noTrace` 就只记「最后一步的 R」，需要 trace 的地方
    //   （`solve` 收尾对最优方案补一次、两处精修内部用）自己再 simulate 一遍即可。
    const noTrace = cfg.noTrace === true;
    const ids = target ? Object.keys(target) : [...new Set(steps.flatMap(s => Object.keys(s)))];
    let P = cfg.P0;
    const v = {};
    const limTbl = limitsFor(cfg.level);   // 按等级整表取一次（原来每步每属性都要调带 toFixed 的函数）
    // 素材：只有「素材优先」这条线才逐方案累计（`cfg.matOn`）；默认线零开销
    const matOn = cfg.matOn === true;
    const matTbl = matOn ? matTable(cfg) : null;
    let mat = 0;
    let posCount = 0;                      // v 里 >0 的条数（原来末尾用 Object.values(v).filter 现算，每次分配数组）
    let lastR = null;                      // 最后一步的单条成功率（原来从 out[last].R 读）
    for (const id of ids) v[id] = 0;
    // ⚠ 2026-12-17 性能：原来这里是 `new Set()`（每次 simulate 一次 Set 分配）+ 每步 `touchedArr.slice()`。
    //   已占位的属性最多 8 条 ⇒ 用数组 + `includes`（≤8 次比较）代替 Set，并复用 `_setIdsBuf` 缓冲。
    const touchedArr = noTrace ? (_touchedBuf.length = 0, _touchedBuf) : [];   // 已占位的属性（顺序与原来的 Set 一致）
    let touchedKey = 0;                    // touched 的倍率键之和（增量累加 —— 倍率键与顺序无关）
    let touchedKeyOK = true;               // 出现过未知 id 就退回按 id 算
    const out = noTrace ? _EMPTY_TRACE : [];
    for (let i = 0; i < steps.length; i++) {
        const st = steps[i];
        let moved;
        if (noTrace) { _movedBuf.length = 0; moved = _movedBuf; } else { moved = []; }
        // ⚠ 用 `for…in` 收集「本步移动的属性」—— `Object.keys(st)` 每步都要建一个数组（几千个候选 × 几十步）
        //   注意顺序：`for…in` 与 `Object.keys` 同为"自有属性插入顺序"（这里的 step 都是普通对象字面量）
        for (const id in st) if (st[id] !== 0) moved.push(id);
        const nm = moved.length;
        if (nm === 0) return { ok: false, reason: `第${i + 1}步为空`, at: i, trace: out };
        const nt = touchedArr.length;
        if (nt >= 8) return { ok: false, reason: `第${i + 1}步：已占位达 8 条`, at: i, trace: out };
        if (P <= 0) return { ok: false, reason: `第${i + 1}步：步前潜力 ≤ 0`, at: i, trace: out };
        // 上限校验（按本步之后的值）—— 上下限走缓存（原来是每步每属性调一次带 toFixed 的函数）
        for (let k = 0; k < nm; k++) {
            const id = moved[k];
            const nv = v[id] + st[id];
            const lim = limTbl[id] || limitsOf(id, cfg.level);
            if (nv > lim[1] || nv < lim[0]) return { ok: false, reason: `第${i + 1}步：${PM[id].nameChsFull} 越界(${nv})`, at: i, trace: out };
        }
        // 倍率 = 已占位 ∪ 本步移动。⚠ 倍率键**与顺序无关** ⇒ 用 `touchedKey` 增量累加：
        //   每步只给「本步新占位的属性」加权重（几步查表），不再拼集合/建 Set
        let M;
        if (touchedKeyOK) {
            let keyAdd = 0;
            for (let k = 0; k < nm; k++) {
                const id = moved[k];
                if (touchedArr.includes(id)) continue;
                const w = multWeight(id);
                if (Number.isNaN(w)) { touchedKeyOK = false; break; }
                keyAdd += w;
            }
            if (touchedKeyOK) {
                M = multOfKey(touchedKey + keyAdd);
                touchedKey += keyAdd;            // 与下面的「占位登记」同步（本步的新属性都会进 touchedArr）
            } else M = multiplierFast(fallbackSetIds(touchedArr, moved));
        } else M = multiplierFast(fallbackSetIds(touchedArr, moved));
        let total = 0;
        for (let k = 0; k < nm; k++) {
            const id = moved[k];
            const pre = v[id], post = pre + st[id];
            total += post > pre ? -incCost(PM[id], pre, post, cfg.eq) : decGain(PM[id], pre, post, cfg.eq);
        }
        const delta = trunc2(total * M);
        const post = P + delta;
        const R = singleRate(P, post, cfg.base);
        if (R <= 0) return { ok: false, reason: `第${i + 1}步：单条成功率 ≤ 0`, at: i, trace: out };
        // 素材累计 + 终值更新 + 占位登记，合成一个循环
        for (let k = 0; k < nm; k++) {
            const id = moved[k];
            const pre = v[id], nv = pre + st[id];
            if (matOn) mat += matCost(id, pre, nv, matTbl);
            if ((pre > 0) !== (nv > 0)) posCount += nv > 0 ? 1 : -1;
            v[id] = nv;
            if (!touchedArr.includes(id)) touchedArr.push(id);
        }
        if (!noTrace) out.push({ pre: P, post, delta, M, R, moved });
        lastR = R;
        P = post;
    }
    if (target) {
        for (const id of Object.keys(target)) {
            if ((v[id] || 0) !== target[id]) return { ok: false, reason: `终值不符：${id} 期望 ${target[id]} 实得 ${v[id] || 0}` , trace: out };
        }
    }
    const R = lastR;
    const expected = R !== null
        ? Math.min(100, Math.pow(R / 100, Math.max(0,
            posCount - (cfg.m2 === 10 ? 1 : 0))) * 100)
        : null;
    return {
        ok: true, R, N: steps.length, finalP: P, expected,
        ...(matOn ? { mat } : {}),          // 总素材消耗（只有 cfg.matOn 才算）
        score: [Math.min(R ?? -1e9, 100), -(steps.length)],
        trace: out,          // 逐步结果（pre/post/Δ/M/R）
        plan: steps,         // 输入的方案本身
    };
}

/** 目标值合法性（内部值在上下限内、非零、不超 8 条、属性觉醒互斥/身体装备禁用） */
export function checkTarget(target, cfg) {
    const ids = Object.keys(target);
    if (ids.length === 0) return '目标为空';
    if (ids.length > 8) return `目标超过 8 条（${ids.length}）`;
    for (const id of ids) {
        if (!PM[id]) return `未知属性 ${id}`;
        const t = target[id];
        if (!Number.isInteger(t) || t === 0) return `${id} 的目标值必须是非零整数（内部值），得到 ${t}`;
        const mx = calAttrMaxLimit(PM[id], cfg.level), mn = calAttrMinLimit(PM[id], cfg.level);
        if (t > mx || t < mn) return `${PM[id].nameChsFull} 目标 ${t} 超出该等级范围 [${mn}, ${mx}]`;
        if (PM[id].enchantType.toString() === 'ENCHANT_TYPE_10' && t < 0) return '属性觉醒不能为负';
    }
    if (isArmorEq(cfg.eq) && ids.some(id => PM[id].enchantType.toString() === 'ENCHANT_TYPE_10')) {
        return '身体装备不能附属性觉醒';
    }
    if (target.OriginalElement && target.OtherElement) return '原属性与非原属性不能共存';
    return null;
}

export { attrNumToActualNum, actualNumToAttrNum, calAttrMaxLimit, calAttrMinLimit };
