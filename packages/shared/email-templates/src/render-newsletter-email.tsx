import type { ReactElement } from "react";

import { Day1FirstIssueEmail } from "./day1/day1-first-issue.js";
import type { Day1FirstIssueEmailProps } from "./day1/day1-first-issue.js";
import { Day1WelcomeEmail } from "./day1/day1-welcome.js";
import type { Day1WelcomeEmailProps } from "./day1/day1-welcome.js";
import { DefaultNewsletterEmail } from "./newsletter/default-newsletter.js";
import type { DefaultNewsletterEmailProps } from "./newsletter/default-newsletter.js";
import RegistrationConfirmationEmail from "./registration/registration-confirmation.js";
import type { RegistrationConfirmationEmailProps } from "./registration/registration-confirmation.js";
import RegistrationPendingConfirmationEmail from "./registration/registration-pending-confirmation.js";
import type { RegistrationPendingConfirmationEmailProps } from "./registration/registration-pending-confirmation.js";
import { renderEmail, type RenderEmailDependencies } from "./render-email.js";
import InvalidTickerEmail from "./registration/invalid-ticker.js";
import type { InvalidTickerEmailProps } from "./registration/invalid-ticker.js";

/** Supported newsletter template variants for rendering. */
export type NewsletterTemplateVariant =
  | "default"
  | "registration-confirmation"
  | "registration-pending-confirmation"
  | "invalid-ticker"
  | "day1-welcome"
  | "day1-first-issue";

export type RenderNewsletterEmailInput =
  | ({ variant?: "default" } & DefaultNewsletterEmailProps & {
        unsubscribeUrl?: string;
        tickerSymbol?: string;
        language?: "en" | "id";
      })
  | ({
      variant: "registration-confirmation";
    } & RegistrationConfirmationEmailProps)
  | ({
      variant: "registration-pending-confirmation";
    } & RegistrationPendingConfirmationEmailProps)
  | ({ variant: "invalid-ticker" } & InvalidTickerEmailProps)
  | ({ variant: "day1-welcome" } & Day1WelcomeEmailProps)
  | ({ variant: "day1-first-issue" } & Day1FirstIssueEmailProps);

/**
 * Selects the React Email root element for the given variant.
 *
 * @param input - Template variant and its required props.
 * @returns React element tree to render.
 */
function newsletterElementForVariant(
  input: RenderNewsletterEmailInput,
): ReactElement {
  switch (input.variant) {
    case undefined:
    case "default":
      return (
        <DefaultNewsletterEmail
          title={input.title}
          bodyText={input.bodyText}
          footerNote={input.footerNote}
          unsubscribeUrl={input.unsubscribeUrl}
          tickerSymbol={input.tickerSymbol}
          language={input.language}
        />
      );
    case "registration-confirmation":
      return (
        <RegistrationConfirmationEmail
          tickerSymbol={input.tickerSymbol}
          reviewTimeLabel={input.reviewTimeLabel}
        />
      );
    case "registration-pending-confirmation":
      return (
        <RegistrationPendingConfirmationEmail
          tickerSymbol={input.tickerSymbol}
          name={input.name}
          confirmUrl={input.confirmUrl}
        />
      );
    case "invalid-ticker":
      return <InvalidTickerEmail tickerSymbol={input.tickerSymbol} />;
    case "day1-welcome":
      return <Day1WelcomeEmail {...input} />;
    case "day1-first-issue":
      return <Day1FirstIssueEmail {...input} />;
    default: {
      const _exhaustive: never = input;
      return _exhaustive;
    }
  }
}

/**
 * Renders the newsletter to HTML and plain text using the same props so content stays aligned.
 *
 * @param input - Template variant and its required props.
 * @returns HTML suitable for Resend `html` and plain text for `text`.
 */
export async function renderNewsletterEmail(
  input: RenderNewsletterEmailInput,
  dependencies: RenderEmailDependencies = {},
): Promise<{ html: string; text: string }> {
  const element = newsletterElementForVariant(input);

  return renderEmail(element, dependencies);
}
