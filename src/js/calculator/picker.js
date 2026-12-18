/* ==========================================================================
   附魔计算器 · 属性选择面板
   --------------------------------------------------------------------------
   参照模拟器那个「选择附魔属性」弹窗的做法（ui/propertySelection.js）：
     · 搜索框（全名 / 简称 / 英文名 / 常用别名，支持带 % 输入）
     · 按类别分组（类别顺序与模拟器一致），类别头吸顶、带条数
     · **正属性面板最上面多一段「常用」**（暴击率打头，顺序见 `POS_COMMON` 的说明）：玩家最常当目标的那几条，
       不用翻到第 8 个类别里去找；它只是同一批属性的置顶副本，下面各分类里照样有，选中状态两处同步
     · 每个属性一项：全名 + 简称 + % + 该等级能填到的上限/下限
     · **推荐退潜**（只有负属性面板有）：能退潜的那批里，程序自动挑负属性时真正会选的那些。
       直接用求解器自己的候选池 `negativePool` 算（＝当前勾的退潜策略 + 该装备类型 + 该等级下
       「能双倍退潜、且没被策略禁掉」的属性）⇒ 和策略勾选永远一致，不用另抄一份名单。
       面板里给它们挂「推荐 退潜+N」的标（N = -phi(id, 下限, 装备类型)，也就是退满能拿到的潜力），
       还能一键「只看推荐退潜」。
     · 点一下就生效（同 KI-031 的「即时生效」）：再点一次就取消
   区别：这里是**内嵌面板**（不是弹窗）—— 计算器要一边看列表一边改数值，
   而且 wiki 上有 Bootstrap 的 .modal 规则，内嵌省掉一整类麻烦。
   ========================================================================== */
import {
    PM, attrNumToActualNum, calAttrMinLimit, calAttrMaxLimit, makeConfig, WEAPON, ARMOR,
} from '../solver/enchantModel.js';
import { negativePool, DEFAULT_STRATEGIES } from '../solver/negStrategy.js';
import { make, clear } from './dom.js';
import { searchProperties } from './search.js';   // 中文名/简称/英文名/别名/**拼音** 都在这边

const ELEMENT_ADDITION = 'ENCHANT_TYPE_10';
const CATEGORY_ORDER = ['能力数值', '体力值·魔法值', '攻击力', '防御力', '命中', '回避',
    '速度', '暴击', '属性', '特殊强化', '属性觉醒'];

/**
 * 正属性面板顶部那段「常用」——**只影响排版顺序**（不动求解器、不动搜索排序、不动负属性面板）。
 * 这 8 条与顺序是用户 2026-12-17 指定的：
 *   原属性 · 非原属性 · 对火属性伤害% · 暴击伤害% · 暴击伤害 · 暴击率 · 物理攻击% · 魔法攻击%
 * （命名对照：原属性 = `OriginalElement`、非原属性 = `OtherElement`、对火属性伤害% = `FireKiller`、
 *   暴击伤害% = `CriticalDmgRate`、暴击伤害 = `CriticalDmg`、暴击率 = `Critical`、
 *   物理攻击% = `AtkRate`、魔法攻击% = `MatkRate`（带 % 的是 `*Rate` 那一版，不带的是 `Atk` / `Matk`）。
 *   语料参考（44 条真实玩家目标，见 `deepseek-workspace/notes/taptap-formula-collection.md`）：
 *   暴击伤害 43 · 暴击率 39 · 物攻% 30 · 暴伤% 29 · 对属伤害 14 · 力量% 13 · 敏捷% 8 · 属性觉醒 7 · 攻速% 2）
 */
const POS_COMMON = ['OriginalElement', 'OtherElement', 'FireKiller', 'CriticalDmgRate', 'CriticalDmg', 'Critical',
    'AtkRate', 'MatkRate'];

