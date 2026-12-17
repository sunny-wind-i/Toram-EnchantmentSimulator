# 托拉姆物语 - 附魔模拟器 / 附魔计算器

为《托拉姆物语》(Toram Online) 玩家设计的附魔工具，包含两个页面：

- **附魔模拟器** —— 给定一套附魔方案，逐步算出潜力变化、成功率与素材消耗（"照这个方案附，到底行不行"）
- **附魔计算器** —— 给定想要的结果，自动反推该怎么附（"想附成这样，最高能有多少成功率 / 最少要多少初始潜力"）

## 目录

- [功能特性](#功能特性)
  - [附魔模拟器](#附魔模拟器)
  - [附魔计算器](#附魔计算器)
- [项目说明](#项目说明)
- [使用说明](#使用说明)
- [本地构建](#本地构建)
  - [准备工作](#准备工作)
  - [安装依赖](#安装依赖)
  - [开发模式](#开发模式)
  - [生产构建](#生产构建)
  - [属性表图片](#属性表图片)
  - [回归检查](#回归检查)
- [项目结构](#项目结构)
- [技术栈](#技术栈)
- [BUG报告](#bug报告)
- [许可证](#许可证)

## 功能特性

### 附魔模拟器

- **附魔模拟**: 模拟不同装备类型下的附魔过程
- **成功率计算**: 根据玩家等级、装备潜力和附魔步骤属性变化计算附魔成功率
- **材料消耗统计**: 自动计算附魔所需的材料数量（含铁砧等级、锻冶熟练度、理解技能等级的折减）
- **表格视图**: 使用了表格视图来操作附魔步骤，使得用户更轻松地总览与操作各步骤
- **重复步骤**: 连续且变化相同的步骤会折叠为一行「以下步骤重复 N 次」，可点击展开/折叠，并编辑重复次数
- **属性选择**: 最多 8 项，支持搜索（全名 / 简称 / 别名 / 英文名 / **拼音**）、拖拽排序与推荐退潜；勾选/取消即时生效
- **记录追踪**: 自动保存附魔记录进入浏览器本地存储
- **响应式设计**: 支持桌面端、平板和手机设备（手机屏幕较小时可能需要左右滑动表格）
- **导出**: 支持导出附魔方案代码（分享码），以及布偶的魔法书格式
- **导入**: 支持分享码、布偶的魔法书文件与附魔公式文本三种格式，自动识别；导入前可预览并修改名称、铁砧、理解素材等参数
- **属性表**: 内置属性数值校对页（`public/propertyDisplay.html`），也可用 `npm run image` 导出为图片

### 附魔计算器

- **① 计算最优解**: 填入目标属性（正属性），自动挑选负属性退潜，给出单条成功率最高的方案；最多提供 10 套候选，最优的一套置顶并默认展开步骤
- **② 求最小初始潜力**: 反推「达到 100% 稳附所需的最小初始潜力」（搜索范围 1~200），搜索过程用「潜力搜索尺」展示：数轴、随搜索收窄的区间色带、已检验过的点（可达 / 无法达到 100%）与最终答案钉
- **优化策略**: 达到 100% 后仍继续优化成功率，或改为优先优化**总素材消耗量**、次优化步骤数
- **退潜策略与黑名单**: 五条退潜策略可勾选；还可自定义黑名单组（命名、编辑、逐组启用），限制自动挑选的负属性
- **属性选择**: 搜索（名称 / 简称 / 别名 / 拼音）、按类别分组；正属性面板顶部置顶「常用」属性，负属性面板只列退得动的属性并标注「推荐 退潜」与可一键筛选
- **角色设定**: 铁砧技能等级、锻冶熟练度、大师级强化技术II、六项理解技能等级、基础装备潜力、词条上限
- **属性输入**: 正属性默认填到该等级上限、负属性默认退到下限；带 − ／ ＋ 步进按钮（长按直达取值范围两端）；填成相反符号会自动移到另一列
- **结果操作**: 复制附魔公式文本、导出为模拟器导出代码或布偶的魔法书格式（.txt）
- **导入公式**: 支持附魔公式文本 / 模拟器导出代码 / 布偶的魔法书 JSON 三种格式，可粘贴、选择文件或直接拖入文件（与模拟器的导入同一套解析）
- **设置记忆**: 初始条件、优化策略、退潜策略、黑名单组、角色设定与已选属性都存在本机浏览器，下次打开仍在

## 项目说明

- 附魔模拟器部署在 B 站的 BWIKI：https://wiki.biligame.com/toramonline/Enchantsimulation
- 附魔计算器部署在 B 站的 BWIKI：https://wiki.biligame.com/toramonline/EnchantCalculator
- 本工具基于小游代理的国服数据开发，国服版本是适配的（默认玩家等级为 310，见 `src/js/modules/GameDefaults.js`；国服等级上限变动时可自行修改），理论上也适配国际服版本，但未测试。如果 A 社不改动附魔，理论上也可以用于今后的版本。
- 国际服实装了铁砧等级会影响素材消耗的机制（2025 年夏），国服现已实装，该功能已实现（2026.5.17）。
- **模拟器**只做"给定方案 → 算结果"，不做自动求解；**计算器**做自动求解（场景① 求最优方案、场景② 求最小初始潜力）。算出的方案可以复制成附魔公式文本，粘回模拟器继续手工微调。

## 使用说明

### 附魔模拟器

1. 选择或创建一个附魔方案
2. 设置装备类型、玩家等级、装备潜力等基础信息
3. 选择需要附魔的属性（最多 8 项，勾选即生效）
4. 在表格中添加附魔步骤，调整属性值。单击可以选中单元格，双击可以编辑单元格内容，电脑端右击/移动端长按可以呼出操作菜单，菜单内可以添加、删除、复制、粘贴步骤，以及对选中的属性格「编辑属性值」（也可用底部悬浮工具栏的 ✎ 按钮）
5. 查看成功率和材料消耗
6. 导出方案代码以便后续使用或分享

### 附魔计算器

1. 选择计算模式：**① 计算最优解**（追最高单条成功率）或 **② 求最小初始潜力**（反推所需初始潜力）
2. 设置初始条件：装备类型、玩家等级、装备初始潜力；需要时到「角色设定」里改铁砧等级、理解技能、基础装备潜力与词条上限
3. 添加目标属性（正属性）。负属性可以留空（全部自动挑选），也可以指定一部分或全部
4. 按需调整「优化策略」「退潜策略」与自定义黑名单组
5. 点击「开始计算」，查看结果卡片：最优方案默认展开步骤，可直接「复制公式」或「导出为…」
6. 想微调方案时，把公式粘回模拟器即可继续手工编辑

## 本地构建

### 准备工作

确保你的系统已安装以下软件：

- [Node.js](https://nodejs.org/) (推荐使用 LTS 版本)
- npm (通常随 Node.js 一起安装)

### 安装依赖

克隆项目后，在项目根目录下运行：

```bash
npm install
```

### 开发模式

在开发模式下运行项目，支持热重载：

```bash
npm run dev
```

默认情况下，开发服务器将在 `http://localhost:9000` 启动，并自动打开模拟器页面：

- 附魔模拟器：`http://localhost:9000/EnchantmentSimulator.html`
- 附魔计算器：`http://localhost:9000/Calculator.html`
- 属性校对页：`http://localhost:9000/propertyDisplay.html`

### 生产构建

构建生产环境版本：

```bash
npm run build
```

构建后的文件将输出到 `dist` 目录，两个页面各一套产物：

| 页面 | HTML | JS | CSS |
|---|---|---|---|
| 附魔模拟器 | `dist/EnchantmentSimulator.html` | `dist/static/js/EnchantmentSimulator.js` | `dist/static/css/EnchantmentSimulator.css` |
| 附魔计算器 | `dist/Calculator.html` | `dist/static/js/EnchantmentSimulatorCalculator.js` | `dist/static/css/EnchantmentCalculator.css` |

（部署到 wiki 时按这几个**固定文件名**引用，两份 JS 都要贴、两份 CSS 按需贴。）

### 属性表图片

生成属性数值表图片（可选）：

```bash
npm run image
```

会在 `dist` 下生成 `附魔属性表_310级.png`，可用 `--level 300`、`--scale 3`、`--out 路径` 调整。
需要本机安装 Chrome 或 Edge。
注意 `npm run build` 会清空 `dist` 目录，所以顺序是先 build 再 image。

### 回归检查

```bash
node src/js/enchantTest.js
```

输出 `✅ enchantTest 全部通过` 且退出码为 0 表示通过（固定配置下的潜力点与最终属性断言）。

## 项目结构

```
Toram-EnchantmentSimulator/
├── config/                 # webpack 配置文件（dev / pro 各一份，均基于 base）
├── scripts/                # 辅助脚本（属性表出图）
├── dist/                   # 生产构建输出目录（两个页面各一套 HTML/JS/CSS）
├── public/                 # 静态资源文件
│   ├── EnchantmentSimulator.html   # 附魔模拟器页面
│   ├── Calculator.html             # 附魔计算器页面
│   └── propertyDisplay.html        # 属性数值校对页
├── src/                    # 源代码目录
│   ├── css/                # 样式文件（模拟器一份、计算器一份，互不干扰）
│   └── js/                 # JavaScript 文件
│       ├── app/            # 模拟器：全局状态、初始化、事件绑定
│       ├── ui/             # 模拟器：界面分块（表格、属性选择、导入导出、各弹窗）
│       ├── calculator/     # 计算器：界面分块（属性行、选择弹窗、导入导出、结果渲染…）
│       ├── modules/        # 领域模型与算法（两边共用）
│       ├── solver/         # 自动求解器（计算器用）
│       ├── EnchantmentSimulator.js  # 模拟器入口（webpack entry）
│       ├── CalculatorEntry.js       # 计算器入口（webpack entry）
│       ├── enchantTest.js           # 回归用例（node 直接运行）
│       └── propertyDisplay.js       # 属性校对页脚本
├── .gitignore              # Git 忽略文件配置
├── LICENSE                 # 许可证文件
├── package.json            # 项目配置和依赖
└── README.md               # 项目说明文件
```

### 核心模块

**模拟器与计算器共用的数据层**

- `EnchantProperties.js`: 定义附魔属性和相关配置
- `PropertyManager.js`: 定义了对 EnchantProperties 的操作
- `EnchantRecord.js`: 附魔对象，实现附魔步骤各属性的计算
- `FormulaParser.js`: 附魔公式文本解析（导入用）
- `MaterialCalculator.js`: 计算附魔所需材料
- `PotentialCalculator.js`: 计算附魔潜力值
- `SuccessCalculator.js`: 计算附魔成功率
- `EnchantImportParser.js` / `EnchantExportFormatter.js`: 三种导入格式的解析与导出格式化
- `PinyinTable.js`: 属性名的拼音表（搜索用）
- `GameDefaults.js`: 集中管理游戏默认值

**附魔模拟器（`app/` + `ui/`）**

- `EnchantmentSimulator.js`: 入口文件，引入样式并启动初始化
- `app/`: `state.js` 全局状态、`initialize.js` 初始化流程、`eventBindings.js` 事件绑定
- `ui/`: 表格渲染、步骤增删改、属性选择、导入导出、结果区与各弹窗

**附魔计算器（`calculator/` + `solver/`）**

- `CalculatorEntry.js`: 计算器入口
- `calculator/`: `main.js` 界面装配、`attributes.js` 属性行、`picker.js` 属性选择弹窗、`importer.js` / `exporter.js` 导入导出、`render.js` 结果渲染、`formula.js` 公式文本、`materialConditions.js` 角色设定弹窗、`solver.js` 与求解器的桥接、`storage.js` 本地存储
- `solver/`: `enchantModel.js` 快速模型、`enchantSolver.js` 求解器、`negStrategy.js` 负属性（退潜）策略、`localSearch.js` 局部搜索、`scene2.js` 最小初始潜力搜索

## 技术栈

- **核心语言**: JavaScript (ES6+)
- **样式**: CSS3
- **构建工具**: Webpack 5
- **开发工具**:
  - Babel (ES6+ 转译)
  - PostCSS (CSS 处理)
  - Autoprefixer (CSS 前缀添加)
- **依赖管理**: npm
- **开发服务器**: webpack-dev-server
- **运行时依赖**: 仅 opencc-js（繁简转换）

## BUG报告

如果遇到 BUG，可以提交 Issue，或者在 B站/TapTap 找我反馈，用户名：晴风烟云

bilibili：https://space.bilibili.com/291032863

TapTap：https://www.taptap.cn/user/25824488

## 许可证

本项目采用 MIT 许可证，详情请见 [LICENSE](./LICENSE) 文件。
