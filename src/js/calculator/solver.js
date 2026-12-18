/* ==========================================================================
   附魔计算器 · 求解桥接层（界面 ↔ src/js/solver/）
   --------------------------------------------------------------------------
   界面只负责收集参数；"怎么算"全部在 solver 里（那套逻辑有独立的验证脚本）。
   这里只做三件事：拼 cfg、把 opts 传对、把进度/取消接出去。
   ========================================================================== */
import GameDefaults from '../modules/GameDefaults.js';
import { makeConfig, WEAPON, ARMOR } from '../solver/enchantModel.js';
import { chooseNegativesAsync, clearSolveCache } from '../solver/negStrategy.js';
import { minInitialPotentialAsync } from '../solver/scene2.js';

/**
 * 场景2 初始潜力搜索上限的**默认值**（用户 2026-12-16 定 200；2026-12-18 起可在界面上改）
 */
export const P0_MAX = 200;
/**
 * 上限输入框允许的最大值：用户 2026-12-18 定为 **65535**（导出码版本 B 起装备潜力占 2 字节，上限 65535）。
 * 它只是"搜索到多大"的边界（不进导出码），二分探针数只按 log₂ 长，调大几乎不增加耗时。
 */
export const P0_MAX_LIMIT = 65535;

/** 让出主线程（一次 solve 约 0.6~1.4 s，所以界面最长卡这么久） */
export const yieldToBrowser = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * 拼基础配置
 * @param {Object} p
 * @param {string} p.equipmentType 'weapon' | 'armor'
 * @param {number} p.playerLevel
 * @param {number} p.basePotential 基础装备潜力
 * @param {number} p.P0            装备初始潜力（场景2 自己会覆盖它）
 * @param {Object} [p.material]    素材条件 { anvilLevel, smithingLevel, understandingSkills,
 *                                 masterEnhancement2Level, materialOn }
 *                                 —— `materialOn` = 优化策略选了「素材优先」，
 *                                 求解器看到它就会把「−总素材消耗」放进目标函数的第二档
 */
export function buildBaseConfig({ equipmentType, playerLevel, basePotential, P0, material }) {
    const m = material || {};
    return makeConfig({
        equipmentType: equipmentType === 'armor' ? ARMOR : WEAPON,
        playerLevel,
        equipmentPotential: P0,
        baseEquipmentPotential: basePotential,
        // 大师级强化技术2：只影响 expected（期望成功率）的显示，不影响潜力/成功率
        masterEnhancement2Level: m.masterEnhancement2Level ?? GameDefaults.MASTER_ENHANCEMENT_2_LEVEL,
        anvilLevel: m.anvilLevel ?? GameDefaults.ANVIL_LEVEL,
        smithingLevel: m.smithingLevel ?? GameDefaults.SMITHING_LEVEL,
        understandingSkills: m.understandingSkills || null,
        materialOn: m.materialOn === true,
    });
}

/** 场景1 给多少套候选方案挑（用户 2026-12-16：要多给几套） */
export const SCENE1_TOP_N = 10;
/** 为了凑出 topN 套候选，实际精算多少个（必须 ≥ SCENE1_TOP_N） */
export const SCENE1_TOP_K = 12;

/**
 * 场景1：计算最优解（原「自动选负属性」/「自动计算最优解」）
 * @param {Object} p
 * @param {Object} p.target      已给定的属性（正属性 + 用户手动指定的负属性），内部值
 * @param {Object} p.cfg         buildBaseConfig(...) 的结果
 * @param {string[]} p.strategies 勾选的退潜策略
 * @param {number} p.maxAttrs    词条上限
 * @param {boolean} p.materialFirst true = 「素材优先」线：`requireR=100` + `cfg.matOn`
 *                                 （到 100% 之后先省素材、再省步数）
 * @param {Function} p.yieldFn
 * @param {Function} p.onProgress
 */
export function runScene1({ target, cfg, strategies, maxAttrs, materialFirst, yieldFn, onProgress, topN }) {
    clearSolveCache();
    const needR = materialFirst ? 100 : Infinity;   // 素材优先线（封顶 100 + 素材）/ 仍优化成功率线
    // ⚠ 这里**不再**补「另一条线」的方案（用户 2026-12-16：多一次 solve 太费，回到原来的行为）：
    //   候选就是「不同负属性（退潜）组合」各解一次；词条全填满时组合只有一种 → 只给 1 个候选。
    return chooseNegativesAsync(target, cfg, {
        strategies,
        maxAttrs,
        maxPerGroup: 4,
        requireR: needR,
        topN: topN ?? SCENE1_TOP_N,
        // ⚠ topK = 真正精算的候选数。只把它调大才会真的多出方案；
        //   两者都调大 = 候选更多，代价是每个候选一次 solve（约 0.1~1.4 s）
        topK: Math.max(SCENE1_TOP_K, topN ?? SCENE1_TOP_N),
        yieldFn,
        onProgress,
    });
}

/**
 * 场景2：求「能做到 100% 稳附」的最小初始潜力
 * （口径固定：requireR = 100）
 * ⚠ 返回的方案按场景① 的「优化策略」挑（`materialFirst` ⇒ `requireR=100 + cfg.matOn`，
 *   否则 `requireR=Infinity`）—— 否则同一道题在场景② 贴 2 步 / R=149%、
 *   在场景①（仍优化成功率）却是 21 步 / R=153%，看起来像"两边答案不一样"（用户 2026-12-18）
 */
export function runScene2({ target, cfgBase, strategies, maxAttrs, yieldFn, onProgress, onLog, p0Max, materialFirst }) {
    clearSolveCache();
    return minInitialPotentialAsync(target, cfgBase, {
        strategies,
        maxAttrs,
        maxPerGroup: 4,
        p0Max: p0Max ?? P0_MAX,
        planRequireR: materialFirst ? 100 : Infinity,   // 与「优化策略」单选一致
        planMatOn: materialFirst === true,
        topK: SCENE1_TOP_K,     // 精算候选数与场景1 一致 ⇒ 两边挑出来的是同一套方案
        yieldFn,
        onProgress,
        onLog,                  // 计算过程的事件（界面「计算过程」日志）
    });
}
