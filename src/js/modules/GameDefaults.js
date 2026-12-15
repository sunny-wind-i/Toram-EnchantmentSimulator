/**
 * 游戏默认值配置
 * 
 * 集中管理所有游戏相关的默认值，方便版本更新时快速修改。
 * 所有模块应从此文件读取默认值，而非硬编码。
 */

const GameDefaults = {
    /** 玩家等级 */
    PLAYER_LEVEL: 310,

    /** 玩家等级下限（属性上下限的公式以 200 级为起点，低于它算出来会倒置；主界面与导入预览都按这个下限校验） */
    MIN_PLAYER_LEVEL: 200,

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
