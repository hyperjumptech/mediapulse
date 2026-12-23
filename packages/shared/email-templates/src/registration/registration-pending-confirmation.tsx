import type { ReactElement } from "react";

import {
  EmailButton,
  EmailDivider,
  EmailHeading,
  EmailLinkFallback,
  EmailParagraph,
  EmailShell,
} from "../shared/email-shell.js";

export interface RegistrationPendingConfirmationEmailProps {
  /** The ticker symbol the user wants to subscribe to. */
  tickerSymbol: string;
  /** Optional subscriber display name for greeting. */
  name?: string | null;
  /** Absolute URL the recipient clicks to confirm the subscription. */
  confirmUrl: string;
}

/**
 * Email sent when a user chooses the web confirmation path during signup.
 *
 * @param props.tickerSymbol - The ticker symbol pending confirmation.
 * @param props.name - Optional subscriber display name.
 * @param props.confirmUrl - Link to confirm the subscription.
 * @returns The pending confirmation React Email component.
 */
export const RegistrationPendingConfirmationEmail = ({
  tickerSymbol,
  name,
  confirmUrl,
}: RegistrationPendingConfirmationEmailProps): ReactElement => {
  const greeting = name?.trim() ? `Hello ${name.trim()},` : "Hello,";

  return (
    <EmailShell
      preview="Confirm your MediaPulse subscription"
      footer={{
        note: "You are receiving this because someone requested MediaPulse updates using this email address.",
      }}
    >
      <EmailHeading>Confirm your subscription</EmailHeading>
      <EmailDivider />
      <EmailParagraph>
        {greeting}
        {"\n\n"}
        Please use the button below to confirm your subscription to the '
        {tickerSymbol}' newsletter on MediaPulse.
        {"\n\n"}
        If you did not request this subscription, you may disregard this email.
      </EmailParagraph>
      <EmailButton href={confirmUrl}>Confirm subscription</EmailButton>
      <EmailLinkFallback url={confirmUrl} />
    </EmailShell>
  );
};

RegistrationPendingConfirmationEmail.PreviewProps = {
  tickerSymbol: "ZZAA",
  name: "Alice",
  confirmUrl: "https://subscribe.example.com/api/confirm?token=abc",
} satisfies RegistrationPendingConfirmationEmailProps;

export default RegistrationPendingConfirmationEmail;
