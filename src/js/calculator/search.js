/* ==========================================================================
   附魔计算器 · 属性搜索（中文名 / 简称 / 英文名 / 别名 / **拼音**）
   --------------------------------------------------------------------------
   从 picker.js 抽出来（2026-12-16：加了拼音搜索，逻辑变长了）。
   命中方式与排序（越靠前越像"用户想要的"）：
     0 名字（全名/简称/英文名）**完全等于** query
     1 名字**以** query 开头
     2 名字**包含** query
     3 常用**别名**命中（「暴伤」→ 暴击伤害 / 暴击伤害%）
     4 拼音：全拼或首字母**以** query 开头（liliang / ll）
     5 拼音：全拼或首字母**包含** query（liang、wlgj 里的 lgj）
     6 拼音：query 是**首字母**的子序列（间断；如 lgj 匹配 wlgj）
     7 拼音：query 是**全拼**的子序列（间断；如 lil 匹配 liliang）
   ⚠ 拼音只在 query 是纯英文字母时才评估（中文串没必要走这条路）；
     带 % 的输入（`力量%`）会先去掉 % 再搜，和原来一致。
   ========================================================================== */
import { PM } from '../solver/enchantModel.js';
import { toPinyin, altPinyins } from './pinyin.js';

/** 常用别名（与 ui/propertySelection.js 的 extraAliases 同源；这里只收常用的那些） */
const ALIASES = {
    str: ['Str', 'StrRate'], int: ['Int', 'IntRate'], vit: ['Vit', 'VitRate'],
    agi: ['Agi', 'AgiRate'], dex: ['Dex', 'DexRate'],
    hp: ['MaxHp', 'MaxHpRate', 'HpRecovery', 'HpRecoveryRate'],
    mp: ['MaxMp', 'MpRecovery', 'MpRecoveryRate'],
    'hp回复': ['HpRecovery', 'HpRecoveryRate'], 'hp自回': ['HpRecovery', 'HpRecoveryRate'],
    'mp回复': ['MpRecovery', 'MpRecoveryRate'], 'mp自回': ['MpRecovery', 'MpRecoveryRate'],
    '体力回复': ['HpRecovery', 'HpRecoveryRate'], '体力自回': ['HpRecovery', 'HpRecoveryRate'],
    '魔法回复': ['MpRecovery', 'MpRecoveryRate'], '魔法自回': ['MpRecovery', 'MpRecoveryRate'],
    '物攻': ['Atk', 'AtkRate'], atk: ['Atk', 'AtkRate'],
    '魔攻': ['Matk', 'MatkRate'], matk: ['Matk', 'MatkRate'],
    '物防': ['Def', 'DefRate'], def: ['Def', 'DefRate'],
    '魔防': ['Mdef', 'MdefRate'], '法防': ['Mdef', 'MdefRate'], mdef: ['Mdef', 'MdefRate'],
    '物贯': 'DefBreaker', '魔贯': 'MdefBreaker', '物抗': 'PowerResist', '魔抗': 'MagicResist', '法抗': 'MagicResist',
    '攻速': ['Aspd', 'AspdRate'], aspd: ['Aspd', 'AspdRate'],
    '唱速': ['Cspd', 'CspdRate'], '咏速': ['Cspd', 'CspdRate'], cspd: ['Cspd', 'CspdRate'],
    '暴击': ['Critical', 'CriticalRate'], '爆击': ['Critical', 'CriticalRate'], critical: ['Critical', 'CriticalRate'],
    '暴伤': ['CriticalDmg', 'CriticalDmgRate'], '爆伤': ['CriticalDmg', 'CriticalDmgRate'], cd: ['CriticalDmg', 'CriticalDmgRate'],
    hit: ['Hit', 'HitRate'], flee: ['Flee', 'FleeRate'],
    '稳定': 'Sta', stability: 'Sta',
    '对火': 'FireKiller', '对地': 'EarthKiller', '对风': 'WindKiller',
    '对水': 'WaterKiller', '对光': 'LightKiller', '对暗': 'DarkKiller',
    '抗火': 'FireShield', '抗地': 'EarthShield', '抗风': 'WindShield',
    '抗水': 'WaterShield', '抗光': 'LightShield', '抗暗': 'DarkShield',
    '异抗': 'AntiVirus', '仇恨': 'Hate', aggro: 'Hate',
    '格挡': 'GardPower', '阻挡': 'GardPower', '格挡回复': 'Guard', '闪躲回复': 'Avoid',
    '原属性': 'OriginalElement', '非原属性': 'OtherElement',
};

