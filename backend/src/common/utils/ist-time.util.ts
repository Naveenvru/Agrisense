export const IST_TIMEZONE = 'Asia/Kolkata';
export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000; // Fixed UTC+05:30 (no DST in India)

function ensureValidDate(input: Date | string | number): Date {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid timestamp supplied to IST utility: ${String(input)}`);
  }
  return d;
}

/**
 * Convert an instant (stored in UTC) into local agricultural date YYYY-MM-DD in Asia/Kolkata.
 */
export function toIstDateString(input: Date | string | number): string {
  const date = ensureValidDate(input);
  const istShifted = new Date(date.getTime() + IST_OFFSET_MS);
  const year = istShifted.getUTCFullYear();
  const month = String(istShifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(istShifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Format an instant with explicit +05:30 IST offset while preserving original epoch ms.
 */
export function toIstTimestampString(input: Date | string | number): string {
  const date = ensureValidDate(input);
  const istShifted = new Date(date.getTime() + IST_OFFSET_MS);
  const yyyy = istShifted.getUTCFullYear();
  const mm = String(istShifted.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(istShifted.getUTCDate()).padStart(2, '0');
  const hh = String(istShifted.getUTCHours()).padStart(2, '0');
  const mi = String(istShifted.getUTCMinutes()).padStart(2, '0');
  const ss = String(istShifted.getUTCSeconds()).padStart(2, '0');
  const ms = String(istShifted.getUTCMilliseconds()).padStart(3, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}.${ms}+05:30`;
}

/**
 * Compute exact UTC start and end instants corresponding to an Asia/Kolkata calendar date.
 */
export function getIstDayBoundsUtc(istDateString: string): { startUtc: Date; endUtc: Date } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(istDateString.trim());
  if (!match) {
    throw new Error(`Invalid YYYY-MM-DD IST date string: "${istDateString}"`);
  }
  const [, y, m, d] = match;
  const startUtcMs = Date.UTC(Number(y), Number(m) - 1, Number(d), 0, 0, 0, 0) - IST_OFFSET_MS;
  const endUtcMs = startUtcMs + 24 * 60 * 60 * 1000 - 1;
  return {
    startUtc: new Date(startUtcMs),
    endUtc: new Date(endUtcMs),
  };
}

export interface IstDailyWeatherBucket {
  localDateIst: string;
  timezone: typeof IST_TIMEZONE;
  observationCount: number;
  meanTemperatureC: number | null;
  minTemperatureC: number | null;
  maxTemperatureC: number | null;
  meanHumidityPct: number | null;
  totalRainfallMm: number | null;
  maxWindSpeedMs: number | null;
}

/**
 * Group weather observations/slots strictly by Asia/Kolkata calendar day
 * so UTC/IST midnight shifts never duplicate or mis-assign daily totals.
 */
export function aggregateWeatherByIstDay(
  records: Array<{
    timestamp: Date | string;
    temperature?: number | null;
    humidity?: number | null;
    rainfall?: number | null;
    windSpeed?: number | null;
  }>,
): IstDailyWeatherBucket[] {
  const buckets = new Map<
    string,
    {
      temps: number[];
      hums: number[];
      rains: number[];
      winds: number[];
      count: number;
    }
  >();

  for (const item of records) {
    const d = new Date(item.timestamp);
    if (Number.isNaN(d.getTime())) continue;
    const key = toIstDateString(d);
    const entry = buckets.get(key) ?? { temps: [], hums: [], rains: [], winds: [], count: 0 };
    entry.count += 1;
    if (typeof item.temperature === 'number' && Number.isFinite(item.temperature)) {
      entry.temps.push(item.temperature);
    }
    if (typeof item.humidity === 'number' && Number.isFinite(item.humidity)) {
      entry.hums.push(item.humidity);
    }
    if (typeof item.rainfall === 'number' && Number.isFinite(item.rainfall)) {
      entry.rains.push(item.rainfall);
    }
    if (typeof item.windSpeed === 'number' && Number.isFinite(item.windSpeed)) {
      entry.winds.push(item.windSpeed);
    }
    buckets.set(key, entry);
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([localDateIst, g]) => ({
      localDateIst,
      timezone: IST_TIMEZONE,
      observationCount: g.count,
      meanTemperatureC: g.temps.length
        ? Number((g.temps.reduce((s, v) => s + v, 0) / g.temps.length).toFixed(2))
        : null,
      minTemperatureC: g.temps.length ? Number(Math.min(...g.temps).toFixed(2)) : null,
      maxTemperatureC: g.temps.length ? Number(Math.max(...g.temps).toFixed(2)) : null,
      meanHumidityPct: g.hums.length
        ? Number((g.hums.reduce((s, v) => s + v, 0) / g.hums.length).toFixed(1))
        : null,
      totalRainfallMm: g.rains.length
        ? Number(g.rains.reduce((s, v) => s + v, 0).toFixed(2))
        : null,
      maxWindSpeedMs: g.winds.length ? Number(Math.max(...g.winds).toFixed(2)) : null,
    }));
}
