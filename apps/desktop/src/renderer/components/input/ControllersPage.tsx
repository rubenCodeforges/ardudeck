import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldAlert, Gamepad2 } from 'lucide-react';
import { needsTeaching, rcFunctionsFromParams, teach, useInputWatch, usePseudoTxStore } from '../../stores/pseudo-tx-store';
import type { AxisCalibration, RcFunctionMap } from '../../utils/pseudo-tx';
import {
  configOf, drawingOf, isChanged, isIdentified, questionsFor, standardLayout, withBind, withConfig, withFunction, withStickMode,
  type ControllerProfile, type PartConfig, type PrimaryFn,
} from '../../input/controller-config';
import type { PartBind } from '../../input/controllers/types';
import { afterFirstReport, inputsOf, learnControl, movedAxis, type LearnState, type LiveDevice, type RawInput } from '../../input/input-engine';
import { GENERIC_IDS, isRadio, isRoverController } from '../../input/input-catalog';
import { controlName } from '../../input/control-names';
import { bindText, countWord, functionLabel, functionName } from '../../input/function-names';
import { hidAvailable } from '../../input/hid-source';
import { AssignmentPanel } from './AssignmentPanel';
import { ControllerStage } from './ControllerStage';
import { PairHidButton } from './PairHidButton';

/** Whatever the pilot is being walked through. Only one runs at a time, and all of them listen to the real controller. */
type Ask =
  | { kind: 'questions'; fns: PrimaryFn[]; at: number; used: number[]; got: string | null }
  | { kind: 'identify'; ids: string[]; at: number; otherWay: boolean; got: boolean }
  /** A switch nobody named yet moved; the pilot clicks which one it was. */
  | { kind: 'which'; bind: PartBind }
  | { kind: 'learn'; ids: string[]; at: 0; otherWay: boolean }
  | { kind: 'calibrate'; step: 'rest' | 'sweep' }
  | { kind: 'done' };

const GOT_MS = 900;
const BETWEEN_MS = 450;
const UNDO_STEPS = 40;

const copyOf = (d: RawInput): RawInput => ({ axes: [...d.axes], buttons: [...d.buttons] });
const deviceNow = (key: string): LiveDevice | undefined => usePseudoTxStore.getState().devices.find((d) => d.key === key && d.awake);
const profileNow = (key: string): ControllerProfile | undefined => usePseudoTxStore.getState().settings.controllers[key];

export function ControllersPage(): JSX.Element {
  const { t } = useTranslation();
  useInputWatch();
  const controllers = usePseudoTxStore((s) => s.settings.controllers);
  const activeKey = usePseudoTxStore((s) => s.activeKey);
  const pluggedKeys = usePseudoTxStore((s) => s.devices.map((d) => `${d.key}${d.awake ? '' : '\n'}`).join('\t')).split('\t').filter(Boolean);
  const plugged = pluggedKeys.map((k) => k.trimEnd());
  const asleep = pluggedKeys.filter((k) => k.endsWith('\n')).map((k) => k.trimEnd());
  const all = [...plugged.filter((k) => controllers[k]), ...Object.keys(controllers).filter((k) => !plugged.includes(k))];
  const [picked, setPicked] = useState<string | null>(null);
  const key = picked && all.includes(picked) ? picked : activeKey ?? all[0] ?? null;

  // A controller plugged in while this page is open takes the stage.
  useEffect(() => setPicked(activeKey), [activeKey]);

  return (
    <>
      {all.length > 0 && (
        <div className="cu-mine">
          {all.map((k) => {
            const p = controllers[k]!;
            const on = plugged.includes(k);
            const state = !on ? 'saved' : !p.use ? 'ignored' : asleep.includes(k) ? 'asleep' : 'plugged';
            return (
              <button key={k} type="button" className={`cu-dev ${on ? '' : 'off'}`} aria-pressed={k === key}
                onClick={() => { setPicked(k); usePseudoTxStore.getState().pickController(k); }}>
                <Gamepad2 className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
                <span><b>{p.name}</b><small>{t(`input:ctrl.card.${state}`)}</small></span>
                <i className={`cu-dot ${on && p.use ? 'ok' : ''}`} />
              </button>
            );
          })}
        </div>
      )}
      {key && controllers[key]
        ? <ControllerSetup key={key} deviceKey={key} profile={controllers[key]} awake={plugged.includes(key) && !asleep.includes(key)} />
        : <><div className="cu-empty"><b>{t('input:ctrl.empty')}</b>{t('input:ctrl.emptyHint')}</div>{hidAvailable() && <PairHidButton />}</>}
      <FlyBehindSetting />
    </>
  );
}

