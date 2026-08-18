/**
 * Micaps 131 / SWAN 3DREF 雷达三维拼图数据加载器
 * ============================================================
 *
 * 解析中国气象局 SWAN 系统输出的全国/区域雷达三维拼图二进制格式。
 *
 * 文件格式（基于实测样本 Z_OTHE_RADAMOSAIC_20220412000000.bin 反推）：
 *
 *   文件头（1024 字节）：
 *     偏移 0x00  char[17]  dataName = "diamond 131 3DREF"
 *     偏移 0x32  char[8]   version  = "SWAN"
 *     偏移 0x3A  char[6]   subver   = "1.0"
 *     偏移 0x42  int16[5]  year, month, day, hour, minute  (UTC)
 *     偏移 0x4C  int16[5]  interval, xNum, yNum, zNum, radarCount
 *     偏移 0x56  padding[2]
 *     偏移 0x58  float32[7] startLon, startLat, centerLon, centerLat, xReso, yReso, zReso(km)
 *
 *   数据体（xNum * yNum * zNum 字节，单字节/格点）：
 *     存储顺序 [z][y][x]，y 从北（startLat）向南递减
 *     值 = dBZ（0 = 无回波，有效范围 5~75 dBZ，个别 192 = 缺测标记）
 */

import JSZip from 'jszip';
import { ensureGridDataOptions } from 'quickearth';
import type { GridResult } from './radar-data';

export interface MosaicMeta {
    dataName: string;
    version: string;
    year: number;
    month: number;
    day: number;
    hour: number;     // UTC
    minute: number;
    interval: number; // 分钟
    xNum: number;
    yNum: number;
    zNum: number;
    radarCount: number;
    startLon: number;
    startLat: number;  // 北边界
    centerLon: number;
    centerLat: number;
    xReso: number;
    yReso: number;
    zReso: number;     // km
}

/** 缺测值标记（与 radar-data.ts 保持一致，QE 默认 999999） */
export const MOSAIC_UNDEF = 999999;

/** 解析文件头 */
function parseHeader(buf: ArrayBuffer): MosaicMeta {
    const dv = new DataView(buf, 0, 1024);

    // 字符串字段
    const dec = new TextDecoder('ascii');
    const dataName = dec.decode(new Uint8Array(buf, 0, 17)).replace(/\0+$/, '');
    const version = dec.decode(new Uint8Array(buf, 0x32, 8)).replace(/\0+$/, '');
    const subver = dec.decode(new Uint8Array(buf, 0x3a, 6)).replace(/\0+$/, '');

    // int16 字段（偏移 0x42）
    const year = dv.getInt16(0x42, true);
    const month = dv.getInt16(0x44, true);
    const day = dv.getInt16(0x46, true);
    const hour = dv.getInt16(0x48, true);
    const minute = dv.getInt16(0x4a, true);
    const interval = dv.getInt16(0x4c, true);
    const xNum = dv.getInt16(0x4e, true);
    const yNum = dv.getInt16(0x50, true);
    const zNum = dv.getInt16(0x52, true);
    const radarCount = dv.getInt16(0x54, true);

    // float32 字段（偏移 0x58）
    const startLon = dv.getFloat32(0x58, true);
    const startLat = dv.getFloat32(0x5c, true);
    const centerLon = dv.getFloat32(0x60, true);
    const centerLat = dv.getFloat32(0x64, true);
    const xReso = dv.getFloat32(0x68, true);
    const yReso = dv.getFloat32(0x6c, true);
    const zReso = dv.getFloat32(0x70, true);

    return {
        dataName, version: `${version} ${subver}`.trim(),
        year, month, day, hour, minute, interval,
        xNum, yNum, zNum, radarCount,
        startLon, startLat, centerLon, centerLat,
        xReso, yReso, zReso,
    };
}

/** 提取指定高度层的数据为一维数组（行优先，y 从北到南） */
function extractLayer(
    dataBuf: Uint8Array,
    meta: MosaicMeta,
    zIdx: number
): GridResult {
    const { xNum, yNum, zNum, startLon, startLat, xReso, yReso } = meta;
    const layerSize = xNum * yNum;
    const layerStart = zIdx * layerSize;

    // 数据值：0 = 无回波 → 映射为缺测；其他值 = dBZ
    // 个别 192 等异常值也视为缺测；值 > 100 也视为异常
    const grid = new Array<number>(layerSize);
    for (let i = 0; i < layerSize; i++) {
        const v = dataBuf[layerStart + i];
        if (v === 0 || v >= 100) {
            grid[i] = MOSAIC_UNDEF;
        } else {
            grid[i] = v;  // 直接是 dBZ
        }
    }

    const gridOptions = {
        xStart: startLon,
        xDelta: xReso,
        xSize: xNum,
        yStart: startLat,        // 北边界
        yDelta: -yReso,          // 从北向南
        ySize: yNum,
    };

    // 关键：调用 ensureGridDataOptions 补全/校验参数
    ensureGridDataOptions(gridOptions);

    return {
        grid,
        gridOptions,
    };
}

/** 从 zip 文件加载并解析 */
export async function loadMosaicFromZip(zipUrl: string): Promise<{
    meta: MosaicMeta;
    rawBuf: ArrayBuffer;
}> {
    const resp = await fetch(zipUrl);
    const zipBuf = await resp.arrayBuffer();
    const zip = await JSZip.loadAsync(zipBuf);
    // 取第一个 .bin 文件
    const binName = Object.keys(zip.files).find(n => n.endsWith('.bin'));
    if (!binName) throw new Error('zip 中未找到 .bin 文件');
    const binEntry = zip.files[binName];
    const rawBuf = await binEntry.async('arraybuffer');
    const meta = parseHeader(rawBuf);
    return { meta, rawBuf };
}

/** 从已加载的 buffer 提取指定高度层 */
export function getLayerGrid(rawBuf: ArrayBuffer, meta: MosaicMeta, zIdx: number): GridResult {
    // 数据体从偏移 1024 开始
    const dataBuf = new Uint8Array(rawBuf, 1024);
    return extractLayer(dataBuf, meta, zIdx);
}/** 把 UTC 时间转北京时间字符串 */
export function toBJTimeString(meta: MosaicMeta): string {
    let h = meta.hour + 8;
    let d = meta.day;
    if (h >= 24) { h -= 24; d += 1; }
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${meta.year}-${pad(meta.month)}-${pad(d)} ${pad(h)}:${pad(meta.minute)}`;
}

/** 计算第 zIdx 层对应的高度 (km) */
export function layerHeightKm(meta: MosaicMeta, zIdx: number): number {
    // 首层高度 1km，层间距 zReso km
    return 1 + zIdx * meta.zReso;
}
