const base = require('./webpack.config');
const { default: merge } = require('webpack-merge');
const TerserPlugin = require('terser-webpack-plugin');

delete base.devServer;
delete base.devtool;

module.exports = merge(base, {
  optimization: {
    minimize: true,
    minimizer: [new TerserPlugin()]
  }
});
