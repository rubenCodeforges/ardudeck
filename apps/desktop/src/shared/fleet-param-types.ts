/** One parameter value as a vehicle reported it. */
export interface FleetParamValue {
  value: number;
  type: number;
}

export interface FleetParamReadResult {
  key: string;
  /** False when the vehicle could not be reached at all; values is then empty. */
  ok: boolean;
  error?: 'notConnected' | 'noReply';
  armed: boolean;
  firmware: string;
  mavType: number | null;
  /** null: the vehicle did not answer for this parameter, so its firmware most likely lacks it. */
  values: Record<string, FleetParamValue | null>;
}

export interface FleetParamWrite {
  key: string;
  paramId: string;
  value: number;
  type: number;
}

export type FleetParamWriteStatus = 'written' | 'rejected' | 'noEcho' | 'armed' | 'notConnected' | 'failed';

export interface FleetParamWriteResult {
  key: string;
  paramId: string;
  status: FleetParamWriteStatus;
  /** The value the vehicle kept, when it answered. */
  kept?: number;
}

export interface FleetParamProgress {
  done: number;
  total: number;
}
