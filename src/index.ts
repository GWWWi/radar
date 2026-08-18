/**
 * 二维雷达显示 Demo
 * ============================================================
 *
 * 模仿 quick-earth-free 脚手架，基于 QuickEarth 免费版引擎 + Leaflet + 天地图，
 * 实现一个纯二维的气象雷达回波可视化页面。
 *
 * 核心功能：
 *   1. 天地图矢量底图（vec_w）+ 矢量注记（cva_w）
 *   2. 两种数据源：真实 SWAN 雷达三维拼图（Micaps 131 / 3DREF）+ 模拟单站 PPI
 *   3. 雷达距离环 + 雷达站位置点
 *   4. dBZ 色标图例
 *   5. UI 控制：数据源、高度层、色标、显示模式、透明度、动画播放
 *   6. 鼠标悬停查询当前格点 dBZ 值
 *   7. 多屏对比：左右双屏，对比不同色标/高度层的同一份数据
 */

import L from 'leaflet';
import {
    init,
    LMap,
    LPixelLayer,
    LGeoJSONLayer,
    consts,
    resourceService,
    GridDataGLFillMode,
    GridDataType,
    Array2DGridDataProvider,
    ensureGridDataOptions,
    createRadarRangeRingGeoJSON,
    GeoJSONFeatureProvider,
} from 'quickearth';
import {
    generatePPIScan,
    ppiToGrid,
    DEFAULT_STATION,
    RADAR_STATIONS,
    haversineDistance,
    bearing,
    UNDEF,
    type PPIScan,
    type GridResult,
} from './radar-data';
import {
    loadMosaicFromZip,
    getLayerGrid,
    toBJTimeString,
    layerHeightKm,
    MOSAIC_UNDEF,
    type MosaicMeta,
} from './radar-mosaic-loader';

/* ============================================================
 * 1. 常量与配置
 * ============================================================ */

const TDT_KEY = '449b5f7b07a460aceb643861b3bb144c';
const TDT_SUBDOMAINS = ['0', '1', '2', '3', '4', '5', '6', '7'];
// 等经纬投影（EPSG:4326）：LAYER=vec_c / cva_c，TILEMATRIXSET=c
const TDT_VEC_URL =
    `http://t{s}.tianditu.gov.cn/vec_c/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0` +
    `&LAYER=vec&STYLE=default&TILEMATRIXSET=c&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${TDT_KEY}`;
const TDT_CVA_URL =
    `http://t{s}.tianditu.gov.cn/cva_c/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0` +
    `&LAYER=cva&STYLE=default&TILEMATRIXSET=c&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${TDT_KEY}`;

// 模拟动画
const FRAME_COUNT = 12;
const FRAME_INTERVAL_MS = 800;
const GRID_RESO = 0.01;
const station = DEFAULT_STATION;

// 真实拼图数据
const MOSAIC_ZIP_URL = 'public/data/Z_OTHE_RADAMOSAIC_20220412000000.bin.zip';

// 数据源与多屏
type DataSource = 'mosaic' | 'simulated';
type ScreenCount = 1 | 2 | 4 | 6;

let currentDataSource: DataSource = 'mosaic';
let currentScreenCount: ScreenCount = 1;

let mosaicRawBuf: ArrayBuffer | null = null;
let mosaicMeta: MosaicMeta | null = null;
let mosaicCurrentLayer = 4;

// 多屏模式：每个屏独立的状态（4屏和6屏会用到这些配置）
const SCREEN_COLORS = ['color-radar', 'color-radar-1', 'color-radar', 'color-radar-1', 'color-radar', 'color-radar-1'];
const SCREEN_LAYERS = [4, 8, 12, 4, 8, 12];   // 默认不同高度层，便于对比

