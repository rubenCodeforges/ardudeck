import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MeshInfo } from '@ardudeck/companion-types';
import { PanelContainer, SectionTitle } from '../../panels/panel-utils';
import { useConnectionStore } from '../../../stores/connection-store';
import { useParameterStore } from '../../../stores/parameter-store';
import { proposeParameterChanges } from '../../../lib/param-proposal';
import { ui } from '../../ui/ui-hooks';

const REFRESH_MS = 5000;
// Babel's cost for a clean link is 96; 0xffff is unreachable.
const GOOD_COST = 256;
const WEAK_COST = 1024;
const MAVLINK2 = 2;
const BAUD_921600 = 921;

function costClass(cost: number): string {
  if (cost <= GOOD_COST) return 'text-emerald-500';
  if (cost <= WEAK_COST) return 'text-amber-500';
  return 'text-red-500';
}

type StepState = 'pending' | 'ok' | 'skipped' | 'failed';

interface SetupStep {
  key: 'params' | 'signing' | 'node';
  state: StepState;
  detail?: string;
}

export function MeshNodePanel() {
  const { t } = useTranslation();
  const [info, setInfo] = useState<MeshInfo | null>(null);
  const [error, setError] = useState(false);
  const [nodeNumber, setNodeNumber] = useState('');
  const [serialPort, setSerialPort] = useState(2);
  const [running, setRunning] = useState(false);
  const [steps, setSteps] = useState<SetupStep[]>([]);
  const [withSigning, setWithSigning] = useState(true);
  const [signingOff, setSigningOff] = useState<StepState | null>(null);
  const fcConnected = useConnectionStore((s) => s.connectionState.isConnected);

  const refresh = useCallback(async () => {
    try {
      const next = await window.electronAPI.companionMeshInfo();
      setInfo(next);
      setError(false);
      setNodeNumber((current) => current || String(next.node));
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const node = Number(nodeNumber);
  const validNode = Number.isInteger(node) && node >= 1 && node <= 253;

  const runSetup = async () => {
    if (!info || !validNode) return;
    setRunning(true);
    const result: SetupStep[] = [];
    const push = (step: SetupStep) => {
      result.push(step);
      setSteps([...result]);
    };

    if (info.role !== 'air' || !fcConnected) {
      push({ key: 'params', state: 'skipped', detail: t('companion:meshNode.noFc') });
      push({ key: 'signing', state: 'skipped', detail: t('companion:meshNode.noFc') });
    } else {
      const params = useParameterStore.getState().parameters;
      const sysidName = params.has('MAV_SYSID') ? 'MAV_SYSID' : 'SYSID_THISMAV';
      const reason = t('companion:meshNode.reason', { node });
      const outcome = await proposeParameterChanges([
        { name: sysidName, value: node, reason },
        { name: `SERIAL${serialPort}_PROTOCOL`, value: MAVLINK2, reason },
        { name: `SERIAL${serialPort}_BAUD`, value: BAUD_921600, reason },
      ]);
      push(outcome.ok
        ? { key: 'params', state: 'ok' }
        : { key: 'params', state: 'failed', detail: outcome.reason ?? outcome.rejected[0]?.reason });

      if (withSigning) {
        const passphrase = await window.electronAPI.companionMeshSigningPassphrase();
        const keyed: { success: boolean; error?: string } = passphrase
          ? await window.electronAPI.signingSetKey(passphrase)
          : { success: false };
        const sent = keyed.success ? await window.electronAPI.signingSendToFc() : keyed;
        const enabled = sent.success ? await window.electronAPI.signingEnable() : sent;
        push(enabled.success
          ? { key: 'signing', state: 'ok' }
          : { key: 'signing', state: 'failed', detail: enabled.error });
      } else {
        push({ key: 'signing', state: 'skipped' });
      }
    }

    if (node === info.node) {
      push({ key: 'node', state: 'skipped', detail: t('companion:meshNode.sameNode') });
    } else {
      try {
        await window.electronAPI.companionMeshSetNode(node);
        push({ key: 'node', state: 'ok', detail: t('companion:meshNode.nodeRestarts') });
      } catch (err) {
        push({ key: 'node', state: 'failed', detail: err instanceof Error ? err.message : String(err) });
      }
    }
    setRunning(false);
  };

  if (error && !info) {
    return (
      <PanelContainer>
        <p className="text-xs text-content-tertiary">{t('companion:meshNode.notMesh')}</p>
      </PanelContainer>
    );
  }
  if (!info) {
    return <PanelContainer><p className="text-xs text-content-tertiary">{t('common:loading')}</p></PanelContainer>;
  }

  return (
    <PanelContainer className="space-y-4">
      <div>
        <SectionTitle>{t('companion:meshNode.thisNode')}</SectionTitle>
        <div className="text-xs text-content space-y-0.5">
          <div>{t('companion:mesh.node', { node: info.node })} · {info.role === 'ground' ? t('companion:meshNode.ground') : t('companion:meshNode.air')}</div>
          <div className="text-content-tertiary font-mono">{info.meshId}</div>
        </div>
      </div>

      <div>
        <SectionTitle>{t('companion:meshNode.links')}</SectionTitle>
        {info.neighbours.length === 0 ? (
          <p className="text-xs text-content-tertiary">{t('companion:meshNode.noLinks')}</p>
        ) : (
          <ul className="text-xs space-y-0.5">
            {info.neighbours.map((n) => (
              <li key={n.address} className="flex justify-between gap-2">
                <span className="text-content">{n.node !== null ? t('companion:mesh.node', { node: n.node }) : n.address}</span>
                <span className={`font-mono ${costClass(n.cost)}`}>{n.cost}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <SectionTitle>{t('companion:meshNode.setup')}</SectionTitle>
        <p className="text-[11px] text-content-secondary">{t('companion:meshNode.setupHint')}</p>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-[11px] text-content-secondary space-y-1">
            <span>{t('companion:meshNode.nodeNumber')}</span>
            <input {...ui('input')}
              type="number"
              min={1}
              max={253}
              value={nodeNumber}
              onChange={(e) => setNodeNumber(e.target.value)}
              className="w-full bg-surface-input border border-subtle rounded-lg px-2 py-1.5 text-xs text-content"
            />
          </label>
          <label className="text-[11px] text-content-secondary space-y-1">
            <span>{t('companion:meshNode.serialPort')}</span>
            <select {...ui('input')}
              value={serialPort}
              onChange={(e) => setSerialPort(Number(e.target.value))}
              className="w-full bg-surface-input border border-subtle rounded-lg px-2 py-1.5 text-xs text-content"
            >
              {[1, 2, 3, 4, 5, 6, 7, 8].map((p) => (
                <option key={p} value={p}>{t('companion:meshNode.serialN', { n: p })}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="flex items-start gap-2 text-[11px] text-content-secondary">
          <input type="checkbox" checked={withSigning} onChange={(e) => setWithSigning(e.target.checked)} className="mt-0.5" />
          <span>
            {t('companion:meshNode.signingOptIn')}
            <span className="block text-amber-500 mt-0.5">{t('companion:meshNode.signingWarning')}</span>
          </span>
        </label>
        <button {...ui('button', { variant: 'primary' })}
          onClick={() => void runSetup()}
          disabled={running || !validNode}
          className="w-full py-2 bg-blue-600/80 hover:bg-blue-500/80 disabled:bg-surface-raised disabled:text-content-tertiary text-white text-xs font-medium rounded-lg transition-colors"
        >
          {running ? t('companion:meshNode.applying') : t('companion:meshNode.apply')}
        </button>
        {steps.length > 0 && (
          <ul className="text-xs space-y-1">
            {steps.map((s) => (
              <li key={s.key} className="flex gap-2">
                <span className={s.state === 'ok' ? 'text-emerald-500' : s.state === 'failed' ? 'text-red-500' : 'text-content-tertiary'}>
                  {t(`companion:meshNode.state.${s.state}`)}
                </span>
                <span className="text-content">{t(`companion:meshNode.step.${s.key}`)}</span>
                {s.detail && <span className="text-content-tertiary truncate">{s.detail}</span>}
              </li>
            ))}
          </ul>
        )}
        {fcConnected && (
          <div className="flex items-center gap-2 pt-1">
            <button {...ui('button', { variant: 'ghost' })}
              onClick={() => void window.electronAPI.signingRemoveKey().then((r) => setSigningOff(r.success ? 'ok' : 'failed'))}
              className="px-2 py-1 text-[11px] text-content-secondary hover:text-content border border-subtle rounded"
            >
              {t('companion:meshNode.signingOff')}
            </button>
            {signingOff && (
              <span className={`text-[11px] ${signingOff === 'ok' ? 'text-emerald-500' : 'text-red-500'}`}>
                {t(`companion:meshNode.state.${signingOff}`)}
              </span>
            )}
          </div>
        )}
      </div>
    </PanelContainer>
  );
}
