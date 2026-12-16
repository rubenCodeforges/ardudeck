import type { TFunction } from 'i18next';

const DIRS = ['up', 'down', 'left', 'right', 'forward', 'back', 'press'];
// i18n-exempt: printed on the device itself
const PRINTED = /^([A-Z0-9]{1,4}|Xbox|Steam|View|Menu|Share|Options|Create|Home|Capture)$/;
const camel = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+(.)?/g, (_, c: string | undefined) => (c ?? '').toUpperCase());

/** A drawn control's name in the pilot's language. Anything printed on the device (SA, LB, TMS) stays as it is. */
export function controlName(name: string, t: TFunction): string {
  const word = (s: string): string => (PRINTED.test(s) ? s : t(`input:ctl.${camel(s)}`));
  let m = /^(.+) ([↔↕])$/.exec(name);
  if (m) return `${controlName(m[1]!, t)} ${m[2]}`;
  m = /^(Axis|Button) (\d+), (.+)$/.exec(name);
  if (m) {
    const detail = /^(.+?)( [↔↕])?$/.exec(m[3]!)!;
    return `${controlName(`${m[1]} ${m[2]}`, t)}, ${t(`input:ctl.low.${camel(detail[1]!)}`)}${detail[2] ?? ''}`;
  }
  m = /^(Axis|Button|Base|Dial|Orange button) (\d+)$/.exec(name);
  if (m) return t(`input:ctl.${camel(m[1]!)}N`, { n: m[2] });
  m = /^(S1|S2|P1|P2|LS|RS) (dial|slider|wheel)$/.exec(name);
  if (m) return `${m[1]} ${t(`input:ctl.low.${m[2]}`)}`;
  m = /^(\d) (Trigger|Thumb|Left|Right)$/.exec(name);
  if (m) return `${m[1]} ${word(m[2]!)}`;
  const cut = name.lastIndexOf(' ');
  const dir = name.slice(cut + 1);
  if (cut > 0 && DIRS.includes(dir) && name !== 'Lift and press') /* i18n-exempt */ return t('input:ctl.withDir', { name: word(name.slice(0, cut)), dir: t(`input:dir.${dir}`) });
  return word(name);
}
