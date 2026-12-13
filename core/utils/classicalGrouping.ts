import { createHash } from "node:crypto";
import type { AlbumWorkGroup, ClassicalPersonRole } from "@shared/types/library";
import type { Track } from "@shared/types/player";

export interface ComposerDictEntry {
  name: string;
  sortName: string;
  period: string;
  birthYear?: number;
  deathYear?: number;
  aliases: readonly string[];
}

export interface ParsedCatalogToken {
  catalogType: string;
  catalogNumber: string;
  catalogSortKey: string;
  display: string;
}

export const foldDiacritics = (value: string): string =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[łŁ]/g, (ch) => (ch === "Ł" ? "L" : "l"))
    .replace(/[øØ]/g, (ch) => (ch === "Ø" ? "O" : "o"))
    .replace(/[æÆ]/g, (ch) => (ch === "Æ" ? "AE" : "ae"))
    .replace(/[œŒ]/g, (ch) => (ch === "Œ" ? "OE" : "oe"))
    .replace(/ß/g, "ss");

export const normalizeSearchText = (value: string): string =>
  foldDiacritics(value)
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, " ")
    .trim();

export const normalizeComposerLookupKey = (value: string): string =>
  foldDiacritics(value)
    .toLowerCase()
    .replace(/['’`・·•．‧.\-–—_,，、\s]+/g, "")
    .trim();

const CATALOG_PATTERN =
  /\b(Op\.?\s*\d+(?:\s*(?:No\.?|Nr\.?)\s*\d+)?[a-z]?|Op\.?\s*posth\.?(?:\s*\d+)?|BWV\s*\d+[a-z]?|KV?\.?\s*\d+[a-z]?|Hob\.?\s*[IVXLCDM]+[:.]\s*\d+[a-z]?|RV\s*\d+[a-z]?|D\.?\s*\d+[a-z]?|S\.?\s*\d+[a-z]?|WoO\s*\d+[a-z]?|HWV\s*\d+[a-z]?|TWV\s*\d+:\s*[A-Za-z0-9]+|Sz\.?\s*\d+[a-z]?|L\.?\s*\d+[a-z]?|Wq\.?\s*\d+[a-z]?|H\.?\s*\d+[a-z]?|TrV\s*\d+[a-z]?|WWV\s*\d+[a-z]?|BB\s*\d+[a-z]?|FP\s*\d+[a-z]?|JW\s*[IVXLCDM]+\/\d+|Anh\.?\s*\d+[a-z]?)\b/i;

const CATALOG_PARTS_PATTERN =
  /^(Op\.?|BWV|KV\.?|K\.?|Hob\.?|RV|D\.?|S\.?|WoO|HWV|TWV|Sz\.?|L\.?|Wq\.?|H\.?|TrV|WWV|BB|FP|JW|Anh\.?)\s*(.+)$/i;

const CANONICAL_CATALOG_TYPE: Record<string, string> = {
  op: "Op.",
  bwv: "BWV",
  k: "K.",
  kv: "K.",
  hob: "Hob.",
  rv: "RV",
  d: "D.",
  s: "S.",
  woo: "WoO",
  hwv: "HWV",
  twv: "TWV",
  sz: "Sz.",
  l: "L.",
  wq: "Wq.",
  h: "H.",
  trv: "TrV",
  wwv: "WWV",
  bb: "BB",
  fp: "FP",
  jw: "JW",
  anh: "Anh.",
};

const romanToIntSafe = (roman: string): number | undefined => {
  const upper = roman.toUpperCase();
  if (!/^[IVXLCDM]+$/.test(upper)) return undefined;
  const values: Record<string, number> = {
    I: 1,
    V: 5,
    X: 10,
    L: 50,
    C: 100,
    D: 500,
    M: 1000,
  };
  let total = 0;
  let prev = 0;
  for (let i = upper.length - 1; i >= 0; i--) {
    const cur = values[upper[i]!]!;
    total += cur < prev ? -cur : cur;
    prev = cur;
  }
  return total > 0 ? total : undefined;
};

export const normalizeCatalogToken = (token: string): string =>
  foldDiacritics(token)
    .toLowerCase()
    .replace(/\bkv\.?/g, "k")
    .replace(/\bno\.?|\bnr\.?/g, "no")
    .replace(/[\s.]+/g, "");

export const extractCatalogToken = (text: string | undefined): string | undefined => {
  if (!text) return undefined;
  const match = CATALOG_PATTERN.exec(text);
  return match?.[1]?.replace(/\s+/g, " ").trim();
};

export const parseCatalogParts = (raw: string | undefined): ParsedCatalogToken | undefined => {
  const extracted = extractCatalogToken(raw);
  if (!extracted) return undefined;
  const match = CATALOG_PARTS_PATTERN.exec(extracted);
  if (!match) return undefined;

  const rawTypeKey = match[1]!.replace(/\.+$/, "").toLowerCase();
  const catalogType = CANONICAL_CATALOG_TYPE[rawTypeKey] ?? match[1]!;
  const rawNumber = match[2]!
    .replace(/\s*(?:No\.?|Nr\.?)\s*/i, " No. ")
    .replace(/\s*:\s*/g, ":")
    .replace(/\s+/g, " ")
    .trim();

  const sortSegments = rawNumber
    .split(/[\s:/-]+/)
    .filter((seg) => seg && !/^no\.?$/i.test(seg))
    .map((seg) => {
      const numMatch = /^(\d+)([a-z]?)$/i.exec(seg);
      if (numMatch) {
        return `${numMatch[1]!.padStart(5, "0")}${numMatch[2]!.toLowerCase()}`;
      }
      const roman = romanToIntSafe(seg);
      if (roman !== undefined) return String(roman).padStart(5, "0");
      return seg.toLowerCase();
    });

  const typeKey = catalogType.replace(/\.+$/, "").toLowerCase();
  const catalogSortKey = `${typeKey}:${sortSegments.join(":")}`;
  const display = `${catalogType} ${rawNumber}`;

  return {
    catalogType,
    catalogNumber: rawNumber,
    catalogSortKey,
    display,
  };
};

type RawComposerSeed = readonly [
  name: string,
  sortName: string,
  period: string,
  birthYear: number | undefined,
  deathYear: number | undefined,
  ...aliases: string[],
];

const RAW_COMPOSERS: readonly RawComposerSeed[] = [
  ["Johann Sebastian Bach", "Bach, Johann Sebastian", "Baroque", 1685, 1750, "J. S. Bach", "J.S. Bach", "Bach", "巴赫", "约翰·塞巴斯蒂安·巴赫", "约翰塞巴斯蒂安巴赫", "バッハ", "Jean-Sébastien Bach"],
  ["Ludwig van Beethoven", "Beethoven, Ludwig van", "Classical", 1770, 1827, "Beethoven", "贝多芬", "路德维希·凡·贝多芬", "路德维希・凡・贝多芬", "路德维希凡贝多芬", "ベートーヴェン", "ベートーベン"],
  ["Wolfgang Amadeus Mozart", "Mozart, Wolfgang Amadeus", "Classical", 1756, 1791, "W. A. Mozart", "W.A. Mozart", "Mozart", "莫扎特", "沃尔夫冈·阿马德乌斯·莫扎特", "沃尔夫冈阿马德乌斯莫扎特", "モーツァルト"],
  ["Joseph Haydn", "Haydn, Joseph", "Classical", 1732, 1809, "Franz Joseph Haydn", "Haydn", "海顿", "约瑟夫·海顿", "约瑟夫海顿", "弗朗茨·约瑟夫·海顿", "ハイドン"],
  ["Franz Schubert", "Schubert, Franz", "Romantic", 1797, 1828, "Schubert", "舒伯特", "弗朗茨·舒伯特", "弗朗茨舒伯特", "シューベルト"],
  ["Johannes Brahms", "Brahms, Johannes", "Romantic", 1833, 1897, "Brahms", "勃拉姆斯", "布拉姆斯", "约翰内斯·勃拉姆斯", "约翰内斯勃拉姆斯", "ブラームス"],
  ["Frédéric Chopin", "Chopin, Frédéric", "Romantic", 1810, 1849, "Frederic Chopin", "Chopin", "肖邦", "萧邦", "弗雷德里克·肖邦", "弗雷德里克肖邦", "弗里德里克·肖邦", "ショパン", "Fryderyk Chopin"],
  ["Robert Schumann", "Schumann, Robert", "Romantic", 1810, 1856, "Schumann", "舒曼", "罗伯特·舒曼", "罗伯特舒曼", "シューマン"],
  ["Franz Liszt", "Liszt, Franz", "Romantic", 1811, 1886, "Liszt", "李斯特", "弗朗茨·李斯特", "弗朗茨李斯特", "リスト"],
  ["Pyotr Ilyich Tchaikovsky", "Tchaikovsky, Pyotr Ilyich", "Romantic", 1840, 1893, "Peter Ilyich Tchaikovsky", "Piotr Ilitch Tchaïkovski", "Pjotr Iljitsch Tschaikowski", "Tschaikowsky", "Tchaikovsky", "柴可夫斯基", "柴科夫斯基", "彼得·伊里奇·柴可夫斯基", "彼得伊里奇柴可夫斯基", "彼得·伊里奇·柴科夫斯基", "チャイコフスキー"],
  ["Gustav Mahler", "Mahler, Gustav", "Romantic", 1860, 1911, "Mahler", "马勒", "古斯塔夫·马勒", "古斯塔夫马勒", "マーラー"],
  ["Anton Bruckner", "Bruckner, Anton", "Romantic", 1824, 1896, "Bruckner", "布鲁克纳", "安东·布鲁克纳", "安东布鲁克纳", "ブルックナー"],
  ["Richard Wagner", "Wagner, Richard", "Romantic", 1813, 1883, "Wagner", "瓦格纳", "理查德·瓦格纳", "理查德瓦格纳", "理查·瓦格纳", "ワーグナー"],
  ["Richard Strauss", "Strauss, Richard", "Romantic", 1864, 1949, "R. Strauss", "理查·施特劳斯", "理查德·施特劳斯", "理查德施特劳斯", "理查施特劳斯", "R.シュトラウス", "リヒャルト・シュトラウス"],
  ["Johann Strauss II", "Strauss, Johann II", "Romantic", 1825, 1899, "Johann Strauss", "约翰·施特劳斯", "小约翰·施特劳斯", "约翰施特劳斯", "ヨハン・シュトラウス"],
  ["Antonio Vivaldi", "Vivaldi, Antonio", "Baroque", 1678, 1741, "Vivaldi", "维瓦尔第", "安东尼奥·维瓦尔第", "安东尼奥维瓦尔第", "ヴィヴァルディ"],
  ["George Frideric Handel", "Handel, George Frideric", "Baroque", 1685, 1759, "Georg Friedrich Händel", "Haendel", "Handel", "Händel", "亨德尔", "韩德尔", "格奥尔格·弗里德里希·亨德尔", "格奥尔格弗里德里希亨德尔", "乔治·弗里德里希·亨德尔", "ヘンデル"],
  ["Claude Debussy", "Debussy, Claude", "20th Century", 1862, 1918, "Debussy", "德彪西", "克劳德·德彪西", "克劳德德彪西", "ドビュッシー"],
  ["Maurice Ravel", "Ravel, Maurice", "20th Century", 1875, 1937, "Ravel", "拉威尔", "莫里斯·拉威尔", "莫里斯拉威尔", "ラヴェル"],
  ["Sergei Rachmaninoff", "Rachmaninoff, Sergei", "Romantic", 1873, 1943, "Sergei Rachmaninov", "Sergej Rachmaninow", "Rachmaninoff", "Rachmaninov", "拉赫玛尼诺夫", "谢尔盖·拉赫玛尼诺夫", "谢尔盖拉赫玛尼诺夫", "ラフマニノフ"],
  ["Sergei Prokofiev", "Prokofiev, Sergei", "20th Century", 1891, 1953, "Serge Prokofiev", "Sergej Prokofjew", "Prokofieff", "Prokofiev", "普罗科菲耶夫", "谢尔盖·普罗科菲耶夫", "谢尔盖普罗科菲耶夫", "プロコフィエフ"],
  ["Dmitri Shostakovich", "Shostakovich, Dmitri", "20th Century", 1906, 1975, "Dmitri Schostakowitsch", "Dimitri Chostakovitch", "Shostakovich", "肖斯塔科维奇", "德米特里·肖斯塔科维奇", "德米特里肖斯塔科维奇", "ショスタコーヴィチ"],
  ["Igor Stravinsky", "Stravinsky, Igor", "20th Century", 1882, 1971, "Igor Strawinsky", "Stravinsky", "斯特拉文斯基", "伊戈尔·斯特拉文斯基", "伊戈尔斯特拉文斯基", "ストラヴィンスキー"],
  ["Antonín Dvořák", "Dvořák, Antonín", "Romantic", 1841, 1904, "Antonin Dvorak", "Dvorak", "Dvořák", "德沃夏克", "安东宁·德沃夏克", "安东宁德沃夏克", "ドヴォルザーク"],
  ["Felix Mendelssohn", "Mendelssohn, Felix", "Romantic", 1809, 1847, "Felix Mendelssohn Bartholdy", "Mendelssohn", "门德尔松", "费利克斯·门德尔松", "费利克斯门德尔松", "メンデルスゾーン"],
  ["Hector Berlioz", "Berlioz, Hector", "Romantic", 1803, 1869, "Berlioz", "柏辽兹", "埃克托·柏辽兹", "埃克托柏辽兹", "ベルリオーズ"],
  ["Giuseppe Verdi", "Verdi, Giuseppe", "Romantic", 1813, 1901, "Verdi", "威尔第", "朱塞佩·威尔第", "朱塞佩威尔第", "ヴェルディ"],
  ["Giacomo Puccini", "Puccini, Giacomo", "Romantic", 1858, 1924, "Puccini", "普契尼", "贾科莫·普契尼", "贾科莫普契尼", "プッチーニ"],
  ["Gioachino Rossini", "Rossini, Gioachino", "Romantic", 1792, 1868, "Rossini", "罗西尼", "焦阿基诺·罗西尼", "ロッシーニ"],
  ["Gaetano Donizetti", "Donizetti, Gaetano", "Romantic", 1797, 1848, "Donizetti", "多尼采蒂", "加埃塔诺·多尼采蒂", "ドニゼッティ"],
  ["Vincenzo Bellini", "Bellini, Vincenzo", "Romantic", 1801, 1835, "Bellini", "贝利尼", "文森佐·贝利尼", "ベッリーニ"],
  ["Georges Bizet", "Bizet, Georges", "Romantic", 1838, 1875, "Bizet", "比才", "乔治·比才", "ビゼー"],
  ["Camille Saint-Saëns", "Saint-Saëns, Camille", "Romantic", 1835, 1921, "Camille Saint-Saens", "Saint-Saens", "圣桑", "卡米尔·圣桑", "卡米尔圣桑", "サン＝サーンス"],
  ["Gabriel Fauré", "Fauré, Gabriel", "Romantic", 1845, 1924, "Gabriel Faure", "Faure", "福雷", "加布里埃尔·福雷", "加布里埃尔福雷", "フォーレ"],
  ["César Franck", "Franck, César", "Romantic", 1822, 1890, "Cesar Franck", "Franck", "弗兰克", "塞萨尔·弗兰克", "フランク"],
  ["Jean Sibelius", "Sibelius, Jean", "Romantic", 1865, 1957, "Sibelius", "西贝柳斯", "让·西贝柳斯", "让西贝柳斯", "シベリウス"],
  ["Edvard Grieg", "Grieg, Edvard", "Romantic", 1843, 1907, "Grieg", "格里格", "爱德华·格里格", "爱德华格里格", "グリーグ"],
  ["Béla Bartók", "Bartók, Béla", "20th Century", 1881, 1945, "Bela Bartok", "Bartok", "巴托克", "贝拉·巴托克", "バルトーク"],
  ["Zoltán Kodály", "Kodály, Zoltán", "20th Century", 1882, 1967, "Zoltan Kodaly", "Kodaly", "柯达伊", "佐尔坦·柯达伊", "コダーイ"],
  ["Leoš Janáček", "Janáček, Leoš", "20th Century", 1854, 1928, "Leos Janacek", "Janacek", "雅纳切克", "莱奥什·雅纳切克", "ヤナーチェク"],
  ["Bedřich Smetana", "Smetana, Bedřich", "Romantic", 1824, 1884, "Bedrich Smetana", "Smetana", "斯美塔那", "贝德里赫·斯美塔那", "スメタナ"],
  ["Edward Elgar", "Elgar, Edward", "Romantic", 1857, 1934, "Elgar", "埃尔加", "爱德华·埃尔加", "爱德华埃尔加", "エルガー"],
  ["Ralph Vaughan Williams", "Vaughan Williams, Ralph", "20th Century", 1872, 1958, "Vaughan Williams", "沃恩·威廉姆斯", "ヴォーン・ウィリアムズ"],
  ["Benjamin Britten", "Britten, Benjamin", "20th Century", 1913, 1976, "Britten", "布里顿", "ブリテン"],
  ["Gustav Holst", "Holst, Gustav", "20th Century", 1874, 1934, "Holst", "霍尔斯特", "ホルスト"],
  ["Henry Purcell", "Purcell, Henry", "Baroque", 1659, 1695, "Purcell", "珀塞尔", "パーセル"],
  ["Claudio Monteverdi", "Monteverdi, Claudio", "Baroque", 1567, 1643, "Monteverdi", "蒙特威尔第", "モンテヴェルディ"],
  ["Domenico Scarlatti", "Scarlatti, Domenico", "Baroque", 1685, 1757, "D. Scarlatti", "Scarlatti", "斯卡拉蒂", "スカルラッティ"],
  ["Arcangelo Corelli", "Corelli, Arcangelo", "Baroque", 1653, 1713, "Corelli", "科雷利", "コレッリ"],
  ["Georg Philipp Telemann", "Telemann, Georg Philipp", "Baroque", 1681, 1767, "Telemann", "泰勒曼", "テレマン"],
  ["Carl Philipp Emanuel Bach", "Bach, Carl Philipp Emanuel", "Classical", 1714, 1788, "C. P. E. Bach", "C.P.E. Bach", "C.P.E.巴赫"],
  ["Christoph Willibald Gluck", "Gluck, Christoph Willibald", "Classical", 1714, 1787, "Gluck", "格鲁克", "グルック"],
  ["Luigi Boccherini", "Boccherini, Luigi", "Classical", 1743, 1805, "Boccherini", "博凯里尼", "ボッケリーニ"],
  ["Niccolò Paganini", "Paganini, Niccolò", "Romantic", 1782, 1840, "Niccolo Paganini", "Paganini", "帕格尼尼", "パガニーニ"],
  ["Carl Maria von Weber", "Weber, Carl Maria von", "Romantic", 1786, 1826, "Weber", "韦伯", "ウェーバー"],
  ["Modest Mussorgsky", "Mussorgsky, Modest", "Romantic", 1839, 1881, "Modeste Moussorgski", "Modest Mussorgski", "Mussorgsky", "穆索尔斯基", "ムソルグスキー"],
  ["Nikolai Rimsky-Korsakov", "Rimsky-Korsakov, Nikolai", "Romantic", 1844, 1908, "Rimsky-Korsakov", "Rimski-Korsakow", "里姆斯基-科萨科夫", "リムスキー＝コルサコフ"],
  ["Alexander Borodin", "Borodin, Alexander", "Romantic", 1833, 1887, "Borodin", "鲍罗丁", "ボロディン"],
  ["Alexander Scriabin", "Scriabin, Alexander", "Romantic", 1872, 1915, "Alexander Skrjabin", "Scriabin", "斯克里亚宾", "スクリャービン"],
  ["Mikhail Glinka", "Glinka, Mikhail", "Romantic", 1804, 1857, "Glinka", "格林卡", "グリンカ"],
  ["Aram Khachaturian", "Khachaturian, Aram", "20th Century", 1903, 1978, "Khachaturian", "哈恰图良", "ハチャトゥリアン"],
  ["Alfred Schnittke", "Schnittke, Alfred", "20th Century", 1934, 1998, "Schnittke", "施尼特凯", "シュニトケ"],
  ["Arvo Pärt", "Pärt, Arvo", "Contemporary", 1935, undefined, "Arvo Part", "帕特", "ペルト"],
  ["Arnold Schoenberg", "Schoenberg, Arnold", "20th Century", 1874, 1951, "Arnold Schönberg", "Schoenberg", "勋伯格", "シェーンベルク"],
  ["Alban Berg", "Berg, Alban", "20th Century", 1885, 1935, "Berg", "贝尔格", "ベルク"],
  ["Anton Webern", "Webern, Anton", "20th Century", 1883, 1945, "Webern", "韦伯恩", "ウェーベルン"],
  ["Paul Hindemith", "Hindemith, Paul", "20th Century", 1895, 1963, "Hindemith", "欣德米特", "ヒンデミット"],
  ["Olivier Messiaen", "Messiaen, Olivier", "20th Century", 1908, 1992, "Messiaen", "梅西安", "メシアン"],
  ["Francis Poulenc", "Poulenc, Francis", "20th Century", 1899, 1963, "Poulenc", "普朗克", "プーランク"],
  ["Erik Satie", "Satie, Erik", "20th Century", 1866, 1925, "Satie", "萨蒂", "埃里克·萨蒂", "埃里克萨蒂", "サティ"],
  ["Jules Massenet", "Massenet, Jules", "Romantic", 1842, 1912, "Massenet", "马斯涅", "マスネ"],
  ["Charles Gounod", "Gounod, Charles", "Romantic", 1818, 1893, "Gounod", "古诺", "グノー"],
  ["Jacques Offenbach", "Offenbach, Jacques", "Romantic", 1819, 1880, "Offenbach", "奥芬巴赫", "オッフェンバック"],
  ["Léo Delibes", "Delibes, Léo", "Romantic", 1836, 1891, "Leo Delibes", "Delibes", "德里布", "ドリーブ"],
  ["Édouard Lalo", "Lalo, Édouard", "Romantic", 1823, 1892, "Edouard Lalo", "Lalo", "拉罗", "ラロ"],
  ["Ernest Chausson", "Chausson, Ernest", "Romantic", 1855, 1899, "Chausson", "肖松", "ショーソン"],
  ["Paul Dukas", "Dukas, Paul", "20th Century", 1865, 1935, "Dukas", "杜卡斯", "デュカス"],
  ["Jean-Philippe Rameau", "Rameau, Jean-Philippe", "Baroque", 1683, 1764, "Rameau", "拉莫", "ラモー"],
  ["François Couperin", "Couperin, François", "Baroque", 1668, 1733, "Francois Couperin", "Couperin", "库普兰", "クープラン"],
  ["Jean-Baptiste Lully", "Lully, Jean-Baptiste", "Baroque", 1632, 1687, "Lully", "吕利", "リュリ"],
  ["Carl Nielsen", "Nielsen, Carl", "20th Century", 1865, 1931, "Nielsen", "尼尔森", "ニールセン"],
  ["Max Bruch", "Bruch, Max", "Romantic", 1838, 1920, "Bruch", "布鲁赫", "ブルッフ"],
  ["Max Reger", "Reger, Max", "Romantic", 1873, 1916, "Reger", "雷格", "レーガー"],
  ["Carl Orff", "Orff, Carl", "20th Century", 1895, 1982, "Orff", "奥尔夫", "オルフ"],
  ["Kurt Weill", "Weill, Kurt", "20th Century", 1900, 1950, "Weill", "魏尔", "ヴァイル"],
  ["Ottorino Respighi", "Respighi, Ottorino", "20th Century", 1879, 1936, "Respighi", "雷斯皮基", "レスピーギ"],
  ["Tomaso Albinoni", "Albinoni, Tomaso", "Baroque", 1671, 1751, "Albinoni", "阿尔比诺尼", "アルビノーニ"],
  ["Giovanni Pierluigi da Palestrina", "Palestrina, Giovanni Pierluigi da", "Renaissance", 1525, 1594, "Palestrina", "帕莱斯特里纳", "パレストリーナ"],
  ["William Byrd", "Byrd, William", "Renaissance", 1543, 1623, "Byrd", "伯德", "バード"],
  ["Thomas Tallis", "Tallis, Thomas", "Renaissance", 1505, 1585, "Tallis", "塔利斯", "タリス"],
  ["Josquin des Prez", "Josquin des Prez", "Renaissance", 1450, 1521, "Josquin", "若斯坎", "ジョスカン"],
  ["Heinrich Schütz", "Schütz, Heinrich", "Baroque", 1585, 1672, "Heinrich Schutz", "Schütz", "许茨", "シュッツ"],
  ["Dieterich Buxtehude", "Buxtehude, Dieterich", "Baroque", 1637, 1707, "Buxtehude", "布克斯特胡德", "ブクステフーデ"],
  ["Johann Pachelbel", "Pachelbel, Johann", "Baroque", 1653, 1706, "Pachelbel", "帕赫贝尔", "パッヘルベル"],
  ["Isaac Albéniz", "Albéniz, Isaac", "Romantic", 1860, 1909, "Isaac Albeniz", "Albeniz", "阿尔贝尼茨", "アルベニス"],
  ["Enrique Granados", "Granados, Enrique", "Romantic", 1867, 1916, "Granados", "格拉纳多斯", "グラナドス"],
  ["Manuel de Falla", "Falla, Manuel de", "20th Century", 1876, 1946, "Falla", "法雅", "曼努埃尔·德·法雅", "曼努埃尔德法雅", "ファリャ"],
  ["Joaquín Rodrigo", "Rodrigo, Joaquín", "20th Century", 1901, 1999, "Joaquin Rodrigo", "Rodrigo", "罗德里戈", "ロドリーゴ"],
  ["Pablo de Sarasate", "Sarasate, Pablo de", "Romantic", 1844, 1908, "Sarasate", "萨拉萨蒂", "サラサーテ"],
  ["Aaron Copland", "Copland, Aaron", "20th Century", 1900, 1990, "Copland", "科普兰", "コープランド"],
  ["George Gershwin", "Gershwin, George", "20th Century", 1898, 1937, "Gershwin", "格什温", "ガーシュウィン"],
  ["Leonard Bernstein", "Bernstein, Leonard", "20th Century", 1918, 1990, "Bernstein", "伯恩斯坦", "バーンスタイン"],
  ["Samuel Barber", "Barber, Samuel", "20th Century", 1910, 1981, "Barber", "巴伯", "バーバー"],
  ["Charles Ives", "Ives, Charles", "20th Century", 1874, 1954, "Ives", "艾夫斯", "アイヴズ"],
  ["Philip Glass", "Glass, Philip", "Contemporary", 1937, undefined, "格拉斯", "フィリップ・グラス"],
  ["Steve Reich", "Reich, Steve", "Contemporary", 1936, undefined, "赖希", "スティーヴ・ライヒ"],
  ["John Adams", "Adams, John", "Contemporary", 1947, undefined, "约翰·亚当斯", "ジョン・アダムズ"],
  ["Astor Piazzolla", "Piazzolla, Astor", "20th Century", 1921, 1992, "Piazzolla", "皮亚佐拉", "ピアソラ"],
  ["Heitor Villa-Lobos", "Villa-Lobos, Heitor", "20th Century", 1887, 1959, "Villa-Lobos", "维拉-罗伯斯", "ヴィラ＝ロボス"],
  ["Toru Takemitsu", "Takemitsu, Toru", "20th Century", 1930, 1996, "武满彻", "武満徹"],
  ["Karol Szymanowski", "Szymanowski, Karol", "20th Century", 1882, 1937, "Szymanowski", "席曼诺夫斯基", "シマノフスキ"],
  ["Witold Lutosławski", "Lutosławski, Witold", "20th Century", 1913, 1994, "Witold Lutoslawski", "Lutoslawski", "卢托斯瓦夫斯基", "ルトスワフスキ"],
  ["Krzysztof Penderecki", "Penderecki, Krzysztof", "Contemporary", 1933, 2020, "Penderecki", "潘德列茨基", "ペンデレツキ"],
  ["Henryk Górecki", "Górecki, Henryk", "Contemporary", 1933, 2010, "Henryk Gorecki", "Gorecki", "戈雷茨基", "グレツキ"],
  ["György Ligeti", "Ligeti, György", "20th Century", 1923, 2006, "Gyorgy Ligeti", "Ligeti", "利盖蒂", "リゲティ"],
  ["Pierre Boulez", "Boulez, Pierre", "20th Century", 1925, 2016, "Boulez", "布列兹", "ブーレーズ"],
  ["Karlheinz Stockhausen", "Stockhausen, Karlheinz", "20th Century", 1928, 2007, "Stockhausen", "施托克豪森", "シュトックハウゼン"],
  ["Luciano Berio", "Berio, Luciano", "20th Century", 1925, 2003, "Berio", "贝里奥", "ベリオ"],
  ["Bohuslav Martinů", "Martinů, Bohuslav", "20th Century", 1890, 1959, "Bohuslav Martinu", "Martinu", "马尔蒂努", "マルティヌー"],
  ["Alexander Glazunov", "Glazunov, Alexander", "Romantic", 1865, 1936, "Glazunov", "格拉祖诺夫", "グラズノフ"],
  ["Nikolai Medtner", "Medtner, Nikolai", "Romantic", 1880, 1951, "Medtner", "梅特纳", "メトネル"],
  ["Mily Balakirev", "Balakirev, Mily", "Romantic", 1837, 1910, "Balakirev", "巴拉基列夫", "バラキレフ"],
  ["Henryk Wieniawski", "Wieniawski, Henryk", "Romantic", 1835, 1880, "Wieniawski", "维尼亚夫斯基", "ヴィエニャフスキ"],
  ["Fritz Kreisler", "Kreisler, Fritz", "20th Century", 1875, 1962, "Kreisler", "克莱斯勒", "クライスラー"],
  ["Clara Schumann", "Schumann, Clara", "Romantic", 1819, 1896, "克拉拉·舒曼", "クララ・シューマン"],
  ["Fanny Mendelssohn", "Mendelssohn, Fanny", "Romantic", 1805, 1847, "范妮·门德尔松", "ファニー・メンデルスゾーン"],
  ["Hildegard von Bingen", "Hildegard von Bingen", "Medieval", 1098, 1179, "宾根的希尔德加德", "ヒルデガルト・フォン・ビンゲン"],
  ["Giovanni Battista Pergolesi", "Pergolesi, Giovanni Battista", "Baroque", 1710, 1736, "Pergolesi", "佩尔戈莱西", "ペルゴレージ"],
  ["Muzio Clementi", "Clementi, Muzio", "Classical", 1752, 1832, "Clementi", "克莱门蒂", "クレメンティ"],
  ["Johann Nepomuk Hummel", "Hummel, Johann Nepomuk", "Classical", 1778, 1837, "Hummel", "胡梅尔", "フンメル"],
  ["Carl Czerny", "Czerny, Carl", "Romantic", 1791, 1857, "Czerny", "车尔尼", "卡尔·车尔尼", "卡尔车尔尼", "ツェルニー"],
  ["Ferruccio Busoni", "Busoni, Ferruccio", "20th Century", 1866, 1924, "Busoni", "布索尼", "ブゾーニ"],
  ["Erich Wolfgang Korngold", "Korngold, Erich Wolfgang", "20th Century", 1897, 1957, "Korngold", "科恩戈尔德", "コルンゴルト"],
  ["Alexander Zemlinsky", "Zemlinsky, Alexander", "20th Century", 1871, 1942, "Zemlinsky", "策姆林斯基", "ツェムリンスキー"],
  ["Franz Schreker", "Schreker, Franz", "20th Century", 1878, 1934, "Schreker", "施雷克尔", "シュレーカー"],
  ["Mieczysław Weinberg", "Weinberg, Mieczysław", "20th Century", 1919, 1996, "Mieczyslaw Weinberg", "Weinberg", "温伯格", "ヴァインベルク"],
  ["George Enescu", "Enescu, George", "20th Century", 1881, 1955, "Enescu", "埃内斯库", "エネスク"],
  ["Tan Dun", "Tan, Dun", "Contemporary", 1957, undefined, "谭盾", "譚盾", "タン・ドゥン"],
];

export const COMPOSER_DICTIONARY: readonly ComposerDictEntry[] = RAW_COMPOSERS.map(
  ([name, sortName, period, birthYear, deathYear, ...aliases]) => ({
    name,
    sortName,
    period,
    birthYear,
    deathYear,
    aliases: [name, sortName, ...aliases],
  }),
);

const COMPOSER_INFO_LOOKUP = new Map<string, ComposerDictEntry>();
const CHINESE_SURNAME_CANDIDATES = new Map<string, ComposerDictEntry | null>();
const AMBIGUOUS_CJK_SURNAMES = new Set(["巴赫", "施特劳斯", "舒曼", "门德尔松", "斯卡拉蒂"]);

const registerComposerKey = (raw: string, entry: ComposerDictEntry): void => {
  const spaced = normalizeSearchText(raw);
  if (spaced) COMPOSER_INFO_LOOKUP.set(spaced, entry);
  const compact = normalizeComposerLookupKey(raw);
  if (compact) COMPOSER_INFO_LOOKUP.set(compact, entry);
};

for (const entry of COMPOSER_DICTIONARY) {
  for (const alias of entry.aliases) {
    registerComposerKey(alias, entry);
    if (!alias.includes(",")) {
      const words = alias.split(/\s+/);
      if (words.length >= 2) {
        const lastFirst = `${words[words.length - 1]}, ${words.slice(0, -1).join(" ")}`;
        const spaced = normalizeSearchText(lastFirst);
        if (spaced && !COMPOSER_INFO_LOOKUP.has(spaced)) {
          COMPOSER_INFO_LOOKUP.set(spaced, entry);
        }
        const compact = normalizeComposerLookupKey(lastFirst);
        if (compact && !COMPOSER_INFO_LOOKUP.has(compact)) {
          COMPOSER_INFO_LOOKUP.set(compact, entry);
        }
      }
    }
    const trimmedAlias = alias.trim();
    if (
      /^[\u4e00-\u9fff]{2,6}$/.test(trimmedAlias) &&
      !AMBIGUOUS_CJK_SURNAMES.has(trimmedAlias)
    ) {
      const existing = CHINESE_SURNAME_CANDIDATES.get(trimmedAlias);
      if (existing === undefined) {
        CHINESE_SURNAME_CANDIDATES.set(trimmedAlias, entry);
      } else if (existing !== entry) {
        CHINESE_SURNAME_CANDIDATES.set(trimmedAlias, null);
      }
    }
  }
}

export const lookupComposerInfo = (raw: string | undefined): ComposerDictEntry | undefined => {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  const directSpaced = COMPOSER_INFO_LOOKUP.get(normalizeSearchText(trimmed));
  if (directSpaced) return directSpaced;
  const directCompact = COMPOSER_INFO_LOOKUP.get(normalizeComposerLookupKey(trimmed));
  if (directCompact) return directCompact;

  if (trimmed.includes(",")) {
    const [last, ...rest] = trimmed.split(",").map((part) => part.trim());
    if (last && rest.length > 0) {
      const flipped = `${rest.join(" ")} ${last}`;
      const match =
        COMPOSER_INFO_LOOKUP.get(normalizeSearchText(flipped)) ??
        COMPOSER_INFO_LOOKUP.get(normalizeComposerLookupKey(flipped));
      if (match) return match;
    }
  }

  // 多段中文音译（如 "路德维希・凡・贝多芬"）在全名未命中时按无歧义末段姓氏回退
  const cjkSegments = trimmed
    .split(/[・·•．‧.\s]+/)
    .map((segment) => segment.trim())
    .filter(Boolean);
  if (
    cjkSegments.length >= 2 &&
    cjkSegments.every((segment) => /^[\u4e00-\u9fff]+$/.test(segment))
  ) {
    const surname = cjkSegments[cjkSegments.length - 1]!;
    const unique = CHINESE_SURNAME_CANDIDATES.get(surname);
    if (unique) return unique;
  }

  return undefined;
};

export const canonicalizeComposer = (raw: string | undefined): string | undefined =>
  lookupComposerInfo(raw)?.name;

export const isKnownClassicalComposer = (raw?: string): boolean =>
  lookupComposerInfo(raw) !== undefined;

const ORCHESTRA_PATTERN =
  /\b(?:orchestra|orchester|orchestre|philharmonic|philharmoniker|philharmonia|sinfonieorchester|symphonieorchester|staatskapelle|gewandhausorchester|concertgebouw|symphony|sinfonietta|rundfunkorchester|kammerorchester)\b|交响乐团|爱乐乐团|管弦乐团|交響楽団|フィルハーモニー/i;

const ENSEMBLE_PATTERN =
  /\b(?:quartet|quartett|quatuor|trio|quintet|quintett|sextet|octet|ensemble|consort|choir|chorus|chor|chœur|choeur|singers|soloists|collegium|camerata|academy\s+of|players|baroque|musici|virtuosi|capella|kapelle|band)\b|四重奏|三重奏|五重奏|室内乐团|合唱团|室内合奏团|合奏团|カルテット|クァルテット/i;

export const classifyEnsembleHeuristic = (name: string): "orchestra" | "ensemble" | null => {
  if (!name.trim()) return null;
  if (ORCHESTRA_PATTERN.test(name)) return "orchestra";
  if (ENSEMBLE_PATTERN.test(name)) return "ensemble";
  return null;
};

export const computePersonSortName = (name: string): string => {
  const dict = lookupComposerInfo(name);
  if (dict) return dict.sortName;
  const trimmed = name.trim();
  if (!trimmed) return "";
  if (trimmed.includes(",") || classifyEnsembleHeuristic(trimmed)) return trimmed;
  if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(trimmed)) return trimmed;
  const words = trimmed.split(/\s+/);
  if (words.length < 2) return trimmed;
  const last = words[words.length - 1]!;
  return `${last}, ${words.slice(0, -1).join(" ")}`;
};

export const parsePerformerRoleText = (
  raw: string,
): { name: string; instrument?: string; explicitRole?: ClassicalPersonRole } => {
  const trimmed = raw.trim();
  const parenMatch = /^(.+?)\s*\(([^()]+)\)\s*$/.exec(trimmed);
  if (!parenMatch) {
    const ensembleKind = classifyEnsembleHeuristic(trimmed);
    return { name: trimmed, explicitRole: ensembleKind ?? undefined };
  }
  const name = parenMatch[1]!.trim();
  const roleText = parenMatch[2]!.trim();
  const lower = roleText.toLowerCase();
  if (/conductor|dirigent|chef\s+d['’]orchestre|指挥|指揮/.test(lower)) {
    return { name, explicitRole: "conductor" };
  }
  if (/composer|komponist|compositeur|作曲/.test(lower)) {
    return { name, explicitRole: "composer" };
  }
  if (/orchestra|orchester|philharmon|交响|管弦|爱乐/.test(lower)) {
    return { name, explicitRole: "orchestra" };
  }
  if (/ensemble|choir|chorus|quartet|trio|quintet|合唱|室内乐|重奏/.test(lower)) {
    return { name, explicitRole: "ensemble" };
  }
  return { name, instrument: roleText, explicitRole: "soloist" };
};

const FORM_GENRE_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:piano\s+concerto|klavierkonzert|concerto\s+pour\s+piano)\b|钢琴协奏曲/i, "Piano Concerto"],
  [/\b(?:violin\s+concerto|violinkonzert|concerto\s+pour\s+violon)\b|小提琴协奏曲/i, "Violin Concerto"],
  [/\b(?:cello\s+concerto|violoncellokonzert|cellokonzert)\b|大提琴协奏曲/i, "Cello Concerto"],
  [/\b(?:concerto|konzert)\b|协奏曲/i, "Concerto"],
  [/\b(?:symphony|sinfonie|symphonie|sinfonia)\b|交响曲/i, "Symphony"],
  [/\b(?:string\s+quartet|streichquartett|quatuor\s+[àa]\s+cordes)\b|弦乐四重奏/i, "String Quartet"],
  [/\b(?:piano\s+sonata|klaviersonate|sonate\s+pour\s+piano)\b|钢琴奏鸣曲/i, "Piano Sonata"],
  [/\b(?:violin\s+sonata|violinsonate)\b|小提琴奏鸣曲/i, "Violin Sonata"],
  [/\b(?:cello\s+sonata|cellosonate)\b|大提琴奏鸣曲/i, "Cello Sonata"],
  [/\b(?:sonata|sonate)\b|奏鸣曲/i, "Sonata"],
  [/\b(?:requiem)\b|安魂曲/i, "Requiem"],
  [/\b(?:mass|messe|missa)\b|弥撒/i, "Mass"],
  [/\b(?:cantata|kantate)\b|康塔塔/i, "Cantata"],
  [/\b(?:oratorio|oratorium)\b|清唱剧/i, "Oratorio"],
  [/\b(?:opera|oper|opéra)\b|歌剧/i, "Opera"],
  [/\b(?:overture|ouvertüre|ouverture)\b|序曲/i, "Overture"],
  [/\b(?:variations|variationen)\b|变奏曲/i, "Variations"],
  [/\b(?:partita)\b|帕蒂塔|组曲/i, "Partita"],
  [/\b(?:suite)\b|组曲/i, "Suite"],
  [/\b(?:nocturne)\b|夜曲/i, "Nocturne"],
  [/\b(?:[ée]tude|etüde)\b|练习曲/i, "Étude"],
  [/\b(?:ballade)\b|叙事曲/i, "Ballade"],
  [/\b(?:prelude|prélude|präludium)\b|前奏曲/i, "Prelude"],
  [/\b(?:quintet|quartet|trio|sextet|octet|chamber)\b|四重奏|三重奏|五重奏|室内乐/i, "Chamber"],
];

