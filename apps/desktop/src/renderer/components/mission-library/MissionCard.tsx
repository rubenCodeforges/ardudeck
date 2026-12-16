import { useTranslation } from 'react-i18next';
import { CloudUpload, Download, FolderOpen } from 'lucide-react';
import type { TFunction } from 'i18next';
import type { MissionSummary, FlightStatus } from '../../../shared/mission-library-types';
import { useSettingsStore } from '../../stores/settings-store';
import { formatDistanceFromMeters } from '../../../shared/user-units.js';

const STATUS_DOT_COLORS: Record<FlightStatus, string> = {
  planned: 'bg-blue-400',
  in_progress: 'bg-amber-400',
  completed: 'bg-emerald-400',
  aborted: 'bg-red-400',
};

const STATUS_LABEL_KEYS: Record<FlightStatus, string> = {
  planned: 'mission-library:flightStatus.planned',
  in_progress: 'mission-library:flightStatus.inProgress',
  completed: 'mission-library:flightStatus.completed',
  aborted: 'mission-library:flightStatus.aborted',
};

const STATUS_BADGE_STYLES: Record<FlightStatus, string> = {
  planned: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
  in_progress: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  completed: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  aborted: 'bg-red-500/10 text-red-400 border-red-500/20',
};

// Left accent border color per status
const STATUS_LEFT_BORDER: Record<FlightStatus, string> = {
  planned: 'border-l-blue-400/60',
  in_progress: 'border-l-amber-400/60',
  completed: 'border-l-emerald-400/60',
  aborted: 'border-l-red-400/60',
};

function formatRelativeDate(iso: string, t: TFunction): string {
  const date = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  const diffHr = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHr / 24);

  if (diffMin < 1) return t('mission-library:relativeDate.justNow');
  if (diffMin < 60) return t('mission-library:relativeDate.minutesAgo', { n: diffMin });
  if (diffHr < 24) return t('mission-library:relativeDate.hoursAgo', { n: diffHr });
  if (diffDay < 7) return t('mission-library:relativeDate.daysAgo', { n: diffDay });
  return date.toLocaleDateString();
}

interface MissionCardProps {
  mission: MissionSummary;
  isSelected: boolean;
  confirmDelete: boolean;
  onClick: () => void;
  onLoad: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** Write the whole mission to a file. */
  onExport: () => void;
  /** Save a copy into the backup so other computers can open it. */
  onBackup: () => void;
  /** True when this mission is already in the backup. */
  inBackup: boolean;
}

export function MissionCard({ mission, isSelected, confirmDelete, onClick, onLoad, onDuplicate, onDelete, onExport, onBackup, inBackup }: MissionCardProps) {
  const { t } = useTranslation();
  const { vehicles } = useSettingsStore();
  const distanceUnit = useSettingsStore((s) => s.unitPreferences.distance);
  const vehicle = vehicles.find(v => v.id === mission.vehicleProfileId);
  const status = mission.lastFlightStatus;

  // Left accent: colored if has status, transparent if never flown
  const leftBorder = status
    ? `border-l-[3px] ${STATUS_LEFT_BORDER[status]}`
    : 'border-l-[3px] border-l-subtle';

  return (
    <div
      onClick={onClick}
      className={`group relative bg-surface rounded-xl border p-4 cursor-pointer transition-all hover:bg-surface-raised ${leftBorder} ${
        isSelected
          ? 'border-blue-500/50 ring-1 ring-blue-500/20'
          : 'border-subtle hover:border'
      }`}
    >
      {/* Top row: name + badge + date */}
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="text-sm font-medium text-content truncate">{mission.name}</h3>
          {status ? (
            <span className={`shrink-0 px-1.5 py-0.5 text-[10px] font-medium rounded border ${STATUS_BADGE_STYLES[status]}`}>
              {t(STATUS_LABEL_KEYS[status])}
            </span>
          ) : (
            <span className="shrink-0 px-1.5 py-0.5 text-[10px] font-medium rounded border bg-surface-raised text-content-secondary border-subtle">
              {t('common:new')}
            </span>
          )}
        </div>
        <span className="text-[10px] text-content-secondary shrink-0">{formatRelativeDate(mission.updatedAt, t)}</span>
      </div>

      {mission.site && (
        <div className="flex items-center gap-1 mb-2 text-[11px] text-purple-400 min-w-0">
          <FolderOpen className="w-3 h-3 shrink-0" />
          <span className="truncate">{mission.site}</span>
        </div>
      )}

      {/* Description (truncated) */}
      {mission.description && (
        <p className="text-xs text-content-secondary mb-3 line-clamp-2">{mission.description}</p>
      )}

      {/* Stats row */}
      <div className="flex items-center gap-3 text-[11px] text-content-secondary mb-3">
        <span className="flex items-center gap-1">
          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
          </svg>
          {t('mission-library:missionCard.waypointCount', { count: mission.waypointCount })}
        </span>
        <span>{formatDistanceFromMeters(mission.totalDistanceMeters, distanceUnit)}</span>
        {mission.flightCount > 0 && (
          <span className="flex items-center gap-1">
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            {t('mission-library:missionCard.flightCount', { count: mission.flightCount })}
          </span>
        )}
        {vehicle && (
          <span className="text-content-tertiary">{vehicle.name}</span>
        )}
      </div>

      {/* Tags */}
      {mission.tags.length > 0 && (
        <div className="flex flex-wrap gap-1 mb-3">
          {mission.tags.map(tag => (
            <span
              key={tag}
              className="px-1.5 py-0.5 text-[10px] bg-surface-raised text-content-secondary rounded"
            >
              {tag}
            </span>
          ))}
        </div>
      )}

      {/* Hover actions; stay visible while a delete is armed so the confirm state can't hide */}
      <div className={`absolute top-2 right-2 transition-opacity flex items-center gap-1 ${confirmDelete ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
        <button
          onClick={(e) => { e.stopPropagation(); onLoad(); }}
          className="p-1.5 rounded-md bg-blue-600/20 hover:bg-blue-600/40 text-blue-400 transition-colors"
          title={t('mission-library:actions.loadIntoEditor')}
        >
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
          </svg>
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onExport(); }}
          className="p-1.5 rounded-md bg-surface-raised hover:brightness-125 text-content-secondary transition-colors"
          data-tip={t('mission-library:actions.saveMissionToFile')}
        >
          <Download className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onBackup(); }}
          className={`p-1.5 rounded-md transition-colors ${
            inBackup
              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
              : 'bg-surface-raised hover:brightness-125 text-content-secondary'
          }`}
          data-tip={inBackup
            ? t('mission-library:actions.alreadyInBackup')
            : t('mission-library:actions.saveCopyToBackup')}
        >
          <CloudUpload className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onDuplicate(); }}
          className="p-1.5 rounded-md bg-surface-raised hover:bg-surface-raised text-content-secondary transition-colors"
          title={t('mission-library:actions.duplicate')}
        >
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
          </svg>
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onDelete(); }}
          className={`p-1.5 rounded-md transition-colors ${
            confirmDelete
              ? 'bg-red-600/40 text-red-400 ring-1 ring-red-500/60'
              : 'bg-red-600/20 hover:bg-red-600/40 text-red-400'
          }`}
          title={confirmDelete ? t('mission-library:actions.clickAgainToConfirm') : t('mission-library:actions.delete')}
        >
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
          </svg>
        </button>
      </div>
    </div>
  );
}
