import { BusinessRuleError } from "./errors.js";

const codePattern = /^[A-Z0-9-]+$/;

export const Guard = {
  text(value: string | null | undefined, field: string, maxLength: number): string {
    const trimmed = value?.trim() ?? "";
    if (trimmed.length === 0) {
      throw new BusinessRuleError("required", `${field} is required.`);
    }
    if (trimmed.length > maxLength) {
      throw new BusinessRuleError("too_long", `${field} must be at most ${maxLength} characters.`);
    }
    return trimmed;
  },

  optionalText(value: string | null | undefined, field: string, maxLength: number): string | null {
    return value === null || value === undefined || value.trim().length === 0 ? null : Guard.text(value, field, maxLength);
  },

  code(value: string | null | undefined, field: string, maxLength: number): string {
    const code = Guard.text(value, field, maxLength).toUpperCase();
    if (!codePattern.test(code)) {
      throw new BusinessRuleError("invalid_code", `${field} can only contain letters, digits and dashes.`);
    }
    return code;
  },

  range(value: number, field: string, min: number, max: number): number {
    if (!Number.isFinite(value) || value < min || value > max) {
      throw new BusinessRuleError("out_of_range", `${field} must be between ${min} and ${max}.`);
    }
    return value;
  },
};
