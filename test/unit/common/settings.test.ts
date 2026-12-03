import { describe, expect, it } from "vitest";
import { readBoolean, readInteger, readText, readTimeOfDay } from "../../../src/api/settings.js";

describe("settings", () => {
  it("fall back when missing or blank", () => {
    expect(readText({}, "HOST", "127.0.0.1")).toBe("127.0.0.1");
    expect(readText({ HOST: "  " }, "HOST", "127.0.0.1")).toBe("127.0.0.1");
    expect(readBoolean({ SEED: "" }, "SEED", true)).toBe(true);
    expect(readInteger({}, "PORT", 8080, 1, 65_535)).toBe(8080);
  });

  it("are trimmed and converted", () => {
    expect(readText({ HOST: " 0.0.0.0 " }, "HOST", "127.0.0.1")).toBe("0.0.0.0");
    expect(readBoolean({ SEED: " TRUE " }, "SEED", false)).toBe(true);
    expect(readBoolean({ SEED: "0" }, "SEED", true)).toBe(false);
    expect(readInteger({ PORT: " 9000 " }, "PORT", 8080, 1, 65_535)).toBe(9000);
  });

  it.each(["yes", "2", "on"])("reject %s as true or false", (value) => {
    expect(() => readBoolean({ SEED: value }, "SEED", true)).toThrow(`SEED must be true or false, not "${value}".`);
  });

  it.each(["0", "65536", "80.5", "http"])("reject %s as a port", (value) => {
    expect(() => readInteger({ PORT: value }, "PORT", 8080, 1, 65_535)).toThrow(
      `PORT must be a whole number from 1 to 65535, not "${value}".`,
    );
  });

  it("read a time of day as minutes after midnight", () => {
    expect(readTimeOfDay({}, "JOB_TIME", "03:15")).toBe(195);
    expect(readTimeOfDay({ JOB_TIME: "23:59" }, "JOB_TIME", "03:15")).toBe(1439);
    expect(() => readTimeOfDay({ JOB_TIME: "24:00" }, "JOB_TIME", "03:15")).toThrow('JOB_TIME must be a time written HH:mm, not "24:00".');
  });
});