function FlyBehindSetting(): JSX.Element {
  const { t } = useTranslation();
  const on = usePseudoTxStore((s) => s.settings.flyBehind);
  return (
    <div className="cu-card mt-3 p-[13px]">
      <label className="cu-chk">
        <input type="checkbox" checked={on} onChange={(e) => usePseudoTxStore.getState().updateSettings({ flyBehind: e.target.checked })} />
        <span>{t('input:behind.title')}<small className="mt-0.5 block">{t('input:behind.hint')}</small></span>
      </label>
      {on && <p role="alert" className="mt-3 flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-content"><ShieldAlert className="h-4 w-4 shrink-0 text-amber-500" aria-hidden />{t('input:behind.warning')}</p>}
    </div>
  );
}

function ControllerSetup({ deviceKey, profile, awake }: { deviceKey: string; profile: ControllerProfile; awake: boolean }): JSX.Element {
  const { t } = useTranslation();
  const drawing = drawingOf(profile);
  const rover = isRoverController(profile.layout);
  const locked = usePseudoTxStore((s) => s.controlKeys.includes(deviceKey));
  const [part, setPart] = useState(drawing.parts[0]?.id ?? '');
  const [ask, setAsk] = useState<Ask | null>(null);
  const [message, setMessage] = useState('');
  const [undo, setUndo] = useState<ControllerProfile[]>([]);
  const followAfter = useRef(0);
  const lastSmooth = useRef(0);
  const declined = useRef(false);

  const change = useCallback((edit: (p: ControllerProfile) => ControllerProfile, smooth = false) => {
    const before = profileNow(deviceKey);
    if (!before) return;
    const at = performance.now();
    const sameStep = smooth && at - lastSmooth.current < 800;
    if (smooth) lastSmooth.current = at;
    usePseudoTxStore.getState().editController(deviceKey, edit);
    if (!sameStep && profileNow(deviceKey) !== before) setUndo((h) => [...h.slice(1 - UNDO_STEPS), before]);
  }, [deviceKey]);

  const open = needsTeaching(profile);
  const startQuestions = useCallback(() => {
    const p = profileNow(deviceKey);
    if (!p) return;
    declined.current = false;
    usePseudoTxStore.getState().dismissNotice();
    setMessage('');
    setAsk({ kind: 'questions', fns: questionsFor(p), at: 0, used: [], got: null });
  }, [deviceKey]);
  useEffect(() => {
    if (open && awake && !locked && !ask && !declined.current) startQuestions();
  }, [open, awake, locked, ask, startQuestions]);
  // Taking off or unplugging ends whatever was being asked.
  useEffect(() => { if (locked || !awake) setAsk(null); }, [locked, awake]);

  const nextQuestion = useCallback((q: Extract<Ask, { kind: 'questions' }>, used: number[]) => {
    if (q.at + 1 < q.fns.length) {
      setAsk({ ...q, at: q.at + 1, used, got: null });
    } else if (used.length) {
      change((p) => ({ ...p, taught: true, seen: true }));
      setAsk({ kind: 'done' });
    } else {
      declined.current = true;
      setAsk(null);
    }
  }, [change]);

  // Questions: the stick that moves furthest answers.
  useEffect(() => {
    if (ask?.kind !== 'questions') return;
    const fn = ask.fns[ask.at]!;
    if (ask.got !== null) {
      const id = setTimeout(() => nextQuestion(ask, ask.used), GOT_MS);
      return () => clearTimeout(id);
    }
    let base: RawInput | null = null;
    const look = () => {
      const now = deviceNow(deviceKey);
      if (!now) return;
      base = base ? afterFirstReport(base, now) : copyOf(now);
      const m = movedAxis(base, now, new Set(ask.used));
      if (!m) return;
      stop();
      // The first answer to a typical drawing replaces its guessed sticks, so nothing unconfirmed flies.
      if (!ask.used.length && GENERIC_IDS.has(profile.layout)) {
        change((p) => withConfig(p, Object.fromEntries(Object.entries(configOf(p)).map(([id, c]) => [id, ask.fns.includes(c.fn as PrimaryFn) ? { ...c, fn: '' } : c]))));
      }
      const id = teach(deviceKey, fn, m.axis, m.delta, base.axes[m.axis] ?? 0);
      const hit = drawing.parts.find((p) => p.id === id);
      if (hit) setPart(hit.id);
      setAsk({ ...ask, used: [...ask.used, m.axis], got: hit ? controlName(hit.name, t) : t('input:ctl.axisN', { n: m.axis + 1 }) });
    };
    const stop = usePseudoTxStore.subscribe(look);
    look();
    return stop;
  }, [ask, change, deviceKey, drawing, nextQuestion, profile.layout, t]);

  // Identify and Learn: bind the control on screen to whatever input moves.
  const target = ask?.kind === 'identify' || ask?.kind === 'learn' ? ask.ids[ask.at] ?? null : null;
  const listening = ask?.kind === 'learn' || (ask?.kind === 'identify' && !ask.got) ? ask.kind : null;
  // Inputs shown earlier stay out of it, so flipping a switch back does not answer for the next one.
  const left = ask?.kind === 'identify' ? ask.ids.slice(ask.at).join(' ') : '';
  useEffect(() => {
    if (!target || !listening) return;
    const p = drawingOf(profileNow(deviceKey)!).parts.find((x) => x.id === target);
    if (!p) return;
    setPart(target);
    const waiting = new Set(left.split(' '));
    const taken = listening === 'identify'
      ? inputsOf(Object.entries(configOf(profileNow(deviceKey)!)).filter(([id]) => !waiting.has(id)).map(([, c]) => c.bind))
      : undefined;
    let state: LearnState | null = null;
    let stop = () => {};
    // A short pause lets the previous control come to rest.
    const wait = setTimeout(() => {
      const look = () => {
        const now = deviceNow(deviceKey);
        if (!now) return;
        if (!state) { state = { base: copyOf(now), first: null }; return; }
        state.base = afterFirstReport(state.base, now);
        const r = learnControl(p.kind, p.bind[0] === 'd', state, now, taken);
        if (!r) return;
        if (r === 'otherWay') {
          setAsk((a) => (a && 'otherWay' in a ? { ...a, otherWay: true } : a));
          return;
        }
        stop();
        change((x) => withBind(x, target, r.bind, r.rest ? { rest: r.rest } : {}));
        setMessage(t('input:ctrl.learned', { what: bindText(r.bind, t) }));
        setAsk((a) => (a?.kind === 'identify' ? { ...a, got: true } : null));
      };
      stop = usePseudoTxStore.subscribe(look);
      look();
    }, listening === 'identify' ? BETWEEN_MS : 0);
    return () => { clearTimeout(wait); stop(); };
  }, [target, listening, left, change, deviceKey, t]);
  const nextControl = useCallback(() => {
    setAsk((a) => (a?.kind === 'identify' && a.at + 1 < a.ids.length ? { ...a, at: a.at + 1, otherWay: false, got: false } : null));
  }, []);
  const shown = ask?.kind === 'identify' && ask.got;
  useEffect(() => {
    if (!shown) return;
    const id = setTimeout(nextControl, GOT_MS);
    return () => clearTimeout(id);
  }, [shown, nextControl]);

  // A radio does not say which switch is which, so a switch nobody named yet asks for its name when it moves.
  const passed = useRef(new Set<string>());
  const radio = isRadio(profile.layout);
  useEffect(() => {
    if (!radio || ask || locked || !awake) return;
    let state: LearnState | null = null;
    const look = () => {
      const now = deviceNow(deviceKey);
      const p = profileNow(deviceKey);
      if (!now || !p) return;
      if (!state) { state = { base: copyOf(now), first: null }; return; }
      state.base = afterFirstReport(state.base, now);
      const cfg = configOf(p);
      if (drawingOf(p).parts.every((x) => isIdentified(cfg[x.id]))) return;
      const r = learnControl('ax', false, state, now, new Set([...inputsOf(Object.values(cfg).map((c) => c.bind)), ...passed.current]));
      if (r && r !== 'otherWay') setAsk({ kind: 'which', bind: r.bind });
    };
    look();
    return usePseudoTxStore.subscribe(look);
  }, [radio, ask, locked, awake, deviceKey, profile]);

  // Calibrate: remember where the axes rest, then how far each one goes.
  const rest = useRef<RawInput | null>(null);
  const ends = useRef<Array<{ min: number; max: number }>>([]);
  const sweeping = ask?.kind === 'calibrate' && ask.step === 'sweep';
  useEffect(() => {
    if (!sweeping) return;
    const look = () => {
      const now = deviceNow(deviceKey);
      now?.axes.forEach((v, i) => {
        if (Math.abs(v) > 1.05) return;
        const e = (ends.current[i] ??= { min: v, max: v });
        e.min = Math.min(e.min, v);
        e.max = Math.max(e.max, v);
      });
    };
    look();
    return usePseudoTxStore.subscribe(look);
  }, [sweeping, deviceKey]);
  const calibrateNext = () => {
    if (!sweeping) {
      const now = deviceNow(deviceKey);
      if (!now) return;
      rest.current = copyOf(now);
      ends.current = [];
      setAsk({ kind: 'calibrate', step: 'sweep' });
      return;
    }
    const measured: Record<string, AxisCalibration> = {};
    ends.current.forEach((e, i) => {
      if (!e || e.max - e.min < 0.5) return;
      const at = rest.current?.axes[i] ?? 0;
      // A throttle or slider resting at one end has no centre to measure, so its middle is the middle of its travel.
      const centred = at - e.min > 0.25 * (e.max - e.min) && e.max - at > 0.25 * (e.max - e.min);
      measured[String(i)] = { min: e.min, center: centred ? at : (e.min + e.max) / 2, max: e.max };
    });
    change((p) => ({ ...p, calibration: { ...p.calibration, ...measured } }));
    setMessage(t('input:ctrl.calibrated', { n: Object.keys(measured).length }));
    setAsk(null);
  };

  const identify = () => {
    const cfg = configOf(profile);
    const open_ = drawing.parts.filter((p) => !isIdentified(cfg[p.id]));
    const ids = (open_.length ? open_ : isRadio(profile.layout) ? drawing.parts.slice(4) : drawing.parts).map((p) => p.id);
    setAsk({ kind: 'identify', ids, at: 0, otherWay: false, got: false });
  };
  const setFunction = (fn: string) => {
    let from: string | null = null;
    change((p) => {
      const r = withFunction(p, part, fn);
      from = r.from;
      return r.profile;
    });
    const was = from ? drawing.parts.find((p) => p.id === from) : null;
    setMessage(was ? t('input:ctrl.movedFrom', { what: functionName(fn, rover, t), name: controlName(was.name, t) }) : '');
  };
  const patch = (p: Partial<PartConfig>, smooth?: boolean) => change((x) => withConfig(x, { ...configOf(x), [part]: { ...configOf(x)[part]!, ...p } }), smooth);
  const pick = (id: string) => {
    followAfter.current = performance.now() + 2500;
    setPart(id);
    setMessage('');
    if (ask?.kind === 'which' && !isIdentified(configOf(profile)[id])) {
      change((p) => withBind(p, id, ask.bind));
      setMessage(t('input:ctrl.learned', { what: bindText(ask.bind, t) }));
      setAsk(null);
    }
  };
  const onMoved = (id: string) => {
    if (!ask && performance.now() > followAfter.current && id !== part) {
      setPart(id);
      setMessage('');
    }
  };
  const back = () => {
    const last = undo.at(-1);
    if (!last) return;
    usePseudoTxStore.getState().editController(deviceKey, (p) => ({ ...last, shape: p.shape, use: p.use }));
    setUndo((h) => h.slice(0, -1));
    setMessage('');
  };
  const reset = () => {
    setAsk(null);
    setMessage('');
    declined.current = false;
    change(standardLayout);
  };
  const busy = locked || !awake;
  // EdgeTX holds a channel nobody mixed at exactly centre, so all of them centred means only the sticks are sent.
  const sticksOnly = usePseudoTxStore((s) => {
    const d = radio && awake ? s.devices.find((x) => x.key === deviceKey) : undefined;
    return !!d && d.axes.slice(4).every((v) => Math.abs(v) < 0.02) && d.buttons.every((v) => v < 0.5);
  }) && drawing.parts.some((p) => !isIdentified(configOf(profile)[p.id]));

  return (
    <>
      {ask?.kind === 'questions' || ask?.kind === 'done' || (open && !locked) ? (
        <QuestionBar ask={ask} open={open} awake={awake} count={questionsFor(profile).length}
          onStart={startQuestions}
          onSkip={() => (ask?.kind === 'questions' ? nextQuestion(ask, ask.used) : setAsk(null))} />
      ) : null}
      <div className="cu-work">
        <section className="cu-card cu-stage" aria-label={t('input:ctrl.drawing', { name: profile.name })}>
          <div className="cu-shead">
            <h3>{profile.name}</h3>
            {drawing.stickModes && (
              <div className="cu-seg" role="group" aria-label={t('input:channels.stickMode')}>
                {([1, 2] as const).map((m) => (
                  <button key={m} type="button" className="cu-btn" disabled={locked} aria-pressed={profile.stickMode === m}
                    onClick={() => change((p) => withStickMode(p, m))}>{t(`input:setup.mode${m}`)}</button>
                ))}
              </div>
            )}
            <button type="button" className="cu-btn" disabled={busy} onClick={identify}>{t('input:ctrl.identifyAll')}</button>
            <button type="button" className="cu-btn" disabled={busy} onClick={() => setAsk({ kind: 'calibrate', step: 'rest' })}>{t('input:ctrl.calibrate')}</button>
            <button type="button" className="cu-btn" disabled={locked || (!isChanged(profile) && !profile.taught && !Object.keys(profile.calibration).length)}
              onClick={reset}>{t('input:ctrl.reset')}</button>
          </div>
          {sticksOnly && <div className="cu-ask"><div><b>{t('input:identify.noSwitches')}</b><p>{t('input:identify.noSwitchesHint')}</p></div></div>}
          {ask?.kind === 'identify' && <IdentifyBar ask={ask} profile={profile}
            onSkip={nextControl}
            onStop={() => setAsk(null)} />}
          {ask?.kind === 'which' && (
            <div className="cu-ask">
              <div aria-live="polite"><b>{t('input:identify.which', { what: bindText(ask.bind, t) })}</b><p>{t('input:identify.whichHint')}</p></div>
              <button type="button" className="cu-btn" onClick={() => { inputsOf([ask.bind]).forEach((i) => passed.current.add(i)); setAsk(null); }}>{t('common:skip')}</button>
            </div>
          )}
          {ask?.kind === 'calibrate' && (
            <div className="cu-ask">
              <div aria-live="polite">{t(ask.step === 'rest' ? 'input:ctrl.calRest' : 'input:ctrl.calSweep')}</div>
              <button type="button" className="cu-btn pri" onClick={calibrateNext}>{t(ask.step === 'rest' ? 'common:next' : 'common:save')}</button>
              <button type="button" className="cu-btn" onClick={() => setAsk(null)}>{t('common:stop')}</button>
            </div>
          )}
          <ControllerStage deviceKey={deviceKey} profile={profile} selected={part} asking={target} onPick={pick} onMoved={onMoved} />
        </section>
        <section className="cu-card cu-side" aria-label={t('input:ctrl.assignment')}
          onPointerEnter={() => { followAfter.current = performance.now() + 60_000; }}
          onFocus={() => { followAfter.current = performance.now() + 60_000; }}
          onPointerLeave={() => { followAfter.current = performance.now() + 1500; }}>
          <AssignmentPanel deviceKey={deviceKey} profile={profile} partId={part} locked={locked} message={message}
            learning={ask?.kind === 'learn'}
            onFunction={setFunction} onPatch={patch}
            onLearn={() => setAsk(ask?.kind === 'learn' ? null : { kind: 'learn', ids: [part], at: 0, otherWay: false })} />
        </section>
      </div>
      <ChannelsSent deviceKey={deviceKey} profile={profile} />
      <div className="cu-foot">
        <button type="button" className="cu-btn sm" disabled={locked || !undo.length} onClick={back}>{t('common:undo')}</button>
        {hidAvailable() && <PairHidButton />}
      </div>
    </>
  );
}

