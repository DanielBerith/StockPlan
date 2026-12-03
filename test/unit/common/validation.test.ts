import { describe, expect, it } from "vitest";
import { z } from "zod";
import { RequestValidationError } from "../../../src/application/common/errors.js";
import {
  checkDateRange,
  code,
  date,
  email,
  fieldName,
  id,
  integer,
  list,
  number,
  object,
  oneOf,
  optionalText,
  pagingShape,
  parse,
  query,
  text,
} from "../../../src/application/common/validation.js";

function errorsOf(schema: z.ZodType, input: unknown): Record<string, string[]> {
  try {
    parse(schema, input);
    return {};
  } catch (error) {
    expect(error).toBeInstanceOf(RequestValidationError);
    return (error as RequestValidationError).errors;
  }
}

describe("text fields", () => {
  const schema = object({ name: text(10) });

  it("are trimmed", () => {
    expect(parse(schema, { name: "  Sample  " })).toEqual({ name: "Sample" });
  });

  it.each([undefined, null, "", "   "])("are required: %j", (value) => {
    expect(errorsOf(schema, { name: value })).toEqual({ name: ["Required."] });
  });

  it("have a maximum length after trimming", () => {
    expect(errorsOf(schema, { name: "12345678901" })).toEqual({ name: ["Must be at most 10 characters."] });
    expect(parse(schema, { name: " 1234567890 " })).toEqual({ name: "1234567890" });
  });

  it("must be text", () => {
    expect(errorsOf(schema, { name: 12 })).toEqual({ name: ["Must be text."] });
  });

  it("can be optional, with blank meaning none", () => {
    const optional = object({ notes: optionalText(5) });
    expect(parse(optional, {})).toEqual({ notes: null });
    expect(parse(optional, { notes: "  " })).toEqual({ notes: null });
    expect(parse(optional, { notes: " ok " })).toEqual({ notes: "ok" });
    expect(errorsOf(optional, { notes: "too long" })).toEqual({ notes: ["Must be at most 5 characters."] });
  });
});

describe("codes and emails", () => {
  it.each(["ITM-A", "abc-123", "X"])("accept letters, digits and dashes: %s", (value) => {
    expect(errorsOf(object({ code: code(20) }), { code: value })).toEqual({});
  });

  it.each(["ITM A", "ITM_A", "ITM.A", "ÄBC"])("reject anything else: %s", (value) => {
    expect(errorsOf(object({ code: code(20) }), { code: value })).toEqual({ code: ["Can only contain letters, digits and dashes."] });
  });

  it.each([
    ["user1@example.com", true],
    ["user1+tag@example.com", true],
    ["supplier-a@mail.example.com", true],
    ["not-an-email", false],
    ["user1@localhost", false],
    ["user 1@example.com", false],
    ["Name <user1@example.com>", false],
    ["@example.com", false],
    ["user1@example.", false],
  ])("check email addresses: %s", (value, valid) => {
    const errors = errorsOf(object({ email: email(200) }), { email: value });
    expect(errors).toEqual(valid ? {} : { email: ["Must be a valid email address."] });
  });
});

describe("numbers", () => {
  it("report the first rule broken", () => {
    const amount = object({ amount: number({ min: 0, max: 1000, decimals: 2 }) });
    expect(errorsOf(amount, { amount: 0 })).toEqual({ amount: ["Must be greater than 0."] });
    expect(errorsOf(amount, { amount: 1000.01 })).toEqual({ amount: ["Must be at most 1000."] });
    expect(errorsOf(amount, { amount: 1.234 })).toEqual({ amount: ["Can have at most 2 decimals."] });
    expect(errorsOf(amount, { amount: 999.99 })).toEqual({});
  });

  it("can include the minimum", () => {
    const score = object({ score: number({ min: 0, minInclusive: true, max: 10, decimals: 1 }) });
    expect(errorsOf(score, { score: 0 })).toEqual({});
    expect(errorsOf(score, { score: -0.5 })).toEqual({ score: ["Must be at least 0."] });
  });

  it("must be numbers, not text", () => {
    expect(errorsOf(object({ amount: number() }), { amount: "12" })).toEqual({ amount: ["Must be a number."] });
    expect(errorsOf(object({ amount: number() }), {})).toEqual({ amount: ["Required."] });
  });

  it("can be whole numbers in a range", () => {
    const weight = object({ weight: integer(1, 100) });
    expect(errorsOf(weight, { weight: 101 })).toEqual({ weight: ["Must be between 1 and 100."] });
    expect(errorsOf(weight, { weight: 2.5 })).toEqual({ weight: ["Must be a whole number."] });
  });

  it("include positive ids", () => {
    const schema = object({ itemId: id() });
    expect(errorsOf(schema, { itemId: 0 })).toEqual({ itemId: ["Must be a positive number."] });
    expect(errorsOf(schema, { itemId: null })).toEqual({ itemId: ["Required."] });
    expect(parse(schema, { itemId: 7 })).toEqual({ itemId: 7 });
  });
});

