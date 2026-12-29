#!/usr/bin/env python3
"""Copy the approved Workbench housings and FPV cockpits into hardware/esp32-display/housings.

Usage: import_housings.py <compact-housings folder> <fpv-cockpits folder> [<phone-mount folder>]
       import_housings.py --mounts <phone-mount folder>   (only the phone mounts, the rest stays)

Writes catalog.json (what the app reads), the printed STLs per item, the bought parts
(displays, boards) once in models/, a small thumbnail per item and the cutout templates.
STEP files stay in the Workbench: they are about 90 MB.
"""

import hashlib
import json
import re
import shutil
import struct
import subprocess
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / 'housings'

DISPLAYS = {
    '128-round-gc9a01': 'gc9a01-128', '130-st7789': 'st7789-13', '154-st7789': 'st7789-154', '180-st7735': 'st7735-18',
    '200-st7789': 'st7789-20', '240-ili9341': 'ili9341-24', '280-ili9341': 'ili9341-28', '350-st7796': 'st7796-35',
}
ROUND_AA_R = 16.2
ROUND_GLASS_FRONT = 1.0
RECT_GLASS_FRONT = 1.5
COMPACT_BOARDS = ['c3-supermini', 'xiao-s3']
NORMAL_BOARDS = ['devkitc38']

# Screen of each cockpit display, and which board and CS line drives it (ASSEMBLY_WIRING.md, #AD SET).
COCKPIT_FACES = {
    'fighter': {'left': ('radar', 0, 0), 'center': ('fighter', 0, 1), 'right': ('systems', 0, 2)},
    'heli': {'upper': ('heli', 0, 0), 'lower-left': ('map', 0, 1), 'lower-right': ('systems', 0, 2)},
    'cessna': {'top-left': ('asi', 0, 0), 'top-center': ('adi', 0, 1), 'top-right': ('alt', 0, 2),
               'bot-left': ('turn', 1, 0), 'bot-center': ('hsi', 1, 1), 'bot-right': ('vsi', 1, 2)},
    'micro': {'': ('fighter', 0, 0)},
}
COCKPIT_LOOK = {'fighter': 'fighter', 'heli': 'apache', 'cessna': 'cessna', 'micro': 'fighter'}

PART_KEEP = ('name', 'file', 'group', 'count', 'filament', 'on', 'down', 'supports', 'size', 'volume_mm3', 'area_mm2')


def stl_box(path: Path):
    b = path.read_bytes()
    n = struct.unpack('<I', b[80:84])[0]
    lo = [1e9] * 3
    hi = [-1e9] * 3
    for i in range(n):
        o = 84 + i * 50 + 12
        for k in range(3):
            v = struct.unpack('<3f', b[o + 12 * k:o + 12 * k + 12])
            for a in range(3):
                lo[a] = min(lo[a], v[a])
                hi[a] = max(hi[a], v[a])
    return lo, hi


def union(boxes):
    lo = [min(b[0][a] for b in boxes) for a in range(3)]
    hi = [max(b[1][a] for b in boxes) for a in range(3)]
    return [round(hi[a] - lo[a], 1) for a in range(3)]


def thumb(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '78', '-Z', '640', str(src), '--out', str(dst)], check=True, capture_output=True)


def model_copy(src: Path, models: dict) -> str:
    digest = hashlib.sha1(src.read_bytes()).hexdigest()[:10]
    name = f'{digest}.stl'
    if digest not in models:
        shutil.copyfile(src, OUT / 'models' / name)
        models[digest] = name
    return f'models/{name}'


def parts_of(variant: Path, item_dir: Path, models: dict):
    """Printed parts copied next to the item, bought parts into models/. Returns (printed, bought, size)."""
    meta = json.loads((variant / 'stl' / 'parts.json').read_text())['parts']
    printed_meta = {p['file']: p for p in json.loads((variant / 'print.json').read_text())['parts']}
    printed, bought, boxes = [], [], []
    for p in meta:
        src = variant / 'stl' / p['file']
        if not src.exists():
            continue
        boxes.append(stl_box(src))
        if p['file'] in printed_meta:
            shutil.copyfile(src, item_dir / p['file'])
            info = {k: printed_meta[p['file']][k] for k in PART_KEEP if k in printed_meta[p['file']]}
            info['color'] = p.get('color', '#3b424c')
            printed.append(info)
        else:
            bought.append({'file': model_copy(src, models), 'color': p.get('color', '#1f2937'), 'name': p['name']})
    return printed, bought, union(boxes)


