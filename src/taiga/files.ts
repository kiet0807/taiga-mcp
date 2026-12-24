import { unzipSync } from 'fflate';

/**
 * Turns an attached file into something a model can read: an image it can look at, or text kept
 * in its natural parts (the rows of a sheet, the pages of a PDF, the lines of a document), so that
 * a large file can be read a part at a time instead of all at once.
 *
 * Office files are zip archives of XML, so their text is taken from the XML; PDFs go through
 * pdf.js. Anything else is described, not read.
 */

/** One row of a sheet: its row number in the file, and its cells. */
export interface Row {
  readonly n: number;
  readonly cells: readonly string[];
}

export interface Sheet {
  readonly name: string;
  readonly rows: readonly Row[];
  /** Rows with data in the file, also those past the limit read. */
  readonly totalRows: number;
}

/** What became of a file. */
export type FileContent =
  | { readonly kind: 'image'; readonly mimeType: string; readonly data: Uint8Array }
  | { readonly kind: 'sheets'; readonly from: string; readonly sheets: readonly Sheet[] }
  | {
      readonly kind: 'pages';
      readonly from: string;
      readonly unit: 'page' | 'slide';
      readonly pages: readonly string[];
      /** Pages in the file, also those past the limit read. */
      readonly totalPages: number;
    }
  | { readonly kind: 'lines'; readonly from: string; readonly lines: readonly string[] }
  | { readonly kind: 'unreadable'; readonly reason: string };

/** Names of the images models take as they are. */
const IMAGES = { png: true, jpg: true, jpeg: true, gif: true, webp: true } as const;

/** Files that are text already: notes, logs, data, code. */
const TEXT = new Set(
  (
    'txt text md markdown log json jsonl xml yaml yml toml ini cfg conf env sql html htm css js mjs cjs ts tsx ' +
    'jsx py rb php java kt swift go rs c h cpp cs sh bash zsh ps1 bat gradle properties srt vtt diff patch har'
  ).split(' '),
);

/** Office files and what they hold. */
const OFFICE = { docx: 'Word document', xlsx: 'spreadsheet', pptx: 'presentation' } as const;

/** More than this unpacked from one archive is not a document but a trap. */
const UNZIPPED_MAX = 40 * 1024 * 1024;
const PDF_PAGES_MAX = 300;
/** Characters kept from one PDF: a few hundred full pages. */
const PDF_TEXT_MAX = 5_000_000;
/** Rows read from one sheet; beyond this a sheet is a database export, not something to read. */
const ROWS_MAX = 50_000;
/** The last column a spreadsheet can have (XFD). A cell further right is not a real one. */
const COLUMNS_MAX = 16_384;
/** Cells kept from one file, empty ones between two others included. */
const CELLS_MAX = 1_000_000;

/** The files that take real work to read, and that a crafted file could make expensive. */
export const isHeavy = (name: string, bytes: Uint8Array, contentType = ''): boolean =>
  extension(name) in OFFICE ||
  extension(name) === 'pdf' ||
  contentType.startsWith('application/pdf') ||
  startsWith(bytes, '%PDF');

export const extension = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';

/** Read a file by its name, falling back to the type the server gave and to its first bytes. */
export async function readFile(name: string, bytes: Uint8Array, contentType?: string): Promise<FileContent> {
  const ext = extension(name);
  const type = contentType?.split(';')[0]?.trim().toLowerCase() ?? '';

  // By its first bytes, not its name: a model refuses an image that is not what its type says.
  const image = sniffImage(bytes);
  if (image !== undefined) return { kind: 'image', mimeType: image, data: bytes };
  if (ext in IMAGES) {
    return { kind: 'unreadable', reason: `The file is named .${ext}, but there is no such image in it.` };
  }

  if (ext === 'pdf' || type === 'application/pdf' || startsWith(bytes, '%PDF')) return readPdf(bytes);
  if (ext in OFFICE) return readOffice(ext as keyof typeof OFFICE, bytes);
  if (ext === 'csv' || ext === 'tsv' || type === 'text/csv') {
    const text = decodeText(bytes);
    const separator =
      ext === 'tsv' || (!text.includes(',') && text.includes('\t')) ? '\t' : guessSeparator(text);
    return { kind: 'sheets', from: `${ext || 'csv'} table`, sheets: [csvSheet(name, text, separator)] };
  }
  if (TEXT.has(ext) || type.startsWith('text/') || type === 'application/json') {
    return { kind: 'lines', from: `text file (${ext || type})`, lines: splitLines(decodeText(bytes)) };
  }
  if (['doc', 'xls', 'ppt'].includes(ext)) {
    return {
      kind: 'unreadable',
      reason: `.${ext} is the old binary Office format, which this server cannot read. Saved as .${ext}x it can be read.`,
    };
  }
  // Text that came without a telling name: no NUL bytes and valid UTF-8 in the first part.
  if (looksLikeText(bytes)) return { kind: 'lines', from: 'text', lines: splitLines(decodeText(bytes)) };
  return {
    kind: 'unreadable',
    reason: `${ext ? `.${ext} files` : 'This kind of file'} cannot be read as text or as an image.`,
  };
}

