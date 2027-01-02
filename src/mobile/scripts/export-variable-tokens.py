"""Export the Figma variable collections «Кольори» and «Розміри» of the file «Diploma» (via Figmosha) into `src/theme/tokens.json`.

Colours go to `color.light` / `color.dark` (modes «Світла» / «Темна»), `space/*`, `radius/*`, `size/*` to their sections.
Names become camelCase (`color/on-primary` -> `onPrimary`, `size/touch-min` -> `touchMin`). A colour with alpha
is written as `rgba(r,g,b,a)`. Existing keys keep their order, new keys are appended.
Run from `src/mobile` with the Figmosha bridge running and the file open:
    python3 scripts/export-variable-tokens.py
`FIGMOSHA_DIR` overrides the Figmosha folder (default: `.tools/figmosha` of the main checkout).
"""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
COMMON = subprocess.check_output(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], cwd=HERE).decode().strip()
FIG = os.environ.get('FIGMOSHA_DIR', os.path.join(os.path.dirname(COMMON), '.tools', 'figmosha'))
TOKENS = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, '..', 'src', 'theme', 'tokens.json')
JS = (
    "const cols=await figma.variables.getLocalVariableCollectionsAsync();const out=[];"
    "for(const c of cols){if(c.name!=='Кольори'&&c.name!=='Розміри')continue;"
    "for(const id of c.variableIds){const v=await figma.variables.getVariableByIdAsync(id);const vals={};"
    "for(const m of c.modes){let x=v.valuesByMode[m.modeId];"
    "if(x&&typeof x==='object'&&x.type==='VARIABLE_ALIAS')throw new Error('alias: '+v.name);"
    "vals[m.name]=x;}out.push([c.name,v.name,vals]);}}"
    "return JSON.stringify(out)"
)
raw = subprocess.check_output(['./venv/bin/python', 'figmosha.py', 'exec', '-T', 'Diploma', JS], cwd=FIG).decode()
payload = raw[raw.index('"[') if '"[' in raw else raw.index('['):]
data = json.loads(json.loads(payload)) if payload.startswith('"') else json.loads(payload)


def camel(name: str) -> str:
    parts = name.split('-')
    return parts[0] + ''.join(p[:1].upper() + p[1:] for p in parts[1:])


def colour(v: dict) -> str:
    r, g, b = (round(v[k] * 255) for k in ('r', 'g', 'b'))
    a = v.get('a', 1)
    if a < 1:
        return f'rgba({r},{g},{b},{round(a, 2):g})'
    return f'#{r:02X}{g:02X}{b:02X}'


MODES = {'Світла': 'light', 'Темна': 'dark'}
with open(TOKENS) as f:
    tokens = json.load(f)
found = {'color': {'light': {}, 'dark': {}}, 'space': {}, 'radius': {}, 'size': {}}
for collection, name, vals in data:
    group, key = name.split('/', 1)
    key = camel(key.replace('/', '-'))
    if collection == 'Кольори':
        if group != 'color' or set(vals) != set(MODES):
            raise SystemExit(f'{name}: unexpected group or modes {sorted(vals)}')
        for mode, scheme in MODES.items():
            found['color'][scheme][key] = colour(vals[mode])
    else:
        if group not in ('space', 'radius', 'size') or len(vals) != 1:
            raise SystemExit(f'{name}: unexpected group or modes {sorted(vals)}')
        value = next(iter(vals.values()))
        found[group][key] = int(value) if float(value).is_integer() else value


def merge(old: dict, new: dict) -> dict:
    gone = sorted(set(old) - set(new))
    if gone:
        raise SystemExit(f'removed in Figma: {gone}')
    return {**{k: new[k] for k in old}, **{k: new[k] for k in sorted(new) if k not in old}}


for scheme in ('light', 'dark'):
    tokens['color'][scheme] = merge(tokens['color'][scheme], found['color'][scheme])
for group in ('space', 'radius', 'size'):
    tokens[group] = merge(tokens[group], found[group])
text = json.dumps(tokens, ensure_ascii=False, indent=2)
with open(TOKENS, 'w') as f:
    f.write(text + '\n')
print(json.dumps({k: tokens[k] for k in ('color', 'space', 'radius', 'size')}, ensure_ascii=False))
