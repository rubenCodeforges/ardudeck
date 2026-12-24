/**
 * Filter Config Tab - Betaflight Filter Configuration
 *
 * Configure gyro and D-term filters, dynamic notch, and other
 * noise filtering settings for optimal flight performance.
 *
 * This tab is only shown for Betaflight boards.
 */

import { useState, useEffect, useCallback } from 'react';
import { DraggableSlider } from '../ui/DraggableSlider';
import { Trans, useTranslation } from 'react-i18next';
import { Activity, AlertTriangle, Settings, Waves, Save, RefreshCw, Zap, Filter as FilterIcon } from 'lucide-react';

// Filter config interface (matches MSPFilterConfig)
interface FilterConfig {
  // Gyro lowpass filters
  gyroLowpassHz: number;
  dTermLowpassHz: number;
  yawLowpassHz: number;
  // Gyro notch filter
  gyroNotchHz: number;
  gyroNotchCutoff: number;
  // D-term notch filter
  dTermNotchHz: number;
  dTermNotchCutoff: number;
  // Second gyro notch
  gyroNotch2Hz: number;
  gyroNotch2Cutoff: number;
  // Filter types
  dTermLowpassType: number;
  gyroHardwareLpf: number;
  gyroLowpassType: number;
  gyroLowpass2Hz: number;
  gyroLowpass2Type: number;
  dTermLowpass2Hz: number;
  dTermLowpass2Type: number;
  // Dynamic lowpass
  gyroLowpassDynMinHz: number;
  gyroLowpassDynMaxHz: number;
  dTermLowpassDynMinHz: number;
  dTermLowpassDynMaxHz: number;
  // Dynamic notch
  dynNotchRange: number;
  dynNotchWidthPercent: number;
  dynNotchQ: number;
  dynNotchMinHz: number;
  // RPM notch
  gyroRpmNotchHarmonics: number;
  gyroRpmNotchMinHz: number;
  dynNotchMaxHz: number;
  dynLpfCurveExpo: number;
  dynNotchCount: number;
}

// Default values
const DEFAULT_CONFIG: FilterConfig = {
  gyroLowpassHz: 150,
  dTermLowpassHz: 150,
  yawLowpassHz: 100,
  gyroNotchHz: 0,
  gyroNotchCutoff: 0,
  dTermNotchHz: 0,
  dTermNotchCutoff: 0,
  gyroNotch2Hz: 0,
  gyroNotch2Cutoff: 0,
  dTermLowpassType: 0,
  gyroHardwareLpf: 0,
  gyroLowpassType: 0,
  gyroLowpass2Hz: 0,
  gyroLowpass2Type: 0,
  dTermLowpass2Hz: 0,
  dTermLowpass2Type: 0,
  gyroLowpassDynMinHz: 0,
  gyroLowpassDynMaxHz: 0,
  dTermLowpassDynMinHz: 0,
  dTermLowpassDynMaxHz: 0,
  dynNotchRange: 0,
  dynNotchWidthPercent: 8,
  dynNotchQ: 350,
  dynNotchMinHz: 100,
  gyroRpmNotchHarmonics: 3,
  gyroRpmNotchMinHz: 100,
  dynNotchMaxHz: 350,
  dynLpfCurveExpo: 0,
  dynNotchCount: 3,
};

// Filter type options
const FILTER_TYPES = [
  { value: 0, label: 'PT1', description: 'First order, gentle slope' }, // i18n-exempt
  { value: 1, label: 'Biquad', description: 'Second order, steeper' }, // i18n-exempt
  { value: 2, label: 'PT2', description: 'Second order PT' }, // i18n-exempt
  { value: 3, label: 'PT3', description: 'Third order PT' }, // i18n-exempt
];

interface Props {
  modified?: boolean;
  setModified?: (v: boolean) => void;
}

