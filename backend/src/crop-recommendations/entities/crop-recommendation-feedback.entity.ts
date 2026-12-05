import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
} from 'typeorm';

export type DecisionFeedbackStatus = 'accepted' | 'rejected' | 'modified' | 'deferred';

@Entity({ name: 'crop_recommendation_feedback' })
export class CropRecommendationFeedback {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: string;

  @Column({ name: 'run_id', type: 'uuid' })
  runId: string;

  @Column({ name: 'item_id', type: 'bigint', nullable: true })
  itemId: string | null;

  @Column({ name: 'crop_id', type: 'bigint' })
  cropId: string;

  @Column({ name: 'user_id', type: 'bigint' })
  userId: string;

  @Column({ name: 'decision_status', type: 'varchar', length: 24 })
  decisionStatus: DecisionFeedbackStatus;

  @Column({ name: 'reason_code', type: 'varchar', length: 64, nullable: true })
  reasonCode: string | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ name: 'actual_crop_planted', type: 'varchar', length: 160, nullable: true })
  actualCropPlanted: string | null;

  @Column({ name: 'sowing_date', type: 'date', nullable: true })
  sowingDate: string | null;

  @Column({ name: 'harvest_outcome_summary', type: 'varchar', length: 255, nullable: true })
  harvestOutcomeSummary: string | null;

  @Column({ name: 'is_ground_truth_verified', type: 'boolean', default: false })
  isGroundTruthVerified: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
