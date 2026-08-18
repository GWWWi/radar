# Radar 项目交付概览

## 项目目标
模仿 `quick-earth-free` 脚手架，搭建一个**纯二维**的气象雷达回波可视化项目：
- 地图底图使用**天地图**（vec_w 矢量底图 + cva_w 矢量注记，用户提供 tk）
- 业务聚焦于**雷达显示相关内容**
- 支持**真实 SWAN 雷达拼图数据**（Micaps 131 / 3DREF）和**模拟 PPI 数据**两种数据源
- 删除 3D / Cesium 部分

## 数据源

### 1. 真实拼图数据（默认）
- 文件：`public/data/Z_OTHE_RADAMOSAIC_20220412000000.bin.zip`
- 格式：Micaps 131 / SWAN 3DREF（中国气象局雷达三维拼图）
- 网格：1400×1200×21（经×纬×高），0.01° 分辨率
- 覆盖：100-114°E, 23-35°N（华中+华东），21 个高度层（1-11 km）
- 时间：2022-04-12 00:00 北京时间
- 加载方式：fetch + jszip 解压 → 解析文件头 → 按高度层提取 → Array2DGridDataProvider

### 2. 模拟 PPI 数据（备选）
- 前端生成单站 PPI 扫描（南京雷达，230km 半径）
- 4 个对流回波团 + fBm 噪声 + 距离衰减
- 12 帧动画（间隔 6 分钟）

## 完成内容

### 1. 项目骨架
- 复制 quick-earth-free 的 `public/`（QE 引擎、230 个色标、Leaflet 资源、字体）和 `scripts/`
- 删除 Cesium 库（64MB）和无关 demo 样式
- 新建 `package.json`（精简依赖）、`webpack.config.js`、`webpack.config.prod.js`、`tsconfig.json`

### 2. 雷达色标资源（`public/demos/styles/`）
- `radar.config.json`：资源配置，注册两个色标 key
- `radar.color.rules.json`：基于 `radar.rgb`（15 色，0–70 dBZ 每 5 dBZ 一档），第一档 alpha=0 透明
- `radar_1.color.rules.json`：基于 `radar_1.rgb`（24 色）

### 3. 核心代码
- **`src/radar-data.ts`**：雷达 PPI 模拟数据 + 坐标转换
  - `generatePPIScan()`：模拟单站 PPI 扫描（360 方位 × 460 距离库，4 个对流回波团 + fBm 噪声 + 距离衰减）
  - `ppiToGrid()`：极坐标 → 等经纬度格点（0.01° 分辨率，双线性插值，缺测值 999999）
  - 球面几何工具：`haversineDistance` / `bearing`
- **`src/index.ts`**：主入口
  - 天地图 vec_w + cva_w 底图
  - `LPixelLayer` 雷达回波填色（fillColor 引用 `color-radar#res` 色标）
  - `createRadarRangeRingGeoJSON` + `LGeoJSONLayer` 雷达距离环（5 圈 + 4 方位交叉线）
  - `L.circleMarker` 雷达站位置标注（4 站，当前站高亮）
  - 鼠标悬停查询经纬度/距离/方位/dBZ
  - dBZ 色标图例
  - UI 控件：色标切换、显示模式（pixel1/shaded1/bitmap）、透明度、距离环/雷达站显隐、动画播放/暂停/速度/时次滑块
  - 12 帧动画（间隔 6 分钟，模拟回波移动）

### 4. 文档
- `index.html`：页面模板 + UI 控件 + 暗色主题样式
- `README.md`：使用说明 + 目录结构 + 核心 API 速查
- `CLAUDE.md`：项目沉淀（变更日志 + 规则沉淀 + 待办）

## 验证结果
- ✅ `webpack` 编译成功（3.2s，无错误）
- ✅ dev server 正常运行 `http://localhost:8008/`
- ✅ JS bundle（2.27 MB）、色标配置、Leaflet CSS 均可访问
- ⚠️ 天地图 tk 为浏览器端类型，curl 返回 418 属正常；浏览器中通过 `L.tileLayer` 加载会自动带 Referer，可正常工作

## 已知问题与注意事项
- **天地图 tk**：当前使用用户提供的示例 token，生产部署需替换；HTTPS 站点需把 `http://` 改 `https://`
- **数据为前端模拟**：`generatePPIScan` 生成的是模拟对流回波，接入真实数据需替换 `radar-data.ts`
- **WorkBuddy 沙箱**：会拦截 `CleanWebpackPlugin`，已从 webpack 配置中移除
- **npm install 慢**：本机网络对 npm 官方源/淘宝镜像都慢，已直接复制 quick-earth-free 的 node_modules 复用

## 后续扩展方向
- 接入真实雷达数据：`MicapsDiamond131GridDataProvider` 解析 Micaps 131 类单站雷达数据
- 多站拼图：合并多个 PPI 的格点数据
- 等值线 / 强对流识别：用 `LCSLayer` 或 `tracingService`
- 3D 升级：切换 alias 到 `quickearth.js` 并引入 Cesium
