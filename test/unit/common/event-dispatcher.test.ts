import { describe, expect, it } from "vitest";
import type { DomainEvent } from "../../../src/domain/common/entity.js";
import { EventDispatcher } from "../../../src/infrastructure/events/event-dispatcher.js";

const event = (type: string): DomainEvent => ({ type, occurredAt: new Date("2026-03-16T09:00:00Z") });

describe("the event dispatcher", () => {
  it("hands events to the handlers of their type, in order", async () => {
    const dispatcher = new EventDispatcher();
    const seen: string[] = [];
    dispatcher.register("Opened", () => void seen.push("first"));
    dispatcher.register("Opened", async () => void seen.push("second"));
    dispatcher.register("Closed", () => void seen.push("closed"));
    await dispatcher.publish([event("Closed"), event("Opened"), event("Ignored")]);
    expect(seen).toEqual(["closed", "first", "second"]);
  });

  it("logs a failing handler and carries on with the next", async () => {
    const logged: string[] = [];
    const dispatcher = new EventDispatcher((message, error) => logged.push(`${message} ${(error as Error).message}`));
    const seen: string[] = [];
    dispatcher.register("Opened", () => {
      throw new Error("No connection.");
    });
    dispatcher.register("Opened", (e) => void seen.push(e.type));
    await dispatcher.publish([event("Opened")]);
    expect(logged).toEqual(["Handler for Opened failed. No connection."]);
    expect(seen).toEqual(["Opened"]);
  });
});
