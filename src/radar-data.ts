/**
 * 雷达数据模拟与坐标转换工具
 * ============================================
 *
 * 本模块负责生成模拟的单站 PPI 雷达扫描数据（径向极坐标），
 * 并将其转换为等经纬度格点数据，供 QuickEarth 的 LPixelLayer 渲染。
 *
 * 核心流程：
 *   generatePPIScan() → 极坐标径向数据 (azimuth × range)
 *        ↓
 *   ppiToGrid()       → 等经纬度一维数组 + gridOptions
 *        ↓
 *   new Array2DGridDataProvider(arr, { gridOptions, undef })
 *
 * 关键概念：
 *   - PPI (Plan Position Indicator)：平面位置显示，雷达固定仰角绕垂直轴扫描一圈，
 *     输出以雷达为中心的极坐标数据，方位角 0° = 正北，顺时针增加。
 *   - dBZ：雷达反射率因子（分贝Z），常用范围 0~75，>40 dBZ 通常对应强对流。
 *   - 距离库（range gate）：径向上的一段距离（如 500m 或 1km），是 PPI 数据的最小距离单元。
 */

/** 单个雷达站的元信息 */
export interface RadarStation {
    id: string;
    name: string;
    lon: number;            // 经度
    lat: number;            // 纬度
    altitude: number;       // 海拔高度 (m)
    radiusKm: number;       // 最大探测半径 (km)
    band: 'S' | 'C' | 'X';  // 波段
}

/** 一次 PPI 扫描的完整数据 */
export interface PPIScan {
    station: RadarStation;
    elevation: number;        // 仰角 (°)
    azimuthCount: number;     // 方位数（典型 360，每 1°）
    rangeGateCount: number;   // 距离库数
    rangeGateSize: number;    // 单个距离库长度 (km)
    /** 径向数据，长度 = azimuthCount * rangeGateCount，行优先：azimuth 行 × range 列；单位 dBZ；缺测用 NaN */
    data: Float32Array;
    /** 扫描开始时间 */
    startTime: Date;
}

/** ppiToGrid 的输出 */
export interface GridResult {
    /** 一维数组，长度 = xSize * ySize，行优先（行 0 = yStart 北边界 → 向南）；缺测值用 UNDEF */
    grid: number[];
    /** QuickEarth 的格点元信息 */
    gridOptions: {
        xStart: number;
        xDelta: number;
        xSize: number;
        yStart: number;
        yDelta: number;
        ySize: number;
    };
}

/** 缺测值：QE 默认 999999，对应 Array2DGridDataProvider 的默认 undef */
export const UNDEF = 999999;

/* ===========================================================
 * 球面几何工具（Haversine 公式）
 * =========================================================== */

const EARTH_RADIUS_KM = 6371.0;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/** 两点球面距离 (km) */
export function haversineDistance(
    lon1: number, lat1: number,
    lon2: number, lat2: number
): number {
    const dLat = (lat2 - lat1) * DEG2RAD;
    const dLon = (lon2 - lon1) * DEG2RAD;
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) *
        Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** 计算从 (lon1, lat1) 到 (lon2, lat2) 的方位角 (°，正北=0，顺时针) */
export function bearing(
    lon1: number, lat1: number,
    lon2: number, lat2: number
): number {
    const φ1 = lat1 * DEG2RAD;
    const φ2 = lat2 * DEG2RAD;
    const Δλ = (lon2 - lon1) * DEG2RAD;
    const y = Math.sin(Δλ) * Math.cos(φ2);
    const x = Math.cos(φ1) * Math.sin(φ2) -
        Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
    return (Math.atan2(y, x) * RAD2DEG + 360) % 360;
}

/* ===========================================================
 * 值噪声（用于回波纹理）
 * =========================================================== */

/** 简单的整型 hash */
function hashInt(a: number, b: number, seed: number): number {
    let h = (a * 374761393 + b * 668265263 + seed * 1274126177) | 0;
    h = (h ^ (h >>> 13)) * 1274126177;
    h = h | 0;
    return ((h >>> 0) / 0xffffffff);
}

