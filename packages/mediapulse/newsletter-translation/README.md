# @mediapulse/newsletter-translation

Translates a newsletter document from English to Indonesian, and removes points that read as broken text.

`translateNewsletter` takes a subject and a stored body. The body must be a document that `readNewsletterDocument` from `@workspace/email-templates` accepts, so any newsletter that uses this package stores that same document shape. Only titles and points are sent to the model. Links, bylines and section keys stay as they are.

`sanitizeSummaryPoints` is exported because the text is checked the same way before and after translation.
