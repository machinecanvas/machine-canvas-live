import { z } from "zod";

export const PlacementSchema = z.object({
  proof: z.string().regex(/^pending\/[0-9a-f-]{36}\.jpg$/),
  surfaceWidth: z.number().positive().max(10000),
  surfaceHeight: z.number().positive().max(10000),
  left: z.number().nonnegative(),
  top: z.number().nonnegative(),
});
export type Placement = z.infer<typeof PlacementSchema>;

export function placementText(p: Placement, category: string) {
  return `${p.surfaceWidth} × ${p.surfaceHeight} cm ${category} · ${p.left} cm from left · ${p.top} cm from ${category === "floor" ? "far edge" : "top"}`;
}
