import { BadRequestException } from '@nestjs/common';

export interface ValidatedCoordinates {
  latitude: number;
  longitude: number;
}

/**
 * Validate geographic parcel coordinates strictly against WGS84 bounds.
 * Never coerces null or invalid coordinates and explicitly rejects the (0, 0)
 * Null-Island sentinel.
 */
export function validateParcelCoordinates(
  latitude: number | string | null | undefined,
  longitude: number | string | null | undefined,
  context = 'parcel operation',
): ValidatedCoordinates {
  if (
    latitude === null ||
    latitude === undefined ||
    longitude === null ||
    longitude === undefined ||
    latitude === '' ||
    longitude === ''
  ) {
    throw new BadRequestException(
      `Missing GPS coordinates for ${context}.`,
    );
  }

  const lat = typeof latitude === 'number' ? latitude : Number(latitude);
  const lon = typeof longitude === 'number' ? longitude : Number(longitude);

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180 ||
    (lat === 0 && lon === 0)
  ) {
    throw new BadRequestException(
      `Invalid GPS coordinates for ${context} (lat=${String(latitude)}, lon=${String(longitude)}).`,
    );
  }

  return { latitude: lat, longitude: lon };
}