function QuestionBar({ ask, open, awake, count, onStart, onSkip }: { ask: Ask | null; open: boolean; awake: boolean; count: number; onStart: () => void; onSkip: () => void }): JSX.Element {
  const { t } = useTranslation();
  if (ask?.kind === 'questions') {
    const fn = ask.fns[ask.at]!;
    return (
      <div className="cu-ask">
        <div>
          <b>{t('input:ask.step', { n: ask.at + 1, total: ask.fns.length, what: t(`input:ask.${fn}`) })}</b>
          <p aria-live="polite">{ask.got !== null ? t('input:ask.got', { name: ask.got }) : t(`input:ask.${fn}Hint`)}</p>
        </div>
        <button type="button" className="cu-btn" disabled={ask.got !== null} onClick={onSkip}>{t('common:skip')}</button>
      </div>
    );
  }
  if (ask?.kind === 'done') {
    return (
      <div className="cu-ask">
        <div><b>{t('input:ask.done')}</b><p>{t('input:ask.doneHint')}</p></div>
        <button type="button" className="cu-btn" onClick={onSkip}>{t('common:close')}</button>
      </div>
    );
  }
  return (
    <div className="cu-ask">
      <div><b>{t('input:status.unknown', { count, num: countWord(count, t) })}</b>{!awake && open && <p>{t('input:ask.plugIn')}</p>}</div>
      <button type="button" className="cu-btn pri" disabled={!awake} onClick={onStart}>{t('common:start')}</button>
    </div>
  );
}

