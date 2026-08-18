"""用 Node 模拟前端环境验证 mosaic 数据解析后的 gridOptions 是否有 NaN"""
import struct
import sys
import os

bin_path = r'C:\Users\fangbo\AppData\Local\Temp\radar_test\Z_OTHE_RADAMOSAIC_20220412000000.bin'

with open(bin_path, 'rb') as f:
    header = f.read(1024)

# 模拟前端的 parseHeader
import struct

# 偏移 0x42 起 int16
year, month, day, hour, minute = struct.unpack_from('<5h', header, 0x42)
interval, xNum, yNum, zNum, radarCount = struct.unpack_from('<5h', header, 0x4C)
# 0x56 = 2 字节 padding
startLon, startLat, centerLon, centerLat, xReso, yReso, zReso = struct.unpack_from('<7f', header, 0x58)

print(f'原始解析结果:')
print(f'  startLon = {startLon} (raw bytes: {header[0x58:0x5C].hex()})')
print(f'  startLat = {startLat} (raw bytes: {header[0x5C:0x60].hex()})')
print(f'  centerLon = {centerLon}')
print(f'  centerLat = {centerLat}')
print(f'  xReso = {xReso}')
print(f'  yReso = {yReso}')
print(f'  zReso = {zReso}')
print(f'  xNum = {xNum}, yNum = {yNum}, zNum = {zNum}')

# 构造 gridOptions
gridOptions = {
    'xStart': startLon,
    'xDelta': xReso,
    'xSize': xNum,
    'yStart': startLat,
    'yDelta': -yReso,  # 负
    'ySize': yNum,
}

print(f'\ngridOptions:')
for k, v in gridOptions.items():
    has_nan = '❌ NaN!' if isinstance(v, float) and (v != v) else '✓'
    print(f'  {k} = {v} {has_nan}')

# 计算覆盖范围
xEnd = gridOptions['xStart'] + gridOptions['xDelta'] * gridOptions['xSize']
yEnd = gridOptions['yStart'] + gridOptions['yDelta'] * gridOptions['ySize']
print(f'\n覆盖范围:')
print(f'  经度 {gridOptions["xStart"]:.4f} - {xEnd:.4f}')
print(f'  纬度 {yEnd:.4f} - {gridOptions["yStart"]:.4f}')

# 检查任何字段是否为 NaN
all_good = True
for k, v in gridOptions.items():
    if isinstance(v, float) and v != v:
        print(f'❌ 字段 {k} 是 NaN！')
        all_good = False
    if v is None:
        print(f'❌ 字段 {k} 是 null/undefined！')
        all_good = False

if all_good:
    print('\n✅ 所有 gridOptions 字段都有效，无 NaN')

# 模拟数据值
with open(bin_path, 'rb') as f:
    f.seek(1024)
    data = f.read()

layer_size = xNum * yNum
z4 = data[4*layer_size : 5*layer_size]

# 统计
valid = [v for v in z4 if v > 0 and v < 200]
print(f'\n第 4 层统计:')
print(f'  总格点: {layer_size}')
print(f'  有效值 (>0, <200): {len(valid)}')
print(f'  范围: {min(valid) if valid else "N/A"} - {max(valid) if valid else "N/A"}')

# 检查第 4 层第 0 行 (y=0, 北边界) 的数据
y0 = z4[0 : xNum]
print(f'\n第 4 层第 0 行（前 50 个值）:')
print(list(y0[:50]))
