import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export type Tone = 'teal' | 'amber' | 'violet' | 'blue' | 'ok' | 'mute';

/** Written out in full so Tailwind finds them. */
export const TONES: Record<Tone, { text: string; tile: string; card: string; on: string; stroke: string }> = {
  teal: { text: 'text-teal-400', tile: 'bg-teal-500/15 border-teal-500/30 text-teal-400', card: 'bg-gradient-to-br from-teal-500/10 via-teal-500/[0.03] to-cyan-500/10 border-teal-500/30 hover:border-teal-400/60', on: 'border-teal-500 bg-teal-500/15', stroke: 'text-teal-500' },
  amber: { text: 'text-amber-400', tile: 'bg-amber-500/15 border-amber-500/30 text-amber-400', card: 'bg-gradient-to-br from-amber-500/10 via-amber-500/[0.03] to-orange-500/10 border-amber-500/30 hover:border-amber-400/60', on: 'border-amber-500 bg-amber-500/15', stroke: 'text-amber-500' },
  violet: { text: 'text-violet-400', tile: 'bg-violet-500/15 border-violet-500/30 text-violet-400', card: 'bg-gradient-to-br from-violet-500/10 via-violet-500/[0.03] to-purple-500/10 border-violet-500/30 hover:border-violet-400/60', on: 'border-violet-500 bg-violet-500/15', stroke: 'text-violet-500' },
  blue: { text: 'text-blue-400', tile: 'bg-blue-500/15 border-blue-500/30 text-blue-400', card: 'border-blue-500/30', on: 'border-blue-500 bg-blue-500/15', stroke: 'text-blue-500' },
  ok: { text: 'text-emerald-400', tile: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400', card: 'border-emerald-500/30', on: 'border-emerald-500 bg-emerald-500/15', stroke: 'text-emerald-500' },
  mute: { text: 'text-content-secondary', tile: 'bg-surface-raised border-subtle text-content-secondary', card: 'border-subtle', on: 'border-subtle', stroke: 'text-content-tertiary' },
};

export function IconTile({ icon: Icon, tone, size = 'md' }: { icon: LucideIcon; tone: Tone; size?: 'sm' | 'md' | 'lg' }) {
  const box = size === 'lg' ? 'w-12 h-12 rounded-xl' : size === 'sm' ? 'w-8 h-8 rounded-lg' : 'w-10 h-10 rounded-lg';
  const icon = size === 'lg' ? 'w-6 h-6' : size === 'sm' ? 'w-4 h-4' : 'w-5 h-5';
  return <span className={`shrink-0 grid place-items-center border ${box} ${TONES[tone].tile}`}><Icon className={icon} strokeWidth={1.75} aria-hidden /></span>;
}

export function CardHead({ icon, tone, title, sub, children }: { icon: LucideIcon; tone: Tone; title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <IconTile icon={icon} tone={tone} />
      <div className="flex-1 min-w-0">
        <h2 className="text-base font-semibold text-content leading-tight">{title}</h2>
        {sub && <p className="text-[13px] text-content-secondary">{sub}</p>}
      </div>
      {children}
    </div>
  );
}

export function StatusPill({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span role="status" className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${on ? 'bg-emerald-500/15 text-emerald-400' : 'bg-surface-raised text-content-secondary'}`}>
      <span className="w-2 h-2 rounded-full bg-current" />{children}
    </span>
  );
}

export function Steps({ steps, tone }: { steps: { icon: LucideIcon; text: ReactNode; done?: boolean }[]; tone: Tone }) {
  return (
    <ol className="space-y-3">
      {steps.map((s, i) => (
        <li key={i} className="flex items-center gap-3 text-[15px] leading-snug text-content">
          <IconTile icon={s.icon} tone={s.done ? 'ok' : tone} />
          <span>{s.text}</span>
        </li>
      ))}
    </ol>
  );
}

export function Stages({ stages }: { stages: { icon: LucideIcon; label: string; percent: number }[] }) {
  return (
    <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}>
      {stages.map(({ icon: Icon, label, percent }) => {
        const color = percent >= 100 ? 'text-emerald-400' : percent > 0 ? 'text-blue-400' : 'text-content-secondary';
        return (
          <div key={label} className={`text-center text-[11.5px] font-medium ${color}`}>
            <Icon className="w-4 h-4 mx-auto mb-1.5" aria-hidden />
            <div className="h-1.5 rounded bg-surface-raised overflow-hidden mb-1.5"><div className="h-full bg-current transition-[width]" style={{ width: `${Math.min(100, percent)}%` }} /></div>
            {label}
          </div>
        );
      })}
    </div>
  );
}

export const FIELD = 'w-full h-10 px-2.5 text-sm bg-surface-input border border-subtle rounded-lg text-content placeholder:text-content-tertiary focus:outline-none focus:border-blue-500';

export function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return <label className={`block text-[13px] text-content-secondary space-y-1 ${wide ? 'sm:col-span-2' : ''}`}><span className="block">{label}</span>{children}</label>;
}

export function Fact({ icon, tone, children }: { icon: LucideIcon; tone: Tone; children: ReactNode }) {
  return <div className="flex items-center gap-3 text-[13.5px] leading-snug text-content"><IconTile icon={icon} tone={tone} size="sm" /><span className="min-w-0 break-words">{children}</span></div>;
}

/** This computer and the device, with the way between them. */
export function LinkPicture({ tone, on, wire: Wire, device: Device, computer: Computer, name, sub, thisComputer }: { tone: Tone; on: boolean; wire: LucideIcon; device: LucideIcon; computer: LucideIcon; name: string; sub: string; thisComputer: string }) {
  const c = TONES[tone];
  const round = 'w-24 h-24 rounded-full grid place-items-center border-[3px] bg-surface-input';
  return (
    <div className="flex items-start justify-between gap-2 px-2 py-5">
      {/* i18n-exempt: product name */}
      <div className="w-28 text-center"><div className={`${round} mx-auto border-blue-500 text-blue-400`}><Computer className="w-10 h-10" strokeWidth={1.5} aria-hidden /></div><p className="mt-2 text-sm font-semibold text-content">{thisComputer}</p><p className="text-xs text-content-secondary">{'ArduDeck'}</p></div>
      <div className="relative flex-1 h-24 flex items-center" aria-hidden>
        <span className={`w-full border-t-4 border-dashed ${on ? `${c.stroke} border-current` : 'border-subtle'}`} />
        <span className={`absolute left-1/2 -translate-x-1/2 w-11 h-11 rounded-full grid place-items-center border-2 bg-surface ${on ? `${c.text} border-current` : 'text-content-secondary border-subtle'}`}><Wire className="w-5 h-5" /></span>
      </div>
      <div className="w-28 text-center"><div className={`${round} mx-auto border-current ${c.text}`}><Device className="w-10 h-10" strokeWidth={1.5} aria-hidden /></div><p className="mt-2 text-sm font-semibold text-content break-words">{name}</p><p className="text-xs text-content-secondary">{sub}</p></div>
    </div>
  );
}

export function BigButton({ icon: Icon, children, onClick, disabled, done }: { icon: LucideIcon; children: ReactNode; onClick: () => void; disabled?: boolean; done?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`w-full min-h-12 px-4 py-2 rounded-xl font-semibold text-[15px] flex items-center justify-center gap-2 transition-colors ${disabled ? (done ? 'bg-emerald-500/15 text-emerald-400' : 'bg-surface-raised text-content-secondary cursor-not-allowed') : 'bg-emerald-700 hover:bg-emerald-600 text-white'}`}>
      <Icon className="w-5 h-5" aria-hidden />{children}
    </button>
  );
}
