import sys, os
from PIL import Image, ImageChops
a, b = sys.argv[1], sys.argv[2]; names = sorted(os.listdir(a)); real=[]; noise=0
for n in names:
    x, y = Image.open(f'{a}/{n}').convert('RGB'), Image.open(f'{b}/{n}').convert('RGB')
    if x.size != y.size: real.append((n,'size')); continue
    d = ImageChops.difference(x, y)
    if not d.getbbox(): continue
    mx = max(hi for _, hi in d.getextrema())
    if mx <= 2: noise += 1
    else: real.append((n, d.getbbox(), mx))
print(len(names), 'compared;', len(real), 'real differences;', noise, 'with only <=2/255 rendering noise')
for r in real[:12]: print(r)
