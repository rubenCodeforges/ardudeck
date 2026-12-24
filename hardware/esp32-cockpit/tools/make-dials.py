#!/usr/bin/env python3
"""Builds src/dials.inc from the art of the instrument displays, every part as a shape the canvas draws.

  python3 tools/make-dials.py

The art is ArduDeck's own (instrument-displays/depth/art), its moving parts are marked data-bind. ArduDeck draws the
same files (cockpit/dials.ts) and ../esp32-display/src/scene-binders.inc moves them, so there is one source.
"""
import importlib.util, json, math, os, re, sys, types

HERE = os.path.dirname(os.path.abspath(__file__))
PAGES_PY = os.path.join(HERE, '../../esp32-display/tools/make-pages.py')
ART = os.path.join(HERE, '../../../apps/desktop/src/renderer/components/instrument-displays/depth/art')
COLORS = os.path.join(HERE, '../../../apps/desktop/src/renderer/components/cockpit/dial-colors.json')
# make-pages.py reads the art; only its pictures need these.
for name, part in (('PIL', 'Image'), ('fontTools', None), ('fontTools.ttLib', 'TTFont'), ('uharfbuzz', None)):
    if name not in sys.modules:
        m = types.ModuleType(name)
        if part: setattr(m, part, None)
        sys.modules[name] = m
spec = importlib.util.spec_from_file_location('pages', PAGES_PY)
pages = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pages)
pages.ART = ART
NS = pages.NS


class Dial(pages.Page):
    """All of it as shapes: nothing is left for a stored picture."""

    def walk(self, e, ctx, op, chain, dyn):
        if e.tag == NS + 'g' and not (e.get('data-bind') or e.get('transform') or e.get('clip-path')):
            ctx = {**ctx, **{k: e.get(k) for k in pages.INHERIT if e.get(k) is not None}}
            for c in e: self.walk(c, ctx, op * pages.f(e.get('opacity'), 1), chain, True)
            return
        dashed = e.get('stroke-dasharray')
        at = len(self.nodes)
        # A bare clip is dropped: what it would cut lies under the rim.
        if e.tag == NS + 'g' and e.get('clip-path') and not (e.get('data-bind') or e.get('transform')):
            circle = self.clips[re.match(r'url\(#(.+)\)', e.get('clip-path')).group(1)]
            if pages.f(circle.get('r')) >= 105: del e.attrib['clip-path']; return self.walk(e, ctx, op, chain, True)
        super().walk(e, ctx, op, chain, True)
        if dashed:
            for n in self.nodes[at:]: n['dash'] = [float(v) for v in re.split(r'[ ,]+', dashed)]

    def path(self, n, d):
        super().path(n, d)
        # A slice of a ring is drawn as an arc: it has no corners to count.
        arcs = [list(map(float, m)) for m in re.findall(r'A\s*([\d.]+)[ ,]+[\d.]+[ ,]+0[ ,]+[01][ ,]+[01][ ,]+(-?[\d.]+)[ ,]+(-?[\d.]+)', d)]
        if n['t'] != 'POLY' or len(arcs) != 2 or n['stroke'] != 'none' or not re.fullmatch(r'[MLAZ\d\s.,-]+', d): return
        x0, y0 = map(float, re.match(r'M\s*(-?[\d.]+)[ ,]+(-?[\d.]+)', d).groups())
        r0, x1, y1 = arcs[0]
        if abs(math.hypot(x0 - 120, y0 - 120) - r0) > .6 or abs(math.hypot(x1 - 120, y1 - 120) - r0) > .6: return
        a0, a1 = (math.degrees(math.atan2(x - 120, 120 - y)) for x, y in ((x0, y0), (x1, y1)))
        if a1 <= a0: a1 += 360
        r1 = arcs[1][0]
        del n['pts']
        n.update(t='SLICE', a=120.0, b=120.0, c=(r0 + r1) / 2, d=a0, e=a1, sw=abs(r0 - r1))


def hexa(s): return 0xFFFFFFFF if s in ('none', None) else int(''.join(c * 2 for c in s[1:]) if len(s) == 4 else s[1:], 16)


