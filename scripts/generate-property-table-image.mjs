#!/usr/bin/env node
/**
 * 生成《附魔属性表》图片（供攻略配图使用）
 *
 * 用法：
 *   npm run image                                   # 默认玩家等级（GameDefaults.PLAYER_LEVEL）→ dist/附魔属性表_<等级>级.png
 *   node scripts/generate-property-table-image.mjs --level 300
 *   node scripts/generate-property-table-image.mjs --scale 3        # 清晰度倍数，默认 2
 *   node scripts/generate-property-table-image.mjs --out some.png   # 自定义输出路径
 *
 * 原理：起一个临时静态服务器 → 用本机 Chrome/Edge 的 DevTools Protocol（CDP）打开 propertyDisplay 页面
 *      → Page.captureScreenshot 截「整页」→ 写出 PNG。
 *      不依赖任何 npm 包（fetch / WebSocket 都是 Node 自带的，需要 Node 22+）。
 * 找不到 Chrome/Edge 时会报错退出；本脚本**不参与** npm run build，构建不受影响。
 *
 * ⚠️ 注意顺序：`npm run build` 会清空 dist（webpack 的 output.clean=true），
 *    所以要么先 `npm run build` 再 `npm run image`，要么用 --out 把图片输出到 dist 以外。
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ==================== 参数解析 ====================
const argv = process.argv.slice(2);
function argValue(name) {
    const index = argv.indexOf(`--${name}`);
    return index >= 0 ? argv[index + 1] : undefined;
}

// 默认玩家等级取 GameDefaults.PLAYER_LEVEL
const { default: GameDefaults } = await import('../src/js/modules/GameDefaults.js');
const level = Number(argValue('level')) || GameDefaults.PLAYER_LEVEL;
const scale = Number(argValue('scale')) || 2;
const outPath = path.resolve(REPO_ROOT, argValue('out') || path.join('dist', `附魔属性表_${level}级.png`));

// ==================== 查找本机 Chromium 内核浏览器 ====================
function findBrowser() {
    const candidates = [];
    if (process.env.CHROME_PATH) candidates.push(process.env.CHROME_PATH);
    if (process.platform === 'win32') {
        candidates.push(
            'C:/Program Files/Google/Chrome/Application/chrome.exe',
            'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
            'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
            'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
        );
    } else if (process.platform === 'darwin') {
        candidates.push(
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
        );
    } else {
        candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge');
    }
    return candidates.find((p) => existsSync(p));
}

const browserPath = findBrowser();
if (!browserPath) {
    console.error('❌ 找不到 Chrome 或 Edge，无法生成图片。');
    console.error('   可以设置环境变量 CHROME_PATH 指向浏览器可执行文件后重试。');
    process.exit(1);
}

// ==================== 临时静态服务器（把仓库根目录服务出去）====================
const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml'
};

const server = createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    const filePath = path.join(REPO_ROOT, urlPath);
    // 防目录穿越：必须仍在仓库根目录之内
    if (!filePath.startsWith(REPO_ROOT) || !existsSync(filePath) || !statSync(filePath).isFile()) {
        res.writeHead(404).end('not found');
        return;
    }
    const type = MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type }).end(readFileSync(filePath));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const serverPort = server.address().port;

// ==================== 启动 headless 浏览器 ====================
const userDataDir = mkdtempSync(path.join(tmpdir(), 'pt-image-'));
const browser = spawn(browserPath, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank'
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function cleanup() {
    try { server.close(); } catch { /* 忽略 */ }
    try { browser.kill(); } catch { /* 忽略 */ }
    setTimeout(() => { try { rmSync(userDataDir, { recursive: true, force: true }); } catch { /* 忽略 */ } }, 300);
}

try {
    // 等调试端口文件出现（DevToolsActivePort 第一行即端口号）
    const portFile = path.join(userDataDir, 'DevToolsActivePort');
    let debugPort = 0;
    for (let i = 0; i < 200 && !debugPort; i++) {
        if (existsSync(portFile)) {
            const lines = readFileSync(portFile, 'utf8').trim().split('\n');
            debugPort = Number(lines[0]) || 0;
        }
        if (!debugPort) await sleep(100);
    }
    if (!debugPort) throw new Error('拿不到浏览器调试端口');

    // 取页面 target 的 WebSocket 地址
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === 'page');
    if (!pageTarget) throw new Error('找不到 page target');

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });

    let messageId = 0;
    const pending = new Map();
    const events = [];
    ws.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (message.id && pending.has(message.id)) {
            const { resolve, reject } = pending.get(message.id);
            pending.delete(message.id);
            message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result);
        } else {
            events.push(message);
        }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        const id = ++messageId;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
        const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        return result.result?.value;
    };

    // 打开页面（截图模式 + 指定等级）
    await send('Page.enable');
    await send('Runtime.enable');
    const pageUrl = `http://127.0.0.1:${serverPort}/public/propertyDisplay.html?shot=1&level=${level}`;
    await send('Page.navigate', { url: pageUrl });

    // 等 load 事件
    for (let i = 0; i < 150 && !events.some((e) => e.method === 'Page.loadEventFired'); i++) {
        await sleep(100);
    }

    // 等表格渲染完成（数据行 > 0）且字体就绪
    for (let i = 0; i < 100; i++) {
        const rowCount = await evaluate("document.querySelectorAll('#properties-table tbody tr').length");
        if (rowCount > 0) break;
        await sleep(100);
    }
    await evaluate('document.fonts.ready.then(() => true)');
    await sleep(200);

    // 整页尺寸
    const metrics = await send('Page.getLayoutMetrics');
    const size = metrics.cssContentSize || metrics.contentSize;

    // 截图（captureBeyondViewport=true ⇒ 直接截整页，无需滚动拼接）
    const shot = await send('Page.captureScreenshot', {
        format: 'png',
        clip: { x: 0, y: 0, width: size.width, height: size.height, scale },
        captureBeyondViewport: true
    });

    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, Buffer.from(shot.data, 'base64'));

    const png = readFileSync(outPath);
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    console.log(`✅ 已生成 ${path.relative(REPO_ROOT, outPath)}`);
    console.log(`   玩家等级 ${level} ｜ 输出 ${width}×${height} 像素（${scale} 倍清晰度）｜ ${(png.length / 1024).toFixed(1)} KB`);

    ws.close();
    cleanup();
    process.exit(0);
} catch (error) {
    console.error('❌ 生成图片失败：' + error.message);
    cleanup();
    process.exit(1);
}
