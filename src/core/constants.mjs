export const STATES = ['scheduled', 'undecided', 'unlikely', 'completed'];
export const DATE_CONFIDENCES = ['confirmed', 'estimated'];
export const DATE_SOURCES = ['plugin', 'manual', 'estimated', 'import'];
export const DATE_MODES = ['inherit', 'date', 'cadence'];

export const DEFAULT_SETTINGS = {
  date_mode_default: 'date',
  check_interval_days: '3',
  auto_check_enabled: 'true',
  auto_url_update: 'true',
  delay_cycles: '2',
  daily_new_enabled: 'true',
};

export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
