import { z } from "zod";
import { isDateOnly, type DateOnly } from "../../domain/common/dates.js";
import { hasAtMostDecimals } from "../../domain/common/numbers.js";
import { RequestValidationError, type FieldErrors } from "./errors.js";

export const EarliestDate: DateOnly = "2000-01-01";
export const LatestDate: DateOnly = "2100-12-31";
export const CodeMessage = "Can only contain letters, digits and dashes.";
export const DateRangeMessage = `Must be between ${EarliestDate} and ${LatestDate}.`;

const codePattern = /^[A-Za-z0-9-]+$/;
const emailPattern = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:".]+(\.[^\s@<>()[\],;:".]+)+$/;

interface Issue {
  readonly input?: unknown;
}

function isMissing(input: unknown): boolean {
  return input === undefined || input === null;
}

function typeError(expected: string) {
  return (issue: Issue) => (isMissing(issue.input) ? "Required." : `Must be ${expected}.`);
}

interface IssueSink {
  addIssue(issue: { code: "custom"; message: string; path?: PropertyKey[] }): void;
}

function report(ctx: IssueSink, message: string | undefined, path?: PropertyKey[]): void {
  if (message) {
    ctx.addIssue(path ? { code: "custom", message, path } : { code: "custom", message });
  }
}

export interface TextRule {
  max: number;
  code?: boolean;
  email?: boolean;
}

export function textProblem(value: string, rule: TextRule): string | undefined {
  if (value.length === 0) {
    return "Required.";
  }
  if (value.length > rule.max) {
    return `Must be at most ${rule.max} characters.`;
  }
  if (rule.code && !codePattern.test(value)) {
    return CodeMessage;
  }
  if (rule.email && !emailPattern.test(value)) {
    return "Must be a valid email address.";
  }
  return undefined;
}

export interface NumberRule {
  min?: number;
  minInclusive?: boolean;
  max?: number;
  between?: readonly [number, number];
  decimals?: number;
  integer?: boolean;
}

export function numberProblem(value: number, rule: NumberRule): string | undefined {
  if (!Number.isFinite(value)) {
    return "Must be a number.";
  }
  if (rule.integer && !Number.isInteger(value)) {
    return "Must be a whole number.";
  }
  if (rule.between && (value < rule.between[0] || value > rule.between[1])) {
    return `Must be between ${rule.between[0]} and ${rule.between[1]}.`;
  }
  if (rule.min !== undefined) {
    if (rule.minInclusive && value < rule.min) {
      return `Must be at least ${rule.min}.`;
    }
    if (!rule.minInclusive && value <= rule.min) {
      return `Must be greater than ${rule.min}.`;
    }
  }
  if (rule.max !== undefined && value > rule.max) {
    return `Must be at most ${rule.max}.`;
  }
  if (rule.decimals !== undefined && !hasAtMostDecimals(value, rule.decimals)) {
    return `Can have at most ${rule.decimals} decimals.`;
  }
  return undefined;
}

export function dateProblem(value: string): string | undefined {
  if (!isDateOnly(value)) {
    return "Must be a date in the form yyyy-mm-dd.";
  }
  return value < EarliestDate || value > LatestDate ? DateRangeMessage : undefined;
}

export function text(rule: TextRule | number) {
  const checks: TextRule = typeof rule === "number" ? { max: rule } : rule;
  return z
    .string({ error: typeError("text") })
    .trim()
    .superRefine((value, ctx) => report(ctx, textProblem(value, checks)));
}

export function optionalText(max: number) {
  return z
    .string({ error: typeError("text") })
    .trim()
    .superRefine((value, ctx) => report(ctx, value.length > max ? `Must be at most ${max} characters.` : undefined))
    .nullish()
    .transform((value) => (value ? value : null));
}

export function code(max: number) {
  return text({ max, code: true });
}

export function email(max: number) {
  return text({ max, email: true });
}

export function number(rule: NumberRule = {}) {
  return z.number({ error: typeError("a number") }).superRefine((value, ctx) => report(ctx, numberProblem(value, rule)));
}

export function integer(min: number, max: number) {
  return number({ integer: true, between: [min, max] });
}

