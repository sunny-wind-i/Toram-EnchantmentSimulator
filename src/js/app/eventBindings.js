/* ==========================================================================
   实现说明：事件绑定总表：把页面上的控件接到各模块的处理函数上
   由 EnchantmentSimulator.js 按功能拆出来的模块（纯搬移，逻辑未改）。
   跨模块的可变状态统一放在 app/state.js 的 state 对象里。
   ========================================================================== */

import { state } from './state.js';
import { bindEvent, bindSelectorEvent, showMessage } from '../ui/dom.js';
import { closeMoreConfig, onEnchantmentNameChange, onEnchantmentSelectorChange, onEquipmentPotentialChange, onEquipmentTypeChange, onPlayerLevelChange, onSmithingLevelChange, saveConfig, showMoreConfig } from '../ui/basicInfo.js';
import { createNewEnchantment, deleteCurrentEnchantment } from '../ui/enchantmentList.js';
import { closeExportModal, closeImportModal, doExportCyteriaFormat, executeImport, exportCyteriaFormat, exportData, exportOriginalAndCopy, fillImportPreview, importData, setupImportUnderstandingQuickFill, tryParseImportText } from '../ui/importExport.js';
import { closePropertySelection, loadPropertyCompactList, restorePreviousSelections, showPropertySelection } from '../ui/propertySelection.js';
import { onTableClick, onTableContextMenu, onTableDblClick, onTableTouchEnd, onTableTouchMove, onTableTouchStart, switchViewMode } from '../ui/table.js';
import { addStepAbove, addStepBelow, clearCell, clearStepValues, closeAddStepOptions, closeClearOptions, closeOperationMenu, closePasteStepOptions, copyStep, deleteAllSteps, deleteEmptySteps, deleteStep, onAddStep, onSubtractStep, pasteStepAbove, pasteStepBelow, showAddStepOptions, showClearOptions, showOperationMenu, showPasteStepOptions, toggleIgnoreStep, undoStep } from '../ui/stepOperations.js';
import { closeEditPropertyModal, decreaseValue, deleteValue, increaseValue, onPropertyValueChanged, onPropertyValueInput, onPropertyValueSliderChange, setMaxValue, setMinValue, setupEditPropertyMenuEntry, showEditPropertyModal } from '../ui/editPropertyModal.js';
import { copyResult, updateResultDisplay } from '../ui/result.js';

