import { BusinessRuleError } from "./errors.js";

/** The new active flag; switching to what it already is breaks a rule. */
export function switchActive(current: boolean, next: boolean, entity: string, label: string): boolean {
  if (current === next) {
    const word = next ? "active" : "inactive";
    const name = entity.toLowerCase().replaceAll(" ", "_");
    throw new BusinessRuleError(`${name}_already_${word}`, `${entity} ${label} is already ${word}.`);
  }
  return next;
}