function IdentifyBar({ ask, profile, onSkip, onStop }: { ask: Extract<Ask, { kind: 'identify' }>; profile: ControllerProfile; onSkip: () => void; onStop: () => void }): JSX.Element | null {
  const { t } = useTranslation();
  const p = drawingOf(profile).parts.find((x) => x.id === ask.ids[ask.at]);
  if (!p) return null;
  const name = controlName(p.name, t);
  const text = ask.otherWay ? 'otherWay' : p.kind === 'gr' ? 'gear' : p.kind === 'pd' ? 'pedal' : p.bind[0] === 'd' ? 'flipUp' : 'move';
  return (
    <div className="cu-ask">
      <div aria-live="polite">
        <b>{ask.got ? t('input:ask.got', { name }) : t('input:ask.step', { n: ask.at + 1, total: ask.ids.length, what: t(`input:identify.${text}`, { name }) })}</b>
        <p>{t(isRadio(profile.layout) ? 'input:identify.hintRadio' : 'input:identify.hint')}</p>
      </div>
      <button type="button" className="cu-btn" disabled={ask.got} onClick={onSkip}>{t('common:skip')}</button>
      <button type="button" className="cu-btn" onClick={onStop}>{t('common:stop')}</button>
    </div>
  );
}

const ROLES = ['roll', 'pitch', 'throttle', 'yaw'] as const;

