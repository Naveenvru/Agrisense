import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { validateParcelCoordinates } from '../common/utils/coordinate-validator.util';
import { Crop } from '../crops/crop.entity';
import { SoilGridsClient } from './soilgrids.client';
import {
  DetailedSoilGridsProfile,
  SoilGridsProfile,
  SoilMeasurementConflict,
  SoilPropertyProvenance,
} from './soilgrids.types';
import { CropSoilRule, SoilSuitabilityEngine } from './soil-suitability.engine';
import {
  ManualLabSoilMeasurementInput,
  SoilHealthCardFallbackProvider,
} from './soil-provider.abstraction';

const PERSISTENT_SOIL_CACHE_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days for spatial SoilGrids estimates

@Injectable()
export class SoilIntelligenceService {
  private readonly logger = new Logger(SoilIntelligenceService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly soilGridsClient: SoilGridsClient,
    private readonly suitabilityEngine: SoilSuitabilityEngine,
    @InjectRepository(Crop)
    private readonly cropsRepository: Repository<Crop>,
    @Optional() private readonly fallbackProvider?: SoilHealthCardFallbackProvider,
  ) {}

  /**
   * Retrieve unified parcel soil profile applying documented Source-Priority Policy:
   *   1. Verified Manual Laboratory Soil Health Card (`farmer_soil_tests`, newest first)
   *   2. Persistent SoilGrids DB Cache (`parcel_soil_cache`, 180-day static TTL)
   *   3. Live ISRIC SoilGrids v2.0 REST query
   *
   * Manual laboratory values ALWAYS take precedence over remote estimates for the same property.
   * Disagreements or conflicting multiple lab tests are recorded in `conflictingMeasurements[]`
   * without deleting or overwriting historical laboratory records.
   */
  async getDetailedParcelSoil(
    latitude: number,
    longitude: number,
    parcelId?: string,
  ): Promise<DetailedSoilGridsProfile> {
    const coords = validateParcelCoordinates(latitude, longitude, 'soil intelligence lookup');

    // 1. Check verified manual lab measurements FIRST (precedence over remote estimates)
    let labHistory: DetailedSoilGridsProfile[] = [];
    if (this.fallbackProvider) {
      if (typeof (this.fallbackProvider as any).fetchLabHistory === 'function') {
        labHistory = await (this.fallbackProvider as any).fetchLabHistory(parcelId);
      } else {
        const single = await this.fallbackProvider.fetchSoilProfile({
          parcelId,
          latitude: coords.latitude,
          longitude: coords.longitude,
        });
        labHistory = single ? [single] : [];
      }
    }
    const primaryLab = labHistory[0] ?? null;

    // 2. Check persistent SoilGrids cache -> live SoilGrids provider (graceful if offline when lab exists)
    let modeled: DetailedSoilGridsProfile | null = await this.readPersistentSoilCache(
      coords.latitude,
      coords.longitude,
    );
    let modeledError: any = null;

    if (!modeled) {
      try {
        modeled = await this.soilGridsClient.getDetailedProfile(
          coords.latitude,
          coords.longitude,
        );
        await this.writePersistentSoilCache(coords.latitude, coords.longitude, modeled);
      } catch (err: any) {
        modeledError = err;
        if (err instanceof BadRequestException) {
          throw err;
        }
        this.logger.warn(
          `SoilGrids provider unavailable for (${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)}): ${err?.message || err}`,
        );
      }
    }

    if (!primaryLab && !modeled) {
      if (modeledError) throw modeledError;
      throw new ServiceUnavailableException(
        'Soil intelligence is unavailable: SoilGrids could not be reached and no verified laboratory soil record exists.',
      );
    }

    if (!primaryLab && modeled) {
      return {
        ...modeled,
        rootZoneCovered: Boolean(modeled.hasSubsoilDepth),
      };
    }

    return this.mergeLabWithModeled(primaryLab!, labHistory[1] ?? null, modeled);
  }

  scoreWithRule(rule: CropSoilRule, soil: SoilGridsProfile) {
    return this.suitabilityEngine.assessWithRule(rule, soil);
  }

  async getOwnedParcelSoilProfile(parcelId: string, userId: string) {
    const parcel = await this.resolveOwnedParcelCoordinates(parcelId, userId);
    const soil = await this.getDetailedParcelSoil(parcel.latitude, parcel.longitude, parcelId);
    return {
      parcelId,
      locationAccuracy: parcel.locationAccuracy,
      reportedSoilType: parcel.soilType,
      soil,
    };
  }

