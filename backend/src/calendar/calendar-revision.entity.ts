import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'calendar_revisions' })
@Index('uq_calendar_revisions_cycle_number', ['farmerCropId', 'revisionNumber'], { unique: true })
@Index('uq_calendar_revisions_cycle_idempotency', ['farmerCropId', 'idempotencyKey'], { unique: true })
@Index('ix_calendar_revisions_farmer_cycle', ['farmerId', 'farmerCropId', 'revisionNumber'])
export class CalendarRevision {
  @PrimaryGeneratedColumn({ name: 'revision_id', type: 'bigint' })
  id: string;

  @Column({ name: 'farmer_id', type: 'bigint' })
  farmerId: string;

  @Column({ name: 'farmer_crop_id', type: 'bigint' })
  farmerCropId: string;

  @Column({ name: 'revision_number', type: 'integer' })
  revisionNumber: number;

  @Column({ name: 'previous_revision_id', type: 'bigint', nullable: true })
  previousRevisionId: string | null;

  @Column({ name: 'idempotency_key', type: 'varchar', length: 200 })
  idempotencyKey: string;

  @Column({ name: 'triggering_event_id', type: 'varchar', length: 128, nullable: true })
  triggeringEventId: string | null;

  @Column({ name: 'trigger_source', type: 'varchar', length: 80 })
  triggerSource: string;

  @Column({ name: 'update_reason', type: 'text' })
  updateReason: string;

  @Column({ name: 'generation_method', type: 'varchar', length: 32 })
  generationMethod: string;

  @Column({ name: 'processing_status', type: 'varchar', length: 20, default: 'committed' })
  processingStatus: 'committed' | 'archived';

  @Column({ name: 'changed_tasks', type: 'jsonb', default: () => "'{}'::jsonb" })
  changedTasks: Record<string, unknown>;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  evidence: Record<string, unknown>;

  @Column({ name: 'calendar_snapshot', type: 'jsonb', default: () => "'[]'::jsonb" })
  calendarSnapshot: Array<Record<string, unknown>>;

  @CreateDateColumn({ name: 'committed_at', type: 'timestamptz' })
  committedAt: Date;
}
