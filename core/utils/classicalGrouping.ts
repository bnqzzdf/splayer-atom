import { createHash } from "node:crypto";
import type { AlbumWorkGroup } from "@shared/types/library";
import type { Track } from "@shared/types/player";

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

const CATALOG_PATTERN =
  /\b(Op\.?\s*\d+(?:\s*(?:No\.?|Nr\.?)\s*\d+)?[a-z]?|Op\.?\s*posth\.?(?:\s*\d+)?|BWV\s*\d+[a-z]?|KV?\.?\s*\d+[a-z]?|Hob\.?\s*[IVXLCDM]+[:.]\s*\d+[a-z]?|RV\s*\d+[a-z]?|D\.?\s*\d+[a-z]?|S\.?\s*\d+[a-z]?|WoO\s*\d+[a-z]?|HWV\s*\d+[a-z]?|TWV\s*\d+:\s*[A-Za-z0-9]+|Sz\.?\s*\d+[a-z]?|L\.?\s*\d+[a-z]?|Wq\.?\s*\d+[a-z]?|H\.?\s*\d+[a-z]?|TrV\s*\d+[a-z]?|WWV\s*\d+[a-z]?|BB\s*\d+[a-z]?|FP\s*\d+[a-z]?|JW\s*[IVXLCDM]+\/\d+|Anh\.?\s*\d+[a-z]?)\b/i;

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

