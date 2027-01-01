export type ActivityMetric =
  | { id: string; label: string; status: "counted"; value: number }
  | { id: string; label: string; status: "unavailable"; reason: string };

export type SeniorAccountCounts = {
  shortlist: number | null;
  workspace: number | null;
  notes: number | null;
};

const UNAVAILABLE =
  "This count is hidden because the account read did not succeed. It is not zero.";

export function presentSeniorAccountActivity(counts: SeniorAccountCounts | null): ActivityMetric[] {
  const source = counts ?? {
    shortlist: null,
    workspace: null,
    notes: null,
  };
  return [
    metric("shortlist", "Saved facilities in this Senior account", source.shortlist),
    metric("workspace", "Family Workspace facilities in this Senior account", source.workspace),
    metric("notes", "Private notes in this Senior account", source.notes),
    {
      id: "device",
      label: "Research stored on this device",
      status: "unavailable",
      reason: "Guest research stays on this device. It is not added to the account numbers.",
    },
  ];
}

function metric(id: string, label: string, value: number | null): ActivityMetric {
  if (value == null || !Number.isInteger(value) || value < 0) {
    return { id, label, status: "unavailable", reason: UNAVAILABLE };
  }
  return { id, label, status: "counted", value };
}

export function countFromResult(input: {
  error?: unknown;
  count?: number | null;
  data?: unknown[] | null;
}): number | null {
  if (input.error) return null;
  if (typeof input.count === "number" && Number.isInteger(input.count) && input.count >= 0) {
    return input.count;
  }
  if (Array.isArray(input.data)) return input.data.length;
  return null;
}

export function countsFromWorkspace(payload: unknown): SeniorAccountCounts | null {
  if (!payload || typeof payload !== "object") return null;
  const state = payload as {
    shortlist?: unknown[];
    workspace?: { entries?: Array<{ notes?: string; visitNotes?: string }> };
  };
  if (!Array.isArray(state.shortlist)) return null;
  const entries = Array.isArray(state.workspace?.entries) ? state.workspace.entries : [];
  const notes = entries.filter(
    (entry) =>
      (typeof entry.notes === "string" && entry.notes.trim()) ||
      (typeof entry.visitNotes === "string" && entry.visitNotes.trim()),
  ).length;
  return {
    shortlist: state.shortlist.length,
    workspace: entries.length,
    notes,
  };
}
