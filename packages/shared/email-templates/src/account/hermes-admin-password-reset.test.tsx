import { describe, expect, it } from "vitest";

import { renderEmail } from "../render-email";
import { HermesAdminPasswordResetEmail } from "./hermes-admin-password-reset";

describe("HermesAdminPasswordResetEmail", () => {
  it("renders the reset link and its expiry in HTML and text", async () => {
    const resetUrl = "https://hermes.example.com/reset-password?token=abc";

    const { html, text } = await renderEmail(
      <HermesAdminPasswordResetEmail resetUrl={resetUrl} />,
    );

    expect(html).toContain(`href="${resetUrl}"`);
    expect(html).toContain("valid for 1 hour");
    expect(text).toContain(resetUrl);
    expect(text).toContain("valid for 1 hour");
    expect(text).toContain("If you did not request this");
  });
});
