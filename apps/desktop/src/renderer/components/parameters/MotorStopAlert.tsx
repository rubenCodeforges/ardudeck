import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** Lives at the app root: the warning has to outlast the screen and the connection. */
export function MotorStopAlert() {
  const { t } = useTranslation();
  const [unsafe, setUnsafe] = useState(false);

  useEffect(() => {
    const off = window.electronAPI?.onMspMotorTestUnsafe?.(setUnsafe);
    return () => void off?.();
  }, []);

  if (!unsafe) return null;
  return (
    <div role="alert" className="fixed inset-x-0 top-0 z-[10000] flex items-center justify-center gap-4 bg-red-600 px-4 py-3 text-sm font-semibold text-white">
      {t('parameters:inavSetup.motorStillRunning')}
      <button className="rounded border border-white/60 px-3 py-1 text-xs" onClick={() => setUnsafe(false)}>
        {t('parameters:inavSetup.batteryUnplugged')}
      </button>
    </div>
  );
}