export const inferWorkFormGenre = (title: string | undefined): string | undefined => {
  if (!title) return undefined;
  for (const [pattern, label] of FORM_GENRE_RULES) {
    if (pattern.test(title)) return label;
  }
  return undefined;
};

const CLASSICAL_GENRE_PATTERN =
  /\b(?:classical|baroque|romantic|renaissance|medieval|chamber|orchestral|symphony|symphonic|concerto|sonata|opera|choral|oratorio|cantata|lieder|requiem|mass|quartet|solo\s+piano|early\s+music|modern\s+classical|contemporary\s+classical|art\s+song|klassik)\b|古典|巴洛克|浪漫派|交响|协奏|奏鸣|室内乐|歌剧|合唱|安魂曲|弥撒|四重奏|クラシック/i;

export const isClassicalGenre = (genre?: string): boolean =>
  Boolean(genre && CLASSICAL_GENRE_PATTERN.test(genre));

const STRUCTURAL_MOVEMENT_MARKER =
  /^(?:[IVX]{1,5}(?:\.|(?=\s))|\d{1,2}\.(?:\s|$)|(?:No|Nr|Mov|Movement|Mvt|Act|Scene|Part|Parte|Section|Satz|Teil|Var|Variation)\.?[\s\dIVX]|第[一二三四五六七八九十\d]+[乐樂]章|第[一二三四五六七八九十\d]+[幕场場首部变變])/i;

