import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
} from 'typeorm';

@Entity({ name: 'district_crop_history_priors' })
export class DistrictCropHistoryPrior {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'state_name', type: 'varchar', length: 160 })
  stateName: string;

  @Column({ name: 'district_name', type: 'varchar', length: 160 })
  districtName: string;

  @Column({ type: 'varchar', length: 32 })
  season: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round';

  @Column({ name: 'crop_name', type: 'varchar', length: 160 })
  cropName: string;

  @Column({ name: 'area_share_pct', type: 'numeric', precision: 6, scale: 2, nullable: true })
  areaSharePct: number | null;

  @Column({ name: 'mean_yield_t_ha', type: 'numeric', precision: 8, scale: 3, nullable: true })
  meanYieldTHa: number | null;

  @Column({ name: 'yield_cv', type: 'numeric', precision: 6, scale: 4, nullable: true })
  yieldCv: number | null;

  @Column({ name: 'years_observed', type: 'smallint', default: 0 })
  yearsObserved: number;

  @Column({ name: 'baseline_period', type: 'varchar', length: 64 })
  baselinePeriod: string;

  @Column({ name: 'source_dataset', type: 'varchar', length: 255 })
  sourceDataset: string;

  @Column({ name: 'license_name', type: 'varchar', length: 128 })
  licenseName: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
