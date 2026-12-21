import { useEffect, useState } from 'react';
import { Polyline } from 'react-leaflet';
import { useTranslation } from 'react-i18next';
import { useFleetVehicles } from '../../hooks/useFleet';
import { freshTopology, meshLinkTone, useMeshTopologyStore, type MeshLinkTone } from '../../stores/mesh-topology-store';

// Leaflet writes stroke as an SVG attribute, so the theme vars must be resolved here.
function readToneColours(): Record<MeshLinkTone, string> {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return { green: v('--gauge-green', '#34d399'), amber: v('--gauge-amber', '#f59e0b'), red: v('--gauge-red', '#f87171') };
}

function useToneColours(): Record<MeshLinkTone, string> {
  const [colours, setColours] = useState(readToneColours);
  useEffect(() => {
    const observer = new MutationObserver(() => setColours(readToneColours()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return colours;
}

const TONE_CLASS: Record<MeshLinkTone, string> = {
  green: 'text-emerald-500',
  amber: 'text-amber-500',
  red: 'text-red-500',
};

/** Mesh links between aircraft (node number = sysid), coloured by Babel cost. The ground node has no position. */
export function MeshLinksOverlay(): JSX.Element | null {
  const topology = freshTopology(useMeshTopologyStore((s) => s.topology));
  const vehicles = useFleetVehicles();
  const colours = useToneColours();
  if (!topology || topology.links.length === 0) return null;
  const position = new Map(vehicles.filter((v) => v.position).map((v) => [v.sysid, v.position!]));
  return (
    <>
      {topology.links.map((l) => {
        const a = position.get(l.a);
        const b = position.get(l.b);
        if (!a || !b) return null;
        return (
          <Polyline
            key={`${l.a}-${l.b}`}
            positions={[a, b]}
            pathOptions={{ color: colours[meshLinkTone(l.cost)], weight: 2, opacity: 0.8, dashArray: '6 6', interactive: false }}
          />
        );
      })}
    </>
  );
}

/** Hops to the ground and the weakest link on the way, for one aircraft. */
export function MeshHopBadge({ sysid }: { sysid: number }): JSX.Element | null {
  const { t } = useTranslation();
  const topology = freshTopology(useMeshTopologyStore((s) => s.topology));
  if (!topology || topology.ground === null) return null;
  const path = topology.nodes[sysid];
  if (!path) {
    return <span className="font-mono text-[9px] text-red-500" data-tip={t('fleet:mesh.unreachableTip')}>{t('fleet:mesh.noRoute')}</span>;
  }
  const tone = meshLinkTone(path.worstCost);
  return (
    <span
      className={`font-mono text-[9px] ${TONE_CLASS[tone]}`}
      data-tip={t('fleet:mesh.pathTip', { hops: path.hops, cost: path.worstCost })}
    >
      {t('fleet:mesh.hops', { count: path.hops })}
    </span>
  );
}