/** 二维值噪声，返回 [0,1] */
function valueNoise(x: number, y: number, seed: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    // smoothstep 平滑
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = hashInt(xi, yi, seed);
    const b = hashInt(xi + 1, yi, seed);
    const c = hashInt(xi, yi + 1, seed);
    const d = hashInt(xi + 1, yi + 1, seed);
    return (a * (1 - u) + b * u) * (1 - v) +
        (c * (1 - u) + d * u) * v;
}

/** 多次叠加的分形噪声 */
function fbm(x: number, y: number, seed: number, octaves = 3): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    for (let i = 0; i < octaves; i++) {
        sum += amp * valueNoise(x * freq, y * freq, seed + i * 17);
        freq *= 2;
        amp *= 0.5;
    }
    return sum;
}

/* ===========================================================
 * PPI 扫描模拟
 * =========================================================== */

/** 模拟对流回波团（每个团块有中心位置、半径、峰值强度、随时间的移动方向） */
interface StormCell {
    dist: number;     // 中心距雷达距离 (km)
    az: number;       // 中心方位 (°)
    size: number;     // 团块大小 (km，σ)
    peak: number;     // 峰值 dBZ
    driftDist: number; // 每帧距离漂移 (km)
    driftAz: number;   // 每帧方位漂移 (°)
}

/** 默认的几个对流回波团（用真实场景中典型的强对流参数） */
const DEFAULT_STORMS: StormCell[] = [
    { dist: 80,  az: 45,  size: 22, peak: 58, driftDist: 1.5,  driftAz: 0.4 },
    { dist: 130, az: 120, size: 28, peak: 62, driftDist: 1.0,  driftAz: -0.3 },
    { dist: 60,  az: 220, size: 18, peak: 48, driftDist: -1.2, driftAz: 0.5 },
    { dist: 160, az: 300, size: 32, peak: 52, driftDist: 0.8,  driftAz: -0.2 },
];

/**
 * 生成一次 PPI 扫描的模拟数据
 *
 * @param station   雷达站
 * @param elevation 仰角 (°)，目前仅用于元信息，未参与电磁波折射计算
 * @param startTime 扫描开始时间
 * @param frameIndex 时序帧索引，用于让回波随时间移动
 */
export function generatePPIScan(
    station: RadarStation,
    elevation = 0.5,
    startTime = new Date(),
    frameIndex = 0
): PPIScan {
    const azimuthCount = 360;
    const rangeGateSize = 0.5;                                  // 500 m
    const rangeGateCount = Math.floor(station.radiusKm / rangeGateSize);
    const data = new Float32Array(azimuthCount * rangeGateCount);

    // 让回波团随帧漂移
    const storms: StormCell[] = DEFAULT_STORMS.map(s => ({
        ...s,
        dist: s.dist + s.driftDist * frameIndex,
        az: s.az + s.driftAz * frameIndex,
    }));

    for (let az = 0; az < azimuthCount; az++) {
        for (let r = 0; r < rangeGateCount; r++) {
            const dist = r * rangeGateSize;
            let dbz = 0;

            // 累加每个回波团的二维高斯贡献
            // 切向距离 = 方位角差 × 弧长 ≈ dAz * (π/180) * dist
            for (const s of storms) {
                let dAz = ((az - s.az + 540) % 360) - 180;
                const tangential = dAz * DEG2RAD * dist;
                const radial = dist - s.dist;
                const d2 = tangential * tangential + radial * radial;
                const sigma2 = s.size * s.size;
                dbz += Math.exp(-d2 / (2 * sigma2)) * s.peak;
            }

            // 纹理噪声：用方位×距离做坐标，让回波内部有"胞状"结构
            const noise = (fbm(az * 0.08, r * 0.05, 42 + frameIndex * 3, 3) - 0.5) * 18;
            dbz += noise;

            // 距离衰减（远处灵敏度下降）
            const rangeFactor = Math.max(0, 1 - (dist / station.radiusKm) * 0.4);
            dbz *= rangeFactor;

            // 阈值化：低于 5 dBZ 视为无回波；上限 75 dBZ
            data[az * rangeGateCount + r] = dbz < 5 ? NaN : Math.min(75, Math.max(0, dbz));
        }
    }

    return {
        station,
        elevation,
        azimuthCount,
        rangeGateCount,
        rangeGateSize,
        data,
        startTime,
    };
}

/* ===========================================================
 * PPI 极坐标 → 等经纬度格点
 * =========================================================== */

