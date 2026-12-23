import type { ReactElement } from "react";

import {
  EmailButton,
  EmailDivider,
  EmailHeading,
  EmailLinkFallback,
  EmailParagraph,
  EmailShell,
} from "../shared/email-shell";

export interface HermesAdminPasswordResetEmailProps {
  resetUrl: string;
}

export const HermesAdminPasswordResetEmail = ({
  resetUrl,
}: HermesAdminPasswordResetEmailProps): ReactElement => (
  <EmailShell
    preview="Choose a new password for your Hermes admin account"
    footer={{
      note: "If you did not request this, you can ignore this email.",
    }}
  >
    <EmailHeading>Reset your password</EmailHeading>
    <EmailDivider />
    <EmailParagraph>
      You requested a password reset for your Hermes admin account.
      {"\n\n"}
      Use the button below to choose a new password. The link is valid for 1
      hour.
    </EmailParagraph>
    <EmailButton href={resetUrl}>Reset your password</EmailButton>
    <EmailLinkFallback url={resetUrl} />
  </EmailShell>
);

HermesAdminPasswordResetEmail.PreviewProps = {
  resetUrl: "https://hermes.example.com/reset-password?token=abc",
} satisfies HermesAdminPasswordResetEmailProps;

export default HermesAdminPasswordResetEmail;
