import { z } from "zod";

export const ndrSchema = z.object({
  ndr_id: z.string(),
  awb: z.string(),
  brand: z.string(),
  reason_code: z.string(),
  courier_remark: z.string(),
  attempt_no: z.number().int(),
  attempted_at: z.string(),
  payment_mode: z.string(),
  cod_amount: z.number(),
  customer: z.object({ preferred_language: z.string().nullable().optional(), phone: z.string().optional() }),
  address: z.object({ city: z.string(), pincode: z.string() })
});

export const pageSchema = z.object({
  data: z.array(ndrSchema),
  page: z.number(),
  per_page: z.number(),
  total: z.number(),
  next_page: z.number().nullable()
});

export type Ndr = z.infer<typeof ndrSchema>;
export type NdrPage = z.infer<typeof pageSchema>;
export type WriteKind = "reattempt" | "address" | "payment-mode" | "rto" | "opt-out";