function ChannelsSent({ deviceKey, profile }: { deviceKey: string; profile: ControllerProfile }): JSX.Element {
  const { t } = useTranslation();
  const inControl = usePseudoTxStore((s) => s.vehicleControl);
  const last = usePseudoTxStore((s) => s.lastAction);
  const drives = usePseudoTxStore((s) => s.drives);
  const rover = isRoverController(profile.layout);
  const roles: RcFunctionMap = rcFunctionsFromParams();
  const rows = ROLES.filter((r) => !rover || r === 'roll' || r === 'throttle')
    .map((r) => ({ ch: roles[r], name: functionName(rover && r === 'roll' ? 'steer' : r, rover, t) }))
    .sort((a, b) => a.ch - b.ch);
  const used = new Set(Object.values(configOf(profile)).map((c) => c.fn));
  for (let ch = 5; ch <= 16; ch++) {
    if (rows.some((r) => r.ch === ch)) continue;
    if (used.has(`ch${ch}`) || drives[ch - 1]?.device === deviceKey) rows.push({ ch, name: t('input:fn.aux', { n: ch - 4 }) });
  }
  const event = last && inControl
    ? t(last.ok ? 'input:buttons.sent' : 'input:buttons.failed', { what: last.mode ?? functionLabel({ fn: last.kind } as PartConfig, rover, t) })
    : t(inControl ? 'input:status.flying' : 'input:ctrl.nothingSent');
  return (
    <section className="cu-card cu-out">
      <div className="cu-ohead"><h3>{t('input:channels.sent')}</h3><p className="cu-note" aria-live="polite">{event}</p></div>
      <div className="cu-chs">{rows.map((r) => <ChannelBar key={r.ch} {...r} deviceKey={deviceKey} />)}</div>
    </section>
  );
}

function ChannelBar({ ch, name, deviceKey }: { ch: number; name: string; deviceKey: string }): JSX.Element {
  // Only what this controller drives; a channel another one holds shows a dash.
  const pwm = usePseudoTxStore((s) => (s.drives[ch - 1]?.device === deviceKey ? s.channels[ch - 1] ?? null : null));
  const o = pwm === null ? 0 : Math.max(-1, Math.min(1, (pwm - 1500) / 500));
  return (
    <div className="cu-ch">
      <span>{ch} {name}</span>
      <div className="cu-meter"><i style={{ left: `${o < 0 ? 50 + o * 50 : 50}%`, width: `${Math.abs(o) * 50}%` }} /><u /></div>
      <b>{pwm === null ? '–' : pwm}</b>
    </div>
  );
}