const COMPOSER_ALIASES: ReadonlyArray<readonly [string, ...string[]]> = [
  ["Johann Sebastian Bach", "J. S. Bach", "J.S. Bach", "Bach", "巴赫", "约翰·塞巴斯蒂安·巴赫", "バッハ"],
  ["Ludwig van Beethoven", "Beethoven", "贝多芬", "路德维希·凡·贝多芬", "ベートーヴェン", "ベートーベン"],
  ["Wolfgang Amadeus Mozart", "W. A. Mozart", "W.A. Mozart", "Mozart", "莫扎特", "モーツァルト"],
  ["Joseph Haydn", "Franz Joseph Haydn", "Haydn", "海顿", "ハイドン"],
  ["Franz Schubert", "Schubert", "舒伯特", "シューベルト"],
  ["Johannes Brahms", "Brahms", "勃拉姆斯", "布拉姆斯", "ブラームス"],
  ["Frédéric Chopin", "Frederic Chopin", "Chopin", "肖邦", "萧邦", "ショパン"],
  ["Robert Schumann", "Schumann", "舒曼", "シューマン"],
  ["Franz Liszt", "Liszt", "李斯特", "リスト"],
  ["Pyotr Ilyich Tchaikovsky", "Peter Ilyich Tchaikovsky", "Tchaikovsky", "柴可夫斯基", "柴科夫斯基", "チャイコフスキー"],
  ["Gustav Mahler", "Mahler", "马勒", "マーラー"],
  ["Anton Bruckner", "Bruckner", "布鲁克纳", "ブルックナー"],
  ["Richard Wagner", "Wagner", "瓦格纳", "ワーグナー"],
  ["Richard Strauss", "R. Strauss", "理查·施特劳斯", "理查德·施特劳斯", "R.シュトラウス", "リヒャルト・シュトラウス"],
  ["Johann Strauss II", "Johann Strauss", "约翰·施特劳斯", "ヨハン・シュトラウス"],
  ["Antonio Vivaldi", "Vivaldi", "维瓦尔第", "ヴィヴァルディ"],
  ["George Frideric Handel", "Georg Friedrich Händel", "Handel", "Händel", "亨德尔", "韩德尔", "ヘンデル"],
  ["Claude Debussy", "Debussy", "德彪西", "ドビュッシー"],
  ["Maurice Ravel", "Ravel", "拉威尔", "ラヴェル"],
  ["Sergei Rachmaninoff", "Sergei Rachmaninov", "Rachmaninoff", "Rachmaninov", "拉赫玛尼诺夫", "ラフマニノフ"],
  ["Sergei Prokofiev", "Serge Prokofiev", "Prokofiev", "普罗科菲耶夫", "プロコフィエフ"],
  ["Dmitri Shostakovich", "Shostakovich", "肖斯塔科维奇", "ショスタコーヴィチ"],
  ["Igor Stravinsky", "Stravinsky", "斯特拉文斯基", "ストラヴィンスキー"],
  ["Antonín Dvořák", "Antonin Dvorak", "Dvorak", "Dvořák", "德沃夏克", "ドヴォルザーク"],
  ["Felix Mendelssohn", "Felix Mendelssohn Bartholdy", "Mendelssohn", "门德尔松", "メンデルスゾーン"],
  ["Hector Berlioz", "Berlioz", "柏辽兹", "ベルリオーズ"],
  ["Giuseppe Verdi", "Verdi", "威尔第", "ヴェルディ"],
  ["Giacomo Puccini", "Puccini", "普契尼", "プッチーニ"],
  ["Gioachino Rossini", "Rossini", "罗西尼", "ロッシーニ"],
  ["Gaetano Donizetti", "Donizetti", "多尼采蒂", "ドニゼッティ"],
  ["Vincenzo Bellini", "Bellini", "贝利尼", "ベッリーニ"],
  ["Georges Bizet", "Bizet", "比才", "ビゼー"],
  ["Camille Saint-Saëns", "Camille Saint-Saens", "Saint-Saens", "圣桑", "サン＝サーンス"],
  ["Gabriel Fauré", "Gabriel Faure", "Faure", "福雷", "フォーレ"],
  ["César Franck", "Cesar Franck", "Franck", "弗兰克", "フランク"],
  ["Jean Sibelius", "Sibelius", "西贝柳斯", "シベリウス"],
  ["Edvard Grieg", "Grieg", "格里格", "グリーグ"],
  ["Béla Bartók", "Bela Bartok", "Bartok", "巴托克", "バルトーク"],
  ["Zoltán Kodály", "Zoltan Kodaly", "Kodaly", "柯达伊", "コダーイ"],
  ["Leoš Janáček", "Leos Janacek", "Janacek", "雅纳切克", "ヤナーチェク"],
  ["Bedřich Smetana", "Bedrich Smetana", "Smetana", "斯美塔那", "スメタナ"],
  ["Edward Elgar", "Elgar", "埃尔加", "エルガー"],
  ["Ralph Vaughan Williams", "Vaughan Williams", "沃恩·威廉姆斯", "ヴォーン・ウィリアムズ"],
  ["Benjamin Britten", "Britten", "布里顿", "ブリテン"],
  ["Gustav Holst", "Holst", "霍尔斯特", "ホルスト"],
  ["Henry Purcell", "Purcell", "珀塞尔", "パーセル"],
  ["Claudio Monteverdi", "Monteverdi", "蒙特威尔第", "モンテヴェルディ"],
  ["Domenico Scarlatti", "D. Scarlatti", "Scarlatti", "斯卡拉蒂", "スカルラッティ"],
  ["Arcangelo Corelli", "Corelli", "科雷利", "コレッリ"],
  ["Georg Philipp Telemann", "Telemann", "泰勒曼", "テレマン"],
  ["Carl Philipp Emanuel Bach", "C. P. E. Bach", "C.P.E. Bach", "C.P.E.巴赫"],
  ["Christoph Willibald Gluck", "Gluck", "格鲁克", "グルック"],
  ["Luigi Boccherini", "Boccherini", "博凯里尼", "ボッケリーニ"],
  ["Niccolò Paganini", "Niccolo Paganini", "Paganini", "帕格尼尼", "パガニーニ"],
  ["Carl Maria von Weber", "Weber", "韦伯", "ウェーバー"],
  ["Modest Mussorgsky", "Mussorgsky", "穆索尔斯基", "ムソルグスキー"],
  ["Nikolai Rimsky-Korsakov", "Rimsky-Korsakov", "里姆斯基-科萨科夫", "リムスキー＝コルサコフ"],
  ["Alexander Borodin", "Borodin", "鲍罗丁", "ボロディン"],
  ["Alexander Scriabin", "Scriabin", "斯克里亚宾", "スクリャービン"],
  ["Mikhail Glinka", "Glinka", "格林卡", "グリンカ"],
  ["Aram Khachaturian", "Khachaturian", "哈恰图良", "ハチャトゥリアン"],
  ["Alfred Schnittke", "Schnittke", "施尼特凯", "シュニトケ"],
  ["Arvo Pärt", "Arvo Part", "帕特", "ペルト"],
  ["Arnold Schoenberg", "Arnold Schönberg", "Schoenberg", "勋伯格", "シェーンベルク"],
  ["Alban Berg", "Berg", "贝尔格", "ベルク"],
  ["Anton Webern", "Webern", "韦伯恩", "ウェーベルン"],
  ["Paul Hindemith", "Hindemith", "欣德米特", "ヒンデミット"],
  ["Olivier Messiaen", "Messiaen", "梅西安", "メシアン"],
  ["Francis Poulenc", "Poulenc", "普朗克", "プーランク"],
  ["Erik Satie", "Satie", "萨蒂", "サティ"],
  ["Jules Massenet", "Massenet", "马斯涅", "マスネ"],
  ["Charles Gounod", "Gounod", "古诺", "グノー"],
  ["Jacques Offenbach", "Offenbach", "奥芬巴赫", "オッフェンバック"],
  ["Léo Delibes", "Leo Delibes", "Delibes", "德里布", "ドリーブ"],
  ["Édouard Lalo", "Edouard Lalo", "Lalo", "拉罗", "ラロ"],
  ["Ernest Chausson", "Chausson", "肖松", "ショーソン"],
  ["Paul Dukas", "Dukas", "杜卡斯", "デュカス"],
  ["Jean-Philippe Rameau", "Rameau", "拉莫", "ラモー"],
  ["François Couperin", "Francois Couperin", "Couperin", "库普兰", "クープラン"],
  ["Jean-Baptiste Lully", "Lully", "吕利", "リュリ"],
  ["Carl Nielsen", "Nielsen", "尼尔森", "ニールセン"],
  ["Max Bruch", "Bruch", "布鲁赫", "ブルッフ"],
  ["Max Reger", "Reger", "雷格", "レーガー"],
  ["Carl Orff", "Orff", "奥尔夫", "オルフ"],
  ["Kurt Weill", "Weill", "魏尔", "ヴァイル"],
  ["Ottorino Respighi", "Respighi", "雷斯皮基", "レスピーギ"],
  ["Tomaso Albinoni", "Albinoni", "阿尔比诺尼", "アルビノーニ"],
  ["Giovanni Pierluigi da Palestrina", "Palestrina", "帕莱斯特里纳", "パレストリーナ"],
  ["William Byrd", "Byrd", "伯德", "バード"],
  ["Thomas Tallis", "Tallis", "塔利斯", "タリス"],
  ["Josquin des Prez", "Josquin", "若斯坎", "ジョスカン"],
  ["Heinrich Schütz", "Heinrich Schutz", "Schütz", "许茨", "シュッツ"],
  ["Dieterich Buxtehude", "Buxtehude", "布克斯特胡德", "ブクステフーデ"],
  ["Johann Pachelbel", "Pachelbel", "帕赫贝尔", "パッヘルベル"],
  ["Isaac Albéniz", "Isaac Albeniz", "Albeniz", "阿尔贝尼茨", "アルベニス"],
  ["Enrique Granados", "Granados", "格拉纳多斯", "グラナドス"],
  ["Manuel de Falla", "Falla", "法雅", "ファリャ"],
  ["Joaquín Rodrigo", "Joaquin Rodrigo", "Rodrigo", "罗德里戈", "ロドリーゴ"],
  ["Pablo de Sarasate", "Sarasate", "萨拉萨蒂", "サラサーテ"],
  ["Aaron Copland", "Copland", "科普兰", "コープランド"],
  ["George Gershwin", "Gershwin", "格什温", "ガーシュウィン"],
  ["Leonard Bernstein", "Bernstein", "伯恩斯坦", "バーンスタイン"],
  ["Samuel Barber", "Barber", "巴伯", "バーバー"],
  ["Charles Ives", "Ives", "艾夫斯", "アイヴズ"],
  ["Philip Glass", "格拉斯", "フィリップ・グラス"],
  ["Steve Reich", "赖希", "スティーヴ・ライヒ"],
  ["John Adams", "约翰·亚当斯", "ジョン・アダムズ"],
  ["Astor Piazzolla", "Piazzolla", "皮亚佐拉", "ピアソラ"],
  ["Heitor Villa-Lobos", "Villa-Lobos", "维拉-罗伯斯", "ヴィラ＝ロボス"],
  ["Toru Takemitsu", "武满彻", "武満徹"],
  ["Karol Szymanowski", "Szymanowski", "席曼诺夫斯基", "シマノフスキ"],
  ["Witold Lutosławski", "Witold Lutoslawski", "Lutoslawski", "卢托斯瓦夫斯基", "ルトスワフスキ"],
  ["Krzysztof Penderecki", "Penderecki", "潘德列茨基", "ペンデレツキ"],
  ["Henryk Górecki", "Henryk Gorecki", "Gorecki", "戈雷茨基", "グレツキ"],
  ["György Ligeti", "Gyorgy Ligeti", "Ligeti", "利盖蒂", "リゲティ"],
  ["Pierre Boulez", "Boulez", "布列兹", "ブーレーズ"],
  ["Karlheinz Stockhausen", "Stockhausen", "施托克豪森", "シュトックハウゼン"],
  ["Luciano Berio", "Berio", "贝里奥", "ベリオ"],
  ["Bohuslav Martinů", "Bohuslav Martinu", "Martinu", "马尔蒂努", "マルティヌー"],
  ["Alexander Glazunov", "Glazunov", "格拉祖诺夫", "グラズノフ"],
  ["Nikolai Medtner", "Medtner", "梅特纳", "メトネル"],
  ["Mily Balakirev", "Balakirev", "巴拉基列夫", "バラキレフ"],
  ["Henryk Wieniawski", "Wieniawski", "维尼亚夫斯基", "ヴィエニャフスキ"],
  ["Fritz Kreisler", "Kreisler", "克莱斯勒", "クライスラー"],
  ["Clara Schumann", "克拉拉·舒曼", "クララ・シューマン"],
  ["Fanny Mendelssohn", "范妮·门德尔松", "ファニー・メンデルスゾーン"],
  ["Hildegard von Bingen", "宾根的希尔德加德", "ヒルデガルト・フォン・ビンゲン"],
  ["Giovanni Battista Pergolesi", "Pergolesi", "佩尔戈莱西", "ペルゴレージ"],
  ["Muzio Clementi", "Clementi", "克莱门蒂", "クレメンティ"],
  ["Johann Nepomuk Hummel", "Hummel", "胡梅尔", "フンメル"],
  ["Carl Czerny", "Czerny", "车尔尼", "ツェルニー"],
  ["Ferruccio Busoni", "Busoni", "布索尼", "ブゾーニ"],
  ["Erich Wolfgang Korngold", "Korngold", "科恩戈尔德", "コルンゴルト"],
  ["Alexander Zemlinsky", "Zemlinsky", "策姆林斯基", "ツェムリンスキー"],
  ["Franz Schreker", "Schreker", "施雷克尔", "シュレーカー"],
  ["Mieczysław Weinberg", "Mieczyslaw Weinberg", "Weinberg", "温伯格", "ヴァインベルク"],
  ["George Enescu", "Enescu", "埃内斯库", "エネスク"],
];

