import { Injectable, Logger, Optional } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { DetailedSoilGridsProfile, SoilPropertyProvenance } from './soilgrids.types';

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

export interface ManualLabSoilMeasurementInput {
  labName?: string;
  sourceReference?: string;
  sampleDate: string;
  depthLabel?: string;
  pH?: number;
  sandPercent?: number;
  clayPercent?: number;
  siltPercent?: number;
  organicCarbonPct?: number;
  organicCarbonGPerKg?: number;
  nitrogenKgHa?: number;
  nitrogenGPerKg?: number;
  bulkDensityGPerCm3?: number;
  phosphorusKgHa?: number;
  potassiumKgHa?: number;
  soilTextureLabel?: string;
  originalUnitNote?: string;
}

/**
 * Provider supporting farmer-entered Soil Health Card or laboratory soil test
 * records stored in PostgreSQL without overwriting historical tests or fabricating values.
 */
@Injectable()
export class SoilHealthCardFallbackProvider implements SoilProviderStrategy {
  readonly providerName = 'farmer_soil_health_card';
  private readonly logger = new Logger(SoilHealthCardFallbackProvider.name);

  constructor(@Optional() private readonly dataSource?: DataSource) {}

  async fetchSoilProfile(
    context: SoilFallbackQueryContext,
  ): Promise<DetailedSoilGridsProfile | null> {
    const records = await this.fetchLabHistory(context.parcelId);
    return records[0] ?? null;
  }

  /**
   * Fetch all recorded laboratory tests for a parcel ordered by verified + newest sample_date.
   */
  async fetchLabHistory(parcelId?: string): Promise<DetailedSoilGridsProfile[]> {
    if (!this.dataSource || !parcelId || !/^\d+$/.test(parcelId)) {
      return [];
    }

    try {
      const rows = await this.dataSource.query(
        `SELECT ph AS "pH", sand_percent AS "sandPercent", clay_percent AS "clayPercent",
                silt_percent AS "siltPercent", soc_g_per_kg AS "organicCarbonGPerKg",
                nitrogen_g_per_kg AS "nitrogenGPerKg", bulk_density_g_per_cm3 AS "bulkDensityGPerCm3",
                phosphorus_kg_ha AS "phosphorusKgHa", potassium_kg_ha AS "potassiumKgHa",
                original_measurement AS "originalMeasurement",
                depth_label AS "depthLabel", sample_date AS "sampleDate",
                lab_name AS "labName", verified, source_reference AS "sourceReference"
           FROM farmer_soil_tests
          WHERE parcel_id = $1 AND verified = true
          ORDER BY sample_date DESC, created_at DESC
          LIMIT 5`,
        [parcelId],
      );
      if (!rows || !rows.length) {
        return [];
      }

      return rows.map((row: any) => {
        const depth = row.depthLabel || '0-15cm';
        const retrievedAt = row.sampleDate
          ? new Date(row.sampleDate).toISOString()
          : new Date().toISOString();
        const source = row.labName
          ? `Soil Health Card / Lab (${row.labName})`
          : row.sourceReference || 'Soil Health Card / Lab Test';

        const propVals = {
          pH: this.toNullableNumber(row.pH),
          sandPercent: this.toNullableNumber(row.sandPercent),
          clayPercent: this.toNullableNumber(row.clayPercent),
          siltPercent: this.toNullableNumber(row.siltPercent),
          organicCarbonGPerKg: this.toNullableNumber(row.organicCarbonGPerKg),
          nitrogenGPerKg: this.toNullableNumber(row.nitrogenGPerKg),
          bulkDensityGPerCm3: this.toNullableNumber(row.bulkDensityGPerCm3),
        };

        const provenance: Record<string, SoilPropertyProvenance> = {};
        const units: Record<string, string> = {
          pH: 'pH',
          sandPercent: '%',
          clayPercent: '%',
          siltPercent: '%',
          organicCarbonGPerKg: 'g/kg',
          nitrogenGPerKg: 'g/kg',
          bulkDensityGPerCm3: 'g/cm3',
        };
        for (const [k, v] of Object.entries(propVals)) {
          if (v !== null) {
            provenance[k] = {
              source,
              measurementType: 'laboratory_measurement',
              depth,
              unit: units[k],
              observedAt: retrievedAt,
            };
          }
        }

        const labNutrients = {
          phosphorusKgHa: this.toNullableNumber(row.phosphorusKgHa),
          potassiumKgHa: this.toNullableNumber(row.potassiumKgHa),
          nitrogenKgHa: this.toNullableNumber(row.originalMeasurement?.nitrogenKgHa),
        };

        return {
          topsoil: propVals,
          subsoil: null,
          depthsReturned: [depth],
          hasSubsoilDepth: /(?:15-30|30-60|0-30)cm/i.test(depth),
          rootZoneCovered: /(?:15-30|30-60|0-30)cm/i.test(depth),
          uncertainty: { pHIqrWidth: null, sandIqrWidth: null, clayIqrWidth: null },
          spatialResolutionMeters: 0,
          source,
          measurementType: 'laboratory_measurement',
          providerNote:
            'Verified parcel laboratory measurement; modeled spatial uncertainty bounds are not applicable.',
          retrievedAt,
          propertyProvenance: provenance,
          labNutrients,
          cacheStatus: 'laboratory_override',
        };
      });
    } catch (error: any) {
      this.logger.debug(`Soil Health Card lookup unavailable: ${error?.message}`);
      return [];
    }
  }