/** 是不是「子序列」（字符按顺序出现，可以不连续）—— 对应"间断拼音" */
function isSubsequence(q, s) {
    let i = 0;
    for (let k = 0; k < s.length && i < q.length; k++) {
        if (s[k] === q[i]) i++;
    }
    return i === q.length;
}

/** 每个属性预先算好：小写名字串 + 拼音（全拼 / 首字母 / 多音字备选） */
const INDEX = (() => {
    const map = new Map();
    for (const [id, p] of Object.entries(PM)) {
        const names = [p.nameChsFull, p.nameChsAbbr, p.nameEnFull, p.nameEnAbbr, p.description]
            .filter(Boolean)
            .map(s => String(s).toLowerCase());
        const pySources = [p.nameChsFull, p.nameChsAbbr].filter(Boolean);
        const fulls = [];
        const initials = [];
        for (const src of pySources) {
            const { full, initials: ini } = toPinyin(src);
            fulls.push(full);
            initials.push(ini);
            for (const alt of altPinyins(src)) fulls.push(alt);
        }
        map.set(id, { names, fulls, initials });
    }
    return map;
})();

/**
 * 搜索属性
 * @param {string} query
 * @returns {string[]} 属性 id（按匹配质量排，同分保持属性原顺序）
 */
export function searchProperties(query) {
    const allIds = Object.keys(PM);
    const lower = (query || '').toLowerCase().trim();
    if (!lower) return allIds;

    const noPct = lower.replace(/%\s*|\s*%/g, '').trim();
    const queries = noPct && noPct !== lower ? [noPct, lower] : [lower];
    const latinQueries = queries.filter(q => /^[a-z]+$/.test(q));

    const rank = new Map();
    const hit = (id, r) => {
        const cur = rank.get(id);
        if (cur === undefined || r < cur) rank.set(id, r);
    };

    for (const id of allIds) {
        const info = INDEX.get(id);

        // ① 名字（全名 / 简称 / 英文名）
        for (const q of queries) {
            for (const n of info.names) {
                if (n === q) hit(id, 0);
                else if (n.startsWith(q)) hit(id, 1);
                else if (n.includes(q)) hit(id, 2);
            }
        }

        // ② 拼音（只在输入是纯英文时才看）
        for (const q of latinQueries) {
            for (let k = 0; k < info.fulls.length; k++) {
                const full = info.fulls[k];
                const ini = info.initials[Math.min(k, info.initials.length - 1)] || '';
                if (full.startsWith(q) || ini.startsWith(q)) hit(id, 4);
                else if (full.includes(q) || ini.includes(q)) hit(id, 5);
                else if (q.length >= 2 && isSubsequence(q, ini)) hit(id, 6);
                else if (q.length >= 3 && isSubsequence(q, full)) hit(id, 7);
            }
        }
    }

    // ③ 别名（中文/英文都行；原来的逻辑）
    for (const [alias, target] of Object.entries(ALIASES)) {
        for (const q of queries) {
            // 两个方向都试：查询是别名的子串（"cd" 命中别名 "cd"），或查询里含完整别名（"暴击伤害" 命中 "暴击"）
            if (alias.includes(q) || (alias.length >= 2 && q.includes(alias))) {
                for (const id of (Array.isArray(target) ? target : [target])) {
                    if (PM[id]) hit(id, 3);
                }
            }
        }
    }

    if (!rank.size) return [];
    return allIds
        .filter(id => rank.has(id))
        .sort((a, b) => (rank.get(a) - rank.get(b)) || (allIds.indexOf(a) - allIds.indexOf(b)));
}
