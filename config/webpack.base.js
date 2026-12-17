const HtmlWebpackPlugin = require('html-webpack-plugin');
const path = require('path');

/**
 * 输出文件名（**按 entry 名映射**）
 *   app        → static/js/EnchantmentSimulator.js          （附魔模拟器，wiki 上已发布的那一页）
 *   calculator → static/js/EnchantmentSimulatorCalculator.js（附魔计算器，自动求解页面）
 * ⚠ 用函数形式而不是模板串：wiki 页面里的引用是写死的固定文件名，改名就等于线上挂掉。
 */
const JS_NAME = (pathData) => (pathData.chunk && pathData.chunk.name === 'calculator'
    ? 'static/js/EnchantmentSimulatorCalculator.js'
    : 'static/js/EnchantmentSimulator.js');

module.exports = {
    // 入口文件
    entry: {
        app: './src/js/EnchantmentSimulator.js',
        calculator: './src/js/CalculatorEntry.js',
    },
    // 输出文件
    output: {
        path: path.resolve(__dirname, '../dist'),
        filename: JS_NAME,
        clean: true, // 每次打包前清理 /dist 文件夹
        publicPath: '/', // 添加这一行确保正确的资源路径
    },
    // 加载器
    module: {
        rules: [
            // babel
            {
                test: /\.m?js$/,
                exclude: /(node_modules|bower_components)/,
                loader: 'babel-loader',
                // options: {
                //     presets: ['@babel/preset-env'],
                // },
            },
        ]
    },
    // 插件
    plugins: [
        new HtmlWebpackPlugin({
            template: path.resolve(__dirname, '../public/EnchantmentSimulator.html'),
            filename: 'EnchantmentSimulator.html',
            chunks: ['app'], // ⚠ 必须写死：否则两个页面各注入两份脚本
        }),
        new HtmlWebpackPlugin({
            template: path.resolve(__dirname, '../public/Calculator.html'),
            filename: 'Calculator.html',
            chunks: ['calculator'],
        }),
    ],
};