/** 内嵌的色标规则（避免依赖资源引用的解析） */
const RADAR_STOPS: { value: number; stop: number[] }[] = [
    { value: 0,  stop: [0,   255, 255, 0]   },
    { value: 5,  stop: [0,   255, 255]     },
    { value: 10, stop: [0,   157, 255]     },
    { value: 15, stop: [0,   0,   255]     },
    { value: 20, stop: [9,   130, 175]     },
    { value: 25, stop: [0,   255, 0]       },
    { value: 30, stop: [8,   175, 20]      },
    { value: 35, stop: [255, 214, 0]       },
    { value: 40, stop: [255, 152, 0]       },
    { value: 45, stop: [255, 0,   0]       },
    { value: 50, stop: [221, 0,   27]      },
    { value: 55, stop: [188, 0,   54]      },
    { value: 60, stop: [121, 0,   109]     },
    { value: 65, stop: [121, 51,  160]     },
    { value: 70, stop: [195, 163, 212]     },
    { value: 75, stop: [255, 255, 255]     },
];
const RADAR_1_STOPS: { value: number; stop: number[] }[] = [
    { value: 0,  stop: [250, 240, 230, 0]  },
    { value: 5,  stop: [178, 248, 255]     },
    { value: 10, stop: [178, 184, 255]     },
    { value: 15, stop: [125, 37,  205]    },
    { value: 20, stop: [84,  26,  139]     },
    { value: 25, stop: [237, 230, 133]    },
    { value: 30, stop: [205, 198, 115]    },
    { value: 35, stop: [150, 150, 150]    },
    { value: 40, stop: [255, 255, 255]    },
    { value: 45, stop: [170, 255, 255]    },
    { value: 50, stop: [85,  160, 255]    },
    { value: 55, stop: [29,  0,   255]    },
    { value: 60, stop: [126, 229, 91]     },
    { value: 65, stop: [78,  204, 67]     },
    { value: 70, stop: [46,  178, 57]     },
    { value: 75, stop: [30,  153, 61]     },
];

/* ============================================================
 * 2. 引擎初始化 + 模拟数据预生成
 * ============================================================ */

init();

const startTime = new Date();
const scans: PPIScan[] = [];
const grids: GridResult[] = [];

for (let i = 0; i < FRAME_COUNT; i++) {
    const t = new Date(startTime.getTime() - (FRAME_COUNT - 1 - i) * 6 * 60 * 1000);
    const scan = generatePPIScan(station, 0.5, t, i);
    scans.push(scan);
    grids.push(ppiToGrid(scan, GRID_RESO));
}
ensureGridDataOptions(grids[0].gridOptions);

/* ============================================================
 * 3. 工具函数：构造 Provider
 * ============================================================ */

let currentFrame = 0;
let currentColorKey = 'color-radar';
let currentFillMode: 'pixel1' | 'shaded1' | 'bitmap' = 'pixel1';
let currentOpacity = 0.85;

function makeSimProvider(frameIdx: number): Array2DGridDataProvider {
    const g = grids[frameIdx];
    return new Array2DGridDataProvider(g.grid, {
        gridOptions: g.gridOptions,
        undef: UNDEF,
    });
}

function makeMosaicProvider(zIdx: number): Array2DGridDataProvider {
    if (!mosaicMeta || !mosaicRawBuf) {
        throw new Error('mosaic 数据未加载');
    }
    const g = getLayerGrid(mosaicRawBuf, mosaicMeta, zIdx);
    return new Array2DGridDataProvider(g.grid, {
        gridOptions: g.gridOptions,
        undef: MOSAIC_UNDEF,
    });
}

function currentGridResult(): GridResult | null {
    if (currentDataSource === 'mosaic') {
        if (!mosaicMeta || !mosaicRawBuf) return null;
        return getLayerGrid(mosaicRawBuf, mosaicMeta, mosaicCurrentLayer);
    } else {
        return grids[currentFrame];
    }
}

function dbzLevel(dbz: number): string {
    if (dbz < 10) return 'l1';
    if (dbz < 20) return 'l2';
    if (dbz < 30) return 'l3';
    if (dbz < 40) return 'l4';
    if (dbz < 50) return 'l5';
    if (dbz < 60) return 'l6';
    return 'l7';
}

/* ============================================================
 * 4. 屏抽象：封装一个完整的地图视图
 *    - 创建 LMap / 底图 / 雷达图层 / 距离环 / 雷达站
 *    - 提供 update / setDataSource / syncWith 等方法
 * ============================================================ */

interface ScreenOpts {
    containerId: string;
    label: string;          // 屏幕标识，显示在左下角
    initialColorKey: string;
    initialLayer?: number;  // 仅 mosaic 模式
    initialDataSource: DataSource;
}

class RadarScreen {
    el: HTMLElement;
    map: LMap;
    label: string;
    dataSource: DataSource;
    colorKey: string;
    layerIdx: number = 4;   // mosaic 模式的高度层
    radarLayer: LPixelLayer | null = null;
    ringLayer: LGeoJSONLayer | null = null;
    stationLayer: L.LayerGroup | null = null;
    legendEl: HTMLElement;
    legendBarEl: HTMLElement;
    legendLabelsEl: HTMLElement;
    showRing = true;
    showStation = true;

