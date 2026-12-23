import { render } from "@react-email/render";
import type { ReactElement } from "react";

type RenderEmailToHtml = (element: ReactElement) => Promise<string>;
type RenderEmailToText = (element: ReactElement) => Promise<string>;

export type RenderEmailDependencies = {
  renderHtml?: RenderEmailToHtml;
  renderText?: RenderEmailToText;
  fallbackRenderHtml?: (element: ReactElement) => string;
};

/**
 * Returns true when the renderer failed due to missing ReactDOM server stream support.
 *
 * @param error - Unknown render error.
 * @returns True when fallback rendering should be used.
 */
const shouldUseStaticFallbackRenderer = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("renderToReadableStream");
};

/**
 * Converts rendered HTML into a safe plain-text approximation for text-only delivery.
 *
 * @param html - Rendered email HTML.
 * @returns Plain text extracted from the HTML.
 */
const htmlToPlainText = (html: string): string => {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
};

export const renderEmail = async (
  element: ReactElement,
  dependencies: RenderEmailDependencies = {},
): Promise<{ html: string; text: string }> => {
  const renderHtml = dependencies.renderHtml ?? ((el) => render(el));
  const renderText =
    dependencies.renderText ?? ((el) => render(el, { plainText: true }));

  try {
    const [html, text] = await Promise.all([
      renderHtml(element),
      renderText(element),
    ]);
    return { html, text };
  } catch (error) {
    if (!shouldUseStaticFallbackRenderer(error)) {
      throw error;
    }

    const html = dependencies.fallbackRenderHtml
      ? dependencies.fallbackRenderHtml(element)
      : (await import("react-dom/server")).renderToStaticMarkup(element);
    const text = htmlToPlainText(html);
    return { html, text };
  }
};
