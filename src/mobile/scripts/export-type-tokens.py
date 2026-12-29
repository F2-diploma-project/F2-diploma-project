"""Export the M3 text styles of the Figma file «Diploma» (via Figmosha) into `src/theme/tokens.json` `type`.

Shape per style: [fontSize, lineHeight, weight, letterSpacing], as `src/theme/tokens.ts` reads it.
Run from `src/mobile` with the Figmosha bridge running and the file open:
    python3 scripts/export-type-tokens.py
`FIGMOSHA_DIR` overrides the Figmosha folder (default: `.tools/figmosha` of the main checkout).
"""
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
COMMON = subprocess.check_output(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], cwd=HERE).decode().strip()
FIG = os.environ.get('FIGMOSHA_DIR', os.path.join(os.path.dirname(COMMON), '.tools', 'figmosha'))
TOKENS = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, '..', 'src', 'theme', 'tokens.json')
JS = (
    "const s=await figma.getLocalTextStylesAsync();"
    "return JSON.stringify(s.filter(x=>x.name.startsWith('M3/')).map(x=>[x.name,x.fontSize,x.lineHeight.value,x.fontName.style,x.letterSpacing.value,x.letterSpacing.unit]))"
)
raw = subprocess.check_output(['./venv/bin/python', 'figmosha.py', 'exec', '-T', 'Diploma', JS], cwd=FIG).decode()
payload = raw[raw.index('"[') if '"[' in raw else raw.index('['):]
data = json.loads(json.loads(payload)) if payload.startswith('"') else json.loads(payload)

WEIGHT = {'SemiBold': 'semibold', 'Medium': 'medium', 'Regular': 'regular'}
with open(TOKENS) as f:
    tokens = json.load(f)
order = list(tokens['type'].keys())
out = {}
for name, size, lh, style, ls, unit in data:
    _, group, step = name.split('/')
    key = group + step[0].upper() + step[1:]
    if unit != 'PIXELS':
        raise SystemExit(f'{name}: letter spacing in {unit}')
    out[key] = [size, lh, WEIGHT[style], ls]
if set(out) != set(order):
    raise SystemExit(f'styles differ: {sorted(set(out) ^ set(order))}')
tokens['type'] = {k: out[k] for k in order}
tokens['$source'] = re.sub(r'колекції змінних «Кольори» і «Розміри»( та текстові стилі M3)*', 'колекції змінних «Кольори» і «Розміри» та текстові стилі M3', tokens['$source'])
text = json.dumps(tokens, ensure_ascii=False, indent=2)
with open(TOKENS, 'w') as f:
    f.write(text + '\n')
print(json.dumps(tokens['type'], ensure_ascii=False))
