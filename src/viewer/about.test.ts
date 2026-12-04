// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createAboutCard } from "./about.view";

describe("about card", () => {
  it("shows the name and an unlinked licence without build info", () => {
    const el = createAboutCard({});
    expect(el.querySelector(".name")?.textContent).toBe("Tentacle");
    expect(el.querySelector(".npub")).toBeNull();
    expect(el.textContent).not.toContain("npub1");
    const body = el.querySelector(".body");
    expect(body?.textContent).toContain("Licence: MIT");
    expect(body?.textContent).not.toContain("Version:");
    expect(el.querySelectorAll("a").length).toBe(0);
  });

  it("links the short hash and MIT when build info is present", () => {
    const sha = "0123456789abcdef0123456789abcdef01234567";
    const el = createAboutCard({
      sha,
      url: `https://github.com/o/r/commit/${sha}`,
      licenseUrl: "https://github.com/o/r/blob/main/LICENSE",
    });
    const links = el.querySelectorAll("a");
    expect(links.length).toBe(2);
    expect(links[0].textContent).toBe("0123456");
    expect(links[0].getAttribute("href")).toBe(`https://github.com/o/r/commit/${sha}`);
    expect(links[1].textContent).toBe("MIT");
    expect(links[1].getAttribute("href")).toBe("https://github.com/o/r/blob/main/LICENSE");
  });

  it("shows the bundled licenses behind a toggle row when provided", () => {
    const el = createAboutCard({
      licenses: [
        {
          name: "some-lib",
          version: "1.2.3",
          license: "MIT",
          text: "Permission is hereby granted",
        },
      ],
    });
    const row = el.querySelector(".licrow");
    expect(row?.textContent).toBe("Third-party licenses");
    const list = el.querySelector(".liclist") as HTMLElement;
    expect(list.hidden).toBe(true);
    expect(list.textContent).toContain("some-lib 1.2.3 (MIT)");
    expect(list.textContent).toContain("Permission is hereby granted");
    row?.dispatchEvent(new Event("click"));
    expect(list.hidden).toBe(false);
  });

  it("has no licenses row when no licenses are provided", () => {
    const el = createAboutCard({});
    expect(el.querySelector(".licrow")).toBeNull();
  });
});
