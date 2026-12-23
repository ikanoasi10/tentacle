// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createAboutCard, createLicensesPanel } from "./about.view";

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

  it("asks the host to open the licenses panel from its row", () => {
    let calls = 0;
    const el = createAboutCard(
      {
        licenses: [
          {
            name: "some-lib",
            version: "1.2.3",
            license: "MIT",
            text: "Permission is hereby granted",
          },
        ],
      },
      () => {
        calls++;
      },
    );
    const row = el.querySelector(".licrow");
    expect(row?.textContent).toBe("3rd-party licenses");
    expect(el.querySelector(".licpanel")).toBeNull();
    row?.dispatchEvent(new Event("click"));
    expect(calls).toBe(1);
  });

  it("builds a hidden licenses panel with one entry per package", () => {
    const panel = createLicensesPanel([
      {
        name: "some-lib",
        version: "1.2.3",
        license: "MIT",
        text: "Permission is hereby granted",
      },
    ]);
    expect(panel.tagName).toBe("UI-DIALOG");
    expect(panel.getAttribute("modal")).toBe("false");
    expect((panel.querySelector(".licpanel") as HTMLElement).hidden).toBe(true);
    expect(panel.querySelector(".lictitle")?.tagName).toBe("UI-DIALOG-TITLE");
    expect(panel.querySelector(".lictitle")?.textContent).toBe("3rd-party licenses");
    expect(panel.querySelectorAll("ui-accordion-item").length).toBe(1);
    expect(panel.textContent).toContain("some-lib 1.2.3 (MIT)");
    expect(panel.textContent).toContain("Permission is hereby granted");
  });

  it("has no licenses row when no licenses are provided", () => {
    const el = createAboutCard({});
    expect(el.querySelector(".licrow")).toBeNull();
  });

  it("marks the version line with the build label", () => {
    const el = createAboutCard({
      sha: "0123456789abcdef",
      url: "https://example.com/commit/0123456789abcdef",
      buildLabel: "napplet",
    });
    expect(el.textContent).toContain("\u00A0(napplet)");
  });

  it("shows the build label as the version when no commit is baked in", () => {
    const el = createAboutCard({ buildLabel: "napplet" });
    expect(el.textContent).toContain("napplet");
    expect(el.querySelector("a")).toBeNull();
  });

  it("routes link clicks through the opener when one is provided", () => {
    const opened: [string, string | undefined][] = [];
    const el = createAboutCard({
      licenseUrl: "https://example.com/LICENSE",
      openExternal: (url, label) => {
        opened.push([url, label]);
      },
    });
    const a = el.querySelector("a");
    const ev = new MouseEvent("click", { cancelable: true });
    a?.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(opened).toEqual([["https://example.com/LICENSE", "Licence"]]);
  });
});