def cutouts(readme: str):
    sizes = {}
    for row in readme.splitlines():
        m = re.match(r'\|.*?\| `([0-9a-z-]+)/` \|.*?\|.*?\| `([^`]+)`', row)
        if m:
            sizes[m.group(1)] = m.group(2)
    return sizes


def hardware(display: str, variant: str):
    use = variant.split('-', 1)[1]
    compact = variant.startswith('compact')
    axial = display in ('130-st7789', '154-st7789')
    hw = [{'kind': 'insert', 'qty': 4, 'size': 'M2 x 3.0'}]
    if compact:
        hw.append({'kind': 'screw', 'qty': 4, 'size': {'desk': 'M2 x 18', 'panel': 'M2 x 16', '57mm': 'M2 x 14'}[use]})
    elif axial:
        hw.append({'kind': 'insert', 'qty': 4, 'size': 'M2 x 3.0'})
        hw += [{'kind': 'screw', 'qty': 4, 'size': 'M2 x 6'}, {'kind': 'screw', 'qty': 4, 'size': 'M2 x 8'}]
    else:
        hw.append({'kind': 'screw', 'qty': 4, 'size': 'M2 x 30'})
    if use == '57mm':
        hw += [{'kind': 'insert', 'qty': 4, 'size': 'M4 x 4.0'}, {'kind': 'panelScrew', 'qty': 4, 'size': 'M4'}]
    hw += [{'kind': 'siliconeWire', 'qty': 1}, {'kind': 'kapton', 'qty': 1}] if compact else [{'kind': 'dupont', 'qty': 1}]
    return hw


def import_housings(src: Path, models: dict):
    readme = (src / 'README.md').read_text()
    cut = cutouts(readme)
    items = []
    for folder, module in DISPLAYS.items():
        rect = {}
        if folder != '128-round-gc9a01':
            build = (src / 'build.py').read_text()
            block = re.search(r'folder="' + folder + r'"(.*?)\n    \)', build, re.S).group(1)
            num = lambda k, d=0.0: float((re.search(k + r'\s*=\s*([-0-9.]+)', block) or [None, d])[1])
            rect = {'w': num('aa_y'), 'h': num('aa_z'), 'dy': num('aa_dy'), 'dz': num('aa_dz')}
        for variant in sorted(p for p in (src / folder).iterdir() if (p / 'print.json').exists()):
            vid = variant.name
            item_dir = OUT / folder / vid
            item_dir.mkdir(parents=True, exist_ok=True)
            printed, bought, size = parts_of(variant, item_dir, models)
            hero = src / folder / 'renders' / f'{vid}-assembled-hero.png'
            if hero.exists():
                thumb(hero, item_dir / 'thumb.jpg')
            if rect:
                screen = {'module': module, 'center': [RECT_GLASS_FRONT, rect['dy'], rect['dz']], 'right': [0, 1, 0], 'up': [0, 0, 1], 'w': rect['w'], 'h': rect['h'], 'round': False}
            else:
                screen = {'module': module, 'center': [ROUND_GLASS_FRONT, 0, 0], 'right': [0, 1, 0], 'up': [0, 0, 1], 'w': ROUND_AA_R * 2, 'h': ROUND_AA_R * 2, 'round': True}
            screen.update({'board': 0, 'cs': 0})
            use = vid.split('-', 1)[1]
            item = {
                'id': f'{folder}/{vid}', 'kind': 'housing', 'dir': f'{folder}/{vid}', 'use': 'panel57' if use == '57mm' else use,
                'build': 'compact' if vid.startswith('compact') else 'normal', 'boards': COMPACT_BOARDS if vid.startswith('compact') else NORMAL_BOARDS,
                'boardCount': 1, 'screens': [screen], 'size': size, 'parts': printed, 'models': bought, 'hardware': hardware(folder, vid),
                'thumb': 'thumb.jpg' if hero.exists() else None, 'family': folder,
            }
            if use in ('panel', '57mm'):
                files = []
                for ext in ('svg', 'pdf', 'dxf'):
                    f = src / folder / 'drawings' / f'panel-cutout.{ext}'
                    if f.exists() and use == 'panel':
                        shutil.copyfile(f, OUT / folder / f.name)
                        files.append(f'{folder}/{f.name}')
                item['cutout'] = {'mm': 'Ø57.15' if use == '57mm' else cut.get(folder), 'files': files}
            items.append(item)
    return items


