// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { setLocale } from "../../core/i18n";
import type { Settings } from "../settings";
import { FeedControl } from "./feed";
import { createFeedControl, feedButtonIcon } from "./feed.view";

setLocale("ja");

const segValues = (seg: HTMLElement): (string | null)[] =>
  [...seg.querySelectorAll("ui-segmented-control-item")].map((item) => item.getAttribute("value"));

function mount(settings: Settings, buzzEnabled: boolean, showLogin = true) {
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
    showLogin: () => showLogin,
    buzzEnabled: () => buzzEnabled,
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
  it("offers public, follow and buzz when buzz is enabled", () => {
    const { seg } = createFeedControl(true);
    expect(segValues(seg)).toEqual(["public", "follow", "buzz"]);
    const labels = [...seg.querySelectorAll("ui-segmented-control-item")].map((item) =>
      item.getAttribute("aria-label"),
    );
    expect(labels).toEqual(["パブリック", "フォロー", "急上昇"]);
  });

  it("hides buzz when it is not enabled", () => {
    const { seg } = createFeedControl(false);
    expect(segValues(seg)).toEqual(["public", "follow"]);
  });

  it("gives buzz its own button icon", () => {
    const buzz = feedButtonIcon("buzz").outerHTML;
    expect(buzz).not.toBe(feedButtonIcon("public").outerHTML);
    expect(buzz).not.toBe(feedButtonIcon("follow").outerHTML);
  });
});

describe("FeedControl buzz", () => {
  it("stores buzz without needing a login", async () => {
    const settings: Settings = { relays: [], positions: {} };
    const { seg, account, save, onChange, select } = mount(settings, true);
    await Promise.resolve();
    expect(segValues(seg)).toEqual(["public", "follow", "buzz"]);
    select("buzz");
    expect(settings.feed).toBe("buzz");
    expect(settings.pubkey).toBeUndefined();
    expect(save).toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(account.hidden).toBe(true);
    select("public");
    expect(settings.feed).toBeUndefined();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("does not offer or store buzz when it is not enabled", async () => {
    const settings: Settings = { relays: [], positions: {}, feed: "buzz" };
    const { seg, save, onChange, select } = mount(settings, false);
    await Promise.resolve();
    expect(segValues(seg)).toEqual(["public", "follow"]);
    expect(seg.value).toBe("public");
    select("buzz");
    expect(settings.feed).toBe("buzz");
    expect(save).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows the stored buzz selection on refresh", async () => {
    const settings: Settings = { relays: [], positions: {}, feed: "buzz" };
    const { root, seg, account } = mount(settings, true);
    await Promise.resolve();
    expect(seg.value).toBe("buzz");
    expect(account.hidden).toBe(true);
    const btn = root.querySelector(".feedbtn") as HTMLButtonElement;
    expect(btn.innerHTML).toBe(feedButtonIcon("buzz").outerHTML);
  });
});

describe("FeedControl logged-in display", () => {
  it("shows logged-in whenever a key is held, even without login UI", async () => {
    const settings: Settings = { relays: [], positions: {}, pubkey: "a".repeat(64) };
    const { root, account } = mount(settings, true, false);
    await Promise.resolve();
    expect(account.hidden).toBe(false);
    expect(root.querySelector(".feedaccount-name span")?.textContent).toBe("ログイン済み");
    expect((root.querySelector(".feedaccount ui-button") as HTMLElement).hidden).toBe(true);
  });

  it("shows logged-in and logout on the public feed when login UI is available", async () => {
    const settings: Settings = { relays: [], positions: {}, pubkey: "b".repeat(64) };
    const { root, account } = mount(settings, true, true);
    await Promise.resolve();
    expect(account.hidden).toBe(false);
    expect(root.querySelector(".feedaccount-name span")?.textContent).toBe("ログイン済み");
    expect(root.querySelector(".feedaccount button")?.textContent).toBe("ログアウトする");
    expect((root.querySelector(".feedaccount ui-button") as HTMLElement).hidden).toBe(false);
  });

  it("hides the account row when no key is held outside the follow feed", async () => {
    const settings: Settings = { relays: [], positions: {} };
    const { account } = mount(settings, true, false);
    await Promise.resolve();
    expect(account.hidden).toBe(true);
  });
});
