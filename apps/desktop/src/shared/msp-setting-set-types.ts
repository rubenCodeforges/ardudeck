export interface SettingValue {
  value: string;
  min: number;
  max: number;
  table?: string[];
}

export interface SettingSet {
  /** Settings the board has. */
  found: Record<string, SettingValue>;
  /** Asked twice and got no answer: not the same as the board not having them. */
  unanswered: string[];
}
