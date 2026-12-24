import { useTranslation } from 'react-i18next';
import { ExperimentalBadge as Badge } from '../ui/ExperimentalBadge';

/** Marks a tile or template that has not run on real vehicles yet. */
export function ExperimentalBadge() {
  const { t } = useTranslation();
  return <Badge tip={t('radio-hud:studio.experimentalTip')} />;
}
