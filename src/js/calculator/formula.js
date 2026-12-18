/* ==========================================================================
   附魔计算器 · 「方案文本」
   --------------------------------------------------------------------------
   生成的文本**完全照模拟器结果区（ui/result.js 的 updateResultDisplay）的写法**：
     附魔结果｜力量+12｜暴击伤害+7%
     装备类型｜武器
     初始潜力｜120
     基础潜力｜1            ← 非默认值才写（同模拟器）

     1. 附 力量+7｜暴击伤害+7%｜物理防御-1%｜1pt
     2. 附 …
     3. 分次附、每次附暴伤+1、直到暴伤+10｜30pt   ← 连续相同的步骤聚合成「分次附」（同模拟器）

     单条成功率｜>999%      ← 模拟器口径：>999 封顶成 ">999"
     期望成功率｜100%       ← 保留 2 位小数、去掉多余的 0（同模拟器）
   约定（照抄 ui/result.js）：
     · 属性名用**简称**（nameChsAbbr）；属性觉醒只写名字，没有数值
     · 属性之间用全角竖线 `｜`（不是顿号）；每步末尾 `｜NNpt` = 那一步做完的剩余潜力
     · 步骤里的数值是**累计值**（"附到 N"），不是这一步的增量（ADR-0002）
     · 正数（含 0）补 `+`；百分比属性带 `%`
     · **连续相同的步骤要聚合成「N. 分次附、每次附 X、直到 Y」**（和模拟器结果区一致）：
       X 是"一步的变化量"（单步增量换算成实际值），Y 是"这一组做完后的累计值"，
       行尾的 NNpt 取这一组**最后一步**的剩余潜力
   ⚠ 计算器不算素材，所以模拟器结果区的「素材消耗 / 锻冶熟练度 / 铁砧技能总等级 / 理解素材 /
     大师级强化技术II」那几行这里不写（这些只影响耗材，不影响潜力与成功率）。
   ========================================================================== */
import { PM, attrNumToActualNum, planMaterial } from '../solver/enchantModel.js';

/** 素材名（顺序照模拟器结果区：金属 / 兽品 / 木材 / 布料 / 药品 / 魔素） */
const MATERIAL_ORDER = [
    ['metal', '金属'], ['beast', '兽品'], ['wood', '木材'],
    ['cloth', '布料'], ['medicine', '药品'], ['mana', '魔素'],
];

const ELEMENT_ADDITION = 'ENCHANT_TYPE_10';

/** 文本里的属性名（与模拟器结果区一致：简称优先） */
export function textName(id) {
    const p = PM[id];
    if (!p) return id;
    return p.nameChsAbbr || p.nameChsFull || id;
}

/** 一条属性的写法：属性觉醒只写名字；其它写 `名字±实际值[%]`（正数含 0 补 +） */
function propText(id, internal) {
    const p = PM[id];
    if (!p) return id;
    const name = textName(id);
    if (p.enchantType.toString() === ELEMENT_ADDITION) return name;
    const actual = attrNumToActualNum(p, internal);
    return `${name}${actual >= 0 ? '+' : ''}${actual}${p.isPercentage ? '%' : ''}`;
}

/** 一步的签名（属性 id + 单步增量）—— 用来判断「这一步和下一步是不是同一个动作」 */
function stepKey(step) {
    return Object.keys(step).filter(id => step[id]).sort().map(id => `${id}:${step[id]}`).join('|');
}

/** 把 token 数组排成「正属性在前、负属性在后」（同组内保持原顺序）——用户 2026-12-18：
 *  「负属性尽量放后面」；实测求解器给的顺序本来就是这样，这里只是兜底保证。 */
function posFirst(tokens) {
    return tokens
        .map((t, k) => ({ t, k }))
        .sort((a, b) => ((a.t.sign < 0 ? 1 : 0) - (b.t.sign < 0 ? 1 : 0)) || (a.k - b.k))
        .map(x => x.t);
}