function startsWith(bytes: Uint8Array, text: string): boolean {
  return [...text].every((char, i) => bytes[i] === char.charCodeAt(0));
}

function sniffImage(bytes: Uint8Array): string | undefined {
  if (bytes[0] === 0x89 && startsWith(bytes.subarray(1), 'PNG')) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (startsWith(bytes, 'GIF8')) return 'image/gif';
  if (startsWith(bytes, 'RIFF') && startsWith(bytes.subarray(8), 'WEBP')) return 'image/webp';
  return undefined;
}

function decodeText(bytes: Uint8Array): string {
  // A byte-order mark says UTF-16; everything else is read as UTF-8.
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
}

function looksLikeText(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 4096);
  if (head.includes(0)) return false;
  try {
    // A cut in the middle of a character at the very end is fine.
    new TextDecoder('utf-8', { fatal: true }).decode(head.subarray(0, Math.max(0, head.length - 4)));
    return true;
  } catch {
    return false;
  }
}

function splitLines(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let end = lines.length;
  while (end > 1 && lines[end - 1] === '') end--;
  return lines.slice(0, end);
}

/* ----------------------------------- CSV ----------------------------------- */

/** Comma, unless semicolons are clearly what the first line is split by (as Excel saves in many countries). */
function guessSeparator(text: string): string {
  const first = text.slice(0, text.indexOf('\n') === -1 ? undefined : text.indexOf('\n'));
  return (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ',';
}

/** RFC 4180: quoted fields may hold separators, quotes ("") and line breaks. */
export function csvSheet(name: string, text: string, separator = ','): Sheet {
  const rows: Row[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let n = 1;
  let total = 0;
  let kept = 0;
  const endCell = () => {
    if (cells.length < COLUMNS_MAX) cells.push(cell);
    cell = '';
  };
  const endRow = () => {
    endCell();
    if (cells.some((c) => c.trim() !== '')) {
      total++;
      kept += cells.length;
      if (rows.length < ROWS_MAX && kept <= CELLS_MAX) rows.push({ n, cells: cells.map(oneLine) });
    }
    cells = [];
    n++;
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === separator) endCell();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else cell += char;
  }
  if (cell !== '' || cells.length > 0) endRow();
  return { name, rows, totalRows: total };
}

/* ----------------------------------- PDF ----------------------------------- */

async function readPdf(bytes: Uint8Array): Promise<FileContent> {
  try {
    // pdf.js is large: load it only when a PDF is read.
    const { getDocumentProxy } = await import('unpdf');
    // pdf.js may take ownership of the buffer it is given, so it gets a copy.
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    try {
      const totalPages = pdf.numPages;
      const pages: string[] = [];
      let size = 0;
      // One page after the other, so that a PDF with thousands of pages costs no more than those read.
      for (let n = 1; n <= Math.min(totalPages, PDF_PAGES_MAX) && size <= PDF_TEXT_MAX; n++) {
        const page = await pdf.getPage(n);
        const { items } = await page.getTextContent();
        const text = items
          .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : ''))
          .join('')
          .trim();
        page.cleanup();
        size += text.length;
        pages.push(text);
      }
      return {
        kind: 'pages',
        from: `PDF, ${totalPages} ${totalPages === 1 ? 'page' : 'pages'}`,
        unit: 'page',
        pages,
        totalPages,
      };
    } finally {
      await pdf.loadingTask.destroy();
    }
  } catch (error) {
    return {
      kind: 'unreadable',
      reason: `The PDF could not be read (${error instanceof Error ? error.message : String(error)}).`,
    };
  }
}