def planned_faces(c: Path, meta: dict) -> dict:
    """Faces and boards from the #AD SET lines of ASSEMBLY_WIRING.md, one line per board, screens in the order of cockpit_meta."""
    sets = [json.loads(line[len('#AD SET '):]) for line in (c / 'ASSEMBLY_WIRING.md').read_text().splitlines() if line.startswith('#AD SET ')]
    split = lambda s: [{'x': a['x'] / s['w'], 'y': a['y'] / s['h'], 'w': a['w'] / s['w'], 'h': a['h'] / s['h'], 'face': a['layout']} for a in s.get('areas', [])]
    flat = [((s.get('layout') or (s.get('areas') or [{}])[0].get('layout', 'fighter')), b, i, split(s)) for b, one in enumerate(sets) for i, s in enumerate(one['screens'])]
    return {re.match(r'Display ?([a-z-]*)', d['label']).group(1): flat[min(n, len(flat) - 1)] for n, d in enumerate(meta['displays'])}


GLASS_BEHIND_MM = 1.6
WINDOW_DEPTH_MM = 4.0


def stl_triangles(path: Path):
    b = path.read_bytes()
    n = struct.unpack('<I', b[80:84])[0]
    return [[struct.unpack('<3f', b[96 + i * 50 + 12 * k:108 + i * 50 + 12 * k]) for k in range(3)] for i in range(n)]


def measure_windows(stl: Path, screen: dict, px: dict) -> None:
    """Adds to each hole the real window in the printed bezel, in screen pixels: the narrowest opening on the way out from the glass."""
    right, up, c = screen['right'], screen['up'], screen['center']
    out = [right[1] * up[2] - right[2] * up[1], right[2] * up[0] - right[0] * up[2], right[0] * up[1] - right[1] * up[0]]
    dot = lambda a, b: sum(a[i] * b[i] for i in range(3))
    size = (px['w'], px['h'])
    kx, ky = size[0] / screen['w'], size[1] / screen['h']
    # Every corner as screen pixels (x right, y down) and millimetres in front of the glass.
    flat = []
    for tri in stl_triangles(stl):
        pts = [[v[i] - c[i] for i in range(3)] for v in tri]
        flat.append([((dot(p, right) + screen['w'] / 2) * kx, (screen['h'] / 2 - dot(p, up)) * ky, dot(p, out)) for p in pts])
    cuts = []
    for step in range(1, int(WINDOW_DEPTH_MM / 0.1)):
        z = step * 0.1 + 0.003
        for t in flat:
            ends = []
            for a, b in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
                if (a[2] < z) != (b[2] < z):
                    f = (z - a[2]) / (b[2] - a[2])
                    ends.append((a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])))
            if len(ends) == 2:
                cuts.append(ends)
    for h in screen['bezel']:
        # Just off the centre, so no line runs along a triangle edge.
        mid = (h['x'] + h['w'] / 2 + 0.013, h['y'] + h['h'] / 2 + 0.017)
        edge = {}
        for axis in (0, 1):
            across = 1 - axis
            for sign in (-1, 1):
                hits = []
                for a, b in cuts:
                    if (a[across] < mid[across]) != (b[across] < mid[across]):
                        at = a[axis] + (mid[across] - a[across]) / (b[across] - a[across]) * (b[axis] - a[axis])
                        if (at - mid[axis]) * sign > 0:
                            hits.append(abs(at - mid[axis]))
                if not hits:
                    raise SystemExit(f'{stl}: no window edge around {h["face"]}')
                edge[axis, sign] = min(max(mid[axis] + sign * min(hits), 0), size[axis])
        x, y = edge[0, -1], edge[1, -1]
        h['window'] = {'x': round(x, 1), 'y': round(y, 1), 'w': round(edge[0, 1] - x, 1), 'h': round(edge[1, 1] - y, 1)}


