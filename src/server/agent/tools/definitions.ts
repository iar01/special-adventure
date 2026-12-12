import { z } from 'zod';
import type { LlmTool } from '../llm';

/*
 * Tool contract. One zod schema per tool is the single source of truth: it validates the model's
 * arguments at runtime AND produces the JSON Schema the model sees. Tools are narrow and intent-level;
 * none takes a customer id (identity is bound by the server) and none executes anything directly.
 */
const OrderId = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .describe('Order number exactly as given by the customer or a tool result, e.g. "1043"');
const Rationale = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .describe('Why this is the right action, citing the order facts');
const Confidence = z
  .enum(['low', 'medium', 'high'])
  .describe('"high" only when the order facts clearly support the request');

export const TOOL_SCHEMAS = {
  list_my_orders: z.object({}),
  get_order: z.object({ order_id: OrderId }),
  get_policy: z.object({}),
  request_refund: z.object({
    order_id: OrderId,
    amount_cents: z
      .number()
      .int()
      .positive()
      .optional()
      .describe('Refund amount in cents. Omit to refund everything that is refundable.'),
    reason_category: z.enum([
      'damaged',
      'not_received',
      'wrong_item',
      'not_as_described',
      'changed_mind',
      'other',
    ]),
    rationale: Rationale,
    confidence: Confidence,
  }),
  request_cancellation: z.object({
    order_id: OrderId,
    rationale: Rationale,
    confidence: Confidence,
  }),
  request_replacement: z.object({
    order_id: OrderId,
    rationale: Rationale,
    confidence: Confidence,
  }),
  escalate: z.object({
    reason: z.string().trim().min(1).max(1000).describe('What a human reviewer needs to know'),
  }),
  finish: z.object({
    customer_reply: z
      .string()
      .trim()
      .min(1)
      .max(1500)
      .describe('Reply to the customer stating the real outcome'),
    internal_summary: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .describe('One or two sentences for the reviewer'),
  }),
} as const;

export type ToolName = keyof typeof TOOL_SCHEMAS;
export type ToolArgs<N extends ToolName> = z.infer<(typeof TOOL_SCHEMAS)[N]>;

const DESCRIPTIONS: Record<ToolName, string> = {
  list_my_orders:
    "List the customer's recent orders (number, status, total). Use when no order number was given.",
  get_order:
    "Get the facts of one of the customer's orders: status, dates, amount paid and refunded, items.",
  get_policy: 'Read the store refund, cancellation and replacement policy.',
  request_refund:
    'Request a refund. The policy engine decides: executed, sent to human review, or refused.',
  request_cancellation:
    'Request cancellation of an order that has not shipped. The policy engine decides.',
  request_replacement:
    'Request a replacement for a damaged or wrong item. Always reviewed by a human.',
  escalate: 'Hand the ticket to a human reviewer when unsure, ambiguous, or not an order action.',
  finish: 'End the conversation with the reply to the customer. Call once, last.',
};

export const BUSINESS_TOOLS: ReadonlySet<ToolName> = new Set([
  'request_refund',
  'request_cancellation',
  'request_replacement',
  'escalate',
]);

export function isToolName(name: string): name is ToolName {
  return Object.hasOwn(TOOL_SCHEMAS, name);
}

/** JSON Schema for the model. Strips keys some OpenAI-compatible providers (e.g. Gemini) reject. */
function toParameters(schema: z.ZodType): Record<string, unknown> {
  const strip = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(strip);
    if (node && typeof node === 'object') {
      return Object.fromEntries(
        Object.entries(node)
          .filter(([key]) => key !== '$schema' && key !== 'additionalProperties')
          .map(([key, value]) => [key, strip(value)]),
      );
    }
    return node;
  };
  return strip(z.toJSONSchema(schema, { io: 'input' })) as Record<string, unknown>;
}

export const TOOL_DEFINITIONS: LlmTool[] = (Object.keys(TOOL_SCHEMAS) as ToolName[]).map(
  (name) => ({
    type: 'function',
    function: {
      name,
      description: DESCRIPTIONS[name],
      parameters: toParameters(TOOL_SCHEMAS[name]),
    },
  }),
);
