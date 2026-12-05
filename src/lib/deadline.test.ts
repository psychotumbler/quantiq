import { describe, expect, it } from "vitest";
import { StageClock, withDeadline } from "./deadline";

describe("withDeadline", () => {
  it("returns the work's value when it finishes in time", async () => {
    await expect(withDeadline(Promise.resolve(5), 50, 0)).resolves.toBe(5);
  });

  it("returns the fallback and reports when the work never finishes", async () => {
    let late = false;
    const never = new Promise<number>(() => {});
    await expect(withDeadline(never, 20, -1, () => { late = true; })).resolves.toBe(-1);
    expect(late).toBe(true);
  });

  it("returns the fallback when the work fails", async () => {
    await expect(withDeadline(Promise.reject(new Error("x")), 50, "fb")).resolves.toBe("fb");
  });
});

describe("StageClock", () => {
  it("records each step and the ones that timed out", async () => {
    const clock = new StageClock();
    clock.mark("a");
    await withDeadline(new Promise(() => {}), 5, null, clock.timeout("b"));
    clock.mark("b");
    expect(Object.keys(clock.stages)).toEqual(["a", "b"]);
    expect(clock.timedOut).toEqual(["b"]);
  });
});
