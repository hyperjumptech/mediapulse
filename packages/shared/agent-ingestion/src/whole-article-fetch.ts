import { wholeArticleUrlFor } from "./fetch-url-rewrites";
import type { WebFetchOutcome, WebSearchResult } from "./web-fetch";

const MIN_SENTENCE_LENGTH = 25;
const MIN_SHARED_SENTENCE_RATIO = 0.6;

const collapseWhitespace = (text: string): string =>
  text.replace(/\s+/gu, " ").trim();

const sentencesOf = (content: string): string[] =>
  content
    .split(/\n+|(?<=[.!?])\s+/u)
    .map(collapseWhitespace)
    .filter((sentence) => sentence.length >= MIN_SENTENCE_LENGTH);

export const extendsPage = (
  pageContent: string,
  wholeContent: string,
): boolean => {
  const page = collapseWhitespace(pageContent);
  const whole = collapseWhitespace(wholeContent);
  const sentences = sentencesOf(pageContent);
  const shared = sentences.filter((sentence) => whole.includes(sentence));

  return (
    sentences.length > 0 &&
    whole.length > page.length &&
    shared.length / sentences.length >= MIN_SHARED_SENTENCE_RATIO
  );
};

export const replacePagesWithWholeArticles = async (
  inputs: readonly WebSearchResult[],
  outcomes: readonly WebFetchOutcome[],
  fetchPages: (inputs: WebSearchResult[]) => Promise<WebFetchOutcome[]>,
  isUsable: (page: WebSearchResult) => boolean,
): Promise<{ outcomes: WebFetchOutcome[]; replacedCount: number }> => {
  const requests = inputs.flatMap((input, index) => {
    const wholeUrl = wholeArticleUrlFor(input.url);

    return wholeUrl !== null && outcomes[index]?.success
      ? [{ index, input: { ...input, url: wholeUrl } }]
      : [];
  });
  if (requests.length === 0) {
    return { outcomes: [...outcomes], replacedCount: 0 };
  }

  const wholeOutcomes = await fetchPages(requests.map(({ input }) => input));
  const merged = [...outcomes];
  let replacedCount = 0;
  requests.forEach(({ index }, position) => {
    const page = outcomes[index]?.success;
    const whole = wholeOutcomes[position]?.success;
    if (!page || !whole || !extendsPage(page.content, whole.content)) {
      return;
    }
    const success = {
      ...page,
      content: whole.content,
      provider: whole.provider,
    };
    if (isUsable(success)) {
      merged[index] = { success, failures: [] };
      replacedCount += 1;
    }
  });

  return { outcomes: merged, replacedCount };
};
