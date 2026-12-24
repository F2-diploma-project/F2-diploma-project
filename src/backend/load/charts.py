"""Draws the two charts of _specs/plans/load-testing-results.md from the k6 output in .data/ (standard library only).

    python3 charts.py   # from src/backend/load/, after b2c-read.js (PEAK_RPS=2500 → stress.csv) and the other runs
"""
import csv
import json
from pathlib import Path

HERE = Path(__file__).parent
DATA = HERE / '.data'
OUT = HERE.parent.parent.parent / '_specs' / 'plans' / 'load-testing'

SERIES = '#257de0'
INK = '#1f1f1f'
MUTED = '#6b6b6b'
GRID = '#e6e6e6'
FONT = 'font-family="Onest, system-ui, -apple-system, Roboto, sans-serif"'


def stress_points(path: Path, window: int = 10):
    """(requests a second, p95 ms) per window of the stress ramp, in time order, up to the first 429 (key limit)."""
    buckets: dict[int, list[float]] = {}
    limited: set[int] = set()
    start = None
    with path.open() as file:
        for row in csv.DictReader(file):
            if row['metric_name'] != 'http_req_duration' or 'setup' in row.get('name', ''):
                continue
            t = int(row['timestamp'])
            start = start if start is not None else t
            bucket = (t - start) // window
            if row['status'] == '429':
                limited.add(bucket)
            buckets.setdefault(bucket, []).append(float(row['metric_value']))
    stop = min(limited, default=max(buckets) + 1)
    points = []
    for bucket in sorted(b for b in buckets if b < stop):
        values = sorted(buckets[bucket])
        points.append((len(values) / window, values[min(len(values) - 1, int(0.95 * len(values)))]))
    return points


def svg(width: int, height: int, body: list[str]) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" {FONT}>'
        f'<rect width="{width}" height="{height}" fill="#ffffff"/>' + ''.join(body) + '</svg>\n'
    )


def latency_vs_load(points) -> str:
    w, h, left, right, top, bottom = 760, 420, 64, 24, 56, 56
    x_max, y_max = 2000, 500
    px = lambda x: left + x / x_max * (w - left - right)
    py = lambda y: h - bottom - min(y, y_max) / y_max * (h - top - bottom)
    body = [
        f'<text x="{left}" y="24" font-size="16" font-weight="600" fill="{INK}">Час відповіді фіду лотів зі зростанням навантаження</text>',
        f'<text x="{left}" y="42" font-size="12" fill="{MUTED}">p95 за кожні 10 с стрес-тесту, до першої відмови 429 (ліміт ключів); стенд — серверна збірка на Mac</text>',
    ]
    for y in range(0, y_max + 1, 100):
        body.append(f'<line x1="{left}" x2="{w - right}" y1="{py(y)}" y2="{py(y)}" stroke="{GRID}"/>')
        body.append(f'<text x="{left - 8}" y="{py(y) + 4}" font-size="11" fill="{MUTED}" text-anchor="end">{y}</text>')
    for x in range(0, x_max + 1, 250):
        body.append(f'<text x="{px(x)}" y="{h - bottom + 18}" font-size="11" fill="{MUTED}" text-anchor="middle">{x}</text>')
    body.append(f'<text x="{(left + w - right) / 2}" y="{h - 14}" font-size="12" fill="{INK}" text-anchor="middle">Запитів за секунду</text>')
    body.append(f'<text transform="translate(16 {(top + h - bottom) / 2}) rotate(-90)" font-size="12" fill="{INK}" text-anchor="middle">p95, мс</text>')
    # Target of SRS-NFR-PERF-01: 500 requests a second with p95 ≤ 200 ms.
    body.append(f'<line x1="{left}" x2="{w - right}" y1="{py(200)}" y2="{py(200)}" stroke="{MUTED}" stroke-dasharray="6 4"/>')
    body.append(f'<text x="{w - right}" y="{py(200) - 6}" font-size="11" fill="{MUTED}" text-anchor="end">ціль: p95 ≤ 200 мс</text>')
    body.append(f'<line x1="{px(500)}" x2="{px(500)}" y1="{top}" y2="{h - bottom}" stroke="{MUTED}" stroke-dasharray="6 4"/>')
    body.append(f'<text x="{px(500) + 6}" y="{top + 12}" font-size="11" fill="{MUTED}">ціль: 500 запитів/с</text>')
    path = ' '.join(f'{"M" if i == 0 else "L"}{px(x):.1f},{py(y):.1f}' for i, (x, y) in enumerate(points))
    body.append(f'<path d="{path}" fill="none" stroke="{SERIES}" stroke-width="2"/>')
    for x, y in points:
        body.append(f'<circle cx="{px(x):.1f}" cy="{py(y):.1f}" r="4" fill="{SERIES}" stroke="#ffffff" stroke-width="2"><title>{x:.0f} запитів/с — p95 {y:.0f} мс</title></circle>')
    return svg(w, h, body)


