import { HermesAdminPasswordResetEmail } from "@workspace/email-templates/hermes-admin-password-reset";
import { renderEmail } from "@workspace/email-templates/render-email";

export const buildHermesAdminPasswordResetEmailContent = async (
  resetUrl: string,
): Promise<{ subject: string; text: string; html: string }> => {
  const { html, text } = await renderEmail(
    <HermesAdminPasswordResetEmail resetUrl={resetUrl} />,
  );

  return { subject: "Reset your Hermes admin password", text, html };
};
