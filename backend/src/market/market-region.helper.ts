export type MarketDataTier = 'live' | 'cached' | 'historical';
export type MarketMatchScope = 'district' | 'nearby' | 'state' | 'other';

export interface NearbyDistrictCandidate {
  district: string;
  state: string;
  approxDistanceKm?: number;
}

const DISTRICT_COORDINATES: Record<string, { lat: number; lon: number }> = {
  'karnataka|kolar': { lat: 13.1367, lon: 78.1292 },
  'karnataka|bengaluru rural': { lat: 13.2846, lon: 77.6078 },
  'karnataka|bengaluru urban': { lat: 12.9716, lon: 77.5946 },
  'karnataka|bengaluru south': { lat: 12.715, lon: 77.2812 },
  'karnataka|ramanagara': { lat: 12.715, lon: 77.2812 },
  'karnataka|chikkaballapur': { lat: 13.4355, lon: 77.7315 },
  'karnataka|tumkur': { lat: 13.3379, lon: 77.1173 },
  'karnataka|mysuru': { lat: 12.2958, lon: 76.6394 },
  'karnataka|hassan': { lat: 13.0033, lon: 76.1004 },
  'karnataka|koppal': { lat: 15.35, lon: 76.1548 },
  'maharashtra|pune': { lat: 18.5204, lon: 73.8567 },
  'maharashtra|satara': { lat: 17.6805, lon: 74.0183 },
  'maharashtra|solapur': { lat: 17.6599, lon: 75.9064 },
  'maharashtra|ahmednagar': { lat: 19.0948, lon: 74.748 },
  'maharashtra|ahilyanagar': { lat: 19.0948, lon: 74.748 },
  'maharashtra|raigad': { lat: 18.5158, lon: 73.1822 },
  'maharashtra|thane': { lat: 19.2183, lon: 72.9781 },
  'maharashtra|nashik': { lat: 19.9975, lon: 73.7898 },
  'maharashtra|nagpur': { lat: 21.1458, lon: 79.0882 },
};

const ADJACENT_DISTRICTS: Record<string, string[]> = {
  'karnataka|kolar': ['Chikkaballapur', 'Bengaluru Rural', 'Bengaluru Urban', 'Bengaluru South', 'Ramanagara', 'Tumkur'],
  'karnataka|chikkaballapur': ['Kolar', 'Bengaluru Rural', 'Bengaluru Urban', 'Tumkur'],
  'karnataka|bengaluru rural': ['Kolar', 'Bengaluru Urban', 'Chikkaballapur', 'Ramanagara', 'Bengaluru South', 'Tumkur'],
  'karnataka|bengaluru urban': ['Bengaluru Rural', 'Kolar', 'Ramanagara', 'Bengaluru South', 'Tumkur'],
  'karnataka|mysuru': ['Mandya', 'Chamarajanagar', 'Hassan', 'Kodagu'],
  'karnataka|hassan': ['Mysuru', 'Mandya', 'Tumkur', 'Chikkamagaluru', 'Kodagu'],
  'maharashtra|pune': ['Satara', 'Solapur', 'Ahmednagar', 'Ahilyanagar', 'Raigad', 'Thane', 'Nashik'],
  'maharashtra|satara': ['Pune', 'Solapur', 'Sangli', 'Ratnagiri', 'Raigad'],
  'maharashtra|nashik': ['Pune', 'Ahmednagar', 'Ahilyanagar', 'Thane', 'Dhule', 'Jalgaon'],
  'maharashtra|nagpur': ['Wardha', 'Amravati', 'Bhandara', 'Chandrapur'],
};