export function createPicker({
    panel, kind, getLevel, getEquipmentType, getStrategies, isPicked, isBlocked, onToggle,
    extraTop, title, onDone, onCancel,
}) {
    if (!panel) return null;

    let opened = false;
    let onlyRecommended = false;            // 负属性面板：「只看推荐退潜」（默认关，但推荐标一直挂着）
    let reco = new Map();                   // id → { id, mn, gain, ... }（当前策略下的推荐退潜集合）

    /* ---------- 骨架：弹窗（遮罩 + 对话框 = 头部 / 搜索 / 列表 / 底栏） ---------- */
    const backdrop = make('div', 'calc-modal-backdrop');
    const dialog = make('div', 'calc-modal-dialog');

    const head = make('div', 'calc-picker-head');
    head.appendChild(make('h3', 'calc-picker-title',
        title || (kind === 'neg' ? '选择负属性（退潜）' : '选择正属性')));
    const closeBtn = make('button', 'calc-picker-close', '×');
    closeBtn.type = 'button';
    closeBtn.title = '关闭';
    closeBtn.setAttribute('aria-label', '关闭');
    head.appendChild(closeBtn);

    const toolbar = make('div', 'calc-picker-toolbar');

    const searchWrap = make('div', 'calc-picker-search');
    const searchInput = make('input', 'calc-input calc-picker-search-input');
    searchInput.type = 'search';
    searchInput.placeholder = kind === 'neg' ? '搜索负属性（名称 / 简称 / 别名 / 拼音）' : '搜索属性（名称 / 简称 / 别名 / 拼音）';
    searchInput.setAttribute('aria-label', '搜索属性');
    const searchClear = make('button', 'calc-picker-clear', '×');
    searchClear.type = 'button';
    searchClear.title = '清空搜索';
    searchWrap.appendChild(searchInput);
    searchWrap.appendChild(searchClear);
    toolbar.appendChild(searchWrap);

    let recoBox = null;
    if (kind === 'neg') {
        // ⚠ 负属性面板**不放「只看能退潜的属性」开关**（用户 2026-12-16：选了也没用）：
        //   退潜面板里本来就只该出现退得动的属性，直接**永远过滤**，开关去掉。
        const label2 = make('label', 'calc-picker-filter');
        recoBox = document.createElement('input');
        recoBox.type = 'checkbox';
        recoBox.checked = onlyRecommended;
        label2.appendChild(recoBox);
        label2.appendChild(make('span', null, '只看推荐退潜'));
        toolbar.appendChild(label2);
    }

    const countLine = make('p', 'calc-picker-count');
    const recoHint = make('p', 'calc-picker-hint is-hidden');
    const listBox = make('div', 'calc-picker-list');

    const foot = make('div', 'calc-picker-foot');
    const pickedCount = make('span', 'calc-picker-picked', '已选 0 条');
    const doneBtn = make('button', 'calc-picker-done', '完成');
    doneBtn.type = 'button';
    foot.appendChild(pickedCount);
    foot.appendChild(doneBtn);

    dialog.appendChild(head);
    if (extraTop) dialog.appendChild(extraTop);
    dialog.appendChild(toolbar);
    dialog.appendChild(countLine);
    if (kind === 'neg') dialog.appendChild(recoHint);
    dialog.appendChild(listBox);
    dialog.appendChild(foot);

    clear(panel);
    panel.classList.add('calc-modal');
    panel.appendChild(backdrop);
    panel.appendChild(dialog);

    /* ---------- 渲染 ---------- */
    function usable(id) {
        if (kind !== 'neg') return true;
        const p = PM[id];
        if (!p) return false;
        if (p.isNegativePossible === false) return false;
        if (p.enchantType.toString() === ELEMENT_ADDITION) return false;
        return calAttrMinLimit(p, getLevel()) < 0;      // 该等级下限得是负数才退得动
    }

    /**
     * 「推荐退潜」= 求解器负属性候选池里**能双倍退潜**的那些
     * （＝能退潜 + 该装备类型的双倍退潜 + 没被当前勾的策略禁掉）。
     * 直接用求解器的 `negativePool` 算，所以和上面勾的策略永远一致，不用另抄一份名单；
     * 再按双倍退潜过滤，是为了「通用策略没勾」时不会变成"几乎全是推荐"。
     * ⚠ `maxPerGroup: 99`：候选池默认每组只留 4 条是省算力，展示要全。
     * ⚠ 2026-12-18：「尽量不使用备用属性」那套设定已取消（MP自回% 现在跟其它属性平等，
     *   要排除它由用户自己勾「不退魔法自然回复%」策略）。
     */
    function computeRecommended(level) {
        if (kind !== 'neg') return new Map();
        try {
            const eq = (getEquipmentType ? getEquipmentType() : 'weapon') === 'armor' ? ARMOR : WEAPON;
            const cfg = makeConfig({
                equipmentType: eq, playerLevel: level,
                equipmentPotential: 100, baseEquipmentPotential: 1,
            });
            const strategies = getStrategies ? getStrategies() : DEFAULT_STRATEGIES;
            const { pool } = negativePool({}, cfg, {
                strategies, maxAttrs: 8, maxPerGroup: 99,
            });
            const eqId = eq.id;
            const isDouble = (p) => (eqId === WEAPON.id ? p.isWeaponDoublePotential : p.isArmorDoublePotential);
            return new Map(pool.filter(x => isDouble(PM[x.id])).map(x => [x.id, x]));
        } catch (e) {
            console.warn('[附魔计算器] 算推荐退潜失败', e);
            return new Map();
        }
    }

    /**
     * 渲染列表
     * @param {boolean} [keepScroll] true = 保住当前滚动位置（勾选/取消勾选这类刷新用）；
     *        false = 回到顶部（换了搜索词/筛选项时应该从头看）。
     *        ⚠ 每次都是 `clear + 重建`，不清 scrollTop 的话列表会自己跳回最上面（用户 2026-12-16 反馈）。
     */
    function render(keepScroll = false) {
        const level = getLevel();
        const scrollTop = listBox.scrollTop;
        reco = computeRecommended(level);
        let ids = searchProperties(searchInput.value);
        // 负属性面板**永远**只列退得动的属性（`usable` 已经把「不能退」和「属性觉醒」排掉了）
        if (kind === 'neg') ids = ids.filter(usable);
        if (onlyRecommended) ids = ids.filter(id => reco.has(id));

        clear(listBox);
        // 底栏的「已选 N 条」跟着当前已选数量走
        pickedCount.textContent = `已选 ${Object.keys(PM).filter(id => isPicked(id)).length} 条`;
        const searching = !!searchInput.value.trim();
        countLine.textContent = searching
            ? `匹配到 ${ids.length} 条`
            : onlyRecommended
                ? `推荐退潜 ${ids.length} 条`
                : `共 ${ids.length} 条`;

        if (kind === 'neg' && recoHint) {
            recoHint.classList.toggle('is-hidden', !onlyRecommended);
            recoHint.textContent = onlyRecommended
                ? '推荐退潜：可退潜、该装备可双倍退潜、且未被所选策略排除的属性。'
                : '';
        }

        if (!ids.length) {
            listBox.appendChild(make('p', 'calc-picker-empty', '没有匹配的属性，请调整关键词。'));
            listBox.scrollTop = 0;
            return;
        }

        // 按类别分组（顺序同模拟器）
        const groups = new Map();
        for (const id of ids) {
            const p = PM[id];
            const cat = p.enchantType.nameChsFull || '其他';
            if (!groups.has(cat)) groups.set(cat, []);
            groups.get(cat).push(id);
        }
        const cats = [...groups.keys()].sort((a, b) => {
            const ia = CATEGORY_ORDER.indexOf(a), ib = CATEGORY_ORDER.indexOf(b);
            return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
        });

        /** 一个类别（类别头 + 格子）：`list` 的顺序原样保留，调用方决定要不要排序 */
        const section = (name, list) => {
            const box = make('section', 'calc-picker-cat');
            const header = make('header', 'calc-picker-cat-header');
            header.appendChild(make('span', 'calc-picker-cat-name', name));
            header.appendChild(make('span', 'calc-picker-cat-count', list.length));
            box.appendChild(header);

            const items = make('div', 'calc-picker-items');
            for (const id of list) items.appendChild(renderItem(id, level));
            box.appendChild(items);
            listBox.appendChild(box);
        };

        // 正属性面板：**先铺一段「常用」**（暴击率 / 暴击伤害 / …，用户 2026-12-17 要求常用属性排最前面）。
        // 搜索时不铺：那会儿列什么由搜索词决定，再顶一段「常用」只会让命中项重复出现。
        if (kind === 'pos' && !searching) {
            const common = POS_COMMON.filter(id => ids.indexOf(id) >= 0);
            if (common.length) section('常用', common);
        }

        for (const cat of cats) {
            section(cat, groups.get(cat).sort((a, b) => PM[a].idx - PM[b].idx));
        }

        // 重建完把滚动位置放回去（勾选/取消勾选不该让人从头翻）
        listBox.scrollTop = keepScroll ? scrollTop : 0;
    }

    function renderItem(id, level) {
        const p = PM[id];
        const picked = isPicked(id);
        const blocked = picked ? null : isBlocked(id);

        const item = make('button', 'calc-picker-item');
        item.type = 'button';
        item.dataset.prop = id;
        if (picked) item.classList.add('is-picked');
        if (blocked) {
            item.classList.add('is-blocked');
            item.disabled = true;
            item.title = blocked;
        }

        const mark = make('span', 'calc-picker-mark', picked ? '✓' : '');
        item.appendChild(mark);
        item.appendChild(make('span', 'calc-picker-name', p.nameChsFull || id));

        // ⚠ 两个面板都不写简称（用户 2026-12-16：负属性写得太臃肿；为简洁正属性也不用写）。
        //   正属性格子 = 全名 + % + 该等级上限；负属性格子 = 全名 + % + 推荐标（下限加进来后行里还会写）。
        if (kind === 'pos') {
            if (p.isPercentage) item.appendChild(make('span', 'calc-picker-pct', '%'));
            const mxA = attrNumToActualNum(p, calAttrMaxLimit(p, level));
            const suffix = p.isPercentage ? '%' : '';
            item.appendChild(make('span', 'calc-picker-bound', `最高 ${mxA > 0 ? '+' : ''}${mxA}${suffix}`));
        } else {
            if (p.isPercentage) item.appendChild(make('span', 'calc-picker-pct', '%'));
            // 推荐退潜标：退满能拿到的潜力 = -phi(id, 下限, 装备类型)
            const r = reco.get(id);
            if (r) item.appendChild(make('span', 'calc-picker-reco', `推荐 退潜+${r.gain}`));
        }

        if (blocked) item.appendChild(make('span', 'calc-picker-blocked', blocked));

        item.addEventListener('click', () => onToggle(id));
        return item;
    }

    /* ---------- 事件 ---------- */
    // ⚠ 不能直接把 render 当监听器（会把 Event 当 keepScroll 传进去）→ 包一层，换词回到顶部
    searchInput.addEventListener('input', () => render());
    searchClear.addEventListener('click', () => {
        searchInput.value = '';
        searchInput.focus();
        render();
    });
    if (recoBox) {
        recoBox.addEventListener('change', () => {
            onlyRecommended = recoBox.checked;
            render();
        });
    }
    const cancel = () => { close(); if (onCancel) onCancel(); };
    closeBtn.addEventListener('click', cancel);
    doneBtn.addEventListener('click', () => { close(); if (onDone) onDone(); });
    // 点遮罩 / 按 Esc 也能关（弹窗的常规操作）
    backdrop.addEventListener('click', cancel);
    document.addEventListener('keydown', (e) => {
        if (opened && e.key === 'Escape') { e.stopPropagation(); cancel(); }
    });

    /** 开的时候锁住页面滚动，关的时候恢复原样（别把 body 的 overflow 写死） */
    let prevBodyOverflow = null;
    function lockScroll() {
        if (prevBodyOverflow !== null) return;
        prevBodyOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
    }
    function unlockScroll() {
        if (prevBodyOverflow === null) return;
        document.body.style.overflow = prevBodyOverflow;
        prevBodyOverflow = null;
    }

    function open() {
        if (opened) return;
        opened = true;
        panel.classList.remove('is-hidden');
        lockScroll();
        render();
        // 打开就把光标放进搜索框（弹窗里直接打字最快）；⚠ 触屏不抢焦点，
        // 否则键盘立刻弹出来把列表盖掉一半，只想翻着点的人会很难受。
        const finePointer = typeof window !== 'undefined' && window.matchMedia
            && window.matchMedia('(pointer: fine)').matches;
        if (finePointer) {
            setTimeout(() => { try { searchInput.focus(); } catch (e) { /* 忽略 */ } }, 0);
        }
    }
    function close() {
        if (!opened) return;
        opened = false;
        panel.classList.add('is-hidden');
        unlockScroll();
    }

    render();
    panel.classList.add('is-hidden');

    return {
        get isOpen() { return opened; },
        open,
        close,
        toggle() { opened ? close() : open(); },
        refresh() { if (opened) render(true); },   // 勾选状态变了 → 保住滚动位置
    };
}

