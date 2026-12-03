/** Firmware family of a parsed log, for labels and AI prompts. Brand names, not translated. */
export function logFirmware(log: { format?: string; metadata?: { firmwareString?: string } } | null | undefined): 'ArduPilot' | 'PX4' | 'INAV' | 'Betaflight' {
  if (log?.format === 'ulog') return 'PX4';
  if (log?.format === 'blackbox') return /^Betaflight/i.test(log.metadata?.firmwareString ?? '') ? 'Betaflight' : 'INAV';
  return 'ArduPilot';
}

/** Short format label shown next to a loaded log. */
export function logFormatLabel(log: Parameters<typeof logFirmware>[0]): string {
  const fw = logFirmware(log);
  return fw === 'PX4' ? 'PX4 ULog' : fw === 'ArduPilot' ? 'ArduPilot' : `${fw} Blackbox`;
}
