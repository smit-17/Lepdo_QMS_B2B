import { queryOptions, useQuery } from "@tanstack/react-query";
import { listDropdownOptions, type DropdownOption } from "@/lib/dropdowns.functions";
import { CATEGORIES, DIAMOND_TYPES, type DiamondType } from "@/lib/types";
import { normalizeDiamondType, parseDiamondType } from "@/lib/calc";

export const dropdownsQuery = queryOptions({
  queryKey: ["dropdown-options"],
  queryFn: () => listDropdownOptions(),
  staleTime: 30_000,
});

export type Choice = { value: string; label: string };

/** Active options for one list; the current value is kept even if renamed/removed (history). */
export function choicesFor(
  all: DropdownOption[] | undefined,
  listKey: string,
  fallback: string[],
  current?: string,
): Choice[] {
  const rows = (all ?? []).filter((o) => o.list_key === listKey && o.active);
  const list: Choice[] = all ? rows.map((o) => ({ value: o.value, label: o.label })) : fallback.map((v) => ({ value: v, label: v }));
  if (current && !list.some((c) => c.value === current)) list.push({ value: current, label: current });
  return list;
}

const DIAMOND_TYPE_DEFAULTS: Record<DiamondType, string> = {
  "Lab-Grown": "Lab Grown Diamond",
  Natural: "Natural Diamond",
  Moissanite: "Moissanite Diamond",
};

export function useDropdowns() {
  const q = useQuery(dropdownsQuery);
  const all = q.data;
  // Each stored value resolves to one canonical type; the label is display text only.
  const diamondTypeRows = (all ?? []).filter((o) => o.list_key === "diamond_type");
  const diamondTypeLabel = (t: DiamondType) =>
    diamondTypeRows.find((o) => parseDiamondType(o.value) === t)?.label ?? DIAMOND_TYPE_DEFAULTS[t];
  const diamondTypeLabels: Record<DiamondType, string> = {
    "Lab-Grown": diamondTypeLabel("Lab-Grown"),
    Natural: diamondTypeLabel("Natural"),
    Moissanite: diamondTypeLabel("Moissanite"),
  };
  return {
    all,
    categories: (current?: string) => choicesFor(all, "category", [...CATEGORIES], current),
    shapes: (fallback: string[], current?: string) => {
      const list = choicesFor(all, "shape", fallback, current);
      return list.length ? list : fallback.map((v) => ({ value: v, label: v }));
    },
    diamondTypeLabel,
    diamondTypeLabels,
    /** The three diamond types, in dropdown order; a type missing from the list is still offered. */
    diamondTypes: (current?: string): Choice[] => {
      const list: Choice[] = [];
      for (const o of diamondTypeRows.filter((r) => r.active)) {
        const t = parseDiamondType(o.value) ?? parseDiamondType(o.label);
        if (t && !list.some((c) => c.value === t)) list.push({ value: t, label: o.label });
      }
      for (const t of DIAMOND_TYPES) {
        if (!list.some((c) => c.value === t)) list.push({ value: t, label: diamondTypeLabels[t] });
      }
      const cur = current ? normalizeDiamondType(current) : undefined;
      if (cur && !list.some((c) => c.value === cur)) list.push({ value: cur, label: diamondTypeLabels[cur] });
      return list;
    },
  };
}