const CLASSICAL_MOVEMENT_OPENING =
  /^(?:Allegro|Adagio|Andante|Andantino|Presto|Prestissimo|Vivace|Largo|Larghetto|Lento|Moderato|Scherzo|Menuetto|Minuet|Finale|Rondo|Prelude|Prélude|Fugue|Fuga|Toccata|Allemande|Courante|Sarabande|Gigue|Bourrée|Gavotte|Passepied|Siciliana|Aria|Recitative|Recitativo|Overture|Ouverture|Sinfonia|Kyrie|Gloria|Credo|Sanctus|Benedictus|Agnus\s+Dei|Dies\s+irae|Introitus|Lacrimosa|Offertorium|Intermezzo|Nocturne|Romanze|Romance|Tema|Theme|Cadenza|Coda|Grave|Maestoso|Molto|Poco|Assai)\b/i;

const splitTitlePrefixAndMovement = (
  title: string,
  allowTempoMarker: boolean,
): { prefix: string; movement: string; structural: boolean } | null => {
  const trimmed = title.trim();
  const delimiters = [": ", " - ", " – ", " — ", " / ", "："];
  let best: { prefix: string; movement: string; structural: boolean } | null = null;

  for (const delimiter of delimiters) {
    let searchFrom = 0;
    while (searchFrom < trimmed.length) {
      const idx = trimmed.indexOf(delimiter, searchFrom);
      if (idx <= 0) break;
      const prefix = trimmed.slice(0, idx).trim();
      const movement = trimmed.slice(idx + delimiter.length).trim();
      const structural = STRUCTURAL_MOVEMENT_MARKER.test(movement);
      const matched =
        structural || (allowTempoMarker && CLASSICAL_MOVEMENT_OPENING.test(movement));
      if (prefix.length >= 4 && movement.length >= 2 && matched) {
        if (!best || prefix.length < best.prefix.length) {
          best = { prefix, movement, structural };
        }
        break;
      }
      searchFrom = idx + delimiter.length;
    }
  }
  return best;
};