def p95_by_operation(rows) -> str:
    w, row_h, left, right, top = 760, 34, 300, 120, 64
    h = top + row_h * len(rows) + 48
    x_max = 250
    px = lambda x: left + x / x_max * (w - left - right)
    body = [
        f'<text x="24" y="24" font-size="16" font-weight="600" fill="{INK}">p95 часу відповіді за операціями при цільовому навантаженні</text>',
        f'<text x="24" y="42" font-size="12" fill="{MUTED}">мс; праворуч — ціль із SRS; усі операції — 0 % помилок</text>',
    ]
    for x in range(0, x_max + 1, 50):
        body.append(f'<line x1="{px(x)}" x2="{px(x)}" y1="{top - 6}" y2="{h - 40}" stroke="{GRID}"/>')
        body.append(f'<text x="{px(x)}" y="{h - 22}" font-size="11" fill="{MUTED}" text-anchor="middle">{x}</text>')
    for i, (label, value, target) in enumerate(rows):
        y = top + i * row_h
        body.append(f'<text x="{left - 10}" y="{y + 17}" font-size="12" fill="{INK}" text-anchor="end">{label}</text>')
        body.append(f'<rect x="{left}" y="{y + 6}" width="{max(px(value) - left, 2):.1f}" height="16" rx="4" fill="{SERIES}"><title>{label}: p95 {value:.1f} мс</title></rect>')
        body.append(f'<text x="{px(value) + 6:.1f}" y="{y + 18}" font-size="11" fill="{INK}">{value:.1f}</text>')
        body.append(f'<text x="{w - 12}" y="{y + 18}" font-size="11" fill="{MUTED}" text-anchor="end">ціль ≤ {target}</text>')
    return svg(w, h, body)


def p95(summary: str, metric: str) -> float:
    return json.loads((DATA / f'{summary}-summary.json').read_text())['metrics'][metric]['p(95)']


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'latency-vs-load.svg').write_text(latency_vs_load(stress_points(DATA / 'stress.csv')))
    rows = [
        ('Вхід персоналу', p95('auth', 'http_req_duration{scenario:steady}'), 500),
        ('Фід лотів (500/с)', p95('b2c-read', 'http_req_duration{name:GET /v1/lots/feed}'), 200),
        ('Картка лота (500/с)', p95('b2c-read', 'http_req_duration{name:GET /v1/lots/{lotId}}'), 200),
        ('Підтвердження покупки (100/с)', p95('orders', 'http_req_duration{name:POST /v1/orders}'), 500),
        ('QR замовлення', p95('orders', 'http_req_duration{name:GET /v1/orders/{orderId}/qr}'), 200),
        ('Пошук за кодом', p95('redemption', 'http_req_duration{name:POST /v1/venue/redemptions/lookup}'), 200),
        ('Видача замовлення', p95('redemption', 'http_req_duration{name:POST /v1/venue/redemptions}'), 500),
        ('Аналітика з кешу', p95('analytics', 'http_req_duration{cache:hit}'), 200),
        ('Аналітика без кешу', p95('analytics', 'http_req_duration{cache:miss}'), 200),
        ('Звіт зміни (живі дані)', p95('analytics', 'http_req_duration{cache:none}'), 200),
        ('Завантаження фото (20 одночасно)', p95('upload', 'http_req_duration{name:POST /v1/venue/recognition-jobs}'), 1000),
    ]
    (OUT / 'p95-by-operation.svg').write_text(p95_by_operation(rows))


if __name__ == '__main__':
    main()
