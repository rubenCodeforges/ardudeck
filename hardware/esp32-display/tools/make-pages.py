#!/usr/bin/env python3
"""Builds include/baked-pages.h from the desktop preview's page art, so the board draws the same pages.

  uv run --python 3.11 --with pillow --with fonttools --with uharfbuzz tools/make-pages.py

Fixed parts of each SVG are rendered by Chrome and stored as run-length layers. Parts marked data-bind
become scene nodes that src/scene.h draws and src/scene-binders.inc moves, like the preview's binders.
"""
import json, math, os, re, subprocess, sys, tempfile, copy
import xml.etree.ElementTree as ET
from PIL import Image
from fontTools.ttLib import TTFont
import uharfbuzz as hb

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
ART = os.environ.get('ART_DIR', os.path.join(ROOT, '../../apps/desktop/src/renderer/components/instrument-displays/depth/art'))
CHROME = os.environ.get('CHROME', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
MONO, SANS = os.path.join(ROOT, 'fonts/MesloLGS-Bold.ttf'), os.path.join(ROOT, 'fonts/texgyreheros-bold.otf')
PAGES = ("attitude heading speed altitude vsi battery-pack gps home wind flight-mode link ekf mission flight-data "
         "flight-timer annunciator rtk messages rangefinder proximity tilt steer xtrack survey").split()
COCKPITS = [f'{style}-{gauge}' for style in ('warbird', 'sixpack', 'jet') for gauge in ('asi', 'attitude', 'altimeter', 'vsi', 'heading', 'power', 'fuel')]
PAGES += COCKPITS
# Line metrics of the fonts the preview falls back to (Menlo, Helvetica Neue), so text sits at the same height.
ASC, DESC = {'M': 0.928223, 'S': 0.975}, {'M': 0.235840, 'S': 0.217}
NS = '{http://www.w3.org/2000/svg}'
ET.register_namespace('', 'http://www.w3.org/2000/svg')
INHERIT = ('fill', 'stroke', 'stroke-width', 'stroke-linecap', 'font-family', 'font-size', 'font-weight', 'text-anchor',
           'dominant-baseline', 'letter-spacing', 'stroke-linejoin', 'fill-opacity', 'stroke-opacity')

# Art the preview leaves fixed but the board has data for. The art's own values are the demo values.
EXTRA_KEYS = {
    'battery-pack': lambda els: [(els_path(els, 103, False), 'r1'), (els_path(els, 90, False), 'r2'),
                                 (els_path(els, 103, True), 't1'), (els_path(els, 90, True), 't2'),
                                 ([e for e in els if (e.text or '').strip() == '3 PACKS'], 'packs')],
    'survey': lambda els: [([e for e in els if (e.text or '').strip() == 'CAMERA ON'], 'camera')],
}
# Every string a dynamic text can show, beyond the characters already in the art.
UPPER, DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '0123456789'
CHARS = {
    ('messages', 'line1'): ''.join(map(chr, range(33, 127))) + '…', ('messages', 'line2'): ''.join(map(chr, range(33, 127))) + '…',
    ('flight-mode', 'mode'): UPPER + DIGITS + '-_',
}
FONT_SIZES = {('flight-mode', 'mode'): [40, 35, 31, 28, 25, 23, 22, 20], ('flight-timer', 'time'): [48, 34]}
DEFAULT_CHARS = {'attitude': DIGITS + '−°'}
WORDS = {  # letters that appear only in the binders
    'gps': 'NO FIX2D3DGPSRTK FLOATFIXEDHDOP', 'ekf': 'BADWARNOK--VELOCITYPOSITION HVMAGNETICTERRAINNO DATA', 'flight-timer': 'DISARMEDBATT%:',
    'annunciator': 'LINKLOSTHB sGPS2D FIXNO FIXBATTCRITLOW%EKFVELOCITYPOSITION HVMAGNETICTERRAINOKALL CLEAR', 'rtk': 'RTKFLOATDGPS3D2DNONE--HDOP',
    'messages': 'EMERGALERTCRITERRORWARNNOTICEINFODEBUG', 'flight-mode': 'DISARMED', 'mission': 'OF KM·--', 'home': 'mk.-BRG°', 'wind': 'FROM°',
    'flight-data': 'mk/s-HDG°', 'link': '%-ms', 'proximity': '-M', 'tilt': 'LR°PITCH+−', 'steer': 'THRLR%+-', 'xtrack': 'LRkm-WP', 'survey': '%DONECAMERAONOFF',
    'vsi': '+-', 'altitude': 'MSL-', 'battery-pack': 'PACKS%V-', 'speed': '', 'rangefinder': '-', 'heading': 'NESW',
    'warbird-fuel': 'V-', 'sixpack-fuel': 'V-', 'jet-fuel': 'V-', 'jet-altimeter': '−', 'jet-vsi': '+−', 'jet-power': '-', 'jet-asi': '-',
}


def els_path(els, r, track):
    out = []
    for e in els:
        if e.tag != NS + 'path' or f'A {r}.00' not in e.get('d', ''): continue
        if (e.get('stroke') == '#1b2434') == track: out.append(e)
    return out


def f(v, d=0.0):
    return float(v) if v not in (None, '') else d


class Page:
    def __init__(self, name):
        self.name, self.nodes, self.keys, self.layers, self.run = name, [], [], [], []
        self.root = ET.parse(os.path.join(ART, name + '.svg')).getroot()
        flat = [e for e in self.root.iter()]
        if name in EXTRA_KEYS:
            for els, key in EXTRA_KEYS[name](flat):
                assert els, (name, key)
                for e in els: e.set('data-bind', key)
        self.defs = [c for c in self.root if c.tag in (NS + 'defs', NS + 'clipPath')]
        self.clips = {q.get('id'): q[0] for q in flat if q.tag == NS + 'clipPath'}
        ctx = {k: self.root.get(k) for k in INHERIT if self.root.get(k)}
        for c in self.root: self.walk(c, ctx, 1.0, [], False)
        self.flush()

    def key(self, name):
        if name is None: return 255
        if name not in self.keys: self.keys.append(name)
        return self.keys.index(name)

    def flush(self):
        if self.run:
            self.nodes.append({'t': 'LAYER', 'idx': len(self.layers)})
            self.layers.append(self.run)
            self.run = []

    def walk(self, e, ctx, op, chain, dyn):
        tag = e.tag.replace(NS, '')
        if tag in ('defs', 'title', 'desc', 'clipPath'): return
        key = e.get('data-bind')
        hidden = e.get('display') == 'none'
        if hidden and not key: return
        ctx = {**ctx, **{k: e.get(k) for k in INHERIT if e.get(k) is not None}}
        if tag == 'g':
            rot = re.match(r'rotate\(([-\d.]+)[ ,]+([-\d.]+)[ ,]+([-\d.]+)\)', e.get('transform') or '')
            assert rot or not e.get('transform'), e.get('transform')
            op2 = op * f(e.get('opacity'), 1)
            clip = re.match(r'url\(#(.+)\)', e.get('clip-path') or '')
            circle = self.clips[clip.group(1)] if clip else None
            if key or (dyn and rot) or (circle is not None and (dyn or any(q.get('data-bind') for q in e.iter()))):
                self.flush()
                a, cx, cy = map(float, rot.groups()) if rot else (0, 120, 120)
                self.nodes.append({'t': 'GB', 'key': self.key(key), 'a': a, 'b': cx, 'c': cy, 'hidden': hidden, 'd': f(circle.get('r')) if circle is not None else 0.0})
                for c in e: self.walk(c, ctx, op2, chain if key or dyn else chain + [e], bool(key or dyn))
                self.flush()
                self.nodes.append({'t': 'GE'})
            else:
                wrap = chain + [e]
                for c in e: self.walk(c, ctx, op2, wrap, dyn)
            return
        if not (key or dyn):
            self.run.append((e, chain))
            return
        self.flush()
        n = {'key': self.key(key), 'hidden': hidden, 'op': op * f(e.get('opacity'), 1), 'fop': f(ctx.get('fill-opacity'), 1), 'sop': f(ctx.get('stroke-opacity'), 1),
             'fill': ctx.get('fill', '#000'), 'stroke': ctx.get('stroke', 'none'), 'sw': f(ctx.get('stroke-width'), 1), 'round': ctx.get('stroke-linecap') == 'round'}
        g = lambda k, d=0.0: f(e.get(k), d)
        if e.get('transform') and not key: raise SystemExit(f'{self.name}: transform on {tag}')
        if tag == 'line': n.update(t='LINE', a=g('x1'), b=g('y1'), c=g('x2'), d=g('y2'))
        elif tag == 'circle': n.update(t='CIRC', a=g('cx'), b=g('cy'), c=g('r'))
        elif tag == 'rect':
            n.update(t='RRECT', a=g('x'), b=g('y'), c=g('width'), d=g('height'), e=g('rx'))
            r = min(g('rx'), g('width') / 2, g('height') / 2)
            if 0 < r < g('height') / 2 - .01:  # the board draws pills and sharp rects itself, other corners become points
                x0, y0, x1, y1 = g('x'), g('y'), g('x') + g('width'), g('y') + g('height')
                n.update(t='POLY', a=0.0, b=0.0, c=0.0, d=0.0, e=0.0, pts=[(cx + r * math.sin(math.radians(a + k * 22.5)), cy - r * math.cos(math.radians(a + k * 22.5)))
                         for cx, cy, a in ((x1 - r, y0 + r, 0), (x1 - r, y1 - r, 90), (x0 + r, y1 - r, 180), (x0 + r, y0 + r, 270)) for k in range(5)])
        elif tag == 'polygon': n.update(t='POLY', pts=[tuple(map(float, p.split(','))) for p in e.get('points').split()])
        elif tag == 'path': self.path(n, e.get('d'))
        elif tag == 'text':
            fam = 'S' if 'Inter' in (ctx.get('font-family') or '') else 'M'
            n.update(t='TEXT', a=g('x'), b=g('y'), fam=fam, size=f(ctx.get('font-size'), 16), ls=f(ctx.get('letter-spacing')), text=(e.text or '').strip(),
                     anchor={'middle': 1, 'end': 2}.get(ctx.get('text-anchor'), 0), upright=key == 'card-letter', bind=key)
            assert ctx.get('dominant-baseline') == 'central', self.name
        else: raise SystemExit(f'{self.name}: unsupported {tag}')
        self.nodes.append(n)

    def path(self, n, d):
        tok = re.findall(r'[MLHVAZ]|-?[\d.]+', d)
        pts, i, cmd, arcs, x, y, closed = [], 0, '', [], 0, 0, False
        while i < len(tok):
            if tok[i].isalpha(): cmd = tok[i]; i += 1
            if cmd == 'Z': closed = True; continue
            if cmd in 'ML': x, y = float(tok[i]), float(tok[i + 1]); i += 2; pts.append((x, y))
            elif cmd == 'H': x = float(tok[i]); i += 1; pts.append((x, y))
            elif cmd == 'V': y = float(tok[i]); i += 1; pts.append((x, y))
            elif cmd == 'A':
                r, large, sweep, x1, y1 = float(tok[i]), int(tok[i + 3]), int(tok[i + 4]), float(tok[i + 5]), float(tok[i + 6]); i += 7
                cx, cy = arc_center(x, y, x1, y1, r, large, sweep)
                a0, a1 = (math.degrees(math.atan2(px - cx, cy - py)) for px, py in ((x, y), (x1, y1)))
                if sweep and a1 <= a0: a1 += 360
                if not sweep and a1 >= a0: a1 -= 360
                arcs.append((cx, cy, r, a0, a1))
                steps = max(2, int(abs(a1 - a0) / 3) + 1)
                pts += [(cx + r * math.sin(math.radians(a0 + (a1 - a0) * k / steps)), cy - r * math.cos(math.radians(a0 + (a1 - a0) * k / steps))) for k in range(1, steps + 1)]
                x, y = x1, y1
        if n['stroke'] != 'none' and n['fill'] == 'none':
            if len(arcs) == 1 and not closed and d.count('L') == 0:
                cx, cy, r, a0, a1 = arcs[0]
                if a0 > a1: a0, a1 = a1, a0
                n.update(t='ARC', a=cx, b=cy, c=r, d=a0, e=a1)
            else: n.update(t='PLINE', pts=pts + ([pts[0]] if closed else []))
        else: n.update(t='POLY', pts=pts)


def arc_center(x0, y0, x1, y1, r, large, sweep):
    dx, dy = (x0 - x1) / 2, (y0 - y1) / 2
    k = max(0.0, r * r - dx * dx - dy * dy) / (dx * dx + dy * dy)
    s = math.sqrt(k) * (1 if large != sweep else -1)
    cx, cy = s * dy + (x0 + x1) / 2, -s * dx + (y0 + y1) / 2
    return (120.0, 120.0) if abs(cx - 120) < .6 and abs(cy - 120) < .6 else (cx, cy)


FACE = f"""@font-face{{font-family:'PMono';src:url(file://{MONO});ascent-override:{ASC['M'] * 100}%;descent-override:{DESC['M'] * 100}%;line-gap-override:0%}}@font-face{{font-family:'PSans';src:url(file://{SANS});ascent-override:{ASC['S'] * 100}%;descent-override:{DESC['S'] * 100}%;line-gap-override:0%}}
html,body{{margin:0;background:transparent;-webkit-font-smoothing:antialiased}}body{{position:relative}}svg{{position:absolute;overflow:visible}}"""


def shoot(body, w, h):
    tmp = tempfile.mkdtemp(prefix='ardudeck-pages-')
    html, png = os.path.join(tmp, 'a.html'), os.path.join(tmp, 'a.png')
    open(html, 'w').write(f'<!doctype html><meta charset=utf8><style>{FACE}</style><body style="width:{w}px;height:{h}px">{body}</body>')
    subprocess.run([CHROME, '--headless=new', f'--user-data-dir={tmp}/p', '--no-first-run', '--allow-file-access-from-files', '--force-device-scale-factor=1',
                    '--hide-scrollbars', '--default-background-color=00000000', f'--window-size={w},{h}', '--virtual-time-budget=8000', f'--screenshot={png}', 'file://' + html],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=180, check=True)
    return Image.open(png).convert('RGBA')


def free_fonts(svg):
    svg = re.sub(r"font-family=\"'Inter'[^\"]*\"", 'font-family="PSans"', svg)
    return re.sub(r"font-family=\"[^\"P][^\"]*\"", 'font-family="PMono"', svg)


def layer_svg(page, run, x, y):
    root = ET.Element(NS + 'svg', {**page.root.attrib, 'style': f'left:{x}px;top:{y}px', 'width': '240', 'height': '240'})
    root.attrib.pop('role', None); root.attrib.pop('aria-label', None)
    for d in page.defs: root.append(d)
    stack = []
    for e, chain in run:
        k = 0
        while k < len(stack) and k < len(chain) and stack[k][0] is chain[k]: k += 1
        del stack[k:]
        for g in chain[k:]:
            ng = ET.SubElement(stack[-1][1] if stack else root, g.tag, g.attrib)
            stack.append((g, ng))
        (stack[-1][1] if stack else root).append(copy.deepcopy(e))
    s = free_fonts(ET.tostring(root, encoding='unicode'))
    # ids must stay unique on the shared sheet
    u = f'l{x}_{y}_'
    return re.sub(r'url\(#', f'url(#{u}', re.sub(r'\bid="', f'id="{u}', s))


def c565(r, g, b):
    return (round(r * 31 / 255) << 11) | (round(g * 63 / 255) << 5) | round(b * 31 / 255)


def encode(im, opaque):
    """rows: [y0, y1) then per row a u16 offset table and runs: skip, kind<<6|len-1, data."""
    px = im.load()
    rows = []
    for y in range(240):
        line = []
        for x in range(240):
            r, g, b, a = px[x, y]
            if opaque: r, g, b, a = r * a // 255, g * a // 255, b * a // 255, 255
            line.append((c565(r, g, b), a) if a > 2 else None)
        if opaque: line = [None if v == (0, 255) else v for v in line]
        out, x, skip = bytearray(), 0, 0
        while x < 240:
            if line[x] is None: x += 1; skip += 1; continue
            n = 1
            while x + n < 240 and n < 64 and line[x + n] == line[x]: n += 1
            c, a = line[x]
            if n >= 3 or (n == 1 and (x + 1 == 240 or line[x + 1] is None)):
                out += bytes((skip, n - 1, c >> 8, c & 255, a)); x += n
            else:
                s = x
                while x < 240 and x - s < 64 and line[x] is not None and not (x + 2 < 240 and line[x] == line[x + 1] == line[x + 2]): x += 1
                seg = line[s:x]
                if all(v[1] >= 253 for v in seg):
                    out += bytes((skip, 64 | (len(seg) - 1)))
                    for c, _ in seg: out += bytes((c >> 8, c & 255))
                else:
                    out += bytes((skip, 128 | (len(seg) - 1)))
                    for c, a in seg: out += bytes((c >> 8, c & 255, a))
            skip = 0
        rows.append(bytes(out))
    ys = [y for y in range(240) if rows[y]]
    if not ys: return 0, 0, b''
    y0, y1 = ys[0], ys[-1] + 1
    data, table = bytearray(), bytearray()
    for y in range(y0, y1):
        table += len(data).to_bytes(2, 'little'); data += rows[y]
    table += len(data).to_bytes(2, 'little')
    assert len(data) < 65536
    return y0, y1, bytes(table + data)


class Fonts:
    def __init__(self):
        self.req = {}

    def need(self, fam, size, chars):
        self.req.setdefault((fam, size), set()).update(c for c in chars if c != ' ')

    def build(self):
        self.order = sorted(self.req)
        cells, x, y, rowh, W = [], 0, 0, 0, 2400
        body = []
        for fi, (fam, size) in enumerate(self.order):
            w, h = int(size * 1.15) + 6, int(size * 1.35) + 6
            base = int(size * 1.05) + 3
            for ch in sorted(self.req[(fam, size)]):
                for ph in range(0, 4, 2 if size >= 30 else 1):
                    if x + w > W: x, y, rowh = 0, y + rowh, 0
                    rowh = max(rowh, h)
                    cells.append((fi, ch, ph, x, y, w, h, base))
                    esc = {'&': '&amp;', '<': '&lt;', '>': '&gt;'}.get(ch, ch)
                    body.append(f'<svg width="{w}" height="{h}" style="left:{x}px;top:{y}px"><text x="{3 + ph / 4}" y="{base}" fill="#fff" font-family="P{"Mono" if fam == "M" else "Sans"}" font-size="{size}">{esc}</text></svg>')
                    x += w
            x, y, rowh = 0, y + rowh, 0
        H = y
        sheets, limit = {}, 8000
        im = Image.new('RGBA', (W, H))
        # Chrome caps a window's height, so shoot in slices on row boundaries
        tops = sorted({c[4] for c in cells}); start = 0
        while start < H:
            end = max([t for t in tops if t - start <= limit and t > start] + [0])
            if H - start <= limit: end = H
            part = [b for b, c in zip(body, cells) if start <= c[4] < end]
            part = [re.sub(r'top:(\d+)px', lambda m: f'top:{int(m.group(1)) - start}px', b) for b in part]
            im.paste(shoot(''.join(part), W, end - start), (0, start)); start = end
        A = im.getchannel('A')
        self.glyphs, self.bits = [], bytearray()
        per = {}
        for fi, ch, ph, x, y, w, h, base in cells:
            box = A.crop((x, y, x + w, y + h)); bb = box.point(lambda v: 255 if v > 7 else 0).getbbox() or (0, 0, 1, 1)
            g = box.crop(bb); off = len(self.bits)
            vals = [min(15, (v + 8) // 17) for v in g.tobytes()]
            if len(vals) & 1: vals.append(0)
            self.bits += bytes((vals[i] << 4) | vals[i + 1] for i in range(0, len(vals), 2))
            per.setdefault((fi, ch), []).append((off, g.width, g.height, bb[0] - 3, bb[1] - base))
        self.table = []
        for fi, (fam, size) in enumerate(self.order):
            path = MONO if fam == 'M' else SANS
            tt = TTFont(path); upm = tt['head'].unitsPerEm; asc, desc = round(ASC[fam] * size), round(DESC[fam] * size)
            central = (asc - desc) / 2
            face = hb.Face(hb.Blob.from_file_path(path)); font = hb.Font(face); cmap = tt.getBestCmap()
            adv = lambda s: (lambda b: (b.add_str(s), b.guess_segment_properties(), hb.shape(font, b), sum(p.x_advance for p in b.glyph_positions))[3])(hb.Buffer()) / upm * size
            chars = sorted(self.req[(fam, size)])
            kern = []
            if fam == 'S':
                for a in chars + [' ']:
                    for b in chars + [' ']:
                        k = adv(a + b) - adv(a) - adv(b)
                        if abs(k) > .01: kern.append((ord(a), ord(b), k))
            first = len(self.glyphs)
            for ch in chars: self.glyphs.append((ord(ch), adv(ch), per[(fi, ch)]))
            self.table.append((size, central, adv(' '), first, len(chars), kern, fam))

    def index(self, fam, size): return self.order.index((fam, size))


def badges():
    """The source tab at 6 o'clock, drawn like the preview's SourceBadge."""
    pt = lambda r, a: (120 + math.sin(math.radians(a)) * r, 120 - math.cos(math.radians(a)) * r)
    def arc(r, a0, a1):
        (x0, y0), (x1, y1) = pt(r, a0), pt(r, a1)
        return f'M {x0:.2f} {y0:.2f} A {r} {r} 0 0 0 {x1:.2f} {y1:.2f}'
    out = []
    for name, label, col, ink in [(f'{s}_{l}', l, c, '#070a10') for s, c in (('OK', '#22c55e'), ('STALE', '#f59e0b')) for l in ('WIFI', 'USB', 'CAN')] + \
            [('NONE', 'NO DATA', '#ef4444', '#070a10'), ('DEMO', 'DEMO', '#64748b', '#e2e8f0')]:
        half = max(22, (len(label) * 9.8) / 111 / math.pi * 180 / 2 + 9)
        out.append((name, f'<path d="{arc(111, 180 + half, 180 - half)}" fill="none" stroke="{col}" stroke-width="19" stroke-linecap="round"/><path id="b{name}" d="{arc(116, 215, 145)}" fill="none"/>'
                    f'<text fill="{ink}" font-size="16" font-weight="800" font-family="PMono"><textPath href="#b{name}" startOffset="50%" text-anchor="middle">{label}</textPath></text>'))
    return out


def main():
    pages = [Page(p) for p in PAGES]
    sheet, slots = [], []
    for p in pages:
        for li, run in enumerate(p.layers):
            i = len(slots); slots.append((p, li)); sheet.append(layer_svg(p, run, (i % 10) * 240, (i // 10) * 240))
    tabs = badges()
    for name, svg in tabs:
        i = len(slots); slots.append((name, 0))
        sheet.append(f'<svg viewBox="0 0 240 240" width="240" height="240" style="left:{(i % 10) * 240}px;top:{(i // 10) * 240}px">{svg}</svg>')
    H = ((len(slots) - 1) // 10 + 1) * 240
    im = Image.new('RGBA', (2400, H))
    for start in range(0, H, 7200):
        h = min(7200, H - start)
        part = [re.sub(r'top:(\d+)px', lambda m: f'top:{int(m.group(1)) - start}px', s, count=1) for k, s in enumerate(sheet) if start <= (k // 10) * 240 < start + h]
        im.paste(shoot('\n'.join(part), 2400, h), (0, start))
    blob, layers, first_of, seen = bytearray(), [], {}, {}
    for i, (p, li) in enumerate(slots):
        x, y = (i % 10) * 240, (i // 10) * 240
        opaque = not isinstance(p, str) and li == 0 and p.nodes[0]['t'] == 'LAYER'
        y0, y1, data = encode(im.crop((x, y, x + 240, y + 240)), opaque)
        if not isinstance(p, str) and li == 0: first_of[p.name] = i
        if (y0, data) not in seen:
            while len(blob) & 1: blob.append(0)
            seen[(y0, data)] = len(blob); blob += data
        layers.append((seen[(y0, data)], y0, y1))

    fonts = Fonts()
    for p in pages:
        for n in p.nodes:
            if n['t'] != 'TEXT': continue
            for size in FONT_SIZES.get((p.name, n['bind']), [n['size']]):
                fonts.need(n['fam'], size, n['text'] + CHARS.get((p.name, n['bind']), DEFAULT_CHARS.get(p.name, DIGITS + '.' + WORDS.get(p.name, ''))))
    fonts.build()

    col = lambda s: 0xFFFFFFFF if s == 'none' else int(''.join(c * 2 for c in s[1:]) if len(s) == 4 else s[1:], 16)
    pts, nodes, meta = [], [], []
    for p in pages:
        start = len(nodes)
        for n in p.nodes:
            t = n['t']; idx = cnt = 0; flags = 0; font = 0; e = {k: n.get(k, 0.0) for k in 'abcde'}
            if t == 'LAYER': idx = first_of[p.name] + n['idx']
            if 'pts' in n: idx, cnt = len(pts), len(n['pts']); pts += n['pts']
            if n.get('round'): flags |= 1
            if n.get('hidden'): flags |= 2
            if n.get('upright'): flags |= 4
            if t == 'TEXT': font = fonts.index(n['fam'], n['size']); idx = n['anchor']; e['c'] = n['ls']
            nodes.append('{%s,%d,%d,%d,%d,%d,%d,0x%08xu,0x%08xu,%.2ff,{%s},%d,%d,"%s"}' % (
                'T_' + t, n.get('key', 255), flags, font, round(n.get('op', 1) * 255), round(n.get('fop', 1) * 255), round(n.get('sop', 1) * 255),
                col(n.get('fill', 'none')), col(n.get('stroke', 'none')), n.get('sw', 0), ','.join('%.2ff' % e[k] for k in 'abcde'), idx, cnt, n.get('text', '')))
        meta.append((p, start, len(nodes) - start))

    arr = lambda b: '\n'.join(','.join(map(str, b[i:i + 64])) + ',' for i in range(0, len(b), 64))
    o = ['#pragma once', '// Generated by tools/make-pages.py from the desktop preview art. Do not edit.', '#include "../src/scene-types.h"', 'namespace baked {', 'using namespace scene;']
    o.append(f'static const uint8_t LAYER_DATA[{len(blob)}] __attribute__((aligned(4))) = {{\n{arr(blob)}\n}};')
    o.append('static const scene::Layer LAYERS[] = {' + ','.join('{%d,%d,%d}' % l for l in layers) + '};')
    o.append(f'static const uint8_t GLYPH_BITS[{len(fonts.bits)}] = {{\n{arr(fonts.bits)}\n}};')
    o.append('static const scene::Glyph GLYPHS[] = {\n' + ',\n'.join('{%d,%.3ff,{%s}}' % (c, a, ','.join('{%d,%d,%d,%d,%d}' % g for g in (per if len(per) == 4 else [per[0], per[0], per[1], per[1]]))) for c, a, per in fonts.glyphs) + '\n};')
    kerns = [k for t in fonts.table for k in t[5]]
    o.append('static const scene::Kern KERNS[] = {' + ','.join('{%d,%d,%.3ff}' % k for k in kerns) + ',{0,0,0.0f}};')
    ko, rows = 0, []
    for size, central, space, first, count, kern, fam in fonts.table:
        rows.append('{%.1ff,%.3ff,%.3ff,%d,%d,%d,%d,%d}' % (size, central, space, first, count, ko, len(kern), fam == 'S')); ko += len(kern)
    o.append('static const scene::Font FONTS[] = {' + ','.join(rows) + f'}};\nstatic constexpr int FONT_COUNT = {len(rows)};')
    o.append('static const float POINTS[][2] = {' + ','.join('{%.2ff,%.2ff}' % q for q in pts) + '};')
    o.append('static const scene::Node NODES[] = {\n' + ',\n'.join(nodes) + '\n};')
    o.append('static const scene::Page PAGES[] = {' + ','.join('{%d,%d}' % (s, c) for _, s, c in meta) + '};')
    o.append('enum Badge : uint8_t { ' + ', '.join(n for n, _ in tabs) + f' }};\nstatic constexpr int BADGE_LAYER = {len(slots) - len(tabs)};')
    for p, _, _ in meta:
        ident = p.name.replace('-', '_')
        o.append(f'namespace {ident} {{ enum Key : uint8_t {{ ' + ', '.join(k.replace('-', '_') + '_' for k in p.keys) + ' }; }')
    o.append(f'static constexpr int MAX_KEYS = {max(len(p.keys) for p in pages)};')
    o.append('}  // namespace baked')
    out = os.path.join(ROOT, 'include/baked-pages.h'); open(out, 'w').write('\n'.join(o) + '\n')
    print(f'layers {len(layers)} {len(blob) / 1024:.0f} KB, glyphs {len(fonts.glyphs)} {len(fonts.bits) / 1024:.0f} KB, nodes {len(nodes)}, points {len(pts)}, fonts {len(fonts.table)}')


if __name__ == '__main__': main()