/**
 * 把方案展开成「附魔公式」的步骤行（`1. 附 力量+7｜暴伤+7%｜1pt`），
 * 连续相同的步骤**聚合成「分次附」**（与模拟器结果区的 `updateResultDisplay` 同一套写法），
 * 顺手把累计值和属性出现顺序带出来给顶部总览用
 *
 * ⚠ 2026-12-18：除了**字符串**（`stepLines`，复制公式/导出/解析都用它），另外给一份
 * **结构化行**（`rows.pieces`）给结果区渲染 —— 界面按它把负属性染色，并做「步号悬挂缩进」。
 * `pieces` 拼起来与 `stepLines[i]` **逐字相同**（同一份数据、同一个循环产出）⇒
 * `buildStepsText` / `buildFormulaText` 的输出不受影响。
 *
 * `rows[i]` 形状：
 * ```
 * { no: 1,                          // 显示行号（与字符串里的 `1.` 一致）
 *   kind: 'attach' | 'repeat',
 *   tokens: [{ id, sign, text }],   // 本行的属性 token（已按「正属性在前、负属性在后」排好）
 *   pieces: [{ text, sign }],       // 展示用片段（含 `附 `、`｜`、`、直到`、`｜NNpt` 这些分隔），拼起来 = stepLines[i] 去掉 `N. `
 *   times: 10,                      // repeat 行：重复次数
 *   pt: 369 | null }                // 该行结束后的剩余潜力
 * ```
 * @param {Object} res solve/simulate 的返回（含 plan + trace）
 * @returns {{stepLines:string[], rows:Array, cum:Object, order:string[]}}
 */
export function buildStepLines(res) {
    const plan = (res && res.plan) || [];
    const trace = (res && res.trace) || [];

    const cum = {};            // 内部值的累计（= 该属性此刻的值）
    const order = [];          // 属性出现顺序（顶部总览按这个排）
    const stepLines = [];
    const rows = [];

    /** 把一步的增量累进 cum，并登记属性顺序 */
    const collect = (step) => {
        for (const id of Object.keys(step)) {
            const d = step[id];
            if (!d || !PM[id]) continue;
            if (!order.includes(id)) order.push(id);
            if (PM[id].enchantType.toString() !== ELEMENT_ADDITION) cum[id] = (cum[id] || 0) + d;
        }
    };
    /** 结构化 token：文字与 `propText` 一致，sign 取自「显示出来的那个内部值」 */
    const token = (id, internal) => ({
        id,
        sign: PM[id].enchantType.toString() === ELEMENT_ADDITION ? 0 : Math.sign(internal),
        text: propText(id, internal),
    });
    const sep = (text) => ({ text, sign: 0 });

    let i = 0;
    while (i < plan.length) {
        const step = plan[i] || {};
        const key = stepKey(step);
        let j = i + 1;
        while (j < plan.length && stepKey(plan[j] || {}) === key) j++;
        const repeat = j - i;
        const ids = Object.keys(step).filter(id => step[id] && PM[id]);
        if (!ids.length) { i = j; continue; }

        const no = stepLines.length + 1;
        if (repeat > 1) {
            // 连续相同的步骤 → 「N. 分次附、每次附{一步的变化}、直到{做完后的累计}｜NNpt」
            const perToks = posFirst(ids.map(id => token(id, step[id])));
            for (let k = i; k < j; k++) collect(plan[k]);
            const cumToks = posFirst(ids.map(id => token(id, cum[id] || 0)));
            const post = trace[j - 1] ? trace[j - 1].post : null;
            const pieces = [sep('分次附、每次附')];
            perToks.forEach((t, k) => { if (k) pieces.push(sep('、')); pieces.push(t); });
            pieces.push(sep('、直到'));
            cumToks.forEach((t, k) => { if (k) pieces.push(sep('、')); pieces.push(t); });
            if (Number.isFinite(post)) pieces.push(sep(`｜${post}pt`));
            const body = pieces.map(p => p.text).join('');
            stepLines.push(`${no}. ${body}`);
            rows.push({ no, kind: 'repeat', tokens: [...perToks, ...cumToks], pieces, times: repeat, pt: Number.isFinite(post) ? post : null });
        } else {
            collect(step);
            const toks = posFirst(ids.map(id => token(id, cum[id] || 0)));
            const post = trace[i] ? trace[i].post : null;
            const pieces = [sep('附 ')];
            toks.forEach((t, k) => { if (k) pieces.push(sep('｜')); pieces.push(t); });
            if (Number.isFinite(post)) pieces.push(sep(`｜${post}pt`));
            const body = pieces.map(p => p.text).join('');
            stepLines.push(`${no}. ${body}`);
            rows.push({ no, kind: 'attach', tokens: toks, pieces, pt: Number.isFinite(post) ? post : null });
        }
        i = j;
    }
    return { stepLines, rows, cum, order };
}