/**
 * 将一次 PPI 扫描重采样为等经纬度格点（用于 LPixelLayer 渲染）
 *
 * 实现：对每个目标格点，反算其相对雷达中心的距离/方位，
 * 然后在 PPI 极坐标网格上做 (方位, 距离) 双线性插值。
 *
 * @param scan      PPI 扫描数据
 * @param gridReso  目标格点分辨率 (°)，默认 0.01° (~1km)
 */
export function ppiToGrid(scan: PPIScan, gridReso = 0.01): GridResult {
    const { station, azimuthCount, rangeGateCount, rangeGateSize, data } = scan;
    const maxRange = station.radiusKm;

    // 雷达覆盖范围对应的外接经纬度矩形
    const latKmPerDeg = 111.0;
    const lonKmPerDeg = 111.0 * Math.cos(station.lat * DEG2RAD);
    const dLat = maxRange / latKmPerDeg;
    const dLon = maxRange / lonKmPerDeg;

    const xStart = station.lon - dLon;          // 西边界
    const xEnd = station.lon + dLon;            // 东边界
    const yStart = station.lat + dLat;          // 北边界（QE 约定 yStart = 北）
    const yEnd = station.lat - dLat;            // 南边界

    const xSize = Math.round((xEnd - xStart) / gridReso);
    const ySize = Math.round((yStart - yEnd) / gridReso);

    const grid = new Array<number>(xSize * ySize).fill(UNDEF);

    for (let j = 0; j < ySize; j++) {
        const lat = yStart - j * gridReso;       // 从北向南
        for (let i = 0; i < xSize; i++) {
            const lon = xStart + i * gridReso;
            const dist = haversineDistance(station.lon, station.lat, lon, lat);
            if (dist > maxRange) {
                // 圆形探测范围外的格点保持缺测
                continue;
            }
            const az = bearing(station.lon, station.lat, lon, lat);
            const azIdx = az / 360 * azimuthCount;
            const rIdx = dist / rangeGateSize;

            // 双线性插值（方位 × 距离）
            const az0 = Math.floor(azIdx) % azimuthCount;
            const az1 = (az0 + 1) % azimuthCount;
            const fa = azIdx - Math.floor(azIdx);
            const r0 = Math.floor(rIdx);
            const r1 = Math.min(rangeGateCount - 1, r0 + 1);
            const fr = rIdx - r0;

            if (r0 < 0 || r0 >= rangeGateCount) continue;

            const v00 = data[az0 * rangeGateCount + r0];
            const v01 = data[az0 * rangeGateCount + r1];
            const v10 = data[az1 * rangeGateCount + r0];
            const v11 = data[az1 * rangeGateCount + r1];
            // 缺测点（NaN）不参与插值，直接判为缺测，避免回波边缘出现伪影
            if (isNaN(v00) || isNaN(v01) || isNaN(v10) || isNaN(v11)) continue;

            const v =
                v00 * (1 - fa) * (1 - fr) + v01 * (1 - fa) * fr +
                v10 * fa * (1 - fr) + v11 * fa * fr;
            grid[j * xSize + i] = v;
        }
    }

    return {
        grid,
        gridOptions: {
            xStart,
            xDelta: gridReso,
            xSize,
            yStart,
            yDelta: -gridReso,  // 从北向南，yDelta 为负
            ySize,
        },
    };
}

/* ===========================================================
 * 预置雷达站
 * =========================================================== */

/** 几个真实存在的气象雷达站（仅经纬度用于演示，参数为典型值） */
export const RADAR_STATIONS: RadarStation[] = [
    { id: 'NJ', name: '南京雷达',   lon: 118.84, lat: 32.19, altitude: 50,  radiusKm: 230, band: 'S' },
    { id: 'SH', name: '上海雷达',   lon: 121.43, lat: 31.17, altitude: 30,  radiusKm: 230, band: 'S' },
    { id: 'HF', name: '合肥雷达',   lon: 117.27, lat: 31.78, altitude: 100, radiusKm: 230, band: 'S' },
    { id: 'HZ', name: '杭州雷达',   lon: 120.16, lat: 30.25, altitude: 50,  radiusKm: 230, band: 'S' },
];

/** 默认演示用单站 */
export const DEFAULT_STATION = RADAR_STATIONS[0];