  async saveLabMeasurement(
    parcelId: string,
    userId: string,
    input: ManualLabSoilMeasurementInput,
  ): Promise<{ id: string; sampleDate: string; depthLabel: string; socGPerKg: number | null }> {
    if (!this.dataSource) {
      throw new Error('PostgreSQL DataSource unavailable for laboratory soil persistence.');
    }
    const depthLabel = (input.depthLabel || '0-15cm').trim();
    const socGPerKg =
      input.organicCarbonGPerKg != null
        ? Number(input.organicCarbonGPerKg)
        : input.organicCarbonPct != null
          ? Number((Number(input.organicCarbonPct) * 10).toFixed(3))
          : null;

    // Preserve original measurement verbatim alongside canonical g/kg units
    const originalMeasurement = {
      ...input,
      recordedAtUtc: new Date().toISOString(),
    };

    const rows = await this.dataSource.query(
      `INSERT INTO farmer_soil_tests (
         parcel_id, user_id, lab_name, source_reference, sample_date, depth_label,
         original_measurement, ph, sand_percent, clay_percent, silt_percent,
         soc_g_per_kg, nitrogen_g_per_kg, bulk_density_g_per_cm3,
         phosphorus_kg_ha, potassium_kg_ha, soil_texture_label, verified
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         $7::jsonb, $8, $9, $10, $11,
         $12, $13, $14,
         $15, $16, $17, true
       )
       RETURNING id, sample_date AS "sampleDate", depth_label AS "depthLabel"`,
      [
        parcelId,
        userId,
        input.labName ?? null,
        input.sourceReference || (input.labName ? `Lab (${input.labName})` : 'Farmer Soil Health Card'),
        input.sampleDate,
        depthLabel,
        JSON.stringify(originalMeasurement),
        input.pH ?? null,
        input.sandPercent ?? null,
        input.clayPercent ?? null,
        input.siltPercent ?? null,
        socGPerKg,
        input.nitrogenGPerKg ?? null,
        input.bulkDensityGPerCm3 ?? null,
        input.phosphorusKgHa ?? null,
        input.potassiumKgHa ?? null,
        input.soilTextureLabel ?? null,
      ],
    );

    return {
      id: String(rows?.[0]?.id ?? 'saved'),
      sampleDate: String(rows?.[0]?.sampleDate ?? input.sampleDate),
      depthLabel: String(rows?.[0]?.depthLabel ?? depthLabel),
      socGPerKg,
    };
  }

  private toNullableNumber(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }
}