const COMPOSER_LOOKUP = new Map<string, string>();
for (const entry of COMPOSER_ALIASES) {
  const canonical = entry[0];
  for (const alias of entry) {
    const key = normalizeSearchText(alias);
    if (key) COMPOSER_LOOKUP.set(key, canonical);
    const parts = alias.split(",").map((part) => part.trim());
    if (parts.length === 1) {
      const words = alias.split(/\s+/);
      if (words.length >= 2) {
        const lastFirst = normalizeSearchText(`${words[words.length - 1]}, ${words.slice(0, -1).join(" ")}`);
        if (lastFirst && !COMPOSER_LOOKUP.has(lastFirst)) COMPOSER_LOOKUP.set(lastFirst, canonical);
      }
    }
  }
}

export const canonicalizeComposer = (raw: string | undefined): string | undefined => {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const direct = COMPOSER_LOOKUP.get(normalizeSearchText(trimmed));
  if (direct) return direct;
  if (trimmed.includes(",")) {
    const [last, ...rest] = trimmed.split(",").map((part) => part.trim());
    if (last && rest.length > 0) {
      const flipped = normalizeSearchText(`${rest.join(" ")} ${last}`);
      const match = COMPOSER_LOOKUP.get(flipped);
      if (match) return match;
    }
  }
  return undefined;
};