const CROP_SYNONYMS: Record<string, string[]> = {
  paddy: ['paddy', 'paddy(dhan)', 'paddy(dhan)(common)', 'rice', 'dhan'],
  rice: ['rice', 'paddy', 'paddy(dhan)(common)'],
  wheat: ['wheat', 'wheat(lokwan)', 'gehun'],
  maize: ['maize', 'corn', 'makka', 'sweet corn'],
  tomato: ['tomato', 'tomatoes', 'tamatar'],
  onion: ['onion', 'pyaaz', 'kanda'],
  potato: ['potato', 'aloo'],
  chilli: ['green chilli', 'chilli red', 'dry chillies', 'chilli'],
  'green chilli': ['green chilli', 'chilli', 'chillies'],
  cotton: ['cotton', 'kapas'],
  groundnut: ['groundnut', 'ground nut seed', 'mungfali'],
  soyabean: ['soyabean', 'soybean'],
  beans: ['beans', 'french beans (frasbean)', 'cluster beans'],
};

export function normalizeRegionToken(value?: string | null): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function isUsableRegionText(value?: string | null): value is string {
  const cleaned = String(value ?? '').trim();
  return Boolean(cleaned) && cleaned.toLowerCase() !== 'default';
}

export function computeHaversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const rKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(rKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

export function getNearbyDistrictsFor(
  state?: string,
  district?: string,
  originLat?: number,
  originLon?: number,
): NearbyDistrictCandidate[] {
  const cleanState = String(state ?? '').trim();
  const cleanDistrict = String(district ?? '').trim();
  if (!cleanState || !cleanDistrict) return [];

  const key = `${normalizeRegionToken(cleanState)}|${normalizeRegionToken(cleanDistrict)}`;
  const neighbors = ADJACENT_DISTRICTS[key] ?? [];
  const originCoords =
    typeof originLat === 'number' && Number.isFinite(originLat) && typeof originLon === 'number' && Number.isFinite(originLon)
      ? { lat: originLat, lon: originLon }
      : DISTRICT_COORDINATES[key];

  return neighbors.map((neighborDistrict) => {
    const neighborKey = `${normalizeRegionToken(cleanState)}|${normalizeRegionToken(neighborDistrict)}`;
    const destCoords = DISTRICT_COORDINATES[neighborKey];
    const approxDistanceKm =
      originCoords && destCoords
        ? computeHaversineKm(originCoords.lat, originCoords.lon, destCoords.lat, destCoords.lon)
        : undefined;
    return { district: neighborDistrict, state: cleanState, approxDistanceKm };
  });
}

export function matchRegisteredCrop(
  recordCommodity: string | undefined,
  registeredCrops: string[],
): { matched: boolean; matchedCrop: string | null } {
  const normRecord = normalizeRegionToken(recordCommodity);
  if (!normRecord || !registeredCrops.length) {
    return { matched: false, matchedCrop: null };
  }

  for (const crop of registeredCrops) {
    const normCrop = normalizeRegionToken(crop);
    if (!normCrop) continue;
    if (normRecord === normCrop) {
      return { matched: true, matchedCrop: crop };
    }
    const aliases = CROP_SYNONYMS[normCrop] ?? [normCrop];
    if (aliases.some((alias) => normRecord === alias || normRecord.includes(alias) || alias.includes(normRecord))) {
      return { matched: true, matchedCrop: crop };
    }
  }
  return { matched: false, matchedCrop: null };
}

/**
 * Distinguishes live fresh observations (observed <= 2 days ago AND fetched within
 * active cache window) from cached fresh observations and older historical archive data.
 * Never classifies observations older than 2 days as live.
 */
export function classifyDataTier(
  observationDate: Date | string,
  retrievedAt: Date | string | undefined,
  nowMs = Date.now(),
  liveFetchWindowMs = 15 * 60 * 1000,
): MarketDataTier {
  const observedMs = new Date(observationDate).getTime();
  if (!Number.isFinite(observedMs) || observedMs > nowMs + 86_400_000) {
    return 'historical';
  }
  const ageDays = (nowMs - observedMs) / (24 * 60 * 60 * 1000);
  if (ageDays > 2) {
    return 'historical';
  }
  const fetchedMs = retrievedAt ? new Date(retrievedAt).getTime() : NaN;
  if (Number.isFinite(fetchedMs) && nowMs - fetchedMs <= liveFetchWindowMs) {
    return 'live';
  }
  return 'cached';
}
