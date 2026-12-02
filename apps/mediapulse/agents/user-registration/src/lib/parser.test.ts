import { describe, it, expect } from "vitest";
import {
  normalizeEmail,
  normalizeTickerSymbol,
  deriveNameFromEmailLocalPart,
  extractSenderEmail,
  extractTickerSymbol,
  extractLanguage,
  extractSubscriberName,
  extractUsableFromDisplayName,
  resolveSubscriberDisplayName,
} from "../lib/parser";

describe("Parser Helpers", () => {
  describe("normalizeEmail", () => {
    it("normalizes email addresses correctly", () => {
      expect(normalizeEmail(" TEST@Example.com ")).toBe("test@example.com");
      expect(normalizeEmail("user.name+label@example.co.uk")).toBe(
        "user.name+label@example.co.uk",
      );
    });
  });

  describe("normalizeTickerSymbol", () => {
    it("normalizes ticker symbols correctly", () => {
      expect(normalizeTickerSymbol(" zzaa ")).toBe("ZZAA");
      expect(normalizeTickerSymbol("zzab")).toBe("ZZAB");
    });
  });

  describe("deriveNameFromEmailLocalPart", () => {
    it("derives names from standard local parts", () => {
      expect(deriveNameFromEmailLocalPart("john.doe@example.com")).toBe(
        "John Doe",
      );
      expect(deriveNameFromEmailLocalPart("jane_smith123@example.com")).toBe(
        "Jane Smith123",
      );
      expect(deriveNameFromEmailLocalPart("alice-bob@example.com")).toBe(
        "Alice Bob",
      );
      expect(deriveNameFromEmailLocalPart("simple@example.com")).toBe("Simple");
    });

    it("returns null for invalid inputs", () => {
      expect(deriveNameFromEmailLocalPart("")).toBeNull();
      expect(deriveNameFromEmailLocalPart("invalid-email")).toBeNull();
      expect(deriveNameFromEmailLocalPart("@no-local-part.com")).toBeNull();
    });
  });

  describe("extractSenderEmail", () => {
    it("extracts email from Graph message .from property", () => {
      const msg = {
        id: "1",
        subject: null,
        receivedDateTime: "2024-01-01T00:00:00Z",
        isRead: false,
        from: {
          emailAddress: { address: "User@Example.com", name: "User" },
        },
      };
      expect(extractSenderEmail(msg)).toBe("user@example.com");
    });

    it("returns null when from address is absent", () => {
      const msg = {
        id: "1",
        subject: null,
        receivedDateTime: "2024-01-01T00:00:00Z",
        isRead: false,
        from: undefined,
      };
      expect(extractSenderEmail(msg)).toBeNull();
    });

    it("returns null if no email address can be found", () => {
      expect(
        extractSenderEmail({
          id: "2",
          subject: null,
          receivedDateTime: "2024-01-01T00:00:00Z",
          isRead: false,
          from: undefined,
        }),
      ).toBeNull();
      expect(
        extractSenderEmail({
          id: "3",
          subject: null,
          receivedDateTime: "2024-01-01T00:00:00Z",
          isRead: false,
          from: { emailAddress: { name: "Only Name" } },
        }),
      ).toBeNull();
    });

    it("returns null if email format is invalid", () => {
      expect(
        extractSenderEmail({
          id: "4",
          subject: null,
          receivedDateTime: "2024-01-01T00:00:00Z",
          isRead: false,
          from: { emailAddress: { address: "invalid-email" } },
        }),
      ).toBeNull();

      expect(
        extractSenderEmail({
          id: "5",
          subject: null,
          receivedDateTime: "2024-01-01T00:00:00Z",
          isRead: false,
          from: { emailAddress: { address: "@nodomain.com" } },
        }),
      ).toBeNull();

      expect(
        extractSenderEmail({
          id: "6",
          subject: null,
          receivedDateTime: "2024-01-01T00:00:00Z",
          isRead: false,
          from: { emailAddress: { address: "name@domain" } },
        }),
      ).toBeNull();
    });
  });

  describe("extractTickerSymbol", () => {
    it("extracts ticker from standard subject", () => {
      const subject = "[MediaPulse] Newsletter Subscription - ZZAA";
      expect(extractTickerSymbol(subject, null)).toBe("ZZAA");
    });

    it("extracts ticker with varying subject white-space", () => {
      const subject = "Newsletter Subscription -  zzab  ";
      expect(extractTickerSymbol(subject, undefined)).toBe("ZZAB");
    });

    it("falls back to body structured line if subject is altered", () => {
      const subject = "I want to subscribe";
      const body = "Hello,\n\nTicker: ZZAC - Contoh Satu\nThanks!";
      expect(extractTickerSymbol(subject, body)).toBe("ZZAC");
    });

    it("handles loose body match if necessary", () => {
      const body = "ticker:zzad";
      expect(extractTickerSymbol(null, body)).toBe("ZZAD");
    });

    it("returns null if neither subject nor body contains a valid ticker", () => {
      expect(
        extractTickerSymbol("Random email", "Just saying hello"),
      ).toBeNull();
      expect(extractTickerSymbol(null, null)).toBeNull();
    });
  });

  describe("extractLanguage", () => {
    it("defaults to English when no language line is present", () => {
      expect(extractLanguage(undefined)).toBe("en");
      expect(extractLanguage(null)).toBe("en");
      expect(extractLanguage("")).toBe("en");
      expect(extractLanguage("Name: Jane\nTicker: ZZAA")).toBe("en");
    });

    it("parses the English code", () => {
      const body = "Name: Jane  |  Ticker: ZZAA  |  Language: en  |  ---";
      expect(extractLanguage(body)).toBe("en");
    });

    it("parses the Indonesian code", () => {
      const body = "Name: Jane  |  Ticker: ZZAA  |  Language: id  |  ---";
      expect(extractLanguage(body)).toBe("id");
    });

    it("accepts full language words case-insensitively", () => {
      expect(extractLanguage("Language: Indonesian")).toBe("id");
      expect(extractLanguage("Language: ENGLISH")).toBe("en");
    });

    it("parses the language from HTML body content", () => {
      const body =
        "<div>Ticker: ZZAA</div><div>Language: id</div><div>---</div>";
      expect(extractLanguage(body)).toBe("id");
    });

    it("defaults to English for an unrecognized language value", () => {
      expect(extractLanguage("Language: french")).toBe("en");
    });
  });

  describe("extractSubscriberName", () => {
    it("returns null for empty or missing body", () => {
      expect(extractSubscriberName(undefined)).toBeNull();
      expect(extractSubscriberName(null)).toBeNull();
      expect(extractSubscriberName("")).toBeNull();
      expect(extractSubscriberName("   ")).toBeNull();
    });

    it("parses Name from plain multiline body", () => {
      const body = "Name: Andi Contoh\nTicker: ZZAF\n\n---\nFooter";
      expect(extractSubscriberName(body)).toBe("Andi Contoh");
    });

    it("prefers Name over Subscriber Name when both appear", () => {
      const body =
        "Subscriber Name: Legacy\nName: Preferred User\nTicker: ZZAA";
      expect(extractSubscriberName(body)).toBe("Preferred User");
    });

    it("parses Subscriber Name line when no Name line exists", () => {
      const body = "Ticker: ZZAE\nSubscriber Name: Jane Smith\n---";
      expect(extractSubscriberName(body)).toBe("Jane Smith");
    });

    it("parses legacy single-line body with Subscriber Name before delimiter", () => {
      const body =
        "Ticker: ZZAF - Contoh Dua Tbk Subscriber Name: Andi Contoh --- Please do not modify";
      expect(extractSubscriberName(body)).toBe("Andi Contoh");
    });

    it("parses Name on same line before Ticker when there are no newlines", () => {
      const body = "Prefix Name: Pat Lee Ticker: ZZAC suffix";
      expect(extractSubscriberName(body)).toBe("Pat Lee");
    });

    it("parses Name from HTML body content", () => {
      const body =
        "<html><body><div>Name: HTML User</div><br/><div>Ticker: ZZAA</div></body></html>";
      expect(extractSubscriberName(body)).toBe("HTML User");
    });

    it("parses Name when the body uses pipe separators (Gmail-style one line)", () => {
      const body =
        "Name: Andi Contoh  |  Ticker: ZZAA  |  ---  |  Please do not modify the subject or content of this email before sending.";
      expect(extractSubscriberName(body)).toBe("Andi Contoh");
    });

    it("parses Subscriber Name when the body is one collapsed line with pipes", () => {
      const body =
        "Ticker: ZZAF - PT Contoh Dua Tbk  |  Subscriber Name: Andi Contoh  |  ---  |  Please do not modify the subject or content of this email before sending.";
      expect(extractSubscriberName(body)).toBe("Andi Contoh");
    });

    it("parses Subscriber Name from simple HTML body", () => {
      const body =
        "<div>Ticker: ZZAA - Bank</div><div>Subscriber Name:  Jane Doe  </div><div>---</div>";
      expect(extractSubscriberName(body)).toBe("Jane Doe");
    });

    it("stops at Ticker when Subscriber Name appears before Ticker on separate lines", () => {
      const body = [
        "Subscriber Name: Pat Lee",
        "Ticker: ZZAG - Sample Corp",
        "---",
        "Please do not modify the subject or content of this email before sending.",
      ].join("\n");
      expect(extractSubscriberName(body)).toBe("Pat Lee");
    });

    it("stops at a pipe that Gmail wraps in non-breaking space entities", () => {
      const body =
        '<div dir="ltr">Name: Andi&nbsp; |&nbsp;Ticker: ZZAH&nbsp; |&nbsp;Language: id&nbsp; |&nbsp;---</div>';
      expect(extractSubscriberName(body)).toBe("Andi");
    });

    it("decodes named and numeric entities inside the name", () => {
      const body =
        "<div>Name: Ren&#233;e &amp; Jos&#xE9;</div><div>Ticker: ZZAA</div>";
      expect(extractSubscriberName(body)).toBe("Renée & José");
    });

    it("keeps unknown entities as written", () => {
      const body = "<div>Name: Pat &unknown; Lee</div><div>Ticker: ZZAA</div>";
      expect(extractSubscriberName(body)).toBe("Pat &unknown; Lee");
    });

    it("returns null when Name label is empty", () => {
      expect(extractSubscriberName("Name:\nTicker: ZZAA")).toBeNull();
    });

    it("returns null when no name labels are present", () => {
      expect(extractSubscriberName("Ticker: ZZAC - Contoh Satu")).toBeNull();
      expect(extractSubscriberName(null)).toBeNull();
      expect(extractSubscriberName("")).toBeNull();
    });
  });

  describe("extractUsableFromDisplayName", () => {
    it("returns trimmed name when distinct from sender email", () => {
      expect(
        extractUsableFromDisplayName(
          "  Andi From Header  ",
          "someone@example.com",
        ),
      ).toBe("Andi From Header");
    });

    it("returns null when missing, too short, equals email, or is an email string", () => {
      expect(extractUsableFromDisplayName(undefined, "a@b.co")).toBeNull();
      expect(extractUsableFromDisplayName("x", "a@b.co")).toBeNull();
      expect(extractUsableFromDisplayName("A@B.CO", "a@b.co")).toBeNull();
      expect(
        extractUsableFromDisplayName("other@example.com", "a@b.co"),
      ).toBeNull();
    });
  });

  describe("resolveSubscriberDisplayName", () => {
    const baseMsg = {
      id: "1",
      subject: null,
      receivedDateTime: "2024-01-01T00:00:00Z",
      isRead: false,
    };

    it("uses body Name when present", () => {
      const msg = {
        ...baseMsg,
        body: {
          content: "Name: Andi Contoh\nTicker: ZZAF",
          contentType: "text",
        },
        from: {
          emailAddress: {
            address: "someone@example.com",
            name: "Gmail Name",
          },
        },
      };
      expect(resolveSubscriberDisplayName(msg, "someone@example.com")).toBe(
        "Andi Contoh",
      );
    });

    it("falls back to from display name when body has no name", () => {
      const msg = {
        ...baseMsg,
        body: { content: "Ticker: ZZAA only", contentType: "text" },
        from: {
          emailAddress: {
            address: "john.doe@example.com",
            name: "Johnny Header",
          },
        },
      };
      expect(resolveSubscriberDisplayName(msg, "john.doe@example.com")).toBe(
        "Johnny Header",
      );
    });

    it("falls back to local-part derived name when body and header are unusable", () => {
      const msg = {
        ...baseMsg,
        body: undefined,
        from: {
          emailAddress: {
            address: "john.doe@example.com",
            name: "john.doe@example.com",
          },
        },
      };
      expect(resolveSubscriberDisplayName(msg, "john.doe@example.com")).toBe(
        "John Doe",
      );
    });
  });
});