    constructor(opts: ScreenOpts) {
        this.el = document.getElementById(opts.containerId)!;
        this.label = opts.label;
        this.dataSource = opts.dataSource;
        this.colorKey = opts.initialColorKey;
        if (opts.initialLayer !== undefined) this.layerIdx = opts.initialLayer;

        // 创建地图（等经纬投影 EPSG:4326）
        // 重要：Leaflet 内置 L.CRS.EPSG4326 默认 wrapLng=[180,180]，会触发 wrap-around。
        // 需要自定义 CRS 禁用 wrap（wrapLng=null, wrapLat=null）
        const crsNoWrap = L.extend({}, L.CRS.EPSG4326, {
            wrapLng: null,
            wrapLat: null,
        });
        this.map = new LMap(opts.containerId, {
            crs: crsNoWrap,
            fadeAnimation: false,
            zoomControl: false,
            worldCopyJump: false,
            wrap: false,
            minZoom: 1,
            maxZoom: 18,
        }).setView([29.0, 107.0], 7);  // zoom 7 视野约 11.25°×5.625°，覆盖中国中部

        // 缩放控件放左下角
        L.control.zoom({ position: 'bottomleft' }).addTo(this.map);

        // 底图
        L.tileLayer(TDT_VEC_URL, {
            subdomains: TDT_SUBDOMAINS,
            maxZoom: 18,
            pane: consts.customPanes.topmap.name,
        }).addTo(this.map);
        L.tileLayer(TDT_CVA_URL, {
            subdomains: TDT_SUBDOMAINS,
            maxZoom: 18,
            pane: consts.customPanes.topmap.name,
        }).addTo(this.map);

        // 距离环（仅模拟模式有意义）
        const ringGeoJSON = createRadarRangeRingGeoJSON(
            [station.lon, station.lat],
            [50, 100, 150, 200, 230],
            [0, 90, 180, 270],
            [50, 100, 150, 200, 230].map(d => ({ distance: d, angle: 90, value: `${d}km` })),
            128
        );
        this.ringLayer = new LGeoJSONLayer({
            name: '距离环',
            pane: consts.customPanes.feature.name,
        });
        this.ringLayer.setDrawOptions({
            polyline: {
                color: 'rgba(255, 255, 255, 0.7)',
                strokeWidth: 1,
                strokeDashArray: (f: any) => f.geometry?.type === 'LineString' ? [6, 4] : [],
            },
            polygon: {
                fill: false,
                lineStyle: { color: 'rgba(255, 255, 255, 0.7)', strokeWidth: 1 },
            },
            point: {
                size: 0,
                label: [{ text: { data: '$value', color: '#fff', strokeColor: 'rgba(0,0,0,0.7)', strokeWidth: 3, font: '11px 微软雅黑' } }],
            },
        });
        this.ringLayer.setDataSource(new GeoJSONFeatureProvider(ringGeoJSON));

        // 雷达站
        this.stationLayer = L.layerGroup();
        RADAR_STATIONS.forEach(s => {
            const isCurrent = s.id === station.id;
            L.circleMarker([s.lat, s.lon], {
                radius: isCurrent ? 8 : 5,
                color: isCurrent ? '#ffeb3b' : '#fff',
                weight: 2,
                fillColor: isCurrent ? '#ff9800' : '#1976d2',
                fillOpacity: 0.9,
                pane: consts.customPanes.station.name,
            })
                .bindTooltip(
                    `<b>${s.name}</b><br/>波段：${s.band} 波段<br/>海拔：${s.altitude} m<br/>探测半径：${s.radiusKm} km`,
                    { direction: 'top', sticky: true, offset: [0, -8] }
                )
                .addTo(this.stationLayer!);
        });

        // 图例
        this.legendEl = this.el.querySelector('.legend') as HTMLElement;
        this.legendBarEl = this.el.querySelector('.legend-bar') as HTMLElement;
        this.legendLabelsEl = this.el.querySelector('.legend-labels') as HTMLElement;
        this.renderLegend();

        // 鼠标悬停查询
        this.map.on('mousemove', (e: L.LeafletMouseEvent) => this.onMouseMove(e));
        this.map.on('mouseout', () => this.updateCursor(null));
    }

