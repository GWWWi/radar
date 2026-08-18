"""诊断脚本：提取 SWAN 3DREF 第 4 层数据，看回波分布"""
import struct
import os

bin_path = r'C:\Users\fangbo\AppData\Local\Temp\radar_test\Z_OTHE_RADAMOSAIC_20220412000000.bin'

with open(bin_path, 'rb') as f:
    f.seek(0x42)
    year, month, day, hour, minute = struct.unpack('<5h', f.read(10))
    interval, xNum, yNum, zNum, radarCount = struct.unpack('<5h', f.read(10))
    f.seek(0x02)  # padding
    f.read(2)
    startLon, startLat, centerLon, centerLat, xReso, yReso, zReso = struct.unpack('<7f', f.read(28))

print(f'网格: {xNum} x {yNum} x {zNum}')
print(f'覆盖: {startLon}-{startLon+xNum*xReso:.1f}E, {startLat-yNum*yReso:.1f}-{startLat}N')
print(f'分辨率: {xReso}°')

with open(bin_path, 'rb') as f:
    f.seek(1024)
    data = f.read()

layer_size = xNum * yNum

# 逐层统计非零值数量，找有回波的层
print('\n每层非零值数量:')
for z in range(zNum):
    layer = data[z*layer_size : (z+1)*layer_size]
    nz = sum(1 for v in layer if v > 0)
    if nz > 0:
        maxv = max(v for v in layer if v > 0)
        h = 1 + z * zReso
        print(f'  z={z:2d} ({h:.1f}km): {nz:8d} 个非零格点, 最大值={maxv}')

# 看第 4 层（3km）的回波位置
print(f'\n=== 第 4 层（3km）回波位置样本 ===')
z4 = data[4*layer_size : 5*layer_size]
hits = []
for i, v in enumerate(z4):
    if v > 30:
        y = i // xNum
        x = i % xNum
        lon = startLon + x * xReso
        lat = startLat - y * yReso
        hits.append((lon, lat, v))

print(f'第 4 层 dBZ>30 的格点数: {len(hits)}')
if hits:
    for h in hits[:10]:
        print(f'  ({h[0]:.2f}°E, {h[1]:.2f}°N) = {h[2]} dBZ')
    lons = [h[0] for h in hits]
    lats = [h[1] for h in hits]
    print(f'  经度范围: {min(lons):.2f}-{max(lons):.2f}')
    print(f'  纬度范围: {min(lats):.2f}-{max(lats):.2f}')
