import { describe, expect, it } from "vitest";

import {
  eventEntryOf,
  findKnownEvent,
  type EventEntry,
} from "./event-dedup.js";
import type { SourceForGeneration } from "../types.js";

const BANK_APP_COPIES: ReadonlyArray<{ title: string; content: string }> = [
  {
    title:
      "MerekSatu Taiwan Resmi Diluncurkan, BCS Bidik Kemudahan Transaksi dan Remitansi PMI ke Indonesia - Media Example",
    content:
      "MerekSatu Taiwan Resmi Diluncurkan, BCS Bidik Kemudahan Transaksi dan Remitansi PMI ke Indonesia  TAIWAN, MEDIA.EXAMPLE.COM,- PT Bank Contoh Satu (Persero) Tbk resmi meluncurkan MerekSatu Taiwan, layanan perbankan digital bagi pekerja migran Indonesia dan diaspora di Taiwan. Peluncuran berlangsung di New Taipei City Hall pada 23 Agustus 2026. Total aset BCS Taipei telah mencapai lebih dari USD408 juta.",
  },
  {
    title: "BCS Perkuat Ekosistem Keuangan Diaspora Indonesia di Taiwan",
    content:
      "BCS meluncurkan MerekSatu Taiwan untuk memperkuat konektivitas finansial diaspora, sekaligus mendorong PMI mengelola remitansi secara produktif.",
  },
  {
    title:
      "Resmi Diluncurkan, MerekSatu Taiwan Solusi Perbankan Digital untuk PMI dan Diaspora Indonesia",
    content:
      "Resmi Diluncurkan, MerekSatu Taiwan Solusi Perbankan Digital untuk PMI dan Diaspora Indonesia  Bank Contoh Satu atau BCS resmi meluncurkan MerekSatuMobile Taiwan yang menawarkan transaksi real-time termasuk remitansi lintas negara bagi pekerja migran Indonesia dan diaspora di Taiwan. BCS Taipei menargetkan menjangkau 30 persen dari 400.000 pekerja migran Indonesia sebagai pengguna MerekSatuMobile.",
  },
  {
    title:
      "BCS Luncurkan MerekSatu Taiwan, Perkuat Akses Keuangan bagi Diaspora Indonesia - Berita Example",
    content:
      "Berita.example.id — PT Bank Contoh Satu (Persero) Tbk atau BCS resmi memperkenalkan MerekSatu Taiwan di New Taipei City Hall, Taiwan, pada 23 Agustus 2026.",
  },
  {
    title:
      "BCS Resmi Luncurkan MerekSatu Taiwan: Jembatan Layanan Keuangan Digital Bagi Diaspora dan Pekerja Migran Indonesia - News Example",
    content:
      "NEWS EXAMPLE ONLINE — PT Bank Contoh Satu (Persero) Tbk (BCS) secara resmi memperluas jangkauan layanan perbankan digitalnya di kancah internasional dengan meluncurkan MerekSatu Taiwan bagi diaspora Indonesia.",
  },
];

const asSource = (row: {
  title: string;
  content: string;
}): SourceForGeneration =>
  ({
    url: `https://example.com/${encodeURIComponent(row.title)}`,
    title: row.title,
    content: row.content,
  }) as SourceForGeneration;

const collapse = (
  rows: ReadonlyArray<{ title: string; content: string }>,
): string[] => {
  const corpus: EventEntry[] = [];
  const kept: string[] = [];
  for (const row of rows) {
    const source = asSource(row);
    if (findKnownEvent(source, corpus) !== undefined) {
      continue;
    }
    kept.push(row.title);
    const entry = eventEntryOf(source);
    if (entry !== undefined) {
      corpus.push(entry);
    }
  }

  return kept;
};

describe("ZZAA 2026-08-26 backfill replay", () => {
  it("drops the full-text duplicates of one launch that reached five slots", () => {
    const kept = collapse(BANK_APP_COPIES);

    expect(kept).toStrictEqual([
      BANK_APP_COPIES[0]?.title,
      BANK_APP_COPIES[1]?.title,
    ]);
  });

  it("leaves a description-only copy uncollapsed, because its anchors are too few", () => {
    const descriptionOnly = BANK_APP_COPIES[1];
    const representative = BANK_APP_COPIES[0];
    if (descriptionOnly === undefined || representative === undefined) {
      throw new Error("fixture missing");
    }
    const entry = eventEntryOf(asSource(representative));
    if (entry === undefined) {
      throw new Error("representative has no anchors");
    }

    expect(findKnownEvent(asSource(descriptionOnly), [entry])).toBeUndefined();
  });
});