  async recordManualLabMeasurement(
    parcelId: string,
    userId: string,
    input: ManualLabSoilMeasurementInput,
  ) {
    await this.resolveOwnedParcelCoordinates(parcelId, userId);
    if (!this.fallbackProvider) {
      throw new ServiceUnavailableException('Manual laboratory storage provider is not configured.');
    }
    return this.fallbackProvider.saveLabMeasurement(parcelId, userId, input);
  }

  async assessParcel(parcelId: string, cropId: string, userId: string) {
    if (!/^\d+$/.test(parcelId) || !/^\d+$/.test(cropId)) {
      throw new BadRequestException('Parcel and crop IDs must be positive integers.');
    }

    const parcel = await this.resolveOwnedParcelCoordinates(parcelId, userId);
    const crop = await this.cropsRepository.findOne({ where: { id: cropId } });
    if (!crop) throw new NotFoundException('Crop not found in master catalog.');

    const detailedSoil = await this.getDetailedParcelSoil(
      parcel.latitude,
      parcel.longitude,
      parcelId,
    );
    const suitability = this.suitabilityEngine.assess(crop.cropName, detailedSoil.topsoil);

    return {
      parcelId,
      crop: { id: crop.id, name: crop.cropName },
      soil: {
        source: detailedSoil.source,
        measurementType: detailedSoil.measurementType,
        depth: detailedSoil.depthsReturned.join(', ') || '0-5cm',
        rootZoneCovered: Boolean(detailedSoil.rootZoneCovered),
        providerNote: detailedSoil.providerNote,
        locationAccuracy: parcel.locationAccuracy,
        reportedSoilType: parcel.soilType ?? null,
        retrievedAt: detailedSoil.retrievedAt,
        cacheStatus: detailedSoil.cacheStatus,
        propertyProvenance: detailedSoil.propertyProvenance,
        conflictingMeasurements: detailedSoil.conflictingMeasurements,
        properties: detailedSoil.topsoil,
      },
      suitability,
    };
  }

  private mergeLabWithModeled(
    primaryLab: DetailedSoilGridsProfile,
    previousLab: DetailedSoilGridsProfile | null,
    modeled: DetailedSoilGridsProfile | null,
  ): DetailedSoilGridsProfile {
    const conflicts: SoilMeasurementConflict[] = [];
    const provenance: Record<string, SoilPropertyProvenance> = {
      ...(primaryLab.propertyProvenance ?? {}),
    };
    const mergedTopsoil: SoilGridsProfile = { ...primaryLab.topsoil };

    const props: Array<{ key: keyof SoilGridsProfile; unit: string; threshold: number }> = [
      { key: 'pH', unit: 'pH', threshold: 0.3 },
      { key: 'sandPercent', unit: '%', threshold: 10 },
      { key: 'clayPercent', unit: '%', threshold: 10 },
      { key: 'siltPercent', unit: '%', threshold: 10 },
      { key: 'organicCarbonGPerKg', unit: 'g/kg', threshold: 2.0 },
      { key: 'nitrogenGPerKg', unit: 'g/kg', threshold: 0.2 },
      { key: 'bulkDensityGPerCm3', unit: 'g/cm3', threshold: 0.15 },
    ];

    for (const { key, unit, threshold } of props) {
      const labVal = primaryLab.topsoil[key];
      const modVal = modeled?.topsoil?.[key] ?? null;
      const prevVal = previousLab?.topsoil?.[key] ?? null;

      if (labVal !== null) {
        if (modVal !== null && Math.abs(labVal - modVal) >= threshold) {
          conflicts.push({
            property: key,
            selectedSource: primaryLab.source,
            selectedValue: labVal,
            selectedUnit: unit,
            alternateSource: modeled!.source,
            alternateValue: modVal,
            alternateUnit: unit,
            resolutionPolicy: 'laboratory_measurement_takes_precedence_over_modeled_estimate',
          });
        }
        if (prevVal !== null && Math.abs(labVal - prevVal) >= threshold) {
          conflicts.push({
            property: key,
            selectedSource: `${primaryLab.source} (${primaryLab.retrievedAt.slice(0, 10)})`,
            selectedValue: labVal,
            selectedUnit: unit,
            alternateSource: `${previousLab!.source} (${previousLab!.retrievedAt.slice(0, 10)})`,
            alternateValue: prevVal,
            alternateUnit: unit,
            resolutionPolicy: 'newest_verified_laboratory_measurement_selected_historical_preserved',
          });
        }
      } else if (modVal !== null && modeled) {
        mergedTopsoil[key] = modVal;
        provenance[key] = {
          source: modeled.source,
          measurementType: 'modeled_spatial_estimate',
          depth: '0-5cm',
          unit,
          observedAt: modeled.retrievedAt,
        };
      }
    }

    const depths = Array.from(
      new Set([...(primaryLab.depthsReturned || []), ...(modeled?.depthsReturned || [])]),
    );
    const hasSubsoil = Boolean(primaryLab.hasSubsoilDepth || modeled?.hasSubsoilDepth);

    return {
      topsoil: mergedTopsoil,
      subsoil: modeled?.subsoil ?? null,
      depthsReturned: depths,
      hasSubsoilDepth: hasSubsoil,
      rootZoneCovered: hasSubsoil,
      uncertainty: modeled?.uncertainty ?? primaryLab.uncertainty,
      spatialResolutionMeters: 0,
      source: modeled ? `${primaryLab.source} + ${modeled.source}` : primaryLab.source,
      measurementType: 'laboratory_measurement',
      providerNote:
        'Manual laboratory Soil Health Card measurements take precedence per property; unmeasured topsoil/subsoil gaps reference modeled SoilGrids where available.',
      retrievedAt: primaryLab.retrievedAt,
      propertyProvenance: provenance,
      conflictingMeasurements: conflicts,
      labNutrients: primaryLab.labNutrients,
      cacheStatus: 'laboratory_override',
    };
  }

