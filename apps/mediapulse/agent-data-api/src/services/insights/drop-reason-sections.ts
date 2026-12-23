import type { InsightSection } from "@workspace/agent-data-api-contract";

type DropReasonGroup = "by-design" | "rejected";

type DropReason = {
  group: DropReasonGroup;
  label: string;
  meaning: string;
};

const DROP_REASONS: Record<string, DropReason> = {
  existing: {
    group: "by-design",
    label: "Already saved",
    meaning: "The article was saved before, usually by an earlier run.",
  },
  duplicate: {
    group: "by-design",
    label: "Duplicate link",
    meaning: "The same link came up more than once in this run.",
  },
  duplicateTitle: {
    group: "by-design",
    label: "Duplicate title",
    meaning: "An article with the same title already came up in this run.",
  },
  urlNoise: {
    group: "by-design",
    label: "Not an article link",
    meaning:
      "The link is a homepage, a list or tool page, a file, a tracking link or a blocked site.",
  },
  deadUrl: {
    group: "by-design",
    label: "Known dead link",
    meaning: "The page failed to load before, so it is not tried again.",
  },
  candidateBudget: {
    group: "by-design",
    label: "Over the candidate limit",
    meaning:
      "The run reached the number of links it may check. Raise the limit to check more.",
  },
  runItemCap: {
    group: "by-design",
    label: "Over the discovery limit",
    meaning:
      "The sources listed more links than one run takes. Raise the limit to take more.",
  },
  relevance: {
    group: "rejected",
    label: "Not about a ticker",
    meaning:
      "The title and description never mention a tracked company or its industry. A high count points to queries or sources that are too broad.",
  },
  freshness: {
    group: "rejected",
    label: "Too old or dated in the future",
    meaning:
      "The article is outside the collection window. A high count points to sources that surface old stories.",
  },
  emptyDescription: {
    group: "rejected",
    label: "No description",
    meaning:
      "The source gave no summary to judge the article by. A high count points to a problem with that source.",
  },
  missingDescription: {
    group: "rejected",
    label: "No description",
    meaning:
      "The source gave no summary to judge the article by. A high count points to a problem with that source.",
  },
  shortDescription: {
    group: "rejected",
    label: "Description too short",
    meaning: "The summary is too short to judge the article by.",
  },
  junkTitle: {
    group: "rejected",
    label: "Unusable title",
    meaning:
      "The title is an error message, a login or bot check, or a placeholder.",
  },
};

const GROUPS: Record<DropReasonGroup, { title: string; insight: string }> = {
  "by-design": {
    title: "Skipped by design",
    insight: "Normal housekeeping. High counts here are usually expected.",
  },
  rejected: {
    title: "Rejected for quality",
    insight:
      "New links that did not meet the bar. Look here first when too few articles are saved.",
  },
};

const describeDropReason = (reason: string): DropReason =>
  DROP_REASONS[reason] ?? {
    group: "rejected",
    label: reason,
    meaning: "No description is available for this reason.",
  };

export const dropReasonLabel = (reason: string): string =>
  describeDropReason(reason).label;

export const dropReasonSectionId = (reason: string): string =>
  `why-drops-${describeDropReason(reason).group}`;

export const buildDropReasonSections = (
  countByReason: Readonly<Record<string, number>>,
): InsightSection[] => {
  const drops = Object.entries(countByReason)
    .filter(([, count]) => count > 0)
    .map(([reason, count]) => ({ ...describeDropReason(reason), count }))
    .sort((a, b) => b.count - a.count);
  const total = drops.reduce((sum, drop) => sum + drop.count, 0);

  return (["rejected", "by-design"] as const).flatMap((group) => {
    const members = drops.filter((drop) => drop.group === group);
    if (members.length === 0) {
      return [];
    }
    const groupTotal = members.reduce((sum, drop) => sum + drop.count, 0);
    const { title, insight } = GROUPS[group];

    return [
      {
        id: `why-drops-${group}`,
        category: "why" as const,
        title: `${title}: ${groupTotal} of ${total} dropped links`,
        insight,
        widget: {
          kind: "table" as const,
          columns: ["Reason", "Links", "Share of drops", "What it means"],
          rows: members.map((drop) => [
            drop.label,
            drop.count,
            `${Math.round((drop.count / total) * 100)}%`,
            drop.meaning,
          ]),
        },
      },
    ];
  });
};