def main():
    dials = [Dial(p) for p in pages.PAGES]
    types_ = ['T_GB', 'T_GE', 'T_LINE', 'T_POLY', 'T_PLINE', 'T_ARC', 'T_CIRC', 'T_RRECT', 'T_TEXT', 'T_SLICE']
    pts, nodes, meta, where, seen = [], [], [], {}, set()
    for p in dials:
        start = len(nodes)
        for n in p.nodes:
            t = n['t']; idx = cnt = flags = size = 0
            assert t != 'LAYER', p.name
            e = {k: n.get(k, 0.0) for k in 'abcde'}
            if 'pts' in n:
                key = tuple((round(x, 2), round(y, 2)) for x, y in n['pts'])
                if key not in where: where[key] = len(pts); pts += key
                idx, cnt = where[key], len(key)
            if n.get('round'): flags |= 1
            if n.get('hidden'): flags |= 2
            if n.get('upright'): flags |= 4
            if 'dash' in n: e['e'] = n['dash'][0]; flags |= 8
            if t == 'TEXT': idx = n['anchor']; size = n['size']; flags |= 16 if n['fam'] == 'S' else 0
            if t == 'TEXT': e['c'] = size
            fill, stroke = n.get('fill', 'none'), n.get('stroke', 'none')
            if t == 'SLICE': fill, stroke = fill, 'none'
            if p.name in pages.PAGES[:24]: seen |= {c for c in (fill, stroke) if c != 'none'}
            of = lambda k: round(n.get('op', 1) * n.get(k, 1) * 255)
            text = n.get('text', '')
            nodes.append('{T_%s,%d,%d,%d,%d,0x%08xu,0x%08xu,%s,{%s},%d,%d,%s}' % (t, n.get('key', 255), flags, of('fop'), of('sop'), hexa(fill), hexa(stroke),
                         num(n.get('sw', 0)), ','.join(num(e[k]) for k in 'abcde'), idx, cnt, json.dumps(text, ensure_ascii=False) if t == 'TEXT' else 'nullptr'))
        meta.append((p, start, len(nodes) - start))
    table = json.load(open(COLORS))
    o = ['// Generated by tools/make-dials.py from the art of the instrument displays. Do not edit.',
         'enum Type : uint8_t { ' + ', '.join(types_) + ' };',
         'enum Flag : uint8_t { F_ROUND = 1, F_HIDDEN = 2, F_UPRIGHT = 4, F_DASH = 8, F_SANS = 16 };', 'static constexpr uint32_t NONE = 0xFFFFFFFFu;',
         '/** v: line x1 y1 x2 y2 | circle x y r | arc and slice x y r from to | box x y w h radius | text x y size | group angle x y radius. */',
         'struct Node { Type type; uint8_t key, flags, fillAlpha, strokeAlpha; uint32_t fill, stroke; float width, v[5]; uint16_t index, count; const char *text; };',
         'struct Page { uint16_t first, count; };']
    o.append('static const float POINTS[][2] = {' + ','.join('{%s,%s}' % (num(x), num(y)) for x, y in pts) + '};')
    o.append('static const Node NODES[] = {\n' + ',\n'.join(nodes) + '\n};')
    o.append('static const Page PAGES[] = {' + ','.join('{%d,%d}' % (s, c) for _, s, c in meta) + '};')
    o.append('static const char *const DIAL_IDS[] = {' + ','.join(f'"d-{p.name}"' for p, _, _ in meta) + '};')
    for p, _, _ in meta: o.append(f"namespace {p.name.replace('-', '_')} {{ enum Key : uint8_t {{ " + ', '.join(k.replace('-', '_') + '_' for k in p.keys) + ' }; }')
    o.append(f'static constexpr int MAX_KEYS = {max(len(p.keys) for p in dials)}, OWN_COLORS_FROM = 24;')
    o.append('/** Which colour of the look a colour of the art is, and how bright. Colours that are not here stay, like amber and red. */')
    o.append('struct Tint { uint32_t art; uint32_t Look::*role; uint32_t as; };')
    o.append('static const Tint TINTS[] = {' + ','.join('{0x%06x,&Look::%s,0x%06x}' % (hexa(a), role, hexa(table['as'][role])) for role, list_ in table['roles'].items() for a in sorted(list_, key=hexa)) + '};')
    open(os.path.join(HERE, '../src/dials.inc'), 'w').write('\n'.join(o) + '\n')
    known = {hexa(a) for l in table['roles'].values() for a in l} | {hexa(a) for a in table['stay']}
    print(f'{len(nodes)} shapes, {len(pts)} points'); print('not in dial-colors.json:', sorted({c for c in seen if hexa(c) not in known}))


def num(v): return re.sub(r'\.?0+$', '', '%.2f' % v) + ('.0f' if float('%.2f' % v) == int(float('%.2f' % v)) else 'f')


if __name__ == '__main__': main()
