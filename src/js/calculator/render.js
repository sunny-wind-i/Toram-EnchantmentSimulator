/* ==========================================================================
   附魔计算器 · 结果渲染
   --------------------------------------------------------------------------
   · 场景1：最高成功率 + 前 N 个候选（负属性 / R / 步数 / 可展开的**附魔公式步骤** / 可复制的方案文本）
   · 场景2：最小初始潜力 + 那套方案
   ⚠ 页面上**不写「未证明最优 / 自检通过」这类标签**（用户 2026-12-16）；
     只在做不到 100% 时给一句中性提示。
   ========================================================================== */
import { make, clear } from './dom.js';
import {
    rateText, expectedText, negativesList,
} from './format.js';
import { buildFormulaText, buildStepLines, buildResultSummary, materialOf } from './formula.js';
import { copyTextToClipboard } from '../ui/dom.js';

/** 一段纯文字结果（错误 / 无解 / 提示） */
export function renderText(text, isError) {
    const frag = document.createDocumentFragment();
    frag.appendChild(make('p', isError ? 'calc-result-note calc-status is-error' : 'calc-result-note', text));
    return frag;
}

/** 文本块里的一行（`附魔结果｜…` / `素材消耗｜…`）：键名 + 若干 token
 *  （负属性按 `sign` 加 `is-neg` 变色） */
function planTextLine(key, tokens, sep) {
    const p = make('p', 'calc-plan-line');
    p.appendChild(make('span', 'calc-plan-key', key));
    (tokens || []).forEach((t, i) => {
        p.appendChild(make('span', 'calc-plan-sep', sep));
        p.appendChild(make('span', t.sign < 0 ? 'calc-prop is-neg' : 'calc-prop', t.text));
    });
    return p;
}

/**
 * 步骤区（2026-12-18 第三版，用户定的最终形态）：**回到文本**，和「导出附魔公式」的文本一个写法，
 * 只有三段：`附魔结果` / `素材消耗` / `步骤`。
 *   · 步骤行 `1. 附 暴伤+1%｜暴击+2｜回避-24｜…｜411pt` 与导出文本**逐字相同**，
 *     只是**步号列独立 + 正文列换行对齐**（悬挂缩进：续行对齐到「附」字）；
 *   · 负属性**变色**（红字，不改底色）；
 *   · 整个块 `user-select: none`（要复制走「复制公式」）。
 * 复制公式 / 导出 / 导入解析仍走 `buildStepsText()` / `buildFormulaText()`。
 */
function planBlock(res, expanded, ctx) {
    // 最优的那套方案默认把步骤摊开（用户 2026-12-16）；其余候选默认收起
    const box = make('div', expanded ? 'calc-plan-block' : 'calc-plan-block is-hidden');
    const text = make('div', 'calc-plan-text');

    const sum = buildResultSummary(res, ctx && ctx.cond ? ctx.cond.material : null);
    text.appendChild(planTextLine('附魔结果', sum.attrs, '｜'));
    if (sum.materials.length) {
        text.appendChild(planTextLine('素材消耗', sum.materials.map(m => ({ sign: 0, text: `${m.name}${m.value}` })), '｜'));
    }

    const { rows } = buildStepLines(res);
    const list = make('ol', 'calc-steps');
    for (const row of rows) {
        const li = make('li', 'calc-step');
        // ⚠ 末尾那个空格保留（CSS 里 `.calc-step-no{ white-space: pre }`）：这样 `textContent`
        //   拼出来就是 `1. 附 暴伤+1%｜…`，与导出文本逐字相同
        li.appendChild(make('span', 'calc-step-no', `${row.no}. `));
        const body = make('span', 'calc-step-body');
        for (const piece of row.pieces) {
            body.appendChild(make('span',
                piece.sign < 0 ? 'calc-prop is-neg' : 'calc-prop', piece.text));
        }
        li.appendChild(body);
        list.appendChild(li);
    }
    text.appendChild(list);
    box.appendChild(text);

    const R = (res && Number.isFinite(res.R)) ? res.R : null;
    box.appendChild(make('p',
        R !== null && R >= 100 ? 'calc-plan-final is-ok' : 'calc-plan-final is-low',
        `单条成功率 ${rateText(R)}`));
    return box;
}

/** 复制按钮（复制成功后按钮文字短暂变成「已复制」，1.5 秒后变回来） */
function copyButton(text, label) {
    const name = label || '复制公式';
    const btn = make('button', 'calc-mini-btn', name);
    btn.type = 'button';
    btn.addEventListener('click', () => {
        copyTextToClipboard(text).then((ok) => {
            btn.textContent = ok ? '已复制 ✓' : '复制失败';
            setTimeout(() => { btn.textContent = name; }, 1500);
        });
    });
    return btn;
}