  private async readPersistentSoilCache(
    latitude: number,
    longitude: number,
  ): Promise<DetailedSoilGridsProfile | null> {
    const locationKey = `${latitude.toFixed(4)}_${longitude.toFixed(4)}`;
    try {
      const rows = await this.dataSource.query(
        `SELECT mapped_profile AS "mappedProfile", retrieved_at AS "retrievedAt"
           FROM parcel_soil_cache
          WHERE location_key = $1 AND expires_at > NOW()
          LIMIT 1`,
        [locationKey],
      );
      if (!rows || !rows[0]?.mappedProfile) return null;
      const profile = rows[0].mappedProfile as DetailedSoilGridsProfile;
      return {
        ...profile,
        retrievedAt: rows[0].retrievedAt
          ? new Date(rows[0].retrievedAt).toISOString()
          : profile.retrievedAt,
        cacheStatus: 'fresh_persistent_cache',
      };
    } catch {
      return null;
    }
  }

  private async writePersistentSoilCache(
    latitude: number,
    longitude: number,
    profile: DetailedSoilGridsProfile,
  ): Promise<void> {
    const locationKey = `${latitude.toFixed(4)}_${longitude.toFixed(4)}`;
    const expiresAt = new Date(Date.now() + PERSISTENT_SOIL_CACHE_TTL_MS).toISOString();
    try {
      await this.dataSource.query(
        `INSERT INTO parcel_soil_cache (
           location_key, latitude, longitude, source_provider,
           spatial_resolution_meters, measurement_classification,
           mapped_profile, retrieved_at, expires_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW(), $8)
         ON CONFLICT (location_key) DO UPDATE SET
           mapped_profile = EXCLUDED.mapped_profile,
           retrieved_at = NOW(),
           expires_at = EXCLUDED.expires_at`,
        [
          locationKey,
          latitude,
          longitude,
          profile.source,
          profile.spatialResolutionMeters,
          profile.measurementType || 'modeled_spatial_estimate',
          JSON.stringify(profile),
          expiresAt,
        ],
      );
    } catch (err: any) {
      this.logger.debug(`Persistent parcel_soil_cache write skipped: ${err?.message}`);
    }
  }

  private async resolveOwnedParcelCoordinates(parcelId: string, userId: string) {
    if (!/^\d+$/.test(parcelId)) {
      throw new BadRequestException('Parcel ID must be a positive integer.');
    }

    const rows = await this.dataSource.query(
      `SELECT flp.id, flp.soil_type AS "soilType",
              flp.location_accuracy AS "locationAccuracy",
              ST_Y(COALESCE(flp.location, flp.centroid)::geometry) AS latitude,
              ST_X(COALESCE(flp.location, flp.centroid)::geometry) AS longitude
         FROM farmer_land_parcels flp
         JOIN farmer_profiles fp ON fp.id = flp.farmer_profile_id
        WHERE flp.id = $1 AND fp.user_id = $2
        LIMIT 1`,
      [parcelId, userId],
    );
    if (!rows[0]) throw new NotFoundException('Owned parcel not found.');

    const coords = validateParcelCoordinates(
      rows[0].latitude,
      rows[0].longitude,
      'soil intelligence lookup',
    );
    return {
      latitude: coords.latitude,
      longitude: coords.longitude,
      soilType: rows[0].soilType ?? null,
      locationAccuracy: rows[0].locationAccuracy ?? 'unknown',
    };
  }
}
