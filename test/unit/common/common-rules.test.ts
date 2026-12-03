import { describe, expect, it } from "vitest";
import { pageOf, paged } from "../../../src/application/common/paging.js";
import { summarize } from "../../../src/domain/auditing/audit-entry.js";
import { addDays, addMonths, atTime, dateOf, daysBetween, isDateOnly } from "../../../src/domain/common/dates.js";
import { BusinessRuleError, InvalidStatusTransitionError } from "../../../src/domain/common/errors.js";
import { Formats } from "../../../src/domain/common/formats.js";
import { Guard } from "../../../src/domain/common/guard.js";
import { hasAtMostDecimals, round } from "../../../src/domain/common/numbers.js";
import { StatusTransitions } from "../../../src/domain/common/status-transitions.js";
import { containsPattern, escapeLike } from "../../../src/infrastructure/persistence/repository.js";

describe("rounding", () => {
  it.each([
    [1.005, 2, 1.01],
    [2.675, 2, 2.68],
    [1.004, 2, 1],
    [-1.005, 2, -1.01],
    [0.125, 2, 0.13],
    [9.5238095, 2, 9.52],
    [97.895, 2, 97.9],
    [0.05, 1, 0.1],
    [-0.004, 2, 0],
  ])("rounds %d to %d decimals, half away from zero, as %d", (value, decimals, expected) => {
    expect(round(value, decimals)).toBe(expected);
  });

  it("counts decimals", () => {
    expect(hasAtMostDecimals(12.5, 2)).toBe(true);
    expect(hasAtMostDecimals(12.505, 2)).toBe(false);
    expect(hasAtMostDecimals(Number.NaN, 2)).toBe(false);
  });
});

describe("dates", () => {
  it("are checked as real calendar dates", () => {
    expect(isDateOnly("2028-02-29")).toBe(true);
    expect(isDateOnly("2026-02-29")).toBe(false);
    expect(isDateOnly("2026-3-1")).toBe(false);
  });

  it("move by days and months, keeping the end of the month", () => {
    expect(addDays("2026-02-27", 3)).toBe("2026-03-02");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
  });

  it("count the days between them", () => {
    expect(daysBetween("2026-03-01", "2026-03-16")).toBe(15);
    expect(daysBetween("2026-03-16", "2026-03-01")).toBe(-15);
  });

  it("know the day of the week in UTC", () => {
    expect(dateOf(new Date("2026-03-16T23:59:59.999Z"))).toBe("2026-03-16");
    expect(atTime("2026-03-16", 9, 30).toISOString()).toBe("2026-03-16T09:30:00.000Z");
  });
});

describe("formats", () => {
  it("write amounts and numbers", () => {
    expect(Formats.whole(1_234.6)).toBe("1,235");
  });
});

describe("status transitions", () => {
  const statuses = ["Draft", "Open", "Closed", "Cancelled"] as const;
  const transitions = new StatusTransitions<(typeof statuses)[number]>("Order", statuses)
    .allow("Draft", "Open", "Cancelled")
    .allow("Open", "Closed", "Cancelled");

  it("list the allowed moves in declared order", () => {
    expect(transitions.allowedFrom("Draft")).toEqual(["Open", "Cancelled"]);
    expect(transitions.allowedFrom("Closed")).toEqual([]);
  });

  it("reject any other move", () => {
    expect(() => transitions.ensureCanTransition("Draft", "Open")).not.toThrow();
    const error = (() => {
      try {
        transitions.ensureCanTransition("Closed", "Open");
      } catch (caught) {
        return caught;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(InvalidStatusTransitionError);
    expect((error as InvalidStatusTransitionError).message).toBe("Order cannot move from Closed to Open.");
    expect((error as InvalidStatusTransitionError).code).toBe("invalid_status_transition");
  });
});

describe("guards", () => {
  it("trim text and upper-case codes", () => {
    expect(Guard.text("  Item A ", "Name", 20)).toBe("Item A");
    expect(Guard.code(" itm-a ", "Code", 20)).toBe("ITM-A");
    expect(Guard.optionalText("   ", "Notes", 20)).toBeNull();
  });

  it.each([
    [() => Guard.text(" ", "Name", 20), "required", "Name is required."],
    [() => Guard.text("x".repeat(21), "Name", 20), "too_long", "Name must be at most 20 characters."],
    [() => Guard.code("ITM A", "Code", 20), "invalid_code", "Code can only contain letters, digits and dashes."],
    [() => Guard.range(0, "Weight", 1, 100), "out_of_range", "Weight must be between 1 and 100."],
  ])("raise a coded rule error %#", (act, code, message) => {
    expect(act).toThrow(BusinessRuleError);
    expect(act).toThrow(message);
    try {
      act();
    } catch (error) {
      expect((error as BusinessRuleError).code).toBe(code);
    }
  });
});

describe("paging and search", () => {
  it("works out the pages", () => {
    expect(paged([1, 2], 1, 2, 5)).toEqual({
      items: [1, 2],
      page: 1,
      pageSize: 2,
      totalCount: 5,
      totalPages: 3,
      hasPreviousPage: false,
      hasNextPage: true,
    });
    expect(paged([], 1, 20, 0)).toMatchObject({ totalPages: 0, hasNextPage: false });
  });

  it("pages a list in memory with the default page size", () => {
    const numbers = Array.from({ length: 45 }, (_, i) => i + 1);
    expect(pageOf(numbers, {}).items).toHaveLength(20);
    expect(pageOf(numbers, { page: 3 })).toMatchObject({
      items: [41, 42, 43, 44, 45],
      totalPages: 3,
      hasNextPage: false,
      hasPreviousPage: true,
    });
  });

  it("takes wildcards in a search literally", () => {
    expect(escapeLike("50%_off\\")).toBe("50\\%\\_off\\\\");
    expect(containsPattern("  desk ")).toBe("%desk%");
  });
});

describe("audit summaries", () => {
  it("describe what happened", () => {
    expect(summarize("Item", "Created", { code: "ITM-A" })).toBe("Item created");
    expect(summarize("Item", "Deleted", {})).toBe("Item deleted");
    expect(summarize("Request", "Updated", { status: { from: "Draft", to: "Open" }, openedAt: { from: null, to: "x" } })).toBe(
      "Status changed from Draft to Open",
    );
    expect(summarize("Category", "Updated", { isActive: { from: true, to: false } })).toBe("Category deactivated");
    expect(summarize("Request", "Updated", { deadline: { from: 1, to: 2 }, extensions: { from: 0, to: 1 } })).toBe(
      "Changed deadline, extensions",
    );
  });
});