/**
 * 一张候选卡片
 * @param {Object} p
 * @param {Object} p.res         solve 结果
 * @param {Object} p.negatives   这套方案的负属性（内部值）
 * @param {number} [p.rank]
 * @param {boolean} [p.isBest]
 * @param {boolean} [p.expanded] 步骤区是否默认展开（不给就按 isBest 走）
 * @param {Object} p.ctx         { cond: {equipmentLabel, P0, basePotential} }
 */
function planCard({ res, negatives, rank, isBest, expanded, ctx }) {
    const card = make('div', isBest ? 'calc-card is-best' : 'calc-card');

    const head = make('div', 'calc-card-head');
    // 名次徽章：最优那一张写「最优」（实心主色、大一号），其余仍是「#2 / #3…」的淡色款
    // —— 用户 2026-12-17：原来 #1 和 #2 的徽章一模一样，加上最优卡默认展开步骤、很高很空，
    //    第一眼容易越过 #1 去看紧凑的 #2。层级要靠「徽章 + 左侧色条 + 底色 + 大号成功率」一起立起来。
    if (rank !== undefined && rank !== null) {
        head.appendChild(isBest
            ? make('span', 'calc-card-rank is-best', '最优')
            : make('span', 'calc-card-rank', `#${rank}`));
    }
    const rateCls = res.R >= 100 ? 'calc-card-rate is-ok' : 'calc-card-rate is-low';
    // 措辞跟模拟器一致：单条成功率（不是"单项"）
    head.appendChild(make('span', rateCls, `单条成功率 ${rateText(res.R)}`));

    // ⚠ 「末步前潜力 / 结束潜力」不显示（用户 2026-12-16：这两个数对玩家没意义）——
    //   它们还留在 `res.trace` / `res.finalP` 里，方案文本和调试都还用得到。
    const meta = [`${res.N} 步`];
    if (res.expected !== undefined) meta.push(`期望成功率 ${expectedText(res.expected)}`);
    // 总素材消耗（六种合计）：算得出来就显示 —— 「素材优先」线就是按它排的，得让人看得到
    const mat = materialOf(res, ctx && ctx.cond ? ctx.cond.material : null);
    if (mat) meta.push(`总素材消耗 ${mat.total}`);
    head.appendChild(make('span', 'calc-card-meta', meta.join(' ｜ ')));
    card.appendChild(head);

    // ⚠ 写「新增负属性」而不是「负属性」：这一行显示的是**程序自动补上的**那几条。
    //   负属性全由玩家手动指定时这里就是「无」—— 写「负属性：无」会被误解成"这套方案没有负属性"（用户 2026-12-16）。
    const negs = negativesList(negatives);
    const negLine = make('div');
    if (negs.length) {
        negLine.appendChild(make('span', 'calc-card-meta', '新增负属性：'));
        for (const n of negs) negLine.appendChild(make('span', 'calc-tag calc-tag-neg', `${n.name} ${n.text}`));
    } else {
        negLine.appendChild(make('span', 'calc-card-meta', '新增负属性：无'));
    }
    card.appendChild(negLine);

    const startOpen = expanded === undefined ? !!isBest : !!expanded;
    const plan = planBlock(res, startOpen, ctx);
    const actions = make('div', 'calc-card-actions');
    const toggle = make('button', 'calc-mini-btn', startOpen ? '收起步骤' : '查看步骤');
    toggle.type = 'button';
    toggle.addEventListener('click', () => {
        const hidden = plan.classList.toggle('is-hidden');
        toggle.textContent = hidden ? '查看步骤' : '收起步骤';
    });
    actions.appendChild(toggle);
    // 「复制公式」（用户 2026-12-17：比「复制方案文本」直白；**不带图标**，省点横向空间）
    actions.appendChild(copyButton(buildFormulaText({
        equipmentLabel: ctx.cond.equipmentLabel,
        P0: ctx.cond.P0,
        basePotential: ctx.cond.basePotential,
        res,
        material: ctx.cond.material,
    }), '复制公式'));
    // 「导出为…」：和模拟器的「导出」一致 —— ① 复制模拟器导出代码 ② 下载布偶的魔法书格式
    // 2026-12-18 ：将导出为..变为导出，节省点空间
    const exportBtn = make('button', 'calc-mini-btn', '导出');
    exportBtn.type = 'button';
    exportBtn.title = '导出为模拟器代码 / 布偶的魔法书格式';
    exportBtn.addEventListener('click', () => {
        if (!ctx || typeof ctx.onExport !== 'function') return;
        ctx.onExport({
            equipmentLabel: ctx.cond.equipmentLabel,
            playerLevel: ctx.cond.playerLevel,
            P0: ctx.cond.P0,
            basePotential: ctx.cond.basePotential,
            material: ctx.cond.material,
            plan: res.plan,
            steps: res.N,           // 页脚摘要用
            rate: res.R,
        });
    });
    actions.appendChild(exportBtn);
    card.appendChild(actions);
    card.appendChild(plan);
    return card;
}