/* ----------------------------------- XML ----------------------------------- */

interface Tag {
  readonly name: string;
  readonly attrs: string;
  /** `</name>` */
  readonly closes: boolean;
  /** `<name/>` */
  readonly empty: boolean;
  /** The text between this tag and the next one, as written in the XML. */
  readonly text: string;
}

/**
 * The tags of an XML text, in order. It goes through the text once and never looks back, so the
 * time it takes grows with the length of the text and not with how the tags are (mis)nested, which
 * is what a regular expression from an opening tag to its closing one cannot promise.
 */
function* tags(xml: string): Generator<Tag> {
  let at = xml.indexOf('<');
  while (at !== -1) {
    const end = xml.indexOf('>', at);
    if (end === -1) return;
    const next = xml.indexOf('<', end);
    const closes = xml[at + 1] === '/';
    const empty = xml[end - 1] === '/';
    const inside = xml.slice(closes ? at + 2 : at + 1, empty ? end - 1 : end);
    const space = inside.search(/\s/);
    yield {
      name: space === -1 ? inside : inside.slice(0, space),
      attrs: space === -1 ? '' : inside.slice(space),
      closes,
      empty,
      text: xml.slice(end + 1, next === -1 ? undefined : next),
    };
    at = next;
  }
}

const attribute = (tag: Tag, name: string): string | undefined => {
  const at = tag.attrs.search(new RegExp(`\\s${name}="`));
  if (at === -1) return undefined;
  const from = at + name.length + 3;
  const to = tag.attrs.indexOf('"', from);
  return to === -1 ? undefined : unescapeXml(tag.attrs.slice(from, to));
};

/** XML text with its five entities and numeric references turned back into characters. */
export function unescapeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/gi, (whole, code: string) => {
    const lower = code.toLowerCase();
    if (lower.startsWith('#')) {
      const point = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
      return point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[lower] ?? whole;
  });
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

const tidy = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/* ---------------------------------- Office ---------------------------------- */

function readOffice(ext: keyof typeof OFFICE, bytes: Uint8Array): FileContent {
  let files: Record<string, Uint8Array>;
  let unpacked = 0;
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        if (!wanted(ext, file.name)) return false;
        unpacked += file.originalSize;
        return unpacked <= UNZIPPED_MAX;
      },
    });
  } catch {
    return { kind: 'unreadable', reason: `The .${ext} file is damaged or is not really a .${ext} file.` };
  }
  if (unpacked > UNZIPPED_MAX) {
    return {
      kind: 'unreadable',
      reason: `The .${ext} file holds more than ${UNZIPPED_MAX / (1024 * 1024)} MB once unpacked, too much to read here. Open it in Taiga instead.`,
    };
  }
  const xml = (path: string) =>
    files[path] === undefined ? undefined : new TextDecoder().decode(files[path]);
  if (ext === 'docx') {
    const document = xml('word/document.xml');
    return document === undefined
      ? { kind: 'unreadable', reason: 'The .docx file has no document in it.' }
      : { kind: 'lines', from: 'Word document', lines: splitLines(docxText(document)) };
  }
  if (ext === 'xlsx') return xlsxSheets(xml);
  return pptxSlides(files);
}

function wanted(ext: keyof typeof OFFICE, path: string): boolean {
  if (ext === 'docx') return path === 'word/document.xml';
  if (ext === 'xlsx') {
    return (
      path === 'xl/workbook.xml' ||
      path === 'xl/_rels/workbook.xml.rels' ||
      path === 'xl/sharedStrings.xml' ||
      path === 'xl/styles.xml' ||
      /^xl\/worksheets\/[^/]+\.xml$/.test(path)
    );
  }
  return /^ppt\/slides\/slide\d+\.xml$/.test(path);
}

