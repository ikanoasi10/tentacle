// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("about card", () => {
  it("shows the name and an unlinked licence without build info", async () => {
    const { createAboutCard } = await import("./about.view");
    const el = createAboutCard();
    expect(el.querySelector(".name")?.textContent).toBe("Tentacle");
    expect(el.querySelector(".npub")).toBeNull();
    expect(el.textContent).not.toContain("npub1");
    const body = el.querySelector(".body");
    expect(body?.textContent).toContain("Licence: MIT");
    expect(body?.textContent).not.toContain("Version:");
    expect(el.querySelectorAll("a").length).toBe(0);
  });

  it("links the short hash and MIT when build info is present", async () => {
    const sha = "0123456789abcdef0123456789abcdef01234567";
    vi.stubEnv("VITE_COMMIT_SHA", sha);
    vi.stubEnv("VITE_COMMIT_URL", `https://github.com/o/r/commit/${sha}`);
    vi.stubEnv("VITE_REPO_URL", "https://github.com/o/r");
    vi.resetModules();
    const { createAboutCard } = await import("./about.view");
    const el = createAboutCard();
    const links = el.querySelectorAll("a");
    expect(links.length).toBe(2);
    expect(links[0].textContent).toBe("0123456");
    expect(links[0].getAttribute("href")).toBe(`https://github.com/o/r/commit/${sha}`);
    expect(links[1].textContent).toBe("MIT");
    expect(links[1].getAttribute("href")).toBe("https://github.com/o/r/blob/main/LICENSE");
  });
});