export function id() {
  return z
    .number({ error: typeError("a number") })
    .superRefine((value, ctx) =>
      report(ctx, !Number.isInteger(value) ? "Must be a whole number." : value <= 0 ? "Must be a positive number." : undefined),
    );
}

export function boolean() {
  return z.boolean({ error: typeError("true or false") });
}

export function oneOf<const T extends readonly [string, ...string[]]>(values: T) {
  return z.enum(values, {
    error: (issue: Issue) => (isMissing(issue.input) ? "Required." : `Must be one of: ${values.join(", ")}.`),
  });
}

export function date() {
  return z.string({ error: typeError("a date") }).superRefine((value, ctx) => report(ctx, dateProblem(value)));
}

export function object<S extends z.ZodRawShape>(shape: S) {
  return z.object(shape, { error: typeError("an object") });
}

export interface ListRule {
  max: number;
  min?: number;
  minMessage?: string;
  noun?: string;
}

export function list<T extends z.ZodType>(item: T, rule: ListRule) {
  return z.array(item, { error: typeError("a list") }).superRefine((items, ctx) => {
    if (rule.min !== undefined && items.length < rule.min) {
      report(ctx, rule.minMessage ?? `Must have at least ${rule.min} items.`);
    } else if (items.length > rule.max) {
      report(ctx, `Can have at most ${rule.max} ${rule.noun ?? "items"}.`);
    }
  });
}

export function checkDateRange(
  from: DateOnly | null | undefined,
  to: DateOnly | null | undefined,
  ctx: IssueSink,
  toField: string,
  fromField: string,
): void {
  if (from && to && isDateOnly(from) && isDateOnly(to) && to < from) {
    report(ctx, `Must be on or after ${fromField}.`, [toField]);
  }
}

export function fieldName(path: readonly PropertyKey[]): string {
  let field = "";
  for (const part of path) {
    if (typeof part === "number") {
      field += `[${part}]`;
    } else {
      field += field ? `.${String(part)}` : String(part);
    }
  }
  return field || "body";
}

export function fieldErrors(issues: ReadonlyArray<{ path: readonly PropertyKey[]; message: string }>): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of issues) {
    const field = fieldName(issue.path);
    const messages = (errors[field] ??= []);
    if (!messages.includes(issue.message)) {
      messages.push(issue.message);
    }
  }
  return errors;
}

export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(isMissing(input) ? {} : input);
  if (!result.success) {
    throw new RequestValidationError(fieldErrors(result.error.issues));
  }
  return result.data;
}

/** Query string values arrive as text; blank means not given, and a repeated value keeps the last one. */
function queryValue(value: unknown): unknown {
  const single = Array.isArray(value) ? value[value.length - 1] : value;
  return typeof single === "string" && single.trim() === "" ? undefined : single;
}

function fromQuery<T extends z.ZodType>(inner: T) {
  return z.preprocess(queryValue, inner.optional());
}

function parsedNumber(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  return /^-?\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
}

export const query = {
  text(max = 100) {
    return fromQuery(
      z
        .string()
        .trim()
        .superRefine((value, ctx) => report(ctx, value.length > max ? `Must be at most ${max} characters.` : undefined)),
    );
  },

  integer(min: number, max: number) {
    return fromQuery(z.preprocess(parsedNumber, integer(min, max)));
  },

  id() {
    return fromQuery(z.preprocess(parsedNumber, id()));
  },

  boolean() {
    return fromQuery(
      z.preprocess(
        (value) =>
          typeof value === "string" ? (({ true: true, false: false } as Record<string, boolean>)[value.toLowerCase()] ?? value) : value,
        boolean(),
      ),
    );
  },

  date() {
    return fromQuery(date());
  },

  oneOf<const T extends readonly [string, ...string[]]>(values: T) {
    return fromQuery(
      z.preprocess(
        (value) => (typeof value === "string" ? (values.find((v) => v.toLowerCase() === value.trim().toLowerCase()) ?? value) : value),
        oneOf(values),
      ),
    );
  },
};

export const MaxPage = 100_000;
export const MaxPageSize = 100;
export const DefaultPageSize = 20;

export const pagingShape = {
  page: query.integer(1, MaxPage),
  pageSize: query.integer(1, MaxPageSize),
};