    /** 切换数据源时**销毁旧 radarLayer**并重建（关键：避免 gridOptions 冲突） */
    setDataSource(source: DataSource, layerIdx?: number): void {
        this.dataSource = source;
        if (layerIdx !== undefined) this.layerIdx = layerIdx;

        // 销毁旧 layer
        if (this.radarLayer) {
            this.map.removeLayer(this.radarLayer);
            this.radarLayer = null;
        }

        // 创建新 layer
        this.radarLayer = new LPixelLayer({
            name: `雷达回波-${source}`,
            pane: consts.customPanes.filled.name,
        });

        // 先 addLayer，再 setDataSource：
        // 关键发现 —— 直接 addLayer 会触发 onAdd → _reset → _redraw（不画）。
        // 然后 setDataSource 绑定 gridOptions，再次 _redraw 时正确渲染。
        // 这样避免 setTimeout 延迟导致的"刚显示一会消失"。
        this.map.addLayer(this.radarLayer);

        // 绑定数据
        try {
            if (source === 'mosaic') {
                if (!mosaicMeta || !mosaicRawBuf) throw new Error('mosaic 数据未加载');
                this.radarLayer.setDataSource(makeMosaicProvider(this.layerIdx));
            } else {
                this.radarLayer.setDataSource(makeSimProvider(currentFrame));
            }
        } catch (err) {
            console.error('[screen] 绑定数据失败', err);
            return;
        }

        this.applyStyle();

        // 同步叠加层显隐
        this.applyOverlays();
        this.updateInfoBar();
    }

    /** 仅切换帧（模拟模式）/ 高度层（mosaic 模式），gridOptions 一致，无需重建 */
    setFrame(frameIdx: number): void {
        if (this.dataSource !== 'simulated' || !this.radarLayer) return;
        currentFrame = (frameIdx + FRAME_COUNT) % FRAME_COUNT;
        this.radarLayer.setDataSource(makeSimProvider(currentFrame));
        this.updateInfoBar();
    }

    setLayer(layerIdx: number): void {
        if (this.dataSource !== 'mosaic' || !this.radarLayer) return;
        this.layerIdx = layerIdx;
        try {
            this.radarLayer.setDataSource(makeMosaicProvider(this.layerIdx));
        } catch (err) {
            console.error('[screen] 切换高度层失败', err);
        }
        this.updateInfoBar();
    }

    setColor(colorKey: string): void {
        this.colorKey = colorKey;
        this.applyStyle();
        this.updateInfoBar();
    }

    setOpacity(opacity: number): void {
        currentOpacity = opacity;
        this.applyStyle();
    }

    setShowRing(show: boolean): void {
        this.showRing = show;
        this.applyOverlays();
    }

    setShowStation(show: boolean): void {
        this.showStation = show;
        this.applyOverlays();
    }

    /** 应用当前样式（色标 / 显示模式 / 透明度） */
    applyStyle(): void {
        if (!this.radarLayer) return;
        // 使用内嵌的 IStopRulesOptions，不再依赖资源引用
        // 这是最稳妥的方式，避免 colorKey#res 解析失败
        const inlineStops = (this.colorKey === 'color-radar-1') ? RADAR_1_STOPS : RADAR_STOPS;
        const fillColorValue: any = {
            stops: inlineStops,
            fieldName: '0',
        };
        this.radarLayer.setDrawOptions({
            fillColor: fillColorValue,
            fillMode: GridDataGLFillMode[currentFillMode],
            globalOpacity: currentOpacity,
        });
    }

    applyOverlays(): void {
        if (this.dataSource === 'mosaic') {
            // 真实拼图：距离环和雷达站无意义
            if (this.ringLayer && this.map.hasLayer(this.ringLayer)) this.map.removeLayer(this.ringLayer);
            if (this.stationLayer && this.map.hasLayer(this.stationLayer)) this.map.removeLayer(this.stationLayer);
        } else {
            if (this.ringLayer) {
                if (this.showRing && !this.map.hasLayer(this.ringLayer)) this.map.addLayer(this.ringLayer);
                if (!this.showRing && this.map.hasLayer(this.ringLayer)) this.map.removeLayer(this.ringLayer);
            }
            if (this.stationLayer) {
                if (this.showStation && !this.map.hasLayer(this.stationLayer)) this.map.addLayer(this.stationLayer);
                if (!this.showStation && this.map.hasLayer(this.stationLayer)) this.map.removeLayer(this.stationLayer);
            }
        }
    }

    /** 更新屏顶部的状态条（时间/层/色标名） */
    updateInfoBar(): void {
        const info = this.el.querySelector('.screen-info') as HTMLElement;
        if (!info) return;
        const colorName = this.colorKey === 'color-radar' ? 'radar' :
                          this.colorKey === 'color-radar-1' ? 'radar_1' : this.colorKey;
        if (this.dataSource === 'mosaic' && mosaicMeta) {
            const h = layerHeightKm(mosaicMeta, this.layerIdx);
            info.textContent = `${toBJTimeString(mosaicMeta)} · ${this.label} · 色标 ${colorName} · 第 ${this.layerIdx + 1}/${mosaicMeta.zNum} 层 (${h.toFixed(1)} km)`;
        } else {
            const t = scans[currentFrame].startTime;
            const pad = (n: number) => String(n).padStart(2, '0');
            const timeStr = `${pad(t.getMonth() + 1)}-${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}`;
            info.textContent = `第 ${currentFrame + 1}/${FRAME_COUNT} 帧 · ${timeStr} · ${this.label} · 色标 ${colorName}`;
        }
    }

