export const AuditActions = ["Created", "Updated", "Deleted"] as const;
export type AuditAction = (typeof AuditActions)[number];

export interface ValueChange {
  from: unknown;
  to: unknown;
}

export interface AuditEntry {
  id: number;
  entityType: string;
  entityId: string;
  action: AuditAction;
  summary: string;
  changes: Record<string, unknown>;
  actor: string;
  occurredAt: Date;
}

export function isValueChange(value: unknown): value is ValueChange {
  return typeof value === "object" && value !== null && "from" in value && "to" in value;
}

export function summarize(entityType: string, action: AuditAction, changes: Record<string, unknown>): string {
  if (action !== "Updated") {
    return `${entityType} ${action.toLowerCase()}`;
  }
  const status = changes["status"];
  if (isValueChange(status)) {
    return `Status changed from ${String(status.from)} to ${String(status.to)}`;
  }
  const active = changes["isActive"];
  if (isValueChange(active)) {
    return active.to === true ? `${entityType} activated` : `${entityType} deactivated`;
  }
  return `Changed ${Object.keys(changes).join(", ")}`;
}