def bezel_of(c: Path, screens: int) -> dict:
    """The holes of a single-screen bezel from bezel_areas.json; the instruments are lined up with them."""
    f = c / 'bezel_areas.json'
    if screens != 1 or not f.exists():
        return {}
    data = json.loads(f.read_text())
    holes = [{k: h[k] for k in ('face', 'x', 'y', 'w', 'h')} | ({'round': True} if h.get('round') else {}) for h in data.get('holes', [])]
    sw, sh = data['screen']['w'], data['screen']['h']
    areas = [{'x': h['x'] / sw, 'y': h['y'] / sh, 'w': h['w'] / sw, 'h': h['h'] / sh, 'face': h['face']} for h in holes]
    return {'bezel': holes, 'areas': areas} if holes else {}


def import_cockpits(src: Path, models: dict):
    items = []
    slugs = sorted(p.name for p in src.iterdir() if (p / 'cockpit_meta.json').exists())
    for slug in slugs:
        c = src / slug
        meta = json.loads((c / 'cockpit_meta.json').read_text())
        faces = COCKPIT_FACES.get(slug) or planned_faces(c, meta)
        item_dir = OUT / 'cockpits' / slug
        item_dir.mkdir(parents=True, exist_ok=True)
        printed, bought, size = parts_of(c, item_dir, models)
        screens = []
        for d in meta['displays']:
            where = re.match(r'Display ?([a-z-]*)', d['label']).group(1)
            face, board, cs, *rest = faces[where]
            p = d['active_corners_world']
            sub = lambda a, b: [a[i] - b[i] for i in range(3)]
            length = lambda v: sum(x * x for x in v) ** 0.5
            right, up = sub(p[0], p[1]), sub(p[3], p[0])
            out = [right[1] * up[2] - right[2] * up[1], right[2] * up[0] - right[0] * up[2], right[0] * up[1] - right[1] * up[0]]
            out = [x / length(out) for x in out]
            # The corners lie on the bezel front; the glass is GLASS_BEHIND_MM further in, under the holes.
            centre = [d['active_center_world'][i] - out[i] * GLASS_BEHIND_MM for i in range(3)]
            screens.append({
                'module': d['mod_id'], 'center': [round(x, 3) for x in centre],
                'right': [round(x / length(right), 5) for x in right], 'up': [round(x / length(up), 5) for x in up],
                'w': round(length(right), 2), 'h': round(length(up), 2), 'round': bool(d.get('round')), 'face': face, 'board': board, 'cs': cs,
                **({'areas': rest[0]} if rest and rest[0] else {}),
                **bezel_of(c, len(meta['displays'])),
            })
            if screens[-1].get('bezel'):
                measure_windows(c / 'stl' / 'instrument_panel_bezel.stl', screens[-1], json.loads((c / 'bezel_areas.json').read_text())['screen'])
        files = []
        for ext in ('svg', 'pdf', 'dxf'):
            f = c / f'cut_template.{ext}'
            if f.exists():
                shutil.copyfile(f, item_dir / f.name)
                files.append(f'cockpits/{slug}/{f.name}')
        hero = src / 'renders' / f'{slug}-screen-hero.png'
        if not hero.exists():
            hero = next(iter(sorted((c / 'renders').glob('*hero*.png'))), hero) if (c / 'renders').exists() else hero
        if hero.exists():
            thumb(hero, item_dir / 'thumb.jpg')
        print_meta = json.loads((c / 'print.json').read_text())
        items.append({
            'id': f'cockpits/{slug}', 'kind': 'cockpit', 'slug': slug, 'dir': f'cockpits/{slug}', 'use': 'cockpit', 'build': 'compact', 'boards': COMPACT_BOARDS,
            'family': slug.split('_')[0], 'boardCount': len(meta['mcus']), 'look': COCKPIT_LOOK.get(slug.split('_')[0], 'fighter'), 'screens': screens, 'size': size, 'parts': printed, 'models': bought,
            'eye': {'pos': meta['example_eye_pos'], 'pitch': meta['example_eye_pitch_deg']},
            'hardware': [{'kind': 'screw', 'qty': 6 if slug == 'cessna' else 4, 'size': 'M2 x 6'}, {'kind': 'dockScrew', 'qty': 4, 'size': 'M2.5'}, {'kind': 'velcro', 'qty': 1}, {'kind': 'siliconeWire', 'qty': 1}],
            'cutout': {'mm': None, 'files': files}, 'thumb': 'thumb.jpg' if hero.exists() else None,
            'levels': print_meta.get('levels'),
        })
    return items