    onMouseMove(e: L.LeafletMouseEvent): void {
        const { lat, lng } = e.latlng;
        const g = currentGridResult();
        if (!g) {
            this.updateCursor(null);
            return;
        }
        const { xStart, yStart, xDelta, yDelta, xSize, ySize } = g.gridOptions;
        const i = Math.floor((lng - xStart) / xDelta);
        const j = Math.floor((lat - yStart) / yDelta);
        if (i < 0 || i >= xSize || j < 0 || j >= ySize) {
            this.updateCursor(null);
            return;
        }
        const val = g.grid[j * xSize + i];
        const undefVal = currentDataSource === 'mosaic' ? MOSAIC_UNDEF : UNDEF;
        this.updateCursor({ lat, lng, val, undef: undefVal });
    }

    updateCursor(info: { lat: number; lng: number; val: number; undef: number } | null): void {
        const el = this.el.querySelector('.cursor-info') as HTMLElement;
        if (!el) return;
        if (!info) { el.innerHTML = ''; return; }
        const { lat, lng, val, undef } = info;
        const undefHtml = `<span class="ci-label">dBZ</span><span class="ci-val">—</span>`;
        const valHtml = val === undef || isNaN(val)
            ? undefHtml
            : `<span class="ci-label">dBZ</span><span class="ci-val dbz-${dbzLevel(val)}">${val.toFixed(1)}</span>`;
        let radarInfo = '';
        if (currentDataSource === 'simulated') {
            const distKm = haversineDistance(station.lon, station.lat, lng, lat);
            const azDeg = bearing(station.lon, station.lat, lng, lat);
            radarInfo = `<span class="ci-label">距雷达</span><span class="ci-val">${distKm.toFixed(1)} km / ${azDeg.toFixed(0)}°</span>`;
        }
        el.innerHTML =
            `<span class="ci-label">位置</span><span class="ci-val">${lng.toFixed(3)}°E, ${lat.toFixed(3)}°N</span>` +
            radarInfo + valHtml;
    }

    renderLegend(): void {
        const stops: { value: number; color: string }[] = [
            { value: 5,  color: '#00ffff' },
            { value: 10, color: '#009dff' },
            { value: 15, color: '#0000ff' },
            { value: 20, color: '#0982af' },
            { value: 25, color: '#00ff00' },
            { value: 30, color: '#08af14' },
            { value: 35, color: '#ffd600' },
            { value: 40, color: '#ff9800' },
            { value: 45, color: '#ff0000' },
            { value: 50, color: '#dd001b' },
            { value: 55, color: '#bc0036' },
            { value: 60, color: '#79006d' },
            { value: 65, color: '#7933a0' },
            { value: 70, color: '#c3a3d4' },
        ];
        this.legendBarEl.innerHTML = '';
        for (let i = 0; i < stops.length; i++) {
            const s = stops[i];
            const next = stops[i + 1];
            const w = next ? (next.value - s.value) : 5;
            const seg = document.createElement('div');
            seg.className = 'legend-seg';
            seg.style.flex = `${w}`;
            seg.style.background = s.color;
            seg.title = `${s.value}${next ? `-${next.value}` : '+'} dBZ`;
            this.legendBarEl.appendChild(seg);
        }
        this.legendLabelsEl.innerHTML =
            stops.map(s => `<span>${s.value}</span>`).join('') + `<span>75</span>`;
    }
}

/* ============================================================
 * 5. 创建屏幕（1/2/4/6 屏）
 * ============================================================ */

let screens: RadarScreen[] = [];

/** 每个屏的独立配置：数据源/色标/高度层 */
interface PerScreenConfig {
    dataSource: DataSource;
    colorKey: string;
    layer: number;
}
let screenConfigs: PerScreenConfig[] = [];