/** 场景1 结果 */
export function renderScene1Result(result, ctx) {
    const frag = document.createDocumentFragment();
    if (!result || !result.ok || !result.best) {
        frag.appendChild(renderText((result && result.note) || '未找到可用方案', true));
        return frag;
    }
    const best = result.best;
    const R = best.res.R;

    const summary = make('div', 'calc-result-summary');
    summary.appendChild(make('div', 'calc-result-big', `最高单条成功率 ${rateText(R)}　（${best.res.N} 步）`));
    const note = make('p', 'calc-result-note');
    // 「候选方案」= 不同负属性（退潜）组合各解一次。词条被填满（没有剩余槽位）时只有一种组合，
    // chooseNegatives 走早退分支、不报 evaluated/solved —— 这时直接把它的说明写出来（别显示「精算 — 组」）
    note.textContent = Number.isFinite(result.solved)
        ? `初始潜力 ${ctx.cond.P0} ｜ 候选 ${result.evaluated ?? '—'} 组，精算 ${result.solved} 组`
        : `初始潜力 ${ctx.cond.P0} ｜ ${result.note || '按给定目标求解'}`;
    summary.appendChild(note);

    const list = result.candidates && result.candidates.length ? result.candidates : [best];
    // 「做不到 100%」要按**全部列出的候选**判断（不只是 #1）
    const anyReach100 = list.some(c => c.res && c.res.R >= 100);
    if (!anyReach100) {
        summary.appendChild(make('p', 'calc-result-note',
            '当前初始潜力无法达到 100% 稳附，可用「② 求最小初始潜力」反推所需初始潜力。'));
    }
    frag.appendChild(summary);

    list.forEach((cand, i) => {
        // 最优那张卡片之后插一行小标题，把「答案」和「其余候选」在版面上分开
        // （不然 10 张卡片长得一样、一路排下去，看不出哪张是推荐的那套）
        if (i === 1) frag.appendChild(make('p', 'calc-cand-title', `其他候选方案（${list.length - 1} 套）`));
        frag.appendChild(planCard({
            res: cand.res,
            negatives: cand.negatives,
            rank: i + 1,
            isBest: i === 0,
            ctx,
        }));
    });
    return frag;
}

/** 场景2 结果 */
export function renderScene2Result(result, ctx) {
    const frag = document.createDocumentFragment();
    if (!result || !result.ok) {
        frag.appendChild(renderText((result && result.note) || '未找到答案', true));
        return frag;
    }
    const bound = result.upperBound ?? ctx.p0Max ?? 200;
    const summary = make('div', 'calc-result-summary');
    // 到手的结果分两种（用户 2026-12-18）：
    //   · stable !== false → 找到了「100% 稳附」的最小初始潜力（minP0）
    //   · stable === false → 上限之内到不了 100%，但上限处**有可行解**（单条成功率 > 0）：
    //       照样把上限处这套最佳方案贴出来，并写清楚"不能稳附"
    const notStable = result.stable === false;
    const atP0 = notStable ? bound : result.minP0;
    if (notStable) {
        summary.appendChild(make('div', 'calc-result-big is-warn', `初始潜力 ${bound} 内无法达到 100% 稳附`));
        // 措辞（用户 2026-12-18）：去掉"可以附成，但不能保证成功"这种口语补充；建议句加上「建议」并写严谨些
        summary.appendChild(make('p', 'calc-result-note',
            `初始潜力上限 ${bound} 处的最佳方案：单条成功率 ${rateText(result.res.R)}（${result.res.N} 步）。` +
            `建议将「潜力搜索上限」调高后重新计算，或适当下调目标属性。`));
    } else {
        summary.appendChild(make('div', 'calc-result-big', `最小初始潜力 ${result.minP0}`));
        summary.appendChild(make('p', 'calc-result-note',
            `初始潜力 ${result.minP0} 即可达到 100% 稳附（${result.res.N} 步）；搜索上界 ${bound}。`));
    }
    frag.appendChild(summary);

    frag.appendChild(planCard({
        res: result.res,
        negatives: result.negatives,
        // 不能稳附时它只是"上限处的最佳方案"，不算「最优」⇒ 不打「最优」徽章，但步骤照样默认展开
        isBest: !notStable,
        expanded: true,
        ctx: {
            ...ctx,
            cond: { ...ctx.cond, P0: atP0 },
        },
    }));
    return frag;
}

/** 把结果挂到容器上 */
export function mountResult(panel, body, fragment) {
    clear(body);
    body.appendChild(fragment);
    if (panel) panel.classList.remove('is-hidden');
}
