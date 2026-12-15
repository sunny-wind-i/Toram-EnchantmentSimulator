/* ==========================================================================
   全局可变状态
   --------------------------------------------------------------------------
   这些值原本是 EnchantmentSimulator.js 里的顶层 let，被多个 UI 模块读写。
   ES Module 的导出绑定只能读不能写，所以集中成一个 state 对象，谁要用就 state.xxx。

   注意：不要在这里放"某个模块内部的临时变量"（比如某个弹窗自己的中间态）；
   这里只放**跨模块共享**、会随用户操作变化的状态。
   ========================================================================== */

export const state = {
    // ── 核心数据 ──
    enchantRecord: null,
    propertyManager: null,
    selectedProperties: [],
    currentViewMode: 'value',
    selectedCell: null,
    currentQuantity: 1,
    copiedStepData: null,
    enchantmentList: [],
    currentEnchantmentIndex: 0,
    // ── 导入导出的临时状态 ──
    _cyteriaExportElementBase: 'element_fire',
    // ── 初始化与事件绑定 ──
    eventsBound: false,
    // ── 属性选择弹窗 ──
    propertyAliasMap: {},
    appliedPropertyOrder: '',
    // ── 属性标签拖拽排序（桌面端） ──
    dragSourcePropertyId: null,
    dragSourceElement: null,
    dragOverTarget: null,
    isDragging: false,
    // ── 属性标签拖拽排序（触摸端） ──
    touchDragStartY: 0,
    touchDragStartX: 0,
    touchDragSourceId: null,
    touchDragClone: null,
    touchDragInitialIndex: -1,
    isTouchDragging: false,
    // ── 重复步骤展开状态 ──
    expandedGroups: {},
    // ── 表格点击 / 长按检测 ──
    lastTap: 0,
    lastTapCell: null,
    longPressTimer: null,
    touchStartX: 0,
    touchStartY: 0,
    // ── 「编辑重复步骤」弹窗当前编辑的组 ──
    currentEditingGroup: null,
};
