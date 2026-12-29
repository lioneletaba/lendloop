import {
  CookingPot,
  Drill,
  Hammer,
  type LucideIcon,
  Package,
  SprayCan,
  Sprout,
  Tent,
} from "lucide-react";
import type { ToolCategory } from "@/lib/format";

const ICONS: Record<ToolCategory, LucideIcon> = {
  power_tools: Drill,
  hand_tools: Hammer,
  garden: Sprout,
  kitchen: CookingPot,
  camping: Tent,
  cleaning: SprayCan,
  other: Package,
};

/** Decorative: always paired with the category's text label. */
export function CategoryIcon({ category, size = 16 }: { category: ToolCategory; size?: number }) {
  const Icon = ICONS[category];
  return <Icon aria-hidden="true" size={size} strokeWidth={1.75} />;
}
