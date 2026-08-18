# 项目基础信息

## 技术栈
- QuickEarth（QE）免费版二维气象数据渲染引擎的脚手架，业务聚焦于**雷达回波显示**
- TypeScript + Webpack 5；二维基于 Leaflet 1.7（已删除 3D / Cesium）
- 地图底图：天地图 `vec_w` + `cva_w`（用户提供的 tk）
- 开发端口 8008；命令：`npm install` / `npm start` / `npm run build`

## 目录结构
- `src/index.ts`：TS 主入口，包含地图、图层、UI、动画控制
- `src/radar-data.ts`：雷达 PPI 模拟数据生成 + 极坐标→等经纬度格点转换
- `index.html`：页面模板 + UI 控件容器（控制面板/鼠标信息/图例）
- `public/libs/qe/`：QE 引擎（2d / 主库 / 类型声明）
- `public/styles/colors/`：230 个 .rgb 色标（含 `radar.rgb` / `radar_1.rgb`）
- `public/demos/styles/`：雷达色标配置（`radar.config.json` + `radar.color.rules.json` + `radar_1.color.rules.json`）
- `public/platforms/leaflet/`：Leaflet 静态资源（postinstall 自动拷贝）
- `scripts/copy.platform.assets.js`：postinstall 时拷贝 Leaflet 资源
- 关键配置：webpack alias `quickearth` → `public/libs/qe/quickearth.2d.js`；tsconfig paths → `quickearth.d.ts`

## 核心概念（雷达场景）
- **数据流**：`generatePPIScan`（径向极坐标）→ `ppiToGrid`（等经纬度格点 + gridOptions）→ `Array2DGridDataProvider` → `LPixelLayer.setDataSource`
- **PPI**：Plan Position Indicator，平面位置显示；方位 0°=正北，顺时针；距离库典型 500m
- **dBZ**：雷达反射率因子（分贝Z），常用 0~75，>40 dBZ 通常对应强对流
- **缺测值约定**：`UNDEF = 999999`（QE 默认值），探测范围外或 NaN 插值点都设为此值
- **图层 pane 叠放**：topmap（底图）< filled（格点填色）< feature（距离环）< station（站点）

# 迭代变更日志（按时间倒序）

【2026-08-18 项目初始化】模仿 quick-earth-free 搭建二维雷达显示项目
1. 新增文件：完整项目骨架（package.json / webpack.config.js / tsconfig.json / index.html / scripts/ / public/）
2. 修改目的：用户要求模仿 quick-earth-free，纯二维 + 天地图，暂时只需雷达显示相关内容
3. 关键决策：
   - 删除 Cesium 相关依赖（public/libs/cesium 64MB）和 devDependencies 中的 mapbox/file-loader/mini-css-extract-plugin/moment-locales-webpack-plugin
   - 保留 quickearth.2d.js（纯二维）作为 alias 目标；保留 quickearth.js 不删除以便后续切回 3D
   - 保留 wasm / workers / geotiff / webp 支撑库（QE 引擎可能用到）
   - 删除原 demo 的 wind 风场样式和图片，新建 radar.config.json + radar.color.rules.json + radar_1.color.rules.json
4. 关键规则沉淀：
   - 纯二维项目：直接 alias 指向 `quickearth.2d.js`，无需删除 `quickearth.js`（非破坏性，切回 3D 只需改 alias + 引入 Cesium）
   - 天地图：`http://t{s}.tianditu.gov.cn/{layer}_w/wmts?...&tk={key}`，subdomains 用 `["0"~"7"]`；层代码 vec=矢量底图、cva=矢量注记、img=影像、cia=影像注记；`_w` 后缀 = Web 墨卡托
   - 雷达色标：基于 `radar.rgb`（15 色，对应 0~70 dBZ 每 5 dBZ 一档），第一档 alpha=0 透明表示无回波
   - 缺测值用 999999（QE 默认），不要用 NaN（WebGL 纹理中 NaN 不可靠）
   - `createRadarRangeRingGeoJSON` 返回的 GeoJSON：距离圈=Polygon(value=km)、角度线=LineString(value=degree)、标签点=Point(value=自定义)；通过 `feature.geometry.type` 区分而非 `properties.type`
   - LPixelLayer 的 `fillColor: "color-radar#res"` 中 `#res` 后缀表示引用资源管理器中 key 为 `color-radar` 的色标
   - LPixelLayer 的 `fillMode`：`pixel1`=双线性插值（推荐）、`shaded1`=色斑图、`bitmap`=格点填色
   - 多时次动画：预生成所有帧格点数据，定时用 `setDataSource(new Array2DGridDataProvider(...))` 切换；不要用 `MemoryGridDataProvider`（构造参数 `GridData[][]` 太复杂）

# 待办事项清单

- [ ] 接入真实雷达数据（Micaps 131 类）
- [ ] 多站拼图
- [ ] 等值线显示（LCSLayer）

# 遗留问题&注意事项

- **天地图 tk**：当前使用用户提供的示例 token，生产部署需替换；HTTPS 站点需把 `http://` 改 `https://`
- **数据为前端模拟**：`generatePPIScan` 生成的是模拟对流回波，无真实物理意义；接入真实数据需替换 `radar-data.ts` 中的数据生成逻辑
- **缺测值处理**：`ppiToGrid` 中圆形探测范围外的格点设为 `UNDEF = 999999`，色标第一档（0 dBZ）alpha=0 透明，但 999999 在色标中可能被映射到最大值——需测试确认。如出现问题，可在 `radar.color.rules.json` 第一档设 `value: -1, stop: [...,0]` 显式处理
- **Cesium 切回 3D**：当前 alias 指向 `quickearth.2d.js`；切回 3D 需要：① alias 改回 `quickearth.js` ② index.html 引入 Cesium script/css ③ 重新 npm install（恢复 cesium 依赖）
- **postinstall**：依赖 `scripts/copy.platform.assets.js` 拷贝 Leaflet 资源；若资源缺失先手动 `npm run copy`
