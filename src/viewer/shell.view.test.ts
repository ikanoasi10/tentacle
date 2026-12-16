import { describe, expect, it } from "vitest";

import { t } from "../core/i18n";
import { shellHtml } from "./shell.view";

describe("shellHtml loader", () => {
  it("keeps an empty status region outside the hidden visual loader", () => {
    const html = shellHtml("");
    expect(html).toContain('<div class="loaderstatus" role="status"></div>');
    expect(html).toContain('<div class="loader" hidden aria-hidden="true">');
    expect(html).not.toContain("aria-live");
    expect(html.match(new RegExp(t().pubkeyFetching.replace("…", "\\…"), "g"))).toHaveLength(1);
  });
});