/** 只要「附魔公式」的步骤部分（结果卡片上点「查看步骤」贴出来的就是这段） */
export function buildStepsText(res) {
    return buildStepLines(res).stepLines.join('\n');
}

/**
 * 结果摘要：**「附魔结果」+「素材消耗」**（2026-12-18 用户要求：屏幕上也要看得到这两块）。
 * 口径与导出文本（`buildFormulaText`）**完全一致** —— 同一套 `propText`、
 * 素材同样只列非零项并按 `MATERIAL_ORDER` 排序。
 * ⚠ 唯一的差别：`attrs` 已经按「正属性在前、负属性在后」排好（用户 2026-12-18：负属性尽量放后面）——
 *   导出文本里那行仍按属性出现顺序（`buildFormulaText` 用 `order`，不受这里影响）。
 * @param {Object} res solve/simulate 结果（带 plan）
 * @param {Object} [mat] 素材条件（页面那份：anvilLevel / smithingLevel / understandingSkills）
 * @returns {{attrs: Array<{id:string, sign:number, text:string}>,
 *            materials: Array<{key:string, name:string, value:number}>,
 *            total: number|null}}
 */
export function buildResultSummary(res, mat) {
    const { cum, order } = buildStepLines(res);
    const raw = [];
    for (const id of order) {
        const p = PM[id];
        const v = cum[id] || 0;
        const isElement = p && p.enchantType.toString() === ELEMENT_ADDITION;
        if (!isElement && !v) continue;                 // 属性觉醒那种无数值的留着，其余 0 值不写
        raw.push({ id, sign: isElement ? 0 : Math.sign(v), text: propText(id, v) });
    }
    const attrs = posFirst(raw);
    const pm = mat ? materialOf(res, mat) : null;
    const materials = [];
    if (pm) {
        for (const [k, name] of MATERIAL_ORDER) {
            if (pm.byMaterial[k] > 0) materials.push({ key: k, name, value: pm.byMaterial[k] });
        }
    }
    return { attrs, materials, total: pm ? pm.total : null };
}

/**
 * 一套方案的素材消耗（六种 + 合计）—— 用求解器那张**精确**前缀和表算（与 MaterialCalculator 逐位一致）
 * @param {Object} res solve/simulate 结果（要带 plan）
 * @param {Object} mat 素材条件（页面那份：anvilLevel / smithingLevel / understandingSkills）
 * @returns {{total:number, byMaterial:Object<string,number>}|null}
 */
export function materialOf(res, mat) {
    if (!res || !res.plan || !mat) return null;
    try {
        return planMaterial(res.plan, {
            anvil: mat.anvilLevel, smith: mat.smithingLevel, und: mat.understandingSkills,
        });
    } catch (e) {
        return null;
    }
}