export const isKnownClassicalComposer = (raw?: string): boolean =>
  canonicalizeComposer(raw) !== undefined;

const CLASSICAL_GENRE_PATTERN =
  /\b(?:classical|baroque|romantic|renaissance|medieval|chamber|orchestral|symphony|symphonic|concerto|sonata|opera|choral|oratorio|cantata|lieder|requiem|mass|quartet|solo\s+piano|early\s+music|modern\s+classical|contemporary\s+classical|art\s+song|klassik)\b|古典|巴洛克|浪漫派|交响|协奏|奏鸣|室内乐|歌剧|合唱|安魂曲|弥撒|四重奏|クラシック/i;

export const isClassicalGenre = (genre?: string): boolean =>
  Boolean(genre && CLASSICAL_GENRE_PATTERN.test(genre));

export const computeWorkId = (
  composer: string | undefined,
  workTitle: string,
  catalogNumber?: string,
): string => {
  const canonicalComposer = canonicalizeComposer(composer) ?? composer ?? "";
  const normComposer = normalizeSearchText(canonicalComposer);
  const normTitle = normalizeSearchText(workTitle);
  const normCatalog = catalogNumber ? normalizeCatalogToken(catalogNumber) : "";
  const key = `${normComposer}\0${normTitle}\0${normCatalog}`;
  return `wk_${createHash("sha256").update(key).digest("hex").slice(0, 16)}`;
};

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
      const catalog =
        groupTracks.map((t) => extractCatalogToken(t.workTitle) ?? extractCatalogToken(t.title)).find(Boolean);
      const composer = groupTracks.find((t) => t.composer?.trim())?.composer?.trim();
      const workId =
        groupTracks.find((t) => t.workId?.trim())?.workId?.trim() ??
        computeWorkId(composer, explicitWork, catalog);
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
      const allowTempo = albumHasClassicalSignal || extractCatalogToken(parsedFirst.prefix) !== undefined;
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
