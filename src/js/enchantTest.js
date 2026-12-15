import EnchantRecord from "./modules/EnchantRecord.js";
import PropertyManager from "./modules/PropertyManager.js";
import EquipmentType from "./modules/EquipmentType.js";
import { attrNumToActualNum } from "./modules/PotentialCalculator.js";

const PM = new PropertyManager();
const PMProperties = PM.properties;

const record = new EnchantRecord({
    equipmentType: EquipmentType.EQUIPMENT_TYPE_WEAPON,
    playerLevel: 290,
    equipmentPotential: 114,
    baseEquipmentPotential: 1,
    smithingLevel: 0,
    understandingSkills: {
        metal: 7,
        cloth: 7,
        beast: 7,
        wood: 7,
        medicine: 7,
        mana: 7
    }
});

// 参考公式：https://www.taptap.cn/moment/641960089816665718
// 暴击伤害+1% 力量+10% 暴击伤害+22 暴击率+28 ATK+14% MP自然回复-14 HP自然回复-28 回避-20
const steps = [
    // 步骤1: 附暴击伤害+1% 力量+9% =14
    {
        enchantments: [
            { property: PMProperties.CriticalDmgRate, value: 1 },
            { property: PMProperties.StrRate, value: 9 }
        ]
    },
    // 步骤2: 分次附、每次附暴击伤害+1、直到暴击伤害+4 =2
    {
        enchantments: [
            { property: PMProperties.CriticalDmg, value: 1 }
        ]
    },
    {
        enchantments: [
            { property: PMProperties.CriticalDmg, value: 1 }
        ]
    },
    {
        enchantments: [
            { property: PMProperties.CriticalDmg, value: 1 }
        ]
    },
    {
        enchantments: [
            { property: PMProperties.CriticalDmg, value: 1 }
        ]
    },
    // 步骤3: 附暴击率+1 =1
    {
        enchantments: [
            { property: PMProperties.Critical, value: 1 }
        ]
    },
    // 步骤4: 附MP自然回复-14 HP自然回复-28 回避-20 =367
    {
        enchantments: [
            { property: PMProperties.MpRecovery, value: -14 },
            { property: PMProperties.HpRecovery, value: -28 },
            { property: PMProperties.Flee, value: -15 }
        ]
    },
    // 步骤5: 每次附暴击率+1、直到暴击率+20 =348
    ...Array(19).fill().map(() => ({
        enchantments: [
            { property: PMProperties.Critical, value: 1 }
        ]
    })),
    // 步骤6: 附物理攻击+14% 力量+1% 暴击率+28 暴击伤害+22 =-90
    {
        enchantments: [
            { property: PMProperties.AtkRate, value: 14 },
            { property: PMProperties.StrRate, value: 1 },
            { property: PMProperties.Critical, value: 8 },
            { property: PMProperties.CriticalDmg, value: 18 }
        ]
    }
];


steps.forEach((step) => {
    record.addEnchantmentStep(step);
});


// ==================== 自动校验 ====================
// 用法：node src/js/enchantTest.js
// 全部符合期望时打印 ✅ 并以退出码 0 结束；有不符合时打印 ❌ 并以退出码 1 结束
// 期望值来自上方各步骤注释里已经核对过的结果（注释里的 "=14" 等 = 该块最后一步结束后的剩余潜力）

// 各步骤块最后一步（下标从 0 开始）的剩余潜力期望值
const expectedPostPotential = {
    0: 14,   // 步骤1：暴击伤害+1% 力量+9%
    4: 2,    // 步骤2：暴击伤害+1 ×4（第 2~5 步）
    5: 1,    // 步骤3：暴击率+1
    6: 367,  // 步骤4：MP自然回复-14 HP自然回复-28 回避-20
    25: 348, // 步骤5：暴击率+1 ×19（第 8~26 步）
    26: -90, // 步骤6：物理攻击+14% 力量+1% 暴击率+28 暴击伤害+22
};

// 最终属性的显示值期望值（对应本文件开头的参考公式注释）
const expectedFinalActualValues = {
    CriticalDmgRate: 1,  // 暴击伤害+1%
    StrRate: 10,         // 力量+10%
    CriticalDmg: 22,     // 暴击伤害+22
    Critical: 28,        // 暴击率+28
    AtkRate: 14,         // ATK+14%
    MpRecovery: -14,     // MP自然回复-14
    HpRecovery: -28,     // HP自然回复-28
    Flee: -20,           // 回避-20
};

let failedCount = 0;

// 校验各块末的剩余潜力
for (const stepIndex in expectedPostPotential) {
    const expected = expectedPostPotential[stepIndex];
    const step = record.enchantmentSteps[stepIndex];
    const actual = step ? step.postEnchantmentPotential : undefined;
    if (actual !== expected) {
        failedCount++;
        console.error(`❌ 第 ${Number(stepIndex) + 1} 步剩余潜力：期望 ${expected}，实际 ${actual}`);
    }
}

// 校验最终属性（用显示值比较，与注释里的写法一致）
const finalProperties = record.getFinalProperties();
for (const propertyId in expectedFinalActualValues) {
    const expected = expectedFinalActualValues[propertyId];
    const property = PMProperties[propertyId];
    const actual = attrNumToActualNum(property, finalProperties[propertyId] ?? 0);
    if (actual !== expected) {
        failedCount++;
        console.error(`❌ 最终属性 ${property.nameChsFull}：期望 ${expected}，实际 ${actual}`);
    }
}

if (failedCount === 0) {
    console.log('✅ enchantTest 全部通过（6 个潜力点 + 8 个最终属性）');
} else {
    console.error(`❌ enchantTest 失败：共 ${failedCount} 项不符合期望`);
    // 失败时打印完整记录，方便排查
    console.log(record);
    // 在 Node 下用退出码表示失败（在浏览器里没有 process，跳过）
    if (typeof process !== 'undefined') {
        process.exit(1);
    }
}