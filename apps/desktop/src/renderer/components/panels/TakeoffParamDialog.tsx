import { useTranslation } from 'react-i18next';
import { useTakeoffParamConsent } from '../../stores/takeoff-param-consent-store';
import { ConfirmDialog } from '../lua-graph/ConfirmDialog';

export function TakeoffParamDialog() {
  const { t } = useTranslation();
  const ask = useTakeoffParamConsent((s) => s.ask);
  const answer = useTakeoffParamConsent((s) => s.answer);
  if (!ask) return null;
  return (
    <ConfirmDialog
      title={t('panels:takeoff.qGuidedTitle', { param: ask.param, value: ask.next })}
      message={ask.current === null
        ? t('panels:takeoff.qGuidedUnknown', { param: ask.param, value: ask.next })
        : t('panels:takeoff.qGuidedMessage', { param: ask.param, current: ask.current, value: ask.next })}
      confirmLabel={t('panels:takeoff.qGuidedConfirm')}
      onConfirm={() => answer(true)}
      onCancel={() => answer(false)}
    />
  );
}
