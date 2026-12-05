import { Injectable, Logger, Optional } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { DetailedSoilGridsProfile } from './soilgrids.types';

export interface SoilFallbackQueryContext {
  parcelId?: string;
  latitude: number;
  longitude: number;
}

export interface SoilProviderStrategy {
  readonly providerName: string;
  fetchSoilProfile(
    context: SoilFallbackQueryContext,
  ): Promise<DetailedSoilGridsProfile | null>;
}

/**
 * Fallback soil provider supporting verified farmer-entered Soil Health Card
 * or laboratory soil test records stored in PostgreSQL without fabricating values.
 */
@Injectable()
export class SoilHealthCardFallbackProvider implements SoilProviderStrategy {
  readonly providerName = 'farmer_soil_health_card';
  private readonly logger = new Logger(SoilHealthCardFallbackProvider.name);

  constructor(@Optional() private readonly dataSource?: DataSource) {}

  async fetchSoilProfile(
    context: SoilFallbackQueryContext,
  ): Promise<DetailedSoilGridsProfile | null> {
    if (!this.dataSource || !context.parcelId || !/^\d+$/.test(context.parcelId)) {
      return null;
    }

    try {
      const rows = await this.dataSource.query(
        `SELECT ph, sand_percent AS "sandPercent", clay_percent AS "clayPercent",
                silt_percent AS "siltPercent", soc_g_per_kg AS "organicCarbonGPerKg",
                nitrogen_g_per_kg AS "nitrogenGPerKg", bulk_density_g_per_cm3 AS "bulkDensityGPerCm3",
                depth_label AS "depthLabel", sample_date AS "sampleDate", lab_name AS "labName"
           FROM farmer_soil_tests
          WHERE parcel_id = $1 AND verified = true
          ORDER BY sample_date DESC
          LIMIT 1`,
        [context.parcelId],
      );
      if (!rows || !rows[0]) {
        return null;
      }

      const row = rows[0];
      const depth = row.depthLabel || '0-15cm';
      return {
        topsoil: {
          pH: this.toNullableNumber(row.pH),
          sandPercent: this.toNullableNumber(row.sandPercent),
          clayPercent: this.toNullableNumber(row.clayPercent),
          siltPercent: this.toNullableNumber(row.siltPercent),
          organicCarbonGPerKg: this.toNullableNumber(row.organicCarbonGPerKg),
          nitrogenGPerKg: this.toNullableNumber(row.nitrogenGPerKg),
          bulkDensityGPerCm3: this.toNullableNumber(row.bulkDensityGPerCm3),
        },
        subsoil: null,
        depthsReturned: [depth],
        hasSubsoilDepth: false,
        uncertainty: { pHIqrWidth: null, sandIqrWidth: null, clayIqrWidth: null },
        spatialResolutionMeters: 0,
        source: row.labName ? `Soil Health Card / Lab (${row.labName})` : 'Soil Health Card / Lab Test',
        measurementType: 'laboratory_measurement',
        providerNote: 'Verified parcel laboratory measurement; modeled spatial uncertainty bounds are not applicable.',
        retrievedAt: row.sampleDate ? new Date(row.sampleDate).toISOString() : new Date().toISOString(),
      };
    } catch (error: any) {
      // Optional table may not exist in all schemas; do not synthesize soil values.
      this.logger.debug(`Soil Health Card fallback lookup unavailable: ${error?.message}`);
      return null;
    }
  }

  private toNullableNumber(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }
}
