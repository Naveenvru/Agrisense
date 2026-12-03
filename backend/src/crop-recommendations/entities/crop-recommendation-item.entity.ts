import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
} from 'typeorm';
import { CropRecommendationRun } from './crop-recommendation-run.entity';
import { Crop } from '../../crops/crop.entity';

export type EligibilityStatus =
  | 'eligible'
  | 'conditional'
  | 'ineligible'
  | 'insufficient-evidence';

@Entity({ name: 'crop_recommendation_items' })
export class CropRecommendationItem {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'run_id', type: 'uuid' })
  runId: string;

  @ManyToOne(() => CropRecommendationRun, (run) => run.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'run_id' })
  run: CropRecommendationRun;

  @Column({ name: 'crop_id', type: 'bigint' })
  cropId: string;

  @ManyToOne(() => Crop)
  @JoinColumn({ name: 'crop_id' })
  crop: Crop;

  @Column({ name: 'agronomic_profile_id', type: 'bigint', nullable: true })
  agronomicProfileId: string | null;

  @Column({ name: 'profile_version', type: 'varchar', length: 64, nullable: true })
  profileVersion: string | null;

  @Column({ name: 'agronomic_rank', type: 'integer', nullable: true })
  agronomicRank: number | null;

  @Column({ type: 'varchar', length: 32 })
  eligibility: EligibilityStatus;

  @Column({ name: 'agronomic_suitability_score', type: 'numeric', precision: 5, scale: 2, nullable: true })
  agronomicSuitabilityScore: number | null;

  @Column({ name: 'agronomic_completeness_pct', type: 'numeric', precision: 5, scale: 2, default: 0 })
  agronomicCompletenessPct: number;

  @Column({ name: 'agronomic_factor_scores', type: 'jsonb' })
  agronomicFactorScores: Record<string, number | null>;

  @Column({ name: 'rotation_assessment', type: 'jsonb' })
  rotationAssessment: Record<string, unknown>;

  @Column({ name: 'market_assessment', type: 'jsonb' })
  marketAssessment: Record<string, unknown>;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  reasons: string[];

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  risks: string[];

  @Column({ name: 'missing_evidence', type: 'jsonb', default: () => "'[]'::jsonb" })
  missingEvidence: string[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
