import {
  prisma as mediapulsePrisma,
  type NewsletterKind,
} from "@mediapulse/database";

import { findDay1FirstIssueRecipients } from "./day1-first-issue-recipients.js";

/**
 * Loads the latest newsletter of one kind for a ticker and enabled `user_ticker` subscribers with emails.
 * When there is no newsletter, returns an empty payload (HTTP 200) so agents can skip gracefully.
 */
export async function getDeliveryData({
  tickerId,
  kind = "daily",
  scheduleExecutionId,
}: {
  tickerId: string;
  kind?: NewsletterKind;
  scheduleExecutionId?: string;
}) {
  const newsletter = await mediapulsePrisma.newsletter.findFirst({
    where: { tickerId, kind },
    orderBy: { createdAt: "desc" },
    include: { ticker: true, translations: true },
  });

  if (!newsletter) {
    return {
      newsletter: null,
      subscribers: [] as {
        userTickerId: string;
        email: string;
        language: "en" | "id";
      }[],
      deliveredUserTickerIds: [] as string[],
      day1FirstIssueUserTickerIds: [] as string[],
    };
  }

  const [checkpoints, subscriptions, day1FirstIssueUserTickerIds] =
    await Promise.all([
      mediapulsePrisma.newsletterDeliveryCheckpoint.findMany({
        where: { newsletterId: newsletter.id },
        select: { userTickerId: true },
      }),
      mediapulsePrisma.userTicker.findMany({
        where: {
          tickerId,
          enabled: true,
          user: { enabled: true },
        },
        include: { user: true },
      }),
      findDay1FirstIssueRecipients(mediapulsePrisma, {
        tickerId,
        scheduleExecutionId,
      }),
    ]);

  const subscribers = subscriptions
    .map((subscription) => {
      const email = subscription.user.email;
      return email != null && email !== ""
        ? {
            userTickerId: subscription.id,
            email,
            language: subscription.language,
          }
        : null;
    })
    .filter(
      (
        s,
      ): s is { userTickerId: string; email: string; language: "en" | "id" } =>
        s != null,
    );

  return {
    newsletter: {
      id: newsletter.id,
      subject: newsletter.subject,
      content: newsletter.content,
      symbol: newsletter.ticker.symbol,
      translations: newsletter.translations.map((translation) => ({
        language: translation.language,
        subject: translation.subject,
        content: translation.content,
      })),
    },
    subscribers,
    deliveredUserTickerIds: checkpoints.map((c) => c.userTickerId),
    day1FirstIssueUserTickerIds,
  };
}

/**
 * Records a successful delivery checkpoint for idempotent replays (unique per newsletter + subscriber).
 *
 * @param body - User-ticker row id, newsletter id, optional Resend message id.
 */
export async function postDelivery(body: {
  userTickerId: string;
  newsletterId: string;
  resendEmailId?: string;
}) {
  await mediapulsePrisma.newsletterDeliveryCheckpoint.upsert({
    where: {
      newsletterId_userTickerId: {
        newsletterId: body.newsletterId,
        userTickerId: body.userTickerId,
      },
    },
    create: {
      newsletterId: body.newsletterId,
      userTickerId: body.userTickerId,
      ...(body.resendEmailId !== undefined
        ? { resendEmailId: body.resendEmailId }
        : {}),
    },
    update: {
      deliveredAt: new Date(),
      ...(body.resendEmailId !== undefined
        ? { resendEmailId: body.resendEmailId }
        : {}),
    },
  });
}