# Radio phone mounts: (folder in the job, gauge folder, name, how it holds on).
MOUNT_RADIOS = {
    'tx15': ('.', 'fit_gauge', 'RadioMaster TX15', 'handle'),
    'boxer': ('radios/boxer', 'gauges/boxer', 'RadioMaster Boxer', 'handle'),
    'gx12': ('radios/gx12', 'gauges/gx12', 'RadioMaster GX12', 'handle'),
    'pocket': ('radios/pocket', 'gauges/pocket', 'RadioMaster Pocket', 'nano'),
    'gx10': ('radios/gx10', 'gauges/gx10', 'RadioMaster GX10', 'nano'),
    'gx15': ('radios/gx15', 'gauges/gx15', 'RadioMaster GX15', 'jr'),
    'tx16s-mk3': ('radios/tx16s_mk3', 'gauges/tx16s_mk3', 'RadioMaster TX16S MK3', 'jr'),
}
# Cut from metal, never printed to carry a phone.
MOUNT_METAL = {'nano_shoe.stl'}
# Bought hardware: a piece of the BOM line's name -> the app's hardware kind.
MOUNT_HARDWARE = (
    ('(tilt)', 'boltTilt'), ('(cradle)', 'boltCradle'), ('M4 x 16 hex', 'boltThumb'), ('handle screws', 'handleScrew'),
    ('countersunk', 'countersunk'), ('hex nuts', 'nut'), ('washers', 'washer'), ('heat-set', 'insert'),
)


def flat_down(path: Path):
    """The outward direction of the largest flat face the part can rest on: the face to lay on the bed.

    Parts come in their assembled pose, so that face need not line up with an axis.
    """
    tris = stl_triangles(path)
    faces = {}
    for a, b, c in tris:
        u, v = [b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)]
        n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
        length = sum(x * x for x in n) ** 0.5
        if length > 1e-9:
            key = tuple(round(x / length, 3) + 0.0 for x in n)
            faces[key] = faces.get(key, 0.0) + length / 2
    points = {v for t in tris for v in t}
    for normal, _ in sorted(faces.items(), key=lambda f: -f[1]):
        reach = [sum(normal[i] * v[i] for i in range(3)) for v in points]
        far = max(reach)
        # The face at the far end, not one sunk inside the part.
        area = 0.0
        for a, b, c in tris:
            if all(far - sum(normal[i] * v[i] for i in range(3)) < 0.05 for v in (a, b, c)):
                u, v = [b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)]
                area += sum(x * x for x in [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]) ** 0.5 / 2
        if area >= 0.5 * faces[normal]:
            return list(normal)
    return [0, 0, -1]


def measured(path: Path):
    """Size, volume and surface of an STL."""
    tris = stl_triangles(path)
    volume = area = 0.0
    for a, b, c in tris:
        u, v = [b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)]
        n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
        area += sum(x * x for x in n) ** 0.5 / 2
        volume += sum(a[i] * n[i] for i in range(3)) / 6
    return union([stl_box(path)]), round(abs(volume)), round(area)


def mount_part(src: Path, meta: dict, printed: dict):
    # Most parts are the same file for every radio, so each is stored once.
    shared = hashlib.sha1(src.read_bytes()).hexdigest()[:10]
    (OUT / 'mounts' / 'common' / shared).mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, OUT / 'mounts' / 'common' / shared / src.name)
    size, volume, area = measured(src)
    out = {'name': meta['name'], 'file': f'{shared}/{src.name}', 'group': meta.get('group', ''), 'count': meta.get('count', 1), 'color': meta.get('color', '#3b424c'),
           'size': size, 'volume_mm3': volume, 'area_mm2': area}
    if src.name in printed:
        p = printed[src.name]
        out.update({'filament': p['filament'], 'on': p['on'], 'down': p['down'], 'supports': p['supports'], **p.get('tuned', {})})
    elif src.name in MOUNT_METAL:
        out.update({'filament': 'metal', 'on': '', 'supports': False})
    else:
        out.update({'filament': 'TPU', 'on': 'Largest flat face down', 'down': flat_down(src), 'supports': False})
    return out


