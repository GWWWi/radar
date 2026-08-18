# 二维雷达显示 Demo（基于 QuickEarth 免费版 + 天地图）

模仿 [`quick-earth-free`](https://github.com/mlogcn/quick-earth-free) 脚手架搭建的**纯二维气象雷达回波可视化**项目。删除了 3D / Cesium 部分，地图底图改为**天地图**，业务聚焦于**雷达数据显示相关内容**。

## 功能

- **地图底图**：天地图矢量底图 `vec_w` + 矢量注记 `cva_w`（EPSG:3857）
- **雷达回波渲染**：模拟单站 PPI 扫描数据 → 等经纬度格点 → `LPixelLayer` 填色
- **雷达距离环**：调用 `createRadarRangeRingGeoJSON` + `LGeoJSONLayer`，4 个方位交叉线 + 5 圈距离环
- **雷达站位置标注**：多站 `circleMarker` + tooltip，当前站高亮
- **dBZ 色标图例**：右下角，14 档分级（5/10/15/.../70 dBZ）
- **鼠标悬停查询**：实时显示经纬度、距雷达距离/方位、当前格点 dBZ
- **UI 控制**：
  - 色标切换：`radar` / `radar_1`
  - 显示模式切换：双线性插值 `pixel1` / 色斑图 `shaded1` / 格点 `bitmap`
  - 透明度调节
  - 距离环 / 雷达站显隐
  - 动画播放/暂停、播放速度（0.5x / 1x / 2x / 4x）、时次滑块
- **多时次动画**：12 个体扫（间隔 6 分钟），模拟回波移动

## 技术栈

| 类别 | 技术 |
|---|---|
| 引擎 | QuickEarth 免费版（`public/libs/qe/quickearth.2d.js`，纯二维不依赖 Cesium） |
| 底层 GIS | Leaflet 1.7 |
| 地图瓦片 | 天地图 `vec_w` / `cva_w`（Web 墨卡托） |
| 语言 | TypeScript |
| 打包 | Webpack 5 |
| 数据 | 前端纯模拟生成（无后端依赖） |

## 目录结构

```
radar/
├── src/
│   ├── index.ts              # 主入口：地图、图层、UI、动画
│   └── radar-data.ts         # 雷达模拟数据 + 极坐标→格点转换
├── index.html                # 页面模板 + UI 控件
├── public/
│   ├── libs/qe/              # QE 引擎（2d / 主库 / 类型声明）
│   ├── platforms/leaflet/    # Leaflet 静态资源（postinstall 自动拷贝）
│   ├── styles/colors/        # 230 个 .rgb 色标（含 radar.rgb / radar_1.rgb）
│   ├── demos/styles/         # 雷达色标配置（radar.config.json + *.rules.json）
│   └── css/fonts/            # 字体
├── scripts/copy.platform.assets.js  # Leaflet 资源拷贝脚本
├── webpack.config.js         # 开发配置（端口 8008，alias 指向 quickearth.2d.js）
├── webpack.config.prod.js    # 生产配置
├── tsconfig.json
└── package.json
```

## 快速开始

```bash
# 1. 安装依赖（会自动执行 postinstall 拷贝 Leaflet 资源）
npm install

# 2. 启动开发服务
npm start
# → 浏览器打开 http://localhost:8008

# 3. 打包生产版本
npm run build
# → 输出到 dist/
```

> **注意**：本项目使用的天地图 `tk=449b5f7b07a460aceb643861b3bb144c` 为示例 token，生产部署请替换为自己的 key（[申请地址](https://console.tianditu.gov.cn/)）。部署到 HTTPS 站点时，需把 `src/index.ts` 中 `http://t{s}.tianditu.gov.cn/...` 改为 `https://t{s}.tianditu.gov.cn/...`，否则会被浏览器混合内容策略拦截。

## 核心实现说明

### 1. 雷达 PPI 数据模拟（`src/radar-data.ts`）

`generatePPIScan(station, elevation, time, frameIndex)` 模拟一次单站 PPI 扫描：

- 方位数 360（每 1°），距离库 460（每 500m，对应 230 km 半径）
- 4 个对流回波团（高斯分布），随帧漂移模拟回波移动
- 加入 fBm 分形噪声让回波内部有胞状结构
- 距离衰减（远处灵敏度下降）
- 阈值化：< 5 dBZ 视为无回波

### 2. 极坐标 → 等经纬度格点（`ppiToGrid`）

- 目标网格分辨率 0.01°（约 1 km）
- 对每个格点反算相对雷达中心的（距离, 方位）
- 在 PPI 极坐标网格上做 (方位, 距离) 双线性插值
- 探测范围外 / 缺测点设为 `UNDEF = 999999`

### 3. LPixelLayer 渲染（`src/index.ts`）

```ts
const layer = new LPixelLayer({ pane: consts.customPanes.filled.name });
layer.setDrawOptions({
    fillColor: 'color-radar#res',     // #res 后缀引用资源管理器中的色标
    fillMode: GridDataGLFillMode.pixel1,  // 双线性插值
    globalOpacity: 0.85,
});
layer.setDataSource(new Array2DGridDataProvider(grid, { gridOptions, undef }));
map.addLayer(layer);
```

### 4. 动画播放

预生成 12 帧格点数据，通过 `setDataSource(makeProvider(frameIdx))` 切换；用 `setInterval` 按速度循环。

## 关键 API 速查

| API | 说明 |
|---|---|
| `init()` | 引擎初始化，必须最先调用 |
| `LMap(el, opts)` | 二维地图容器（继承 Leaflet Map） |
| `consts.customPanes` | 自定义 pane：topmap / filled / feature / station 等，控制图层叠放 |
| `resourceService.loadResourceFromConfigPath(path)` | 加载色标资源配置 |
| `LPixelLayer` | 格点填色图层（WebGL，主力雷达回波图层） |
| `Array2DGridDataProvider(arr, opts)` | 一维数组 + gridOptions 构造格点 provider |
| `GridDataGLFillMode` | 填色模式枚举：pixel1 / shaded1 / bitmap / pixel2 / shaded2 |
| `createRadarRangeRingGeoJSON(center, radiusArr, crossArr, labels)` | 生成雷达距离环 GeoJSON |
| `LGeoJSONLayer` | GeoJSON 矢量图层（用于距离环） |
| `GeoJSONFeatureProvider(geojson)` | GeoJSON 数据 provider |

完整 API 见 `public/libs/qe/quickearth.d.ts`（带中文注释）。

## 进一步扩展方向

- 接入真实雷达数据：`MicapsDiamond131GridDataProvider` 解析 Micaps 131 类单站雷达数据
- 多站拼图：合并多个 PPI 的格点数据
- 等值线 / 强对流识别：用 `LCSLayer` 或 `tracingService`
- 风暴追踪 / IDW 站点插值
- 3D 升级：切换 alias 到 `quickearth.js` 并引入 Cesium，使用 `CPixelLayer` 支持立体回波显示