function screenHTML(idx: number, total: number): string {
    const id = `screen-${idx}`;
    const labels4 = ['左上', '右上', '左下', '右下'];
    const labels6 = ['屏1', '屏2', '屏3', '屏4', '屏5', '屏6'];
    let label: string;
    if (total === 1) label = '主屏';
    else if (total === 2) label = idx === 1 ? '左屏' : '右屏';
    else if (total === 4) label = labels4[idx - 1] || `屏${idx}`;
    else label = labels6[idx - 1] || `屏${idx}`;
    return `
        <div class="screen" id="${id}">
            <div class="screen-label">${label}</div>
            <div class="screen-info">—</div>
            <div class="cursor-info"></div>
            <div class="legend">
                <div class="legend-title">反射率因子 (dBZ)</div>
                <div class="legend-bar"></div>
                <div class="legend-labels"></div>
            </div>
        </div>
    `;
}

function buildScreens(): void {
    // 清理旧 screen
    screens.forEach(s => s.map.remove());
    screens = [];

    const mapContainer = document.getElementById('map-container')!;
    mapContainer.innerHTML = '';
    mapContainer.className = `count-${currentScreenCount}`;

    // 生成 screen HTML
    const htmls: string[] = [];
    for (let i = 1; i <= currentScreenCount; i++) {
        htmls.push(screenHTML(i, currentScreenCount));
    }
    mapContainer.innerHTML = htmls.join('');

    // 初始化每屏独立配置（如果屏数变化则重建）
    if (screenConfigs.length !== currentScreenCount) {
        screenConfigs = [];
        for (let i = 0; i < currentScreenCount; i++) {
            // 第一个屏跟随主控，其他屏用默认值
            if (i === 0) {
                screenConfigs.push({
                    dataSource: currentDataSource,
                    colorKey: currentColorKey,
                    layer: mosaicCurrentLayer,
                });
            } else {
                screenConfigs.push({
                    dataSource: i % 2 === 0 ? 'mosaic' : 'simulated',
                    colorKey: SCREEN_COLORS[i % SCREEN_COLORS.length],
                    layer: SCREEN_LAYERS[i % SCREEN_LAYERS.length],
                });
            }
        }
    } else {
        // 屏数未变，但数据源可能改了，更新第 1 屏
        screenConfigs[0] = {
            dataSource: currentDataSource,
            colorKey: currentColorKey,
            layer: mosaicCurrentLayer,
        };
    }

    // 创建 RadarScreen 实例
    // 关键：innerHTML 后浏览器还没 layout，立即创建 LMap 时容器尺寸为 0，
    // 导致 leaflet-container 为 0 尺寸，tileLayer 加载了但不显示（右屏空白）。
    // 用 requestAnimationFrame 延迟到 layout 完成后再创建 LMap。
    requestAnimationFrame(() => {
        for (let i = 0; i < currentScreenCount; i++) {
            const cfg = screenConfigs[i];
            const idx = i + 1;
            const label = (() => {
                const el = document.querySelector(`#screen-${idx} .screen-label`)!;
                return el.textContent || `屏${idx}`;
            })();
            const s = new RadarScreen({
                containerId: `screen-${idx}`,
                label,
                initialColorKey: cfg.colorKey,
                initialLayer: cfg.layer,
                initialDataSource: cfg.dataSource,
            });
            s.map.invalidateSize();
            s.setDataSource(cfg.dataSource, cfg.layer);
            screens.push(s);
        }
        // 渲染多屏独立配置 UI
        renderScreenConfigUI();
    });

    // 注：多屏模式下不强制视图同步，让用户独立查看不同区域
    // （之前用 setupMapSync 同步，但 move 事件互相干扰导致双屏 wrap-around 显示整个地球）

    // 2 屏时启用可拖动分隔条
    if (currentScreenCount === 2) {
        const s1 = document.getElementById('screen-1')!;
        const s2 = document.getElementById('screen-2')!;
        // 用 flex-direction: row 默认布局，加一个 splitter 元素
        const splitter = document.createElement('div');
        splitter.className = 'splitter';
        splitter.id = 'splitter';
        s1.parentNode!.insertBefore(splitter, s2);
        let dragging = false;
        splitter.addEventListener('mousedown', (e) => {
            dragging = true;
            splitter.classList.add('dragging');
            e.preventDefault();
        });
        window.addEventListener('mousemove', (e) => {
            if (!dragging) return;
            const rect = mapContainer.getBoundingClientRect();
            const x = e.clientX - rect.left;
            let leftPct = Math.max(10, Math.min(90, (x / rect.width) * 100));
            s1.style.flex = `${leftPct}`;
            s2.style.flex = `${100 - leftPct}`;
            screens[0]?.map.invalidateSize();
            screens[1]?.map.invalidateSize();
        });
        window.addEventListener('mouseup', () => {
            if (dragging) {
                dragging = false;
                splitter.classList.remove('dragging');
            }
        });
    }
}

