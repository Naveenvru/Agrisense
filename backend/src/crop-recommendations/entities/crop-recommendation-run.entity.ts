import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  OneToMany,
} from 'typeorm';
import { CropRecommendationItem } from './crop-recommendation-item.entity';

export type RecommendationRunStatus =
  | 'available'
  | 'partial-evidence'
  | 'insufficient-evidence'
  | 'no-eligible-crops';

@Entity({ name: 'crop_recommendation_runs' })
export class CropRecommendationRun {
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ name: 'farmer_profile_id', type: 'bigint' })
  farmerProfileId: string;

  @Column({ name: 'parcel_id', type: 'bigint' })
  parcelId: string;

  @Column({ type: 'varchar', length: 32 })
  season: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round';

  @Column({ name: 'sowing_month', type: 'smallint', nullable: true })
  sowingMonth: number | null;

  @Column({ type: 'varchar', length: 32 })
  status: RecommendationRunStatus;

  @Column({ name: 'engine_version', type: 'varchar', length: 32 })
  engineVersion: string;

  @Column({ name: 'scoring_weights_snapshot', type: 'jsonb' })
  scoringWeightsSnapshot: Record<string, unknown>;

  @Column({ name: 'input_parameters_snapshot', type: 'jsonb' })
  inputParametersSnapshot: Record<string, unknown>;

  @Column({ name: 'evidence_quality_snapshot', type: 'jsonb' })
  evidenceQualitySnapshot: Record<string, unknown>;

  @Column({ name: 'evidence_bundle_snapshot', type: 'jsonb' })
  evidenceBundleSnapshot: Record<string, unknown>;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  limitations: string[];

  @Column({ name: 'explanation_payload', type: 'jsonb', nullable: true })
  explanationPayload: Record<string, unknown> | null;

  @Column({ type: 'boolean', default: false })
  abstained?: boolean;

  @Column({ name: 'missing_inputs', type: 'jsonb', default: () => "'[]'::jsonb" })
  missingInputs?: string[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @OneToMany(() => CropRecommendationItem, (item) => item.run)
  items: CropRecommendationItem[];
}
