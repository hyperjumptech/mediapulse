import { FOREIGN_EXCHANGE_CODES } from "./foreign-exchange-codes";

const PRICE_MOVE_VERBS = [
  "naik",
  "turun",
  "menguat",
  "melemah",
  "melonjak",
  "melesat",
  "meroket",
  "terbang",
  "anjlok",
  "ambles",
  "ambruk",
  "merosot",
  "longsor",
  "rontok",
  "terkoreksi",
  "menanjak",
  "menghijau",
  "memerah",
  "tertekan",
  "terjun",
].join("|");

const STOCK_MARKET_TITLE = new RegExp(
  [
    String.raw`\bIHSG\b`,
    String.raw`\bindeks\s+harga\s+saham\b`,
    String.raw`\b(?:LQ45|IDX30|IDX80|MSCI)\b`,
    String.raw`\b(?:jakarta|IDX)\s+composite\b`,
    String.raw`\bbursa\s+saham\b`,
    String.raw`\bbursa\s+(?:AS|Asia|Eropa|global|regional)\b`,
    String.raw`\bwall\s+street\b`,
    String.raw`\bstock\s+markets?\b`,
    String.raw`\bnet\s+(?:buy|sell)\b`,
    String.raw`\b(?:jual|beli)\s+bersih\b`,
    String.raw`\b(?:diborong|dilepas|diobral)\s+asing\b`,
    String.raw`\basing\s+(?:mulai\s+|kembali\s+|ramai\s+|terus\s+)?(?:borong|lepas|obral|buang|jual)\b`,
    String.raw`\bmodal\s+asing\b.*\b(?:masuk|keluar|kabur|hengkang)\b`,
    String.raw`\bgerak(?:an)?\s+saham\b`,
    String.raw`\brekomendasi\s+saham\b`,
    String.raw`\bsaham\s+(?:pilihan|unggulan|jagoan|apa)\b`,
    String.raw`\bsaham\s+(?:yang\s+)?(?:layak|patut|perlu|wajib|bisa)\s+(?:dicermati|dikoleksi|dilirik|diburu|dibeli|dipantau|diperhatikan)\b`,
    String.raw`\bsaham\s+(?:paling\s+)?(?:teraktif|terlaris)\b`,
    String.raw`\b(?:deretan|sederet|daftar)\s+saham\b`,
    String.raw`\bsaham\b.*\bharga(?:nya)?\s+masih\s+(?:diskon|terdiskon|murah)\b`,
    String.raw`\bsaham\b.*\bundervalued\b`,
    String.raw`\bprospek\s+saham(?:nya)?\b`,
    String.raw`\b(?:dampak|efek|imbas|pengaruh)(?:nya)?\s+(?:ke|pada|bagi|terhadap)\s+saham\b`,
    String.raw`\btarget\s+harga\s+saham\b`,
    String.raw`\bharga\s+saham\b(?!\s+(?:IPO|perdana)\b)`,
    String.raw`(?<!\bper\s)\bsaham\s+(?:[\p{L}\p{N}()-]+\s+){0,4}(?:${PRICE_MOVE_VERBS})\b`,
    String.raw`\b(?:analisis|analisa)\s+teknikal\b`,
    String.raw`\btechnical\s+analysis\b`,
    String.raw`\b(?:trading|speculative)\s+buy\b`,
    String.raw`\bbuy\s+on\s+weakness\b`,
    String.raw`\btop\s+(?:gainers?|losers?)\b`,
    String.raw`\bauto\s+reject\b`,
    String.raw`\bstocks?\s+(?:picks?|recommendations?)\b`,
    String.raw`\bstocks?\s+to\s+(?:buy|watch)\b`,
    String.raw`\b(?:share|stock)\s+prices?\b`,
    String.raw`\bshares\s+(?:rise|rose|fall|fell|jump|jumped|slump|slumped|surge|surged|drop|dropped|climb|climbed|tumble|tumbled|plunge|plunged|rally|rallied|sink|sank|soar|soared|gain|gained)\b`,
  ].join("|"),
  "iu",
);

const FOREIGN_EXCHANGE_TICKER = new RegExp(
  String.raw`\b(?:${FOREIGN_EXCHANGE_CODES.join("|")})\s*:\s*[A-Z0-9][A-Z0-9.]{0,9}\b`,
  "u",
);

export const isStockMarketTitle = (title: string): boolean =>
  STOCK_MARKET_TITLE.test(title) || FOREIGN_EXCHANGE_TICKER.test(title);
