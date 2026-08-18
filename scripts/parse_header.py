import struct
import os
from collections import Counter

bin_path = r'C:\Users\fangbo\AppData\Local\Temp\radar_test\Z_OTHE_RADAMOSAIC_20220412000000.bin'

with open(bin_path, 'rb') as f:
    header = f.read(1024)

# 正确偏移：0x42 开始
print('=== 文件头（修正偏移）===')
print(f'dataName: {header[0:17].rstrip(b"\x00").decode("ascii", errors="replace")}')
print(f'version:  {header[0x32:0x3A].rstrip(b"\x00").decode("ascii", errors="replace")}')
print(f'subver:   {header[0x3A:0x40].rstrip(b"\x00").decode("ascii", errors="replace")}')

# int16 从 0x42 开始
offset = 0x42
year, month, day, hour, minute = struct.unpack_from('<5h', header, offset)
offset += 10
interval, xNum, yNum, zNum, radarCount = struct.unpack_from('<5h', header, offset)
offset += 10
# 2 字节 padding
offset += 2
# float32 从 0x58 开始
startLon, startLat, centerLon, centerLat, xReso, yReso, zReso = struct.unpack_from('<7f', header, offset)

print(f'时间(UTC): {year}-{month:02d}-{day:02d} {hour:02d}:{minute:02d}')
print(f'北京时间:  {year}-{month:02d}-{day+1:02d} {hour+8:02d}:{minute:02d}')
print(f'网格: {xNum} x {yNum} x {zNum}')
print(f'分辨率: {xReso}° x {yReso}°, z层间距 {zReso} km')
print(f'覆盖: 经度 {startLon}-{startLon + xNum*xReso:.1f}°E')
print(f'      纬度 {startLat - yNum*yReso:.1f}-{startLat}°N')
print(f'中心: ({centerLon}, {centerLat})')
print(f'雷达数: {radarCount}')

# 数据体
with open(bin_path, 'rb') as f:
    f.seek(1024)
    data = f.read()

print(f'\n数据体大小: {len(data)} = {xNum}*{yNum}*{zNum} = {xNum*yNum*zNum} ✓')

# 值分布
counter = Counter(data)
print(f'\n=== 值分布（共 {len(counter)} 种值）===')
print('值 0 (无回波):', counter.get(0, 0), f'({counter.get(0,0)/len(data)*100:.2f}%)')
print('值 255:', counter.get(255, 0))
print('值 192:', counter.get(192, 0))

# 完整分布表
print('\n完整值分布:')
for val in sorted(counter.keys()):
    cnt = counter[val]
    if cnt > 100:
        print(f'  值 {val:3d}: {cnt:8d} ({cnt/len(data)*100:.3f}%)')

# 假设值就是 dBZ，看合理范围
print('\n=== 假设值=dBZ 的区间分布 ===')
nonzero = [v for v in data if v > 0 and v < 255]
print(f'有效非零值数量: {len(nonzero)} ({len(nonzero)/len(data)*100:.2f}%)')
for lo, hi in [(1,5),(5,10),(10,15),(15,20),(20,25),(25,30),(30,35),(35,40),(40,45),(45,50),(50,55),(55,60),(60,65),(65,70),(70,75),(75,100),(100,200)]:
    cnt = len([v for v in nonzero if lo <= v < hi])
    if cnt > 0:
        print(f'  [{lo:3d},{hi:3d}) dBZ: {cnt:8d}')

# 取第一层（z=0）看看二维分布
print('\n=== 第一层（z=0，1km高度）数据样本 ===')
layer_size = xNum * yNum  # 1400 * 1200
# 数据存储顺序：通常是 z 在最外层，然后 y，然后 x
# 即 data[z][y][x] = data[(z * yNum + y) * xNum + x]
# 或者 data[z][x][y]，需要验证
# SWAN 3DREF 标准是：data[z][y][x]，行优先（y 从北到南）
z0 = data[0:layer_size]
print(f'第一层大小: {len(z0)}')
nz = [v for v in z0 if v > 0 and v < 255]
print(f'第一层非零值: {len(nz)}')
if nz:
    print(f'  范围: {min(nz)}-{max(nz)}')
    # 找一个有回波的位置
    for i, v in enumerate(z0):
        if v > 30:
            y = i // xNum
            x = i % xNum
            lon = startLon + x * xReso
            lat = startLat - y * yReso
            print(f'  样本: 位置 ({x},{y}) = ({lon:.2f}°E, {lat:.2f}°N), 值={v}')
            break

# 看第 5 层（z=4，约 3km 高度，对流层低层）
print('\n=== 第 5 层（z=4，约3km）数据样本 ===')
z4 = data[4*layer_size : 5*layer_size]
nz4 = [v for v in z4 if v > 0 and v < 255]
print(f'第 5 层非零值: {len(nz4)}')
if nz4:
    print(f'  范围: {min(nz4)}-{max(nz4)}')

# 看第 10 层（z=9，约 5.5km 高度）
print('\n=== 第 10 层（z=9，约5.5km）数据样本 ===')
z9 = data[9*layer_size : 10*layer_size]
nz9 = [v for v in z9 if v > 0 and v < 255]
print(f'第 10 层非零值: {len(nz9)}')
if nz9:
    print(f'  范围: {min(nz9)}-{max(nz9)}')
