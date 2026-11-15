import { Injectable, Logger } from '@nestjs/common';
import { IGeoBoundaryProvider } from './geoboundary-provider.interface';
import type { GeoJsonFeature } from '../interfaces/geoboundary.interface';

/**
 * MockGeoBoundaryProvider
 *
 * Used when no external geocoding API is configured.
 * It deliberately returns no geography so production cannot silently use a
 * fabricated region.
 */
@Injectable()
export class MockGeoBoundaryProvider implements IGeoBoundaryProvider {
  private readonly logger = new Logger(MockGeoBoundaryProvider.name);

  async reverseGeocode(latitude: number, longitude: number) {
    this.logger.debug(`Mocking reverse geocode for ${latitude}, ${longitude}`);

    return {
      provider: 'unconfigured',
    };
  }

  async fetchBoundaryPolygon(
    adminLevel: 'village' | 'taluk' | 'district' | 'state' | 'country',
    name: string,
  ): Promise<GeoJsonFeature | null> {
    this.logger.debug(`Mocking boundary polygon for adminLevel=${adminLevel}, name=${name}`);

    this.logger.warn(`No authoritative boundary provider configured for ${adminLevel}:${name}`);
    return null;
  }
}
