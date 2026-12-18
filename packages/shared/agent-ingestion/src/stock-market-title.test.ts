import { describe, expect, it } from "vitest";

import { isStockMarketTitle } from "./stock-market-title";

describe("isStockMarketTitle", () => {
  it.each([
    "Rekomendasi Saham 19 November 2026: ZZAA, ZZAB, ZZAC, ZZAD, ZZAE, ZZAF",
    "Rekomendasi Saham 20 November 2026: ZZAG, ZZAH, ZZAA, ZZAI, ZZAJ, ZZAK",
    "Stock Recommendations for 20 November 2026: ZZAG, ZZAH, ZZAA, ZZAI, ZZAJ, ZZAK",
    "Prediksi Indeks Contoh dan Rekomendasi Saham 19 November 2026",
    "IHSG Hari Ini Merosot 0,92% ke 5.146, Sektor Saham Energi Pimpin Koreksi",
    "Indeks Contoh Hari Ini Anjlok 1,02% ke 5.194, Saham ZZAL Merosot 2,1%",
    "Investor Asing Net Sell Rp 947 M Akhir Pekan, ZZAM, ZZAN dan ZZAO Topang Indeks Contoh",
    "Asing Net Sell Rp 947 M di Akhir Pekan, ZZAM, ZZAN dan ZZAO Topang Indeks Contoh",
    "Foreign Investors Net Sell Rp 947 M at Weekend, ZZAM, ZZAN and ZZAO Support Indeks Contoh",
    "Net Sell Asing Tembus Rp 2,6 T Sepekan, Saham ZZAP dan ZZAQ Ramai Diperdagangkan",
    "Diborong Asing, Harga ZZAR Menanjak di Tengah Potensi Naik ke KBMI 4",
    "Efek LQ45, ZZAS Melesat 11% di November dan Berpeluang Lanjut",
    "Masuk Indeks Contoh, Prospek Saham ZZAS Masih Membara",
    "Contoh Satu (ZZAT) Gandeng Grup Contoh Bangun Terminal LNG, Begini Prospek Sahamnya",
    "RI-China Sepakat Kembangkan Coal to Ethanol, Simak Dampaknya ke Saham ZZAQ dan ZZAU",
    "RI Mau Kembangkan Pembangkit Nuklir, Saham Apa yang Bakal Menyala?",
    "Bursa Saham Asia Hari Ini Melemah, Investor Menanti Debut Sample Corp",
    "Bursa AS Melemah Pasca IPO Sample Corp Gagal Meredakan Kecemasan AI",
    "MSCI Evaluasi Status Pasar Indonesia, Example Holdings Soroti Penindakan Saham Bermasalah",
    "Harga Saham ZZAV Naik 5% Usai Rilis Kinerja",
    "Contoh Dua shares fell 3% after weak palm oil margins",
    "Top Gainers Pekan Ini: Saham Perkebunan Memimpin",
    "Deretan Saham dengan Laba Tumbuh tapi Harga Masih Diskon, Ada ZZAW hingga ZZAX",
    "Sederet Saham Tambang yang Masih Undervalued Jelang Akhir Tahun",
    "Is Sample Mining (NYSE:ZZAY) Mine Recovery Setting Up a Rebound?",
    "Example Cloud Solutions (NASDAQ: ZZAZ) Beats Earnings Estimates",
    "Contoh Keluar, Saham Contoh Mahiya Investama (ZZCA) Anjlok",
    "Asing Mulai Borong ZZCB Usai Tekanan Jual Sejak September, Harga Masih Sideways",
    "Begini Gerak Saham ZZCC dan ZZCD Usai Pengumuman Rebalancing Indeks",
    "BI Buka-bukaan, Ada Modal Asing US$14,13 Miliar Masuk RI",
  ])("matches %s", (title) => {
    expect(isStockMarketTitle(title)).toBe(true);
  });

  it.each([
    "Emiten ZZAN Siapkan Rp 1 Triliun Buat Buyback Saham",
    "Emiten ZZBA Tebar Dividen Interim Rp 35 per Saham, Cek Jadwalnya",
    "BCS (ZZBB) Tebar Dividen Interim Rp 35 per Saham, Total 2026 Naik 45,5%",
    "Laba per Saham Naik 12% pada Kuartal III 2026",
    "Contoh Tiga Investama Akuisisi 29,87% Saham ZZAH",
    "Contoh Empat Bersama Beli 1,47 Miliar Saham ZZBC",
    "Operator SPBU Contoh Lima Caplok 90 Persen Saham Sample Energy di Indonesia",
    "Bank Contoh Enam Mau Go Private dan Delisting, Gelar RUPSLB Akhir November",
    "Ada Lebih dari 5 Perusahaan Antre IPO, Ini Bocoran dari Sekuritas Contoh",
    "Penjualan PT Contoh Tujuh Melonjak 72% Selama 9 Bulan di 2026",
    "Harga Emas MerekSatu Lesu, Buyback Anjlok Rp 203 Ribu dalam Sepekan",
    "Asosiasi Contoh Genjot Percepatan Peremajaan Sawit Rakyat, Ini Respons Pemerintah",
    "MerekDua Gelar Diskon Akhir Tahun hingga 70 Persen",
    "Rights Issue Saham ZZBD Dipatok Diskon 20% dari Harga Pasar",
    "Daftar Pemegang Saham ZZAS Berubah Usai Private Placement",
    "Contoh Delapan Sets Out Plan for HPAL Plant in Pomalaa",
    "Kebijakan Set: Pemerintah Atur Ulang Tata Niaga Nikel",
  ])("leaves a corporate or business story alone: %s", (title) => {
    expect(isStockMarketTitle(title)).toBe(false);
  });
});
