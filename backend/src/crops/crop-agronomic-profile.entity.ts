import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Crop } from './crop.entity';

export type RootDepthClass = 'shallow' | 'medium' | 'deep';
export type ProfileValidationStatus =
  | 'draft-pending-agronomist-signoff'
  | 'agronomist-validated'
  | 'deprecated';

@Entity({ name: 'crop_agronomic_profiles' })
export class CropAgronomicProfile {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'crop_id', type: 'bigint' })
  cropId: string;

  @ManyToOne(() => Crop, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'crop_id' })
  crop: Crop;

  @Column({ name: 'variety_name', type: 'varchar', length: 160, nullable: true })
  varietyName: string | null;

  @Column({ name: 'agro_climatic_zone', type: 'varchar', length: 160, default: 'Karnataka-Baseline' })
  agroClimaticZone: string;

  @Column({ name: 'rotation_family', type: 'varchar', length: 100 })
  rotationFamily: string;

  @Column({ name: 'incompatible_prev_families', type: 'text', array: true, default: '{}' })
  incompatiblePrevFamilies: string[];

  @Column({ name: 'beneficial_prev_families', type: 'text', array: true, default: '{}' })
  beneficialPrevFamilies: string[];

  @Column({ name: 'min_rotation_gap_seasons', type: 'smallint', default: 1 })
  minRotationGapSeasons: number;

  @Column({ name: 'root_depth_class', type: 'varchar', length: 24, default: 'medium' })
  rootDepthClass: RootDepthClass;

  @Column({ name: 'recommended_soil_depths_cm', type: 'text', array: true, default: () => "ARRAY['0-5cm','15-30cm']" })
  recommendedSoilDepthsCm: string[];

  @Column({ name: 'seasons', type: 'text', array: true, default: '{}' })
  seasons: string[];

  @Column({ name: 'sowing_months_kharif', type: 'smallint', array: true, default: '{}' })
  sowingMonthsKharif: number[];

  @Column({ name: 'sowing_months_rabi', type: 'smallint', array: true, default: '{}' })
  sowingMonthsRabi: number[];

  @Column({ name: 'sowing_months_summer', type: 'smallint', array: true, default: '{}' })
  sowingMonthsSummer: number[];

  @Column({ name: 'ph_min', type: 'numeric', precision: 4, scale: 2 })
  phMin: number;

  @Column({ name: 'ph_max', type: 'numeric', precision: 4, scale: 2 })
  phMax: number;

  @Column({ name: 'ph_absolute_min', type: 'numeric', precision: 4, scale: 2 })
  phAbsoluteMin: number;

  @Column({ name: 'ph_absolute_max', type: 'numeric', precision: 4, scale: 2 })
  phAbsoluteMax: number;

  @Column({ name: 'sand_min_pct', type: 'numeric', precision: 5, scale: 2 })
  sandMinPct: number;

  @Column({ name: 'sand_max_pct', type: 'numeric', precision: 5, scale: 2 })
  sandMaxPct: number;

  @Column({ name: 'clay_min_pct', type: 'numeric', precision: 5, scale: 2 })
  clayMinPct: number;

  @Column({ name: 'clay_max_pct', type: 'numeric', precision: 5, scale: 2 })
  clayMaxPct: number;

  @Column({ name: 'opt_temp_min_c', type: 'numeric', precision: 5, scale: 2 })
  optTempMinC: number;

  @Column({ name: 'opt_temp_max_c', type: 'numeric', precision: 5, scale: 2 })
  optTempMaxC: number;

  @Column({ name: 'lethal_temp_min_c', type: 'numeric', precision: 5, scale: 2 })
  lethalTempMinC: number;

  @Column({ name: 'lethal_temp_max_c', type: 'numeric', precision: 5, scale: 2 })
  lethalTempMaxC: number;

  @Column({ name: 'season_rain_min_mm', type: 'numeric', precision: 7, scale: 2, nullable: true })
  seasonRainMinMm: number | null;

  @Column({ name: 'season_rain_max_mm', type: 'numeric', precision: 7, scale: 2, nullable: true })
  seasonRainMaxMm: number | null;

  @Column({ name: 'seasonal_water_mm_min', type: 'numeric', precision: 7, scale: 2, nullable: true })
  seasonalWaterMmMin: number | null;

  @Column({ name: 'seasonal_water_mm_max', type: 'numeric', precision: 7, scale: 2, nullable: true })
  seasonalWaterMmMax: number | null;

  @Column({ name: 'compatible_irrigation', type: 'text', array: true })
  compatibleIrrigation: string[];

  @Column({ name: 'waterlogging_sensitive', type: 'boolean', default: false })
  waterloggingSensitive: boolean;

  @Column({ name: 'provenance_source', type: 'varchar', length: 255 })
  provenanceSource: string;

  @Column({ name: 'source_review_date', type: 'date', nullable: true })
  sourceReviewDate?: string | null;

  @Column({ name: 'organic_carbon_min_g_kg', type: 'numeric', precision: 5, scale: 2, nullable: true })
  organicCarbonMinGKg?: number | null;

  @Column({ name: 'organic_carbon_opt_g_kg', type: 'numeric', precision: 5, scale: 2, nullable: true })
  organicCarbonOptGKg?: number | null;

  @Column({ name: 'nitrogen_min_kg_ha', type: 'numeric', precision: 6, scale: 2, nullable: true })
  nitrogenMinKgHa?: number | null;

  @Column({ name: 'geographic_applicability', type: 'varchar', length: 255, nullable: true })
  geographicApplicability?: string | null;

  @Column({ name: 'profile_version', type: 'varchar', length: 64, default: 'v1.0-draft' })
  profileVersion: string;

  @Column({ name: 'validation_status', type: 'varchar', length: 48, default: 'draft-pending-agronomist-signoff' })
  validationStatus: ProfileValidationStatus;

  @Column({ name: 'effective_from', type: 'timestamptz' })
  effectiveFrom: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