export default function FilterConfigTab({ setModified }: Props) {
  const { t } = useTranslation();
  // State
  const [config, setConfig] = useState<FilterConfig>(DEFAULT_CONFIG);
  const [originalConfig, setOriginalConfig] = useState<FilterConfig>(DEFAULT_CONFIG);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Check if modified
  const hasChanges = JSON.stringify(config) !== JSON.stringify(originalConfig);

  // Load config from FC
  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const filterConfig = await window.electronAPI.mspGetFilterConfig() as FilterConfig | null;

      if (filterConfig) {
        setConfig(filterConfig);
        setOriginalConfig(filterConfig);
      }
    } catch (err) {
      console.error('[FilterConfigTab] Failed to load config:', err);
      setError(t('parameters:filterConfigTab.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  // Save config to FC
  const saveConfig = async () => {
    setSaving(true);
    setError(null);
    setSuccess(null);

    try {
      const result = await window.electronAPI.mspSetFilterConfig(config);
      if (!result) {
        setError(t('parameters:filterConfigTab.saveFailed'));
        setSaving(false);
        return;
      }

      // Save to EEPROM
      await window.electronAPI.mspSaveEeprom();

      setOriginalConfig({ ...config });
      setSuccess(t('parameters:filterConfigTab.saved'));
      setModified?.(false);
    } catch (err) {
      console.error('[FilterConfigTab] Failed to save:', err);
      setError(t('parameters:filterConfigTab.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  // Load on mount
  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  // Update modified state
  useEffect(() => {
    setModified?.(hasChanges);
  }, [hasChanges, setModified]);
  // Edits are dropped with the tab, so the main view must not stay marked as changed
  useEffect(() => () => setModified?.(false), [setModified]);

  // Update field helper
  const updateConfig = (field: keyof FilterConfig, value: number) => {
    setConfig(prev => ({ ...prev, [field]: value }));
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="max-w-full px-4 space-y-6">
      {/* Header */}
      <div className="bg-gradient-to-r from-purple-500/10 to-violet-500/5 rounded-xl border-purple-500/30 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-purple-500/20 flex items-center justify-center">
              <Waves className="w-6 h-6 text-purple-400" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-purple-300">{t('parameters:filterConfigTab.title')}</h2>
              <p className="text-sm text-content-secondary">
                {t('parameters:filterConfigTab.subtitle')}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={loadConfig}
              disabled={loading}
              className="px-3 py-2 bg-surface-raised hover:bg-surface-raised text-content rounded-lg text-sm flex items-center gap-2 transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              {t('common:refresh')}
            </button>
            <button
              onClick={saveConfig}
              disabled={saving || !hasChanges}
              className={`px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-2 transition-colors ${
                hasChanges
                  ? 'bg-purple-600 hover:bg-purple-500 text-white'
                  : 'bg-surface-raised text-content-secondary cursor-not-allowed'
              }`}
            >
              <Save className="w-4 h-4" />
              {saving ? t('common:saving') : t('common:save')}
            </button>
          </div>
        </div>
      </div>

      {/* Messages */}
      {error && (
        <div className="p-3 bg-red-500/20 border-red-500/30 rounded-lg text-red-400 text-sm flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" />
          {error}
        </div>
      )}
      {success && (
        <div className="p-3 bg-green-500/20 border-green-500/30 rounded-lg text-green-400 text-sm flex items-center gap-2">
          <Waves className="w-4 h-4" />
          {success}
        </div>
      )}

      {/* Main Settings Grid */}
      <div className="grid grid-cols-2 gap-6">
        {/* Gyro Filters Section */}
        <div className="bg-surface border-subtle rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <Activity className="w-5 h-5 text-blue-400" />
            <h3 className="text-content font-medium">{t('parameters:filterConfigTab.gyroFilters')}</h3>
          </div>
          <div className="space-y-4">
            <DraggableSlider
              label={t('parameters:filterConfigTab.lowpass1')}
              value={config.gyroLowpassHz}
              onChange={(v) => updateConfig('gyroLowpassHz', v)}
              min={0}
              max={500}
              step={5}
              color="#3B82F6"
              hint={t('parameters:filterConfigTab.hintPrimary')}
            />
            <div className="flex items-center gap-4">
              <label className="text-sm text-content-secondary min-w-[100px]">{t('common:type')}</label>
              <select
                value={config.gyroLowpassType}
                onChange={(e) => updateConfig('gyroLowpassType', parseInt(e.target.value, 10))}
                className="flex-1 px-3 py-2 bg-surface-raised border rounded-lg text-content text-sm focus:outline-none focus:border-blue-500"
              >
                {FILTER_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </select>
            </div>
            <DraggableSlider
              label={t('parameters:filterConfigTab.lowpass2')}
              value={config.gyroLowpass2Hz}
              onChange={(v) => updateConfig('gyroLowpass2Hz', v)}
              min={0}
              max={500}
              step={5}
              color="#60A5FA"
              hint={t('parameters:filterConfigTab.hintSecondary')}
            />
            <DraggableSlider
              label={t('parameters:filterConfigTab.yawLowpass')}
              value={config.yawLowpassHz}
              onChange={(v) => updateConfig('yawLowpassHz', v)}
              min={0}
              max={500}
              step={5}
              color="#93C5FD"
              hint={t('parameters:filterConfigTab.hintYaw')}
            />
          </div>
        </div>

        {/* D-Term Filters Section */}
        <div className="bg-surface border-subtle rounded-xl p-5">
          <div className="flex items-center gap-2 mb-4">
            <Zap className="w-5 h-5 text-orange-400" />
            <h3 className="text-content font-medium">{t('parameters:filterConfigTab.dTermFilters')}</h3>
          </div>
          <div className="space-y-4">
            <DraggableSlider
              label={t('parameters:filterConfigTab.lowpass1')}
              value={config.dTermLowpassHz}
              onChange={(v) => updateConfig('dTermLowpassHz', v)}
              min={0}
              max={500}
              step={5}
              color="#F97316"
              hint={t('parameters:filterConfigTab.hintPrimaryDTerm')}
            />
            <div className="flex items-center gap-4">
              <label className="text-sm text-content-secondary min-w-[100px]">{t('common:type')}</label>
              <select
                value={config.dTermLowpassType}
                onChange={(e) => updateConfig('dTermLowpassType', parseInt(e.target.value, 10))}
                className="flex-1 px-3 py-2 bg-surface-raised border rounded-lg text-content text-sm focus:outline-none focus:border-orange-500"
              >
                {FILTER_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </select>
            </div>
            <DraggableSlider
              label={t('parameters:filterConfigTab.lowpass2')}
              value={config.dTermLowpass2Hz}
              onChange={(v) => updateConfig('dTermLowpass2Hz', v)}
              min={0}
              max={500}
              step={5}
              color="#FB923C"
              hint={t('parameters:filterConfigTab.hintSecondaryDTerm')}
            />
          </div>
        </div>
      </div>

      {/* Dynamic Notch Section */}
      <div className="bg-surface border-subtle rounded-xl p-5">
        <div className="flex items-center gap-2 mb-4">
          <FilterIcon className="w-5 h-5 text-cyan-400" />
          <h3 className="text-content font-medium">{t('parameters:filterConfigTab.dynamicNotch')}</h3>
          <span className="text-xs text-content-secondary">{t('parameters:filterConfigTab.dynamicNotchHint')}</span>
        </div>
        <div className="grid grid-cols-3 gap-6">
          <div className="space-y-4">
            <DraggableSlider
              label={t('parameters:filterConfigTab.minFrequency')}
              value={config.dynNotchMinHz}
              onChange={(v) => updateConfig('dynNotchMinHz', v)}
              min={30}
              max={500}
              step={5}
              color="#06B6D4"
              hint={t('parameters:filterConfigTab.hintLowerBound')}
            />
            <DraggableSlider
              label={t('parameters:filterConfigTab.maxFrequency')}
              value={config.dynNotchMaxHz}
              onChange={(v) => updateConfig('dynNotchMaxHz', v)}
              min={100}
              max={1000}
              step={10}
              color="#22D3EE"
              hint={t('parameters:filterConfigTab.hintUpperBound')}
            />
          </div>
          <div className="space-y-4">
            <DraggableSlider
              label={t('parameters:filterConfigTab.notchCount')}
              value={config.dynNotchCount}
              onChange={(v) => updateConfig('dynNotchCount', v)}
              min={0}
              max={8}
              step={1}
              color="#67E8F9"
              hint={t('parameters:filterConfigTab.hintNotchCount')}
            />
            <DraggableSlider
              label={t('parameters:filterConfigTab.qFactor')}
              value={config.dynNotchQ}
              onChange={(v) => updateConfig('dynNotchQ', v)}
              min={50}
              max={1000}
              step={10}
              color="#A5F3FC"
              hint={t('parameters:filterConfigTab.hintQ')}
            />
          </div>
          <div className="space-y-4">
            <DraggableSlider
              label={t('parameters:filterConfigTab.widthPercent')}
              value={config.dynNotchWidthPercent}
              onChange={(v) => updateConfig('dynNotchWidthPercent', v)}
              min={0}
              max={20}
              step={1}
              color="#0EA5E9"
              hint={t('parameters:filterConfigTab.hintWidth')}
            />
          </div>
        </div>
      </div>

      {/* Advanced Settings (Collapsible) */}
      <div className="bg-surface border-subtle rounded-xl overflow-hidden">
        <button
          onClick={() => setShowAdvanced(!showAdvanced)}
          className="w-full px-5 py-4 flex items-center justify-between hover:bg-surface transition-colors"
        >
          <div className="flex items-center gap-2">
            <Settings className="w-5 h-5 text-content-secondary" />
            <h3 className="text-content font-medium">{t('parameters:filterConfigTab.advancedSettings')}</h3>
            <span className="text-xs text-content-secondary">{t('parameters:filterConfigTab.advancedHint')}</span>
          </div>
          <svg
            className={`w-5 h-5 text-content-secondary transition-transform ${showAdvanced ? 'rotate-180' : ''}`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>

        {showAdvanced && (
          <div className="px-5 pb-5 border-t border-subtle">
            <div className="grid grid-cols-2 gap-6 mt-4">
              {/* Static Notch Filters */}
              <div className="space-y-4">
                <h4 className="text-sm font-medium text-purple-400">{t('parameters:filterConfigTab.gyroNotch1')}</h4>
                <DraggableSlider
                  label={t('parameters:filterConfigTab.center')}
                  value={config.gyroNotchHz}
                  onChange={(v) => updateConfig('gyroNotchHz', v)}
                  min={0}
                  max={500}
                  step={5}
                  color="#A855F7"
                  hint={t('parameters:filterConfigTab.hintDisabled')}
                />
                <DraggableSlider
                  label={t('parameters:filterConfigTab.cutoff')}
                  value={config.gyroNotchCutoff}
                  onChange={(v) => updateConfig('gyroNotchCutoff', v)}
                  min={0}
                  max={500}
                  step={5}
                  color="#C084FC"
                />
                <h4 className="text-sm font-medium text-purple-400 mt-4">{t('parameters:filterConfigTab.gyroNotch2')}</h4>
                <DraggableSlider
                  label={t('parameters:filterConfigTab.center')}
                  value={config.gyroNotch2Hz}
                  onChange={(v) => updateConfig('gyroNotch2Hz', v)}
                  min={0}
                  max={500}
                  step={5}
                  color="#D8B4FE"
                  hint={t('parameters:filterConfigTab.hintDisabled')}
                />
                <DraggableSlider
                  label={t('parameters:filterConfigTab.cutoff')}
                  value={config.gyroNotch2Cutoff}
                  onChange={(v) => updateConfig('gyroNotch2Cutoff', v)}
                  min={0}
                  max={500}
                  step={5}
                  color="#E9D5FF"
                />
              </div>

              {/* D-Term Notch & RPM Filter */}
              <div className="space-y-4">
                <h4 className="text-sm font-medium text-orange-400">{t('parameters:filterConfigTab.dTermNotch')}</h4>
                <DraggableSlider
                  label={t('parameters:filterConfigTab.center')}
                  value={config.dTermNotchHz}
                  onChange={(v) => updateConfig('dTermNotchHz', v)}
                  min={0}
                  max={500}
                  step={5}
                  color="#F97316"
                  hint={t('parameters:filterConfigTab.hintDisabled')}
                />
                <DraggableSlider
                  label={t('parameters:filterConfigTab.cutoff')}
                  value={config.dTermNotchCutoff}
                  onChange={(v) => updateConfig('dTermNotchCutoff', v)}
                  min={0}
                  max={500}
                  step={5}
                  color="#FB923C"
                />
                <h4 className="text-sm font-medium text-green-400 mt-4">{t('parameters:filterConfigTab.rpmNotch')}</h4>
                <DraggableSlider
                  label={t('parameters:filterConfigTab.harmonics')}
                  value={config.gyroRpmNotchHarmonics}
                  onChange={(v) => updateConfig('gyroRpmNotchHarmonics', v)}
                  min={0}
                  max={3}
                  step={1}
                  color="#22C55E"
                  hint={t('parameters:filterConfigTab.hintHarmonics')}
                />
                <DraggableSlider
                  label={t('parameters:filterConfigTab.minFrequency')}
                  value={config.gyroRpmNotchMinHz}
                  onChange={(v) => updateConfig('gyroRpmNotchMinHz', v)}
                  min={50}
                  max={255}
                  step={5}
                  color="#4ADE80"
                  hint={t('parameters:filterConfigTab.hintRpmMin')}
                />
              </div>
            </div>

            {/* Dynamic Lowpass Section */}
            <div className="grid grid-cols-2 gap-6 mt-6">
              <div className="space-y-4">
                <h4 className="text-sm font-medium text-teal-400">{t('parameters:filterConfigTab.gyroDynLowpass')}</h4>
                <DraggableSlider
                  label={t('parameters:filterConfigTab.minFrequency')}
                  value={config.gyroLowpassDynMinHz}
                  onChange={(v) => updateConfig('gyroLowpassDynMinHz', v)}
                  min={0}
                  max={500}
                  step={5}
                  color="#2DD4BF"
                  hint={t('parameters:filterConfigTab.hintDisabled')}
                />
                <DraggableSlider
                  label={t('parameters:filterConfigTab.maxFrequency')}
                  value={config.gyroLowpassDynMaxHz}
                  onChange={(v) => updateConfig('gyroLowpassDynMaxHz', v)}
                  min={0}
                  max={1000}
                  step={10}
                  color="#5EEAD4"
                />
              </div>
              <div className="space-y-4">
                <h4 className="text-sm font-medium text-teal-400">{t('parameters:filterConfigTab.dTermDynLowpass')}</h4>
                <DraggableSlider
                  label={t('parameters:filterConfigTab.minFrequency')}
                  value={config.dTermLowpassDynMinHz}
                  onChange={(v) => updateConfig('dTermLowpassDynMinHz', v)}
                  min={0}
                  max={500}
                  step={5}
                  color="#14B8A6"
                  hint={t('parameters:filterConfigTab.hintDisabled')}
                />
                <DraggableSlider
                  label={t('parameters:filterConfigTab.maxFrequency')}
                  value={config.dTermLowpassDynMaxHz}
                  onChange={(v) => updateConfig('dTermLowpassDynMaxHz', v)}
                  min={0}
                  max={1000}
                  step={10}
                  color="#2DD4BF"
                />
                <DraggableSlider
                  label={t('parameters:filterConfigTab.lpfCurveExpo')}
                  value={config.dynLpfCurveExpo}
                  onChange={(v) => updateConfig('dynLpfCurveExpo', v)}
                  min={0}
                  max={10}
                  step={1}
                  color="#99F6E4"
                  hint={t('parameters:filterConfigTab.hintCurveExpo')}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Help Text */}
      <div className="bg-blue-500/10 border-blue-500/30 rounded-xl p-4">
        <div className="flex items-start gap-3">
          <Activity className="w-5 h-5 text-blue-400 mt-0.5" />
          <div>
            <h4 className="font-medium text-blue-300">{t('parameters:filterConfigTab.tipsTitle')}</h4>
            <ul className="text-sm text-content-secondary mt-2 space-y-1">
              <li><Trans i18nKey="parameters:filterConfigTab.tipLowpass" components={{ b: <strong /> }} /></li>
              <li><Trans i18nKey="parameters:filterConfigTab.tipDynNotch" components={{ b: <strong /> }} /></li>
              <li><Trans i18nKey="parameters:filterConfigTab.tipDTerm" components={{ b: <strong /> }} /></li>
              <li><Trans i18nKey="parameters:filterConfigTab.tipZero" components={{ b: <strong /> }} /></li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
