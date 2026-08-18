"""在服务端模拟浏览器环境，验证数据值范围和颜色映射是否合理"""
import json

with open('E:/test/gitHub/radar/public/demos/styles/radar.color.rules.json') as f:
    rules = json.load(f)

print('色标规则:')
for s in rules['stops']:
    print(f'  value={s["value"]}, stop={s["stop"]}')

# 数据值范围（来自之前的统计）
print('\n数据值范围: 35-92 dBZ')
print('色标覆盖: 5-75+ dBZ')
print('大于 75 dBZ 的值映射到白色 (255,255,255)，与底图白色相近，可能看不清楚')
print('35-75 dBZ 的值应该清晰显示')

# 检查 35-75 区间有多少数据值
print('\n35-75 dBZ 区间的色标:')
for s in rules['stops']:
    if s['value'] >= 30 and s['value'] <= 80:
        print(f'  {s["value"]} dBZ: RGB={s["stop"]}')