def import_mounts(src: Path, models: dict):
    items = []
    for key, (folder, gauge, radio, fixing) in MOUNT_RADIOS.items():
        variant = src / folder
        printed = {p['file']: p for p in json.loads((variant / 'print.json').read_text())['parts']}
        parts, spares, metal, bought, boxes = [], [], [], [], []
        for meta in json.loads((variant / 'stl' / 'parts.json').read_text())['parts']:
            f = variant / 'stl' / meta['file']
            # The radio and phone stand-ins are for the 3D view only.
            if meta.get('glass'):
                if 'keep_out' not in f.name:
                    bought.append({'file': model_copy(f, models), 'color': '#8b93a3', 'name': meta['name'], 'opacity': 0.22})
                continue
            boxes.append(stl_box(f))
            (metal if f.name in MOUNT_METAL else parts).append(mount_part(f, meta, printed))
        for folder2 in (gauge, 'jaw_pads'):
            where = src / folder2
            gp = where / 'print.json'
            extra = {p['file']: p for p in json.loads(gp.read_text())['parts']} if gp.exists() and folder2 != 'jaw_pads' else {}
            for meta in json.loads((where / 'stl' / 'parts.json').read_text())['parts']:
                spares.append(mount_part(where / 'stl' / meta['file'], meta, extra))
        summary = json.loads((variant / 'engineering_summary.json').read_text())
        hw = []
        for line in json.loads((variant / 'bom.json').read_text())['items']:
            if line['kind'] == 'made':
                continue
            kind = next(k for piece, k in MOUNT_HARDWARE if piece in line['item'])
            size = re.search(r'M\d(?: x [\d.]+)?', line['item']).group(0)
            hw.append({'kind': kind, 'qty': line['qty'], 'size': size})
        if fixing != 'handle':
            hw.append({'kind': 'cord', 'qty': 1})
        items.append({
            'id': f'mounts/{key}', 'kind': 'mount', 'dir': 'mounts/common', 'use': 'radio', 'build': 'compact', 'family': f'mount-{key}', 'radio': radio,
            'fixing': fixing, 'phoneLimitG': summary['phone_limit_g'], 'boards': [], 'boardCount': 0, 'screens': [], 'size': union(boxes),
            'parts': parts, 'spares': spares, 'metal': metal, 'models': bought, 'hardware': hw, 'thumb': None,
        })
    return items


def previews(folders=None) -> None:
    for folder in folders or [OUT]:
        subprocess.run(['node', str(Path(__file__).parent / 'housing_previews.mjs'), str(folder)], check=True)


def only_mounts(src: Path) -> None:
    catalog = json.loads((OUT / 'catalog.json').read_text())
    shutil.rmtree(OUT / 'mounts', ignore_errors=True)
    others = [i for i in catalog['items'] if i['kind'] != 'mount']
    models = {Path(m['file']).stem: Path(m['file']).name for i in others for m in i['models']}
    # Models that only the previous mounts used.
    for f in (OUT / 'models').iterdir():
        if f.stem not in models:
            f.unlink()
    catalog['items'] = others + import_mounts(src, models)
    (OUT / 'catalog.json').write_text(json.dumps(catalog, indent=1) + '\n')
    print(f"{len(catalog['items']) - len(others)} phone mounts in {OUT}")


def main() -> None:
    if sys.argv[1] == '--mounts':
        only_mounts(Path(sys.argv[2]))
        # The other previews stay byte for byte as they were.
        previews([OUT / 'mounts', OUT / 'models'])
        return
    housings, cockpits = Path(sys.argv[1]), Path(sys.argv[2])
    if OUT.exists():
        shutil.rmtree(OUT)
    (OUT / 'models').mkdir(parents=True)
    models: dict = {}
    items = import_housings(housings, models) + import_cockpits(cockpits, models)
    if len(sys.argv) > 3:
        items += import_mounts(Path(sys.argv[3]), models)
    base = json.loads((housings / 'print.json').read_text())
    catalog = {'version': 1, 'nozzle': base['nozzle_mm'], 'line': base['line_mm'], 'bed': base['bed_mm'], 'levels': base['levels'], 'filaments': base['filaments'], 'items': items}
    (OUT / 'catalog.json').write_text(json.dumps(catalog, indent=1) + '\n')
    size = sum(f.stat().st_size for f in OUT.rglob('*') if f.is_file())
    print(f'{len(items)} items, {len(models)} shared models, {size / 1e6:.1f} MB in {OUT}')
    previews()


if __name__ == '__main__':
    main()
