import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

@Entity({ name: 'district_climate_normals' })
export class DistrictClimateNormal {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'geographic_id', type: 'varchar', length: 128, nullable: true })
  geographicId: string | null;

  @Column({ name: 'state_name', type: 'varchar', length: 160 })
  stateName: string;

  @Column({ name: 'district_name', type: 'varchar', length: 160 })
  districtName: string;

  @Column({ name: 'agro_climatic_zone', type: 'varchar', length: 160, nullable: true })
  agroClimaticZone: string | null;

  @Column({ type: 'varchar', length: 32 })
  season: 'Kharif' | 'Rabi' | 'Summer' | 'Annual';

  @Column({ type: 'smallint', nullable: true })
  month: number | null;

  @Column({ name: 'mean_temp_min_c', type: 'numeric', precision: 5, scale: 2 })
  meanTempMinC: number;

  @Column({ name: 'mean_temp_max_c', type: 'numeric', precision: 5, scale: 2 })
  meanTempMaxC: number;

  @Column({ name: 'mean_rainfall_mm', type: 'numeric', precision: 8, scale: 2 })
  meanRainfallMm: number;

  @Column({ name: 'rainy_days_mean', type: 'smallint', nullable: true })
  rainyDaysMean: number | null;

  @Column({ name: 'baseline_period', type: 'varchar', length: 32 })
  baselinePeriod: string;

  @Column({ name: 'source_dataset', type: 'varchar', length: 160 })
  sourceDataset: string;

  @Column({ name: 'dataset_version', type: 'varchar', length: 64 })
  datasetVersion: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
