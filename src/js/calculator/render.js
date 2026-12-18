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

/** 一行里的一串属性 token（负属性要染色，所以按 `sign` 加 `is-neg`） */
function appendProps(parent, tokens) {
    for (const t of tokens || []) {
        parent.appendChild(make('span', t.sign < 0 ? 'calc-prop is-neg' : 'calc-prop', t.text));
    }
}

/** 「附魔结果 + 素材消耗」摘要条（2026-12-18：放在步骤区**里面**，跟着步骤一起折叠）
 *  ⚠ 2026-12-18 第二版（用户：手机上还是难看）——**正负属性分成两行**，一眼分清"我得到什么 / 我退什么"；
 *  负属性改成浅红底小块（不再用红字 + 虚线下划线，那看着像链接）。 */
function summaryBlock(res, ctx) {
    const sum = buildResultSummary(res, ctx && ctx.cond ? ctx.cond.material : null);
    const wrap = make('div', 'calc-plan-summary');

    const pos = sum.attrs.filter(a => a.sign >= 0);
    const neg = sum.attrs.filter(a => a.sign < 0);

    const row1 = make('div', 'calc-sum-row');
    row1.appendChild(make('span', 'calc-sum-label', '附魔结果'));
    const body1 = make('span', 'calc-sum-body');
    if (pos.length) {
        const line = make('span', 'calc-sum-line');
        appendProps(line, pos);
        body1.appendChild(line);
    }
    if (neg.length) {
        const line = make('span', 'calc-sum-line');
        appendProps(line, neg);
        body1.appendChild(line);
    }
    row1.appendChild(body1);
    wrap.appendChild(row1);

    if (sum.materials.length) {
        const row2 = make('div', 'calc-sum-row is-mat');
        row2.appendChild(make('span', 'calc-sum-label', '素材消耗'));
        const body2 = make('span', 'calc-sum-body');
        for (const m of sum.materials) body2.appendChild(make('span', 'calc-mat', `${m.name} ${m.value}`));
        body2.appendChild(make('span', 'calc-sum-total', `合计 ${sum.total}`));
        row2.appendChild(body2);
        wrap.appendChild(row2);
    }
    return wrap;
}

/**
 * 步骤区：**不用表格**，一行一步（用户 2026-12-16 定的形态），但把「一行 = 一个纯文本」换成
 * **结构化行**（2026-12-18）—— `<pre>` 里做不了任何行级样式：
 *   · 步号 / 内容 / 剩余潜力（桌面上右对齐成一列；手机上收进文字流，省掉一列宽度）
 *   · 负属性（退潜）浅红底小块
 *   · 「分次附」行：淡蓝底 + 小徽章
 *   · 顶部「附魔结果（正 / 负两行）+ 素材消耗」摘要（跟步骤一起折叠，所以不占额外版面）
 *   · 整个步骤区 `user-select: none`（要复制走「复制公式」）
 * 步骤文本本身（复制公式 / 导出）仍走 `buildStepsText()` / `buildFormulaText()`，一字未改。
 */
function planBlock(res, expanded, ctx) {
    // 最优的那套方案默认把步骤摊开（用户 2026-12-16）；其余候选默认收起
    const box = make('div', expanded ? 'calc-plan-block' : 'calc-plan-block is-hidden');
    box.appendChild(summaryBlock(res, ctx));
    const panel = make('div', 'calc-plan-box');
    const { rows } = buildStepLines(res);
    const list = make('ol', 'calc-plan-text calc-plan');
    for (const row of rows) {
        const li = make('li', row.kind === 'repeat' ? 'calc-step is-repeat' : 'calc-step');
        li.appendChild(make('span', 'calc-step-no', String(row.no)));
        const body = make('span', 'calc-step-body');
        if (row.kind === 'repeat') {
            body.appendChild(make('span', 'calc-step-badge', `×${row.times}`));
            body.appendChild(make('span', 'calc-step-act', '每次附'));
            appendProps(body, row.per);
            body.appendChild(make('span', 'calc-step-act', '直到'));
            appendProps(body, row.cumItems);
        } else {
            body.appendChild(make('span', 'calc-step-act', '附'));
            appendProps(body, row.items);
        }
        li.appendChild(body);
        li.appendChild(make('span', 'calc-step-pt', row.pt === null ? '' : `${row.pt}pt`));
        list.appendChild(li);
    }
    panel.appendChild(list);
    box.appendChild(panel);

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