/** Paragraphs become lines; a table row becomes one line with its cells split by " | ". */
export function docxText(xml: string): string {
  const out: string[] = [];
  let text = '';
  let cells: string[] = [];
  let cellDepth = 0;
  for (const tag of tags(xml)) {
    if (tag.name === 'w:t' && !tag.closes) text += tag.empty ? '' : unescapeXml(tag.text);
    // With attributes, <w:tab> defines a tab stop and <w:br> breaks a page: neither is text.
    else if (tag.name === 'w:tab' && tag.attrs === '') text += '\t';
    else if (tag.name === 'w:br' && tag.attrs === '') text += '\n';
    else if (tag.name === 'w:tc' && !tag.closes) cellDepth++;
    else if (tag.name === 'w:tc') {
      cellDepth--;
      cells.push(text.trim());
      text = '';
    } else if (tag.name === 'w:tr' && tag.closes) {
      out.push(cells.join(' | '));
      cells = [];
    } else if (tag.name === 'w:p' && tag.closes) {
      // Inside a table cell a paragraph ends with a space, so the row stays on one line.
      if (cellDepth > 0) text += ' ';
      else {
        out.push(text);
        text = '';
      }
    }
  }
  return tidy([...out, ...cells, text].join('\n'));
}

/** "AB12" → 27: the column of a cell reference, counted from 0. */
function columnOf(ref: string): number {
  const letters = /^[A-Z]{1,4}/.exec(ref)?.[0] ?? 'A';
  return [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

type NumberStyle = 'date' | 'duration' | 'percent' | undefined;

/** What a number format says about its numbers: Excel keeps a date as a count of days. */
function numberStyle(id: number, code: string | undefined): NumberStyle {
  if (code === undefined) {
    if (id === 9 || id === 10) return 'percent';
    if (id === 46) return 'duration';
    return (id >= 14 && id <= 22) ||
      (id >= 27 && id <= 36) ||
      (id >= 45 && id <= 58 && id !== 48 && id !== 49)
      ? 'date'
      : undefined;
  }
  // [h]:mm counts hours past 24: a length of time, not a moment.
  if (/\[(?:h+|m+|s+)\]/i.test(code)) return 'duration';
  // Words in quotes, escaped characters, and colours or currencies in brackets say nothing.
  const plain = code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '').split(';')[0] ?? '';
  if (plain.includes('%')) return 'percent';
  return /[ymdhs]/i.test(plain) && !/general/i.test(plain) ? 'date' : undefined;
}

/** The style of each cell format, in the order cells refer to them. */
function numberStyles(xml: string): NumberStyle[] {
  const codes = new Map<number, string>();
  const styles: NumberStyle[] = [];
  let inCells = false;
  for (const tag of tags(xml)) {
    if (tag.closes) {
      if (tag.name === 'cellXfs') break;
    } else if (tag.name === 'numFmt') {
      codes.set(Number(attribute(tag, 'numFmtId')), attribute(tag, 'formatCode') ?? '');
    } else if (tag.name === 'cellXfs') inCells = true;
    else if (tag.name === 'xf' && inCells) {
      const id = Number(attribute(tag, 'numFmtId') ?? 0);
      styles.push(numberStyle(id, codes.get(id)));
    }
  }
  return styles;
}

/** A number as the sheet shows it: a day as 2026-03-12, a share as 45%. */
function formatNumber(raw: string, style: NumberStyle, from1904: boolean): string {
  const value = Number(raw);
  if (raw === '' || !Number.isFinite(value) || style === undefined) return raw;
  if (style === 'percent') return `${Number((value * 100).toFixed(2))}%`;
  if (style === 'duration') {
    const seconds = Math.round(Math.abs(value) * 86_400);
    const two = (part: number) => String(part).padStart(2, '0');
    return `${value < 0 ? '-' : ''}${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
  }
  // Up to the end of the year 9999, the last day a sheet can show.
  if (value < 0 || value >= 2_958_466) return raw;
  // Day 60 of the 1900 calendar is a 29 February that never was: before it, days are one off.
  const days = from1904 ? value + 1462 : value > 0 && value < 60 ? value + 1 : value;
  const iso = new Date(Math.round((days - 25_569) * 86_400) * 1000).toISOString();
  const time = iso.slice(11, iso.endsWith(':00.000Z') ? 16 : 19);
  if (value < 1) return time;
  return Number.isInteger(value) ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${time}`;
}

/** Shared strings: each <si> is one string, possibly in several formatted runs. */
function sharedStrings(xml: string): string[] {
  const strings: string[] = [];
  let text = '';
  for (const tag of tags(xml)) {
    if (tag.name === 'si' && (tag.closes || tag.empty)) {
      strings.push(oneLine(unescapeXml(text)));
      text = '';
    } else if (tag.name === 't' && !tag.closes) text += tag.text;
  }
  return strings;
}

function xlsxSheets(xml: (path: string) => string | undefined): FileContent {
  const workbook = xml('xl/workbook.xml');
  if (workbook === undefined) return { kind: 'unreadable', reason: 'The .xlsx file has no workbook in it.' };

  const shared = sharedStrings(xml('xl/sharedStrings.xml') ?? '');
  const styles = numberStyles(xml('xl/styles.xml') ?? '');
  const paths = new Map<string | undefined, string | undefined>();
  for (const tag of tags(xml('xl/_rels/workbook.xml.rels') ?? '')) {
    if (tag.name !== 'Relationship') continue;
    paths.set(attribute(tag, 'Id'), attribute(tag, 'Target')?.replace(/^\/?(xl\/)?/, 'xl/'));
  }

  let from1904 = false;
  let kept = 0;
  const read = (sheet: string): Pick<Sheet, 'rows' | 'totalRows'> => {
    const rows: Row[] = [];
    let total = 0;
    let n = 0;
    let values: string[] = [];
    let column = -1;
    let cell: Tag | undefined;
    let text = '';
    const endRow = () => {
      if (values.length === 0) return;
      total++;
      kept += values.length;
      if (rows.length < ROWS_MAX && kept <= CELLS_MAX) {
        rows.push({ n, cells: Array.from(values, (value) => value ?? '') });
      }
      values = [];
    };
    for (const tag of tags(sheet)) {
      if (tag.name === 'row') {
        endRow();
        column = -1;
        cell = undefined;
        if (!tag.closes) n = Number(attribute(tag, 'r') ?? n + 1) || n + 1;
      } else if (tag.name === 'c' && !tag.closes) {
        const ref = attribute(tag, 'r');
        column = ref === undefined ? column + 1 : columnOf(ref);
        cell = tag.empty ? undefined : tag;
        text = '';
      } else if (tag.name === 'c' && cell !== undefined) {
        const type = attribute(cell, 't');
        const value =
          type === 's'
            ? (shared[Number(text)] ?? '')
            : type === 'b'
              ? text === '1'
                ? 'TRUE'
                : 'FALSE'
              : type === undefined || type === 'n'
                ? formatNumber(text, styles[Number(attribute(cell, 's') ?? Number.NaN)], from1904)
                : oneLine(unescapeXml(text));
        // Only cells with something in them count, so a formatted empty row is not a row.
        if (value !== '' && column < COLUMNS_MAX) values[column] = value;
        cell = undefined;
      } else if ((tag.name === 'v' || tag.name === 't') && !tag.closes) text += tag.text;
    }
    endRow();
    return { rows, totalRows: total };
  };

  // Several sheets may name the same part: it is read once.
  const parts = new Map<string, Pick<Sheet, 'rows' | 'totalRows'>>();
  const sheets: Sheet[] = [];
  for (const tag of tags(workbook)) {
    if (tag.name === 'workbookPr') from1904 = ['1', 'true'].includes(attribute(tag, 'date1904') ?? '');
    if (tag.name !== 'sheet' || tag.closes) continue;
    const path = paths.get(attribute(tag, 'r:id')) ?? '';
    const part = parts.get(path) ?? read(xml(path) ?? '');
    parts.set(path, part);
    sheets.push({ name: attribute(tag, 'name') ?? 'Sheet', ...part });
  }
  return {
    kind: 'sheets',
    from: `spreadsheet, ${sheets.length} ${sheets.length === 1 ? 'sheet' : 'sheets'}; formulas show their last value`,
    sheets,
  };
}

function pptxSlides(files: Record<string, Uint8Array>): FileContent {
  const slides = Object.keys(files)
    .map((path) => ({ path, n: Number(/slide(\d+)\.xml$/.exec(path)?.[1]) }))
    .sort((a, b) => a.n - b.n);
  if (slides.length === 0) return { kind: 'unreadable', reason: 'The .pptx file has no slides in it.' };
  const pages = slides.map(({ path }) => {
    let out = '';
    for (const tag of tags(new TextDecoder().decode(files[path]))) {
      if (tag.name === 'a:t' && !tag.closes) out += unescapeXml(tag.text);
      else if (tag.name === 'a:p' && tag.closes) out += '\n';
    }
    return tidy(out);
  });
  return {
    kind: 'pages',
    from: `presentation, ${slides.length} slides`,
    unit: 'slide',
    pages,
    totalPages: slides.length,
  };
}
