const path = require('path');

const HtmlWebPackPlugin = require('html-webpack-plugin');

module.exports = {
  context: __dirname,
  entry: {
    index: ['./src/index.ts']
  },
  node: false,
  output: {
    path: path.join(__dirname, 'dist'),
    chunkFilename: 'chunks/[id].[contenthash].js',
    publicPath: '',
    filename: '[name].[contenthash].js',
    library: 'RadarApp',
    libraryTarget: 'umd'
  },
  devServer: {
    contentBase: path.join(__dirname, '.'),
    compress: true,
    port: 8008,
    // 天地图走 http(s)://t{0-7}.tianditu.gov.cn，需要允许跨域拉瓦片；dev server 自身只服务静态资源
    headers: {
      'Access-Control-Allow-Origin': '*'
    }
  },
  devtool: 'source-map',
  module: {
    unknownContextCritical: false,
    rules: [
      {
        test: /\.tsx?$/,
        loader: 'ts-loader',
        options: {
          transpileOnly: true
        }
      },
      {
        test: /\.js$/,
        enforce: 'pre',
        use: ['source-map-loader']
      },
      {
        test: /\.css$/i,
        use: ['style-loader', 'css-loader']
      }
    ]
  },
  resolve: {
    fallback: {
      fs: false,
      http: false,
      https: false,
      zlib: false,
      Buffer: false
    },
    extensions: ['.tsx', '.ts', '.js'],
    alias: {
      // 纯二维模式：alias 直接指向 2d 版引擎，不引入 Cesium
      quickearth: path.resolve(__dirname, 'public/libs/qe/quickearth.2d.js')
    }
  },
  externals: {
    // 纯二维项目理论上不再 externals cesium/mapbox，但保留以避免引擎内部 require 时报错
    'cesium': {
      root: 'Cesium',
      commonjs: 'cesium',
      commonjs2: 'cesium',
      amd: 'cesium'
    },
    'mapbox-gl': 'mapboxgl'
  },
  plugins: [
    // 注：移除 CleanWebpackPlugin，避免 WorkBuddy safe-delete 拦截构建
    new HtmlWebPackPlugin({
      title: 'RadarViewer',
      template: './index.html',
      filename: './index.html',
      chunksSortMode: 'none',
      inlineSource: '.(css)$'
    })
  ]
};