/* ============================================================
 * 6. 视图同步（双屏模式）
 * ============================================================ */

function setupMapSync(mapA: LMap, mapB: LMap): void {
    let syncing = false;
    const syncTo = (from: L.Map, to: L.Map) => {
        if (syncing) return;
        syncing = true;
        to.setView(from.getCenter(), from.getZoom(), { animate: false });
        syncing = false;
    };
    mapA.on('move', () => syncTo(mapA, mapB));
    mapA.on('zoom', () => syncTo(mapA, mapB));
    mapB.on('move', () => syncTo(mapB, mapA));
    mapB.on('zoom', () => syncTo(mapB, mapA));
}

/* ============================================================
 * 7. UI 控件事件绑定
 * ============================================================ */

// 数据源切换
document.querySelectorAll<HTMLInputElement>('input[name="data-source"]').forEach(input => {
    input.addEventListener('change', async () => {
        const src = input.value as DataSource;
        if (src === currentDataSource) return;
        pause();
        currentDataSource = src;
        if (src === 'mosaic') {
            if (!mosaicMeta || !mosaicRawBuf) {
                try {
                    const r = await loadMosaicFromZip(MOSAIC_ZIP_URL);
                    mosaicRawBuf = r.rawBuf;
                    mosaicMeta = r.meta;
                    const layerSlider = document.getElementById('layer-slider') as HTMLInputElement;
                    layerSlider.max = String(mosaicMeta.zNum - 1);
                } catch (err) {
                    console.error('加载 mosaic 失败', err);
                    return;
                }
            }
        }
        if (screens.length > 0) {
            // 数据源切换只影响主屏（第 1 屏），其他屏各自独立
            if (screenConfigs[0]) {
                screenConfigs[0].dataSource = currentDataSource;
                screenConfigs[0].layer = mosaicCurrentLayer;
            }
            if (screens[0]) screens[0].setDataSource(currentDataSource, mosaicCurrentLayer);
            renderScreenConfigUI();
        }
        updateUIVisibility();
    });
});

// 高度层切换（仅 mosaic 模式，所有屏同步）
const layerSlider = document.getElementById('layer-slider') as HTMLInputElement;
layerSlider.addEventListener('input', () => {
    mosaicCurrentLayer = parseInt(layerSlider.value, 10);
    for (const s of screens) s.setLayer(mosaicCurrentLayer);
});

// 多屏模式切换
const screenModeSelect = document.getElementById('screen-mode') as HTMLSelectElement;
screenModeSelect.addEventListener('change', () => {
    pause();
    const newCount = parseInt(screenModeSelect.value, 10) as ScreenCount;
    if (newCount === currentScreenCount) return;
    currentScreenCount = newCount;
    buildScreens();
    updateUIVisibility();
});

// 色标切换（所有屏共用）
document.querySelectorAll<HTMLInputElement>('input[name="color-scheme"]').forEach(input => {
    input.addEventListener('change', () => {
        if (input.checked) {
            currentColorKey = input.value;
            for (const s of screens) s.setColor(currentColorKey);
        }
    });
});

// 显示模式（所有屏共用）
document.querySelectorAll<HTMLInputElement>('input[name="fill-mode"]').forEach(input => {
    input.addEventListener('change', () => {
        currentFillMode = input.value as 'pixel1' | 'shaded1' | 'bitmap';
        for (const s of screens) s.applyStyle();
    });
});

// 透明度（所有屏共用）
const opacitySlider = document.getElementById('opacity-slider') as HTMLInputElement;
const opacityValue = document.getElementById('opacity-value')!;
opacitySlider.addEventListener('input', () => {
    const v = parseFloat(opacitySlider.value);
    opacityValue.textContent = v.toFixed(2);
    for (const s of screens) s.setOpacity(v);
});

// 距离环 / 雷达站（所有屏共用）
const ringToggle = document.getElementById('ring-toggle') as HTMLInputElement;
ringToggle.addEventListener('change', () => {
    for (const s of screens) s.setShowRing(ringToggle.checked);
});
const stationToggle = document.getElementById('station-toggle') as HTMLInputElement;
stationToggle.addEventListener('change', () => {
    for (const s of screens) s.setShowStation(stationToggle.checked);
});

