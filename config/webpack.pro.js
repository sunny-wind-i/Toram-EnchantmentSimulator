const { merge } = require('webpack-merge');
const common = require('./webpack.base.js');
const MiniCssExtractPlugin = require("mini-css-extract-plugin");
const CssMinimizerPlugin = require("css-minimizer-webpack-plugin");

/**
 * 产物文件名**按 entry/chunk 名映射**（固定文件名 —— wiki 页面里的引用是写死的）
 *   app        → EnchantmentSimulator.{js,css}
 *   calculator → EnchantmentSimulatorCalculator.{js,css}
 */
const jsName = (pathData) => {
  const name = pathData.chunk && pathData.chunk.name;
  if (name === 'calculator') return 'static/js/EnchantmentSimulatorCalculator.js';
  if (name === 'app') return 'static/js/EnchantmentSimulator.js';
  return `static/js/${name || pathData.chunk.id}.js`;   // 兜底：万一将来拆出公共块
};
const cssName = (pathData) => {
  const name = pathData.chunk && pathData.chunk.name;
  if (name === 'calculator') return 'static/css/EnchantmentCalculator.css';
  if (name === 'app') return 'static/css/EnchantmentSimulator.css';
  return `static/css/${name || pathData.chunk.id}.css`;
};

module.exports = merge(common, {
  mode: 'production',
  devtool: false, // 禁用 source map
  output: {
    publicPath: './',
    filename: jsName, // 固定文件名（按 entry 区分）
  },
  module: {
    rules: [
      {
        test: /\.css$/,
        use: [
          MiniCssExtractPlugin.loader, 
          'css-loader',
          'postcss-loader'
        ]
      }
    ]
  },
  plugins: [
    new MiniCssExtractPlugin({
      filename: cssName, // 固定文件名（按 entry 区分）
    })
  ],
  optimization: {
    minimizer: [
      `...`,
      new CssMinimizerPlugin()
    ]
  }
});
