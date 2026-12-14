// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { setLocale } from "../../core/i18n";
import type { Settings } from "../settings";
import { FeedControl } from "./feed";
import { createFeedControl, feedButtonIcon } from "./feed.view";

setLocale("ja");

const segValues = (seg: HTMLElement): (string | null)[] =>
  [...seg.querySelectorAll("ui-segmented-control-item")].map((item) => item.getAttribute("value"));

function mount(settings: Settings, recommendEnabled: boolean) {
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  const bar = document.createElement("div");
  bar.className = "feedbar";
  root.appendChild(bar);
  const save = vi.fn();
  const onChange = vi.fn();
  const control = new FeedControl({
    root,
    settings,
    save,
    onChange,
    onLogin: vi.fn(),
    onLogout: vi.fn(),
    loginEnabled: () => true,
    recommendEnabled: () => recommendEnabled,
  });
  control.wire();
  const seg = root.querySelector("ui-segmented-control") as HTMLElement & { value?: string };
  const account = root.querySelector(".feedaccount") as HTMLElement;
  const select = (value: string) => {
    seg.value = value;
    seg.dispatchEvent(new Event("change"));
  };
  return { root, control, seg, account, save, onChange, select };
}

describe("createFeedControl", () => {
  it("offers public, follow and recommend when recommend is enabled", () => {
    const { seg } = createFeedControl(true);
    expect(segValues(seg)).toEqual(["public", "follow", "recommend"]);
    const labels = [...seg.querySelectorAll("ui-segmented-control-item")].map((item) =>
      item.getAttribute("aria-label"),
    );
    expect(labels).toEqual(["パブリック", "フォロー", "おすすめ"]);
  });

  it("hides recommend when it is not enabled", () => {
    const { seg } = createFeedControl(false);
    expect(segValues(seg)).toEqual(["public", "follow"]);
  });

  it("gives recommend its own button icon", () => {
    const recommend = feedButtonIcon("recommend").outerHTML;
    expect(recommend).not.toBe(feedButtonIcon("public").outerHTML);
    expect(recommend).not.toBe(feedButtonIcon("follow").outerHTML);
  });
});

describe("FeedControl recommend", () => {
  it("stores recommend without needing a login", async () => {
    const settings: Settings = { relays: [], positions: {} };
    const { seg, account, save, onChange, select } = mount(settings, true);
    await Promise.resolve();
    expect(segValues(seg)).toEqual(["public", "follow", "recommend"]);
    select("recommend");
    expect(settings.feed).toBe("recommend");
    expect(settings.pubkey).toBeUndefined();
    expect(save).toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(account.hidden).toBe(true);
    select("public");
    expect(settings.feed).toBeUndefined();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("does not offer or store recommend when it is not enabled", async () => {
    const settings: Settings = { relays: [], positions: {}, feed: "recommend" };
    const { seg, save, onChange, select } = mount(settings, false);
    await Promise.resolve();
    expect(segValues(seg)).toEqual(["public", "follow"]);
    expect(seg.value).toBe("public");
    select("recommend");
    expect(settings.feed).toBe("recommend");
    expect(save).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows the stored recommend selection on refresh", async () => {
    const settings: Settings = { relays: [], positions: {}, feed: "recommend" };
    const { root, seg, account } = mount(settings, true);
    await Promise.resolve();
    expect(seg.value).toBe("recommend");
    expect(account.hidden).toBe(true);
    const btn = root.querySelector(".feedbtn") as HTMLButtonElement;
    expect(btn.innerHTML).toBe(feedButtonIcon("recommend").outerHTML);
  });
});