describe("choices, dates and moments", () => {
  it("name the allowed choices", () => {
    const schema = object({ kind: oneOf(["Price", "Quality"]) });
    expect(errorsOf(schema, { kind: "Speed" })).toEqual({ kind: ["Must be one of: Price, Quality."] });
    expect(errorsOf(schema, {})).toEqual({ kind: ["Required."] });
  });

  it("read dates written yyyy-mm-dd within the supported range", () => {
    const schema = object({ day: date() });
    expect(parse(schema, { day: "2026-03-16" })).toEqual({ day: "2026-03-16" });
    expect(errorsOf(schema, { day: "2026-02-30" })).toEqual({ day: ["Must be a date in the form yyyy-mm-dd."] });
    expect(errorsOf(schema, { day: "16/03/2026" })).toEqual({ day: ["Must be a date in the form yyyy-mm-dd."] });
    expect(errorsOf(schema, { day: "1999-12-31" })).toEqual({ day: ["Must be between 2000-01-01 and 2100-12-31."] });
  });

  it("report a range that ends before it starts on the end field", () => {
    const schema = object({ from: date(), to: date() }).superRefine((value, ctx) =>
      checkDateRange(value.from, value.to, ctx, "to", "from"),
    );
    expect(errorsOf(schema, { from: "2026-03-10", to: "2026-03-01" })).toEqual({ to: ["Must be on or after from."] });
    expect(errorsOf(schema, { from: "2026-03-10", to: "2026-03-10" })).toEqual({});
  });
});

describe("field names", () => {
  it("are written as paths", () => {
    expect(fieldName(["lines", 0, "unitPrice"])).toBe("lines[0].unitPrice");
    expect(fieldName([])).toBe("body");
  });

  it("report a body that is not an object", () => {
    expect(errorsOf(object({ name: text(10) }), [1, 2])).toEqual({ body: ["Must be an object."] });
  });
});

describe("lists and nested fields", () => {
  const schema = object({
    items: list(object({ description: text(20), quantity: number({ min: 0 }) }), { max: 2, min: 1, minMessage: "Add at least one item." }),
  });

  it("name nested fields by position", () => {
    expect(errorsOf(schema, { items: [{ description: "Chair", quantity: 1 }, { quantity: -1 }] })).toEqual({
      "items[1].description": ["Required."],
      "items[1].quantity": ["Must be greater than 0."],
    });
  });

  it("report a missing entry as required", () => {
    expect(errorsOf(schema, { items: [null] })).toEqual({ "items[0]": ["Required."] });
  });

  it("have a size", () => {
    expect(errorsOf(schema, { items: [] })).toEqual({ items: ["Add at least one item."] });
    const three = Array.from({ length: 3 }, () => ({ description: "Chair", quantity: 1 }));
    expect(errorsOf(schema, { items: three })).toEqual({ items: ["Can have at most 2 items."] });
  });
});

describe("query values", () => {
  const schema = z.object({
    search: query.text(10),
    status: query.oneOf(["Draft", "Open"]),
    itemId: query.id(),
    accepting: query.boolean(),
    from: query.date(),
    ...pagingShape,
  });

  it("are optional, with blanks ignored", () => {
    expect(parse(schema, { search: " ", status: "" })).toEqual({});
  });

  it("are converted from text", () => {
    expect(
      parse(schema, { search: " desk ", status: "open", itemId: "4", accepting: "TRUE", from: "2026-03-01", page: "2", pageSize: "50" }),
    ).toEqual({
      search: "desk",
      status: "Open",
      itemId: 4,
      accepting: true,
      from: "2026-03-01",
      page: 2,
      pageSize: 50,
    });
  });

  it("keep the last of a repeated value", () => {
    expect(parse(schema, { status: ["Draft", "Open"] })).toEqual({ status: "Open" });
  });

  it("report values that cannot be read", () => {
    expect(errorsOf(schema, { status: "Cancelled", itemId: "x", accepting: "maybe", from: "2026-13-01" })).toEqual({
      status: ["Must be one of: Draft, Open."],
      itemId: ["Must be a number."],
      accepting: ["Must be true or false."],
      from: ["Must be a date in the form yyyy-mm-dd."],
    });
  });

  it("bound the paging", () => {
    expect(errorsOf(schema, { page: "0", pageSize: "101" })).toEqual({
      page: ["Must be between 1 and 100000."],
      pageSize: ["Must be between 1 and 100."],
    });
    expect(errorsOf(schema, { itemId: "0" })).toEqual({ itemId: ["Must be a positive number."] });
  });
});