// 绑定事件
export function bindEvents() {
    // 已完整绑定过就直接跳过：初始化中途失败会触发重试，
    // 没有这个判断的话每重试一次，所有按钮/输入框就多挂一份监听器
    if (state.eventsBound) {
        console.log('事件已绑定，跳过重复绑定');
        return;
    }

    // 基础信息事件 (桌面端)
    bindEvent('equipmentType', 'change', onEquipmentTypeChange);
    bindEvent('playerLevel', 'change', onPlayerLevelChange);
    bindEvent('equipmentPotential', 'change', onEquipmentPotentialChange);
    bindEvent('smithingLevel', 'change', onSmithingLevelChange);
    bindEvent('enchantmentName', 'change', onEnchantmentNameChange);
    bindEvent('enchantmentSelector', 'change', onEnchantmentSelectorChange);
    bindEvent('newEnchantmentBtn', 'click', createNewEnchantment);
    bindEvent('deleteEnchantmentBtn', 'click', deleteCurrentEnchantment);
    // document.getElementById('saveEnchantmentBtn').addEventListener('click', saveCurrentEnchantment);

    // 基础信息事件 (移动端和平板端)
    const mobileEnchantmentName = document.getElementById('enchantmentNameMobile');
    if (mobileEnchantmentName) {
        mobileEnchantmentName.addEventListener('change', onEnchantmentNameChange);
    }

    const mobileEquipmentPotential = document.getElementById('equipmentPotentialMobile');
    if (mobileEquipmentPotential) {
        mobileEquipmentPotential.addEventListener('change', onEquipmentPotentialChange);
    }

    const mobileSmithingLevel = document.getElementById('smithingLevelMobile');
    if (mobileSmithingLevel) {
        mobileSmithingLevel.addEventListener('change', onSmithingLevelChange);
    }

    // 同步输入事件，确保桌面端和移动端数据同步
    // 附魔名称同步
    if (document.getElementById('enchantmentName') && mobileEnchantmentName) {
        bindEvent('enchantmentName', 'input', function () {
            mobileEnchantmentName.value = this.value;
        });

        mobileEnchantmentName.addEventListener('input', function () {
            document.getElementById('enchantmentName').value = this.value;
        });
    }

    // 装备潜力同步
    const equipmentPotential = document.getElementById('equipmentPotential');
    if (equipmentPotential && mobileEquipmentPotential) {
        equipmentPotential.addEventListener('input', function () {
            mobileEquipmentPotential.value = this.value;
        });

        mobileEquipmentPotential.addEventListener('input', function () {
            equipmentPotential.value = this.value;
        });
    }

    // 锻冶熟练度同步
    const smithingLevel = document.getElementById('smithingLevel');
    if (smithingLevel && mobileSmithingLevel) {
        smithingLevel.addEventListener('input', function () {
            mobileSmithingLevel.value = this.value;
        });

        mobileSmithingLevel.addEventListener('input', function () {
            smithingLevel.value = this.value;
        });
    }

    // 更多配置事件
    bindEvent('moreConfigBtn', 'click', showMoreConfig);
    bindEvent('saveConfigBtn', 'click', saveConfig);

    // 添加导出按钮事件监听器
    bindEvent('exportBtn', 'click', exportData);

    // 添加导入按钮事件监听器
    bindEvent('importBtn', 'click', importData);

    // ==================== 导入弹窗事件绑定 ====================
    // 关闭导入弹窗（点遮罩关闭统一在下面的"点击模态框外部关闭"里处理）
    bindSelectorEvent('#importModal .close', 'click', closeImportModal);

    // 浏览文件按钮
    bindEvent('importBrowseBtn', 'click', function () {
        document.getElementById('importFileInput').click();
    });

    // 文件输入变化
    bindEvent('importFileInput', 'change', function (event) {
        const file = event.target.files[0];
        if (file) {
            document.getElementById('importFileName').textContent = file.name;
            const reader = new FileReader();
            reader.onload = function (e) {
                document.getElementById('importTextarea').value = e.target.result;
            };
            reader.readAsText(file);
        }
    });

    // 拖拽事件
    const dropZone = document.getElementById('importDropZone');
    const dragOverlay = document.getElementById('importDragOverlay');

    // 拖拽区或遮罩缺失时整体跳过，避免在此处中断后续绑定
    if (dropZone && dragOverlay) {
        dropZone.addEventListener('dragover', function (event) {
            event.preventDefault();
            this.classList.add('drag-over');
            dragOverlay.classList.remove('hidden');
        });

        dropZone.addEventListener('dragleave', function (event) {
            event.preventDefault();
            this.classList.remove('drag-over');
            dragOverlay.classList.add('hidden');
        });

        dropZone.addEventListener('drop', function (event) {
            event.preventDefault();
            this.classList.remove('drag-over');
            dragOverlay.classList.add('hidden');

            const file = event.dataTransfer.files[0];
            if (file) {
                document.getElementById('importFileName').textContent = file.name;
                const reader = new FileReader();
                reader.onload = function (e) {
                    document.getElementById('importTextarea').value = e.target.result;
                };
                reader.readAsText(file);
            }
        });
    }

    // 解析按钮
    bindEvent('importParseBtn', 'click', function () {
        const text = document.getElementById('importTextarea').value.trim();
        if (!text) {
            showMessage('请输入或选择要导入的数据');
            return;
        }

        const result = tryParseImportText(text);
        if (result) {
            fillImportPreview(result);
            showMessage('解析成功：使用' +
                (result.method === 'original' ? '原本格式' :
                    result.method === 'cyteria' ? '布偶的魔法书格式' : '附魔公式文本') +
                '解析');
        } else {
            alert('解析失败：无法识别导入数据的格式，请检查数据是否正确');
        }
    });

    // 确认导入按钮
    bindEvent('importConfirmBtn', 'click', executeImport);

    // ==================== 导出弹窗事件绑定 ====================
    // 关闭导出弹窗
    bindSelectorEvent('#exportModal .close', 'click', closeExportModal);
    bindEvent('exportModal', 'click', function (event) {
        if (event.target === this) closeExportModal();
    });

    // 导出为原本格式
    bindEvent('exportOriginalBtn', 'click', exportOriginalAndCopy);

    // 导出为布偶的魔法书格式
    bindEvent('exportCyteriaBtn', 'click', exportCyteriaFormat);

    // 布偶导出元素选择弹窗事件
    bindEvent('cyteriaElementConfirmBtn', 'click', function () {
        const selectedOption = document.querySelector('.cyteria-element-option.selected');
        if (selectedOption) {
            const elementBase = selectedOption.dataset.element;
            document.getElementById('cyteriaElementModal').classList.add('hidden');
            doExportCyteriaFormat(elementBase);
        } else {
            alert('请选择一个元素');
        }
    });
    bindEvent('cyteriaElementCancelBtn', 'click', function () {
        document.getElementById('cyteriaElementModal').classList.add('hidden');
    });
    // 元素选择弹窗关闭按钮
    bindSelectorEvent('#cyteriaElementModal .close', 'click', function () {
        document.getElementById('cyteriaElementModal').classList.add('hidden');
    });
    // 点击模态框外部关闭
    bindEvent('cyteriaElementModal', 'click', function (event) {
        if (event.target === this) {
            this.classList.add('hidden');
        }
    });
    // 元素选择选项点击事件
    document.querySelectorAll('.cyteria-element-option').forEach(opt => {
        opt.addEventListener('click', function () {
            document.querySelectorAll('.cyteria-element-option').forEach(o => o.classList.remove('selected'));
            this.classList.add('selected');
        });
    });

    // 选择属性按钮事件 (桌面端)
    bindEvent('selectPropertiesBtn', 'click', showPropertySelection);

    // 选择属性按钮事件 (移动端)
    const mobileSelectPropertiesBtn = document.getElementById('selectPropertiesBtnMobile');
    if (mobileSelectPropertiesBtn) {
        mobileSelectPropertiesBtn.addEventListener('click', showPropertySelection);
    }

    // 更多配置事件 (移动端)
    const mobileMoreConfigBtn = document.getElementById('moreConfigBtnMobile');
    if (mobileMoreConfigBtn) {
        mobileMoreConfigBtn.addEventListener('click', showMoreConfig);
    }

    // 关闭更多配置弹窗事件
    bindSelectorEvent('#moreConfigModal .close', 'click', closeMoreConfig);
    // 属性选择事件
    // 属性选择是即时生效的，这个按钮（现在显示为"完成"）只是关闭弹窗
    bindEvent('confirmPropertiesBtn', 'click', closePropertySelection);
    bindSelectorEvent('#propertySelectionModal .close', 'click', closePropertySelection);

    // 搜索输入事件（实时过滤）
    const searchInput = document.getElementById('propertySearchInput');
    if (searchInput) {
        searchInput.addEventListener('input', function () {
            loadPropertyCompactList();
            setTimeout(restorePreviousSelections, 10);
        });
    }

    // 清除搜索按钮
    const clearSearchBtn = document.getElementById('clearSearchBtn');
    if (clearSearchBtn) {
        clearSearchBtn.addEventListener('click', function () {
            const input = document.getElementById('propertySearchInput');
            if (input) {
                input.value = '';
                loadPropertyCompactList();
                setTimeout(restorePreviousSelections, 10);
            }
        });
    }

    // 推荐退潜切换事件
    const recommendCheckbox = document.getElementById('recommendRetreatCheckbox');
    if (recommendCheckbox) {
        recommendCheckbox.addEventListener('change', function () {
            // 切换推荐退潜时，清空搜索框
            const searchInput = document.getElementById('propertySearchInput');
            if (searchInput) {
                searchInput.value = '';
            }
            loadPropertyCompactList();
            setTimeout(restorePreviousSelections, 10);
        });
    }

    // 表格事件
    bindEvent('enchantTable', 'click', onTableClick);
    bindEvent('enchantTable', 'contextmenu', onTableContextMenu);
    bindEvent('enchantTable', 'dblclick', onTableDblClick);
    bindEvent('enchantTable', 'touchstart', onTableTouchStart);
    bindEvent('enchantTable', 'touchmove', onTableTouchMove);
    bindEvent('enchantTable', 'touchend', onTableTouchEnd);
    bindEvent('tableViewModeBtn', 'click', switchViewMode);

    // 悬浮工具栏事件
    bindEvent('addStepBtn', 'click', onAddStep);
    bindEvent('subtractStepBtn', 'click', onSubtractStep);
    bindEvent('editPropertyBtn', 'click', showEditPropertyModal);
    bindEvent('operationMenuBtn', 'click', showOperationMenu);
    bindEvent('switchViewBtn', 'click', switchViewMode);
    bindSelectorEvent('#operationMenuModal .close', 'click', closeOperationMenu);

    // 绑定属性编辑弹窗事件
    bindSelectorEvent('#editPropertyModal .close', 'click', closeEditPropertyModal);
    bindEvent('minValueBtn', 'click', setMinValue);
    bindEvent('decreaseValueBtn', 'click', decreaseValue);
    bindEvent('increaseValueBtn', 'click', increaseValue);
    bindEvent('maxValueBtn', 'click', setMaxValue);
    bindEvent('deleteValueBtn', 'click', deleteValue);
    bindEvent('propertyValueInput', 'input', onPropertyValueInput);
    bindEvent('propertyValueInput', 'change', onPropertyValueChanged);
    bindEvent('propertyValueSlider', 'input', onPropertyValueSliderChange);

    // 增加步骤选项事件
    bindEvent('addStepMenuBtn', 'click', showAddStepOptions);
    bindEvent('copyStepBtn', 'click', copyStep);
    bindEvent('pasteStepBtn', 'click', showPasteStepOptions);
    bindEvent('toggleIgnoreBtn', 'click', toggleIgnoreStep);

    // 操作菜单事件
    bindEvent('undoBtn', 'click', undoStep);
    bindEvent('clearBtn', 'click', showClearOptions);
    bindEvent('deleteRow', 'click', deleteStep);

    // 清空选项事件
    bindSelectorEvent('#clearOptionsModal .close', 'click', closeClearOptions);
    bindEvent('clearCellBtn', 'click', clearCell);
    bindEvent('clearStepBtn', 'click', clearStepValues);
    bindEvent('deleteEmptyStepsBtn', 'click', deleteEmptySteps);
    bindEvent('deleteAllStepsBtn', 'click', deleteAllSteps);

    // 增加步骤选项事件
    bindSelectorEvent('#addStepOptionsModal .close', 'click', closeAddStepOptions);
    bindEvent('addStepAboveBtn', 'click', addStepAbove);
    bindEvent('addStepBelowBtn', 'click', addStepBelow);

    // 粘贴步骤选项事件
    bindSelectorEvent('#pasteStepOptionsModal .close', 'click', closePasteStepOptions);
    bindEvent('pasteStepAboveBtn', 'click', pasteStepAbove);
    bindEvent('pasteStepBelowBtn', 'click', pasteStepBelow);

    // 点击模态框外部关闭
    document.addEventListener('click', function (event) {
        const operationMenuModal = document.getElementById('operationMenuModal');
        const clearOptionsModal = document.getElementById('clearOptionsModal');
        const addStepOptionsModal = document.getElementById('addStepOptionsModal');
        const pasteStepOptionsModal = document.getElementById('pasteStepOptionsModal');
        const propertySelectionModal = document.getElementById('propertySelectionModal');
        const viewModeModal = document.getElementById('viewModeModal');
        const editPropertyModal = document.getElementById('editPropertyModal');
        const moreConfigModal = document.getElementById('moreConfigModal');
        const importModal = document.getElementById('importModal');

        if (event.target === operationMenuModal) {
            closeOperationMenu();
        } else if (event.target === clearOptionsModal) {
            closeClearOptions();
        } else if (event.target === addStepOptionsModal) {
            closeAddStepOptions();
        } else if (event.target === pasteStepOptionsModal) {
            closePasteStepOptions();
        } else if (event.target === propertySelectionModal) {
            closePropertySelection();
        } else if (event.target === viewModeModal) {
            viewModeModal.classList.add('hidden');
        } else if (event.target === editPropertyModal) {
            closeEditPropertyModal();
        } else if (event.target === moreConfigModal) {
            // 「更多配置」和「导入」原先点遮罩不关闭，与其余弹窗口径不一致 → 一并改成可关闭
            closeMoreConfig();
        } else if (event.target === importModal) {
            closeImportModal();
        }
    });

    // 结果展示事件
    bindEvent('copyResultBtn', 'click', copyResult);
    bindEvent('includeExportData', 'change', updateResultDisplay);

    // 导入预览里「理解技能等级」的快捷填充按钮（全部 0 / 全部 10）
    setupImportUnderstandingQuickFill();

    // 操作菜单里补一条「编辑属性值」（手机上没有"双击单元格"这个提示，需要一个看得见的入口）
    setupEditPropertyMenuEntry();

    // 全部绑定完毕，标记一下（中途抛错时不会走到这里，下次重试会重新补绑）
    state.eventsBound = true;
}
