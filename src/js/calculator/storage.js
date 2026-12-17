/* ==========================================================================
   附魔计算器 · 本地存储（把「初始条件」和自定义黑名单记下来，下次打开还是上次那套）
   --------------------------------------------------------------------------
   ⚠ 存的是**计算器的输入**（装备类型 / 等级 / 潜力 / 词条上限 / 优化策略（`preferMinSteps`）/ 退潜策略 /
     自定义黑名单 / 模式），不是正负属性列表 —— 属性是「这一题的目标」，换题就得改；
     条件才是每次都要重填一遍的东西。
   ⚠ localStorage 在隐私模式、存储写满时会抛异常 → 一律 try/catch，读不到就当没有，
     绝不让它把整页初始化搞挂。
   ========================================================================== */

/**
 * 键名：**动过结构就升版本号**（v2：黑名单从「一个数组」变成「数组的组」）
 * v1 的数据会在 loadSettings 里迁移（老的单份黑名单变成「黑名单 1」组），不让用户白填一遍
 */
export const STORAGE_KEY = 'toram_calc_settings_v2';
const LEGACY_KEYS = ['toram_calc_settings_v1'];

export function loadSettings() {
    try {
        const raw = window.localStorage.getItem(STORAGE_KEY)
            || LEGACY_KEYS.map(k => window.localStorage.getItem(k)).find(v => v);
        if (!raw) return null;
        const obj = JSON.parse(raw);
        if (!obj || typeof obj !== 'object') return null;
        // v1 → v2：老的 `blacklist: [id...]` 折成「黑名单 1」组
        if (!Array.isArray(obj.groups) && Array.isArray(obj.blacklist) && obj.blacklist.length) {
            obj.groups = [{ name: '黑名单 1', ids: obj.blacklist, enabled: true }];
        }
        return obj;
    } catch (e) {
        console.warn('[附魔计算器] 读取本地设置失败，按默认值处理', e);
        return null;
    }
}

/**
 * @param {Object} settings
 * @returns {boolean} 是否真的存下去了（写不进去时调用方可以提示，但目前静默即可）
 */
export function saveSettings(settings) {
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
        return true;
    } catch (e) {
        console.warn('[附魔计算器] 保存本地设置失败', e);
        return false;
    }
}
