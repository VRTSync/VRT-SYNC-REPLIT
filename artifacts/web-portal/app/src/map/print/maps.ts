export type views = "property" | "water" | "trees" | "snow" | "work";
export const MAPS: Record<views, { name: string; title: string; checklist?: string; icon: string; view: string }> = {
  property: { name: "Whole property", title: "Property map", icon: "property", view: "Overview" },
  water: { name: "Irrigation", title: "Irrigation map", checklist: "Zone checklist", icon: "irrigation", view: "Irrigation" },
  trees: { name: "Trees", title: "Tree map", icon: "tree", view: "Trees" },
  snow: { name: "Snow", title: "Snow removal map", checklist: "Snow checklist", icon: "snow", view: "Snow" },
  work: { name: "Open work", title: "Open work orders", checklist: "Work order checklist", icon: "work", view: "Work" },
};
export const order = Object.keys(MAPS) as views[];
export type Words = { callout: string; notes: string };
/** What the page says until someone on the property changes it. */
export const DEFAULTS: Record<views, Words> = {
  property: { callout: "", notes: "" },
  water: { callout: "", notes: "Zones are marked where the valve or first head was mapped. Pipes are not shown." },
  trees: { callout: "", notes: "" },
  snow: {
    callout: "",
    notes:
      "Clear only the areas shaded on this map.\nDo not push snow onto walks, ramps, mailboxes or hydrants.\nReport damage or hazards before leaving the site.\nCall before working outside the shaded areas.",
  },
  work: { callout: "", notes: "" },
};
