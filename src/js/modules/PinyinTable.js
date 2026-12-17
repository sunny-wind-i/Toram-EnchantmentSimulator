/* ==========================================================================
   属性名用的拼音表（给「属性搜索」用：首字母 / 全拼 / 间断 都能搜）
   --------------------------------------------------------------------------
   ⚠ 不引第三方拼音库（项目红线：不新增依赖）—— 属性名里实际只用到 76 个汉字，
     这里直接把这 76 个字的拼音（**无声调**）写死。以后 EnchantProperties 新增属性时
     如果出现表里没有的字，`toPinyin` 会退化成「保留原字符」：
     中文全名/简称的搜索本来就走另一条路，不会因此失效，只是那个字的拼音搜不到。
   多音字只在读音影响搜索时给了备选：`率`（稳定率% = lǜ）→ lv / lu 两种写法都认。
   ⚠ 2026-12-17：从 `calculator/pinyin.js` 搬到这里（共享给两处）——
     附魔计算器的属性选择本来就能用拼音搜，**主模拟器的属性搜索也接上**（用户要求），
     所以这份表放进 `modules/`，两边都从这里 import；`calculator/pinyin.js` 保留成薄壳 re-export。
   ========================================================================== */

/** 汉字 → 拼音（无声调；一个键可以有多个候选读音，用空格分隔） */
const RAW = {
    力: 'li', 量: 'liang', 智: 'zhi', 耐: 'nai', 敏: 'min', 捷: 'jie', 灵: 'ling', 巧: 'qiao',
    体: 'ti', 自: 'zi', 然: 'ran', 回: 'hui', 复: 'fu', 魔: 'mo', 法: 'fa', 值: 'zhi',
    上: 'shang', 限: 'xian', 物: 'wu', 理: 'li', 攻: 'gong', 击: 'ji', 稳: 'wen', 定: 'ding',
    率: 'lv lu', 贯: 'guan', 穿: 'chuan', 防: 'fang', 御: 'yu', 抗: 'kang', 性: 'xing', 敌: 'di',
    方: 'fang', 周: 'zhou', 围: 'wei', 伤: 'shang', 害: 'hai', 减: 'jian', 轻: 'qing', 范: 'fan',
    直: 'zhi', 线: 'xian', 冲: 'chong', 撞: 'zhuang', 陨: 'yun', 石: 'shi', 地: 'di', 面: 'mian',
    子: 'zi', 弹: 'dan', 贴: 'tie', 命: 'ming', 中: 'zhong', 避: 'bi', 速: 'su', 度: 'du',
    咏: 'yong', 唱: 'chang', 暴: 'bao', 对: 'dui', 火: 'huo', 属: 'shu', 风: 'feng', 水: 'shui',
    光: 'guang', 暗: 'an', 异: 'yi', 常: 'chang', 格: 'ge', 挡: 'dang', 闪: 'shan', 躲: 'duo',
    仇: 'chou', 恨: 'hen', 原: 'yuan', 非: 'fei',
};

/** 汉字 → [拼音1, 拼音2…]（只有多音字会给多个） */
export const CHAR_PINYIN = {};
for (const [ch, py] of Object.entries(RAW)) CHAR_PINYIN[ch] = py.split(' ');

/**
 * 把字符串转成拼音
 * @param {string} text
 * @returns {{full:string, initials:string}} full = 连写全拼（liliang）；initials = 首字母（ll）
 *   表里没有的字按原字符保留（→ 那一位的拼音搜不到，但不会报错）
 */
export function toPinyin(text) {
    const s = String(text || '');
    let full = '';
    let initials = '';
    for (const ch of s) {
        const py = CHAR_PINYIN[ch];
        if (py) {
            full += py[0];
            initials += py[0][0];
        } else if (/[a-z0-9]/i.test(ch)) {
            // 英数字（如 "HP"「MP」）直接参与拼音串（HP自回 → hpzihui）
            const low = ch.toLowerCase();
            full += low;
            initials += low;
        } else {
            full += ch;
            initials += ch;
        }
    }
    return { full, initials };
}

/**
 * 多音字的「另一种写法」——只用来多给一点命中（比如 稳定率 用 lv 打，也接受 lu）
 * @param {string} text
 * @returns {string[]} 备选全拼（没有多音字就返回空数组）
 */
export function altPinyins(text) {
    const s = String(text || '');
    const spots = [];
    for (let i = 0; i < s.length; i++) {
        const py = CHAR_PINYIN[s[i]];
        if (py && py.length > 1) spots.push({ i, alts: py.slice(1) });
    }
    if (!spots.length) return [];
    const out = [];
    for (const { i, alts } of spots) {
        for (const alt of alts) {
            let rebuilt = '';
            for (let k = 0; k < s.length; k++) {
                if (k === i) { rebuilt += alt; continue; }
                const pyk = CHAR_PINYIN[s[k]];
                rebuilt += pyk ? pyk[0] : (/[a-z0-9]/i.test(s[k]) ? s[k].toLowerCase() : s[k]);
            }
            out.push(rebuilt);
        }
    }
    return out;
}

/** 一串文本的拼音信息：全拼（含多音字备选）+ 首字母 */
export function pinyinInfo(text) {
    const { full, initials } = toPinyin(text);
    return { fulls: [full, ...altPinyins(text)], initials };
}

/** 是不是「子序列」（字符按顺序出现，可以不连续）—— 对应"间断拼音"（lgj → wlgj） */
export function isSubsequence(q, s) {
    let i = 0;
    for (let k = 0; k < s.length && i < q.length; k++) {
        if (s[k] === q[i]) i++;
    }
    return i === q.length;
}