/**
 * 生成方案文本
 * @param {Object} p
 * @param {string} p.equipmentLabel  「武器」/「防具」
 * @param {number} p.P0              初始潜力（场景2 用算出来的那个）
 * @param {number} p.basePotential   基础装备潜力
 * @param {Object} p.res             solve/simulate 的返回（含 plan + trace + R + expected）
 */
export function buildFormulaText({ equipmentLabel, P0, basePotential, res, material }) {
    const { stepLines, cum, order } = buildStepLines(res);

    const lines = [];
    let overview = '附魔结果';
    // ⚠ 2026-12-18：负属性排到后面（与屏幕上那份摘要、与模拟器结果区口径一致）——
    //   正属性按出现顺序、负属性接在后面
    const overviewTokens = [];
    for (const id of order) {
        const p = PM[id];
        const v = cum[id] || 0;
        const isElement = p && p.enchantType.toString() === ELEMENT_ADDITION;
        if (!isElement && !v) continue;
        overviewTokens.push({ id, sign: isElement ? 0 : Math.sign(v), text: propText(id, v) });
    }
    for (const t of posFirst(overviewTokens)) overview += `｜${t.text}`;
    lines.push(overview);
    lines.push('');

    lines.push(`装备类型｜${equipmentLabel}`);
    lines.push(`初始潜力｜${P0}`);
    if (Number(basePotential) !== 1) lines.push(`基础潜力｜${basePotential}`);

    // ── 素材条件 + 素材消耗 + 步骤数（与模拟器结果区 ui/result.js 同一套写法） ──
    //   锻冶熟练度：≠ 0 才写；铁砧技能总等级：一直写；理解素材：只写非 0 的；
    //   大师级强化技术II：≠ 10 才写；素材消耗：只写用到的素材；步骤数：一直写。
    const mat = material || null;
    let planMat = null;
    if (mat) {
        if (mat.smithingLevel !== 0) lines.push(`锻冶熟练度｜${mat.smithingLevel}`);
        lines.push(`铁砧技能总等级｜Lv.${mat.anvilLevel}`);
        const und = mat.understandingSkills || {};
        const undParts = MATERIAL_ORDER.filter(([k]) => und[k]).map(([k, name]) => `${name}Lv.${und[k]}`);
        if (undParts.length) lines.push(`理解素材｜${undParts.join('｜')}`);
        if (mat.masterEnhancement2Level !== 10) {
            lines.push(`大师级强化技术II｜Lv.${mat.masterEnhancement2Level}`);
        }
        planMat = materialOf(res, mat);
    }
    lines.push('');

    if (planMat) {
        let matLine = '素材消耗';
        for (const [k, name] of MATERIAL_ORDER) {
            if (planMat.byMaterial[k] > 0) matLine += `｜${name}${planMat.byMaterial[k]}`;
        }
        lines.push(matLine);
    }
    // 步骤数（用户 2026-12-17：紧跟在「素材消耗」下面、空行上面；与模拟器结果区同一行写法）
    //   口径 = **原子步骤数**（`res.N` / plan 长度）= 玩家实际要操作的次数；
    //   ⚠ 它和下面显示的"行号"不一定相等 —— 连续相同的步骤会聚合成一行「分次附」。
    const stepCount = (res && Array.isArray(res.plan)) ? res.plan.length
        : (res && Number.isFinite(res.N) ? res.N : 0);
    lines.push(`步骤数｜${stepCount}`);
    lines.push('');

    lines.push(...stepLines);
    lines.push('');

    if (res && Number.isFinite(res.R)) {
        const r = Math.round(res.R);
        lines.push(`单条成功率｜${r > 999 ? '>999' : r}%`);
    } else {
        lines.push('单条成功率｜N/A');
    }
    if (res && Number.isFinite(res.expected)) {
        lines.push(`期望成功率｜${parseFloat(res.expected.toFixed(2))}%`);
    } else {
        lines.push('期望成功率｜N/A');
    }
    return lines.join('\n');
}
