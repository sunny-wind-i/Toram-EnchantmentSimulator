/**
 * 游戏默认值配置
 * 
 * 集中管理所有游戏相关的默认值，方便版本更新时快速修改。
 * 所有模块应从此文件读取默认值，而非硬编码。
 */

const GameDefaults = {
    /** 玩家等级（默认值 = 国服当前上限） */
    PLAYER_LEVEL: 310,

    /** 玩家等级下限（属性上下限的公式以 200 级为起点，低于它算出来会倒置；主界面与导入预览都按这个下限校验） */
    MIN_PLAYER_LEVEL: 200,

    /**
     * 玩家等级上限（用户 2026-12-18：把原来的 310 放开）
     * 为什么放开：国服现在是 310，国际服比国服高 20 级，还有未来版本 —— 玩家要用它做预测。
     * 属性上下限是**按等级公式外推**的（`calAttrMaxLimit/calAttrMinLimit` 里 floor((标准等级−200)/间隔)），
     * 超过 310 之后没有实测数据支撑（我们手上只有国服 310 的测试环境）⇒ 界面在 ≥ LEVEL_WARN_FROM 时给黄字警告。
     * ⚠ 别调到超过求解器素材前缀和的层数上限（`solver/enchantModel.js` 的 `MAT_MAX_LEVEL`：
     *   等级 L 时属性上下限绝对值约为 floor(L/10)，128 层 ⇒ 够用到 Lv1000 以上）
     */
    MAX_PLAYER_LEVEL: 500,

    /** 玩家等级从这一级起界面显示黄字警告（≥320 = 已超出我们核对过的范围：国服上限 310） */
    LEVEL_WARN_FROM: 320,

    /** 装备潜力值 */
    EQUIPMENT_POTENTIAL: 100,

    /** 装备基础潜力值 */
    BASE_EQUIPMENT_POTENTIAL: 1,

    /** 锻冶熟练度 */
    SMITHING_LEVEL: 0,

    /** 铁砧技能等级 */
    ANVIL_LEVEL: 40,

    /** 大师级强化技术2技能等级 */
    MASTER_ENHANCEMENT_2_LEVEL: 10,

    /** 理解技能默认等级（实际附魔计算用） */
    UNDERSTANDING_SKILL_LEVEL: 10,

    /** 公式导入预览中理解素材的默认等级（未解析到时使用，表示未点技能） */
    FORMULA_IMPORT_UNDERSTANDING_SKILL_LEVEL: 0,

    /** 附魔名称 */
    ENCHANTMENT_NAME: "自定义附魔1",
};

export default GameDefaults;