export const normalizeWorkTitleForMerge = (rawTitle: string, composerName?: string): string => {
  let working = rawTitle.trim();
  const split = splitTitlePrefixAndMovement(working, true);
  if (split) working = split.prefix;

  const colonIdx = working.indexOf(":");
  if (colonIdx > 0 && colonIdx < 40) {
    const prefix = working.slice(0, colonIdx).trim();
    if (
      lookupComposerInfo(prefix) ||
      (composerName && normalizeSearchText(prefix) === normalizeSearchText(composerName))
    ) {
      working = working.slice(colonIdx + 1).trim();
    }
  }

  return normalizeSearchText(working);
};

export const computeCanonicalPersonId = (rawName: string): string => {
  const dict = lookupComposerInfo(rawName);
  const key = dict
    ? `canonical:${normalizeSearchText(dict.name)}`
    : `name:${normalizeSearchText(rawName)}`;
  return `ppl_${createHash("sha256").update(key).digest("hex").slice(0, 16)}`;
};

export const computeWorkId = (
  composer: string | undefined,
  workTitle: string,
  catalogNumber?: string,
): string => {
  const canonicalComposer = canonicalizeComposer(composer) ?? composer?.trim() ?? "";
  const normComposer = normalizeSearchText(canonicalComposer);
  const parsedCatalog = parseCatalogParts(catalogNumber ?? workTitle);
  // 同一作曲家且存在作品编号（含 Op. 59 No. 1 等子编号）时按编号归一，实现跨专辑与盒装自动聚合
  if (normComposer && parsedCatalog) {
    const key = `${normComposer}\0cat\0${parsedCatalog.catalogSortKey}`;
    return `wk_${createHash("sha256").update(key).digest("hex").slice(0, 16)}`;
  }
  const normTitle = normalizeWorkTitleForMerge(workTitle, canonicalComposer);
  const normCatalog = parsedCatalog ? parsedCatalog.catalogSortKey : "";
  const key = `${normComposer}\0title\0${normTitle}\0${normCatalog}`;
  return `wk_${createHash("sha256").update(key).digest("hex").slice(0, 16)}`;
};