function updateUIVisibility(): void {
    const isMosaic = currentDataSource === 'mosaic';
    const isMulti = currentScreenCount > 1;
    document.querySelectorAll('.sim-only').forEach(el => {
        (el as HTMLElement).style.display = isMosaic ? 'none' : '';
    });
    document.querySelectorAll('.mosaic-only').forEach(el => {
        (el as HTMLElement).style.display = isMosaic ? '' : 'none';
    });
    // multi-only: 多屏时显示（之前逻辑写反了）
    document.querySelectorAll('.multi-only').forEach(el => {
        (el as HTMLElement).style.display = isMulti ? '' : 'none';
    });
    // 多屏配置区域：屏数 > 1 时显示
    const cfgSection = document.getElementById('screens-config-section');
    if (cfgSection) {
        cfgSection.style.display = isMulti ? '' : 'none';
    }
}

/** 渲染多屏独立配置 UI（屏数据源切换） */
function renderScreenConfigUI(): void {
    const container = document.getElementById('screens-config-list');
    if (!container) return;
    container.innerHTML = '';
    for (let i = 0; i < screenConfigs.length; i++) {
        const cfg = screenConfigs[i];
        const row = document.createElement('div');
        row.className = 'screen-config-row';
        const labels = ['主屏', '屏2', '屏3', '屏4', '屏5', '屏6'];
        const name = labels[i] || `屏${i + 1}`;
        const dataSourceOptions = [
            `<option value="mosaic" ${cfg.dataSource === 'mosaic' ? 'selected' : ''}>真实拼图</option>`,
            `<option value="simulated" ${cfg.dataSource === 'simulated' ? 'selected' : ''}>模拟PPI</option>`,
        ].join('');
        row.innerHTML = `
            <span class="name">${name}</span>
            <select data-screen-idx="${i}" class="screen-data-source-select">${dataSourceOptions}</select>
        `;
        container.appendChild(row);
    }
    // 绑定事件
    container.querySelectorAll<HTMLSelectElement>('.screen-data-source-select').forEach(sel => {
        sel.addEventListener('change', () => {
            const idx = parseInt(sel.dataset.screenIdx!, 10);
            const newSource = sel.value as DataSource;
            if (screenConfigs[idx]) {
                screenConfigs[idx].dataSource = newSource;
            }
            const screen = screens[idx];
            if (screen) {
                screen.setDataSource(newSource, screen.layerIdx);
            }
        });
    });
}

/* ============================================================
 * 8. 动画播放（仅 simulated 模式）
 * ============================================================ */

let playTimer: number | null = null;
const playBtn = document.getElementById('play-btn')!;
const frameSlider = document.getElementById('frame-slider') as HTMLInputElement;
const speedSelect = document.getElementById('speed-select') as HTMLSelectElement;

function play(): void {
    if (currentDataSource !== 'simulated') return;
    if (playTimer !== null) return;
    playBtn.textContent = '⏸ 暂停';
    playTimer = window.setInterval(() => {
        const next = (currentFrame + 1) % FRAME_COUNT;
        for (const s of screens) s.setFrame(next);
        frameSlider.value = String(next);
    }, FRAME_INTERVAL_MS / parseFloat(speedSelect.value));
}

function pause(): void {
    if (playTimer !== null) {
        clearInterval(playTimer);
        playTimer = null;
    }
    playBtn.textContent = '▶ 播放';
}

playBtn.addEventListener('click', () => {
    if (playTimer !== null) pause(); else play();
});

frameSlider.addEventListener('input', () => {
    pause();
    const idx = parseInt(frameSlider.value, 10);
    for (const s of screens) s.setFrame(idx);
});

speedSelect.addEventListener('change', () => {
    if (playTimer !== null) { pause(); play(); }
});

/* ============================================================
 * 9. 启动
 * ============================================================ */

async function bootstrap(): Promise<void> {
    await resourceService.loadResourceFromConfigPath('demos/styles/radar.config.json');

    // 加载 mosaic
    try {
        const r = await loadMosaicFromZip(MOSAIC_ZIP_URL);
        mosaicRawBuf = r.rawBuf;
        mosaicMeta = r.meta;
        layerSlider.max = String(mosaicMeta.zNum - 1);
        layerSlider.value = String(mosaicCurrentLayer);
    } catch (err) {
        console.error('加载 mosaic 失败，回退到模拟模式', err);
        currentDataSource = 'simulated';
        const r = document.querySelector('input[name="data-source"][value="mosaic"]') as HTMLInputElement;
        if (r) r.disabled = true;
        const r2 = document.querySelector('input[name="data-source"][value="simulated"]') as HTMLInputElement;
        if (r2) r2.checked = true;
    }

    buildScreens();
    renderScreenConfigUI();   // 多屏独立配置 UI
    updateUIVisibility();
}

bootstrap();
