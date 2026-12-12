import { z } from 'zod';

/*
 * Request schemas shared by the API (validation) and the UI (forms). Client-safe: no server imports.
 */
export const REVIEWER_NAME_PATTERN = /^[\p{L}\p{N} .'-]{1,60}$/u;

export const ReviewerNameSchema = z
  .string()
  .trim()
  .regex(REVIEWER_NAME_PATTERN, 'Use 1–60 letters, digits, spaces, dots, apostrophes or hyphens');

export const CreateTicketSchema = z.object({
  customerId: z.string().uuid(),
  subject: z.string().trim().max(200).optional(),
  body: z.string().trim().min(1, 'Message is required').max(5000),
});
export type CreateTicketInput = z.infer<typeof CreateTicketSchema>;

export const ApproveSchema = z.object({
  expectedVersion: z.number().int().min(0),
});
export type ApproveInput = z.infer<typeof ApproveSchema>;

export const RejectSchema = ApproveSchema.extend({
  note: z.string().trim().min(1, 'A reason is required').max(1000),
});
export type RejectInput = z.infer<typeof RejectSchema>;

export const SessionSchema = z.object({ name: ReviewerNameSchema });

export const QUEUE_VIEWS = [
  'review',
  'auto',
  'approved',
  'blocked',
  'closed',
  'in_progress',
  'all',
] as const;
export const QueueViewSchema = z.enum(QUEUE_VIEWS).default('review');
export type QueueView = z.infer<typeof QueueViewSchema>;

export const UuidSchema = z.string().uuid();