const trackHasClassicalSignal = (track: Track): boolean =>
  isClassicalGenre(track.genre) ||
  isKnownClassicalComposer(track.composer) ||
  track.artists.some((artist) => isKnownClassicalComposer(artist.name)) ||
  isKnownClassicalComposer(track.album?.artist) ||
  extractCatalogToken(track.title) !== undefined ||
  extractCatalogToken(track.workTitle) !== undefined ||
  extractCatalogToken(track.album?.name) !== undefined;

export const groupAlbumWorks = (
  tracks: Track[],
): { works: AlbumWorkGroup[]; hasClassicalGrouping: boolean } => {
  if (tracks.length === 0) return { works: [], hasClassicalGrouping: false };

  const albumHasClassicalSignal = tracks.some(trackHasClassicalSignal);
  const works: AlbumWorkGroup[] = [];
  let groupSeq = 0;

  let index = 0;
  while (index < tracks.length) {
    const first = tracks[index]!;
    const disc = first.disc ?? 1;

    const explicitWork = first.workTitle?.trim();
    if (explicitWork) {
      const normWork = normalizeSearchText(explicitWork);
      const normComposer = normalizeSearchText(
        canonicalizeComposer(first.composer) ?? first.composer ?? "",
      );
      const groupTracks: Track[] = [first];
      let cursor = index + 1;
      while (cursor < tracks.length) {
        const candidate = tracks[cursor]!;
        if ((candidate.disc ?? 1) !== disc) break;
        const candidateWork = candidate.workTitle?.trim();
        if (!candidateWork || normalizeSearchText(candidateWork) !== normWork) break;
        const candidateComposer = normalizeSearchText(
          canonicalizeComposer(candidate.composer) ?? candidate.composer ?? "",
        );
        if (normComposer && candidateComposer && candidateComposer !== normComposer) break;
        groupTracks.push(candidate);
        cursor++;
      }
      const catalog = groupTracks
        .map((t) => extractCatalogToken(t.workTitle) ?? extractCatalogToken(t.title))
        .find(Boolean);
      const composer = groupTracks.find((t) => t.composer?.trim())?.composer?.trim();
      const workId = computeWorkId(composer, explicitWork, catalog);
      groupSeq++;
      works.push({
        id: `${workId}_d${disc}_${groupSeq}`,
        workId,
        disc,
        composer,
        title: explicitWork,
        catalogNumber: catalog,
        trackIds: groupTracks.map((t) => t.id),
        durationMs: groupTracks.reduce((sum, t) => sum + t.duration, 0),
        source: "tag",
      });
      index = cursor;
      continue;
    }

    const parsedFirst = splitTitlePrefixAndMovement(
      first.title,
      albumHasClassicalSignal || extractCatalogToken(first.title) !== undefined,
    );
    if (parsedFirst) {
      const normPrefix = normalizeSearchText(parsedFirst.prefix);
      const allowTempo =
        albumHasClassicalSignal || extractCatalogToken(parsedFirst.prefix) !== undefined;
      const groupTracks: Track[] = [first];
      let allStructural = parsedFirst.structural;
      let cursor = index + 1;
      while (cursor < tracks.length) {
        const candidate = tracks[cursor]!;
        if ((candidate.disc ?? 1) !== disc || candidate.workTitle?.trim()) break;
        const parsedCandidate = splitTitlePrefixAndMovement(candidate.title, allowTempo);
        if (!parsedCandidate || normalizeSearchText(parsedCandidate.prefix) !== normPrefix) break;
        allStructural = allStructural && parsedCandidate.structural;
        groupTracks.push(candidate);
        cursor++;
      }

      const runHasClassicalContext = allowTempo || allStructural;
      if (groupTracks.length >= 2 && runHasClassicalContext) {
        const catalog = extractCatalogToken(parsedFirst.prefix);
        const composer =
          groupTracks.find((t) => t.composer?.trim())?.composer?.trim() ??
          groupTracks
            .flatMap((t) => t.artists.map((artist) => artist.name))
            .find((name) => isKnownClassicalComposer(name));
        const workId = computeWorkId(composer, parsedFirst.prefix, catalog);
        groupSeq++;
        works.push({
          id: `${workId}_d${disc}_${groupSeq}`,
          workId,
          disc,
          composer,
          title: parsedFirst.prefix,
          catalogNumber: catalog,
          trackIds: groupTracks.map((t) => t.id),
          durationMs: groupTracks.reduce((sum, t) => sum + t.duration, 0),
          source: "heuristic",
        });
        index = cursor;
        continue;
      }
    }

    index++;
  }

  const hasClassicalGrouping = works.some(
    (work) => work.source === "tag" || work.trackIds.length >= 2,
  );
  return { works, hasClassicalGrouping };
};
