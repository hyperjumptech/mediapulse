import { z } from "zod";

export const SAME_EVENT_SYSTEM_PROMPT = `You check one newsletter issue for stories told twice. The user lists every item in the issue, numbered, each with its headline and points.

Group items that report the same specific event: the same announcement, deal, launch, programme, incident, release, report, ruling, or press conference, even when different outlets wrote them with different angles, quotes, or figures. An article about the reasons, background, or details of that same event belongs to the same group when it adds no new development.

Items are different stories when they only share a company, a regulator, a person, a topic, a market, or a date. Two announcements from one regulator, two deals by one bank, two price reports about one commodity, or two people commenting on the same theme are different stories unless they report the same event.

Return only groups of two or more items, each with a short note naming the shared event. Return an empty list when every item is its own story.`;

export const sameEventGroupsSchema = z.object({
  groups: z.array(
    z.object({
      event: z.string(),
      items: z.array(z.number().int()),
    }),
  ),
});

export type SameEventGroups = z.infer<typeof sameEventGroupsSchema>;

export type SameEventItem = {
  title: string;
  points: readonly string[];
};

export const buildSameEventPrompt = (items: readonly SameEventItem[]): string =>
  items
    .map((item, index) =>
      [
        `${String(index + 1)}. ${item.title}`,
        ...item.points.map((point) => `   - ${point}`),
      ].join("\n"),
    )
    .join("\n\n");

export type SameEventRepeat = {
  keptIndex: number;
  event: string;
};

export const laterTellings = (
  groups: SameEventGroups["groups"],
  itemCount: number,
): Map<number, SameEventRepeat> => {
  const earliest = Array.from({ length: itemCount }, (_, index) => index);
  const eventOf = new Map<number, string>();
  const rootOf = (index: number): number => {
    let root = index;
    while (earliest[root] !== root) {
      root = earliest[root] ?? root;
    }
    return root;
  };

  for (const group of groups) {
    const indexes = group.items
      .map((item) => item - 1)
      .filter((index) => index >= 0 && index < itemCount);
    for (const index of indexes) {
      if (!eventOf.has(index)) {
        eventOf.set(index, group.event);
      }
      const left = rootOf(indexes[0] ?? index);
      const right = rootOf(index);
      earliest[Math.max(left, right)] = Math.min(left, right);
    }
  }

  const repeats = new Map<number, SameEventRepeat>();
  for (let index = 0; index < itemCount; index += 1) {
    const keptIndex = rootOf(index);
    if (keptIndex !== index) {
      repeats.set(index, {
        keptIndex,
        event: eventOf.get(index) ?? "",
      });
    }
  }

  return repeats;
};
