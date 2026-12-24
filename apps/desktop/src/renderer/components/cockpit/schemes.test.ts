import { describe, expect, it } from 'vitest';
import { LOOKS, type LookId } from './looks';
import { SCHEMES, SCHEME_IDS, boardColors, hardToRead, paint, pickColor, rolesOf } from './schemes';
import { PRESETS, boardConfig, styled, withStyle } from './cockpit-model';

const STYLES = Object.keys(LOOKS) as LookId[];
describe('cockpit colours', () => {
  it('are the colours of the style until something is picked', () => { for (const l of STYLES) { expect(paint(l).look).toBe(LOOKS[l]); expect(boardColors(l)).toBeNull(); } });
  it('of a scheme are the same in every style, warnings and lettering stay', () => {
    for (const scheme of SCHEME_IDS) for (const l of STYLES) { const { look, hud } = paint(l, { scheme }); expect(look).toMatchObject({ white: SCHEMES[scheme].text, sky: SCHEMES[scheme].sky, red: LOOKS[l].red, amber: LOOKS[l].amber, letters: LOOKS[l].letters, aged: LOOKS[l].aged }); expect(hud).toBe(SCHEMES[scheme].hud); }
  });
  it('mix the dim shades like the board does', () => { expect(paint('cessna', { scheme: 'arctic' }).look).toMatchObject({ roseDim: '#bfd0de', route: '#c261ab', scopeSweep: '111,211,255' }); });
  it('move only what a picked colour touches', () => { const c = pickColor(undefined, 'sky', '#804020'); expect(Object.keys(boardColors('fighter', c)!).sort()).toEqual(['dialSky', 'sky', 'skyTop']); expect(rolesOf('fighter', c).skyTop).toBe('#402010'); });
  it('go to the board in six digits, under names it knows', () => {
    for (const scheme of SCHEME_IDS) for (const l of STYLES) for (const [k, v] of Object.entries(boardColors(l, { scheme, own: { text: '#fff' } })!)) { expect(v).toMatch(/^#[0-9a-f]{6}$/); expect(['red', 'amber', 'letters', 'aged']).not.toContain(k); }
  });
  it('go back one by one, and all together', () => { const c = pickColor({ scheme: 'dusk' }, 'hud', '#ffffff'); expect(c).toEqual({ scheme: 'dusk', own: { hud: '#ffffff' } }); expect(pickColor(c, 'hud', null)).toEqual({ scheme: 'dusk' }); expect(pickColor({ own: { hud: '#ffffff' } }, 'hud', null)).toBeUndefined(); });
  it('are readable in every scheme and style, and say so when they are not', () => { for (const l of STYLES) expect([l, hardToRead(l)]).toEqual([l, []]); for (const scheme of SCHEME_IDS) expect([scheme, hardToRead('plain', { scheme })]).toEqual([scheme, []]); expect(hardToRead('plain', { own: { text: '#101010', hud: '#100000' } })).toEqual(['text', 'hud']); expect(hardToRead('plain', { own: { sky: '#ffffff' } })).toEqual(['sky']); });
  it('stay when the style changes, and travel with the cockpit', () => { const kit = { ...PRESETS[1]!.cockpit, colors: { scheme: 'naval' as const } }; const next = withStyle(kit, 'apache'); expect(next.colors).toEqual({ scheme: 'naval' }); expect(styled(next, 'apache')).toBe(true); expect(boardConfig(next, '').colors).toMatchObject({ sky: '#2596b8' }); expect(boardConfig(PRESETS[0]!.cockpit, '').colors).toBeNull(); });
});
