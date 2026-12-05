/**
 * Zero-dependency, standards-compliant ECMA-376 OpenXML (.xlsx) workbook writer.
 *
 * Replaces the vulnerable & unmaintained npm `xlsx@0.18.5` package for Excel exports,
 * working identically in browsers and Node.js with zero external runtime dependencies.
 */

export type XlsxCellValue = string | number | null | undefined;
export type XlsxRow = XlsxCellValue[];

export interface XlsxSheetInput {
  name: string;
  rows: XlsxRow[];
  colWidths?: number[];
}

export interface XlsxWorkbookInput {
  title?: string;
  author?: string;
  createdDate?: Date;
  sheets: XlsxSheetInput[];
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');

// Standard IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.min(2107, Math.max(1980, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

function buildZipArchive(entries: ZipEntry[], createdDate: Date): ArrayBuffer {
  const { dosTime, dosDate } = toDosTimeDate(createdDate);
  const encodedNames = entries.map((e) => textEncoder.encode(e.name));
  const crcs = entries.map((e) => crc32(e.data));

  let localTotalSize = 0;
  let centralDirSize = 0;
  for (let i = 0; i < entries.length; i++) {
    const nameLen = encodedNames[i].length;
    const dataLen = entries[i].data.length;
    localTotalSize += 30 + nameLen + dataLen;
    centralDirSize += 46 + nameLen;
  }

  const totalSize = localTotalSize + centralDirSize + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  const localOffsets: number[] = [];

  let offset = 0;
  for (let i = 0; i < entries.length; i++) {
    const nameBytes = encodedNames[i];
    const dataBytes = entries[i].data;
    const checksum = crcs[i];
    localOffsets.push(offset);

    // Local file header signature (PK\x03\x04)
    view.setUint32(offset, 0x04034b50, true);
    view.setUint16(offset + 4, 20, true); // version needed to extract (2.0)
    view.setUint16(offset + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(offset + 8, 0, true); // compression method: STORE
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    view.setUint32(offset + 14, checksum, true);
    view.setUint32(offset + 18, dataBytes.length, true); // compressed size
    view.setUint32(offset + 22, dataBytes.length, true); // uncompressed size
    view.setUint16(offset + 26, nameBytes.length, true);
    view.setUint16(offset + 28, 0, true); // extra field length
    offset += 30;

    out.set(nameBytes, offset);
    offset += nameBytes.length;

    out.set(dataBytes, offset);
    offset += dataBytes.length;
  }

  const centralDirOffset = offset;
  for (let i = 0; i < entries.length; i++) {
    const nameBytes = encodedNames[i];
    const dataBytes = entries[i].data;
    const checksum = crcs[i];

    // Central directory header signature (PK\x01\x02)
    view.setUint32(offset, 0x02014b50, true);
    view.setUint16(offset + 4, 20, true); // version made by
    view.setUint16(offset + 6, 20, true); // version needed to extract
    view.setUint16(offset + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(offset + 10, 0, true); // compression method: STORE
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    view.setUint32(offset + 16, checksum, true);
    view.setUint32(offset + 20, dataBytes.length, true);
    view.setUint32(offset + 24, dataBytes.length, true);
    view.setUint16(offset + 28, nameBytes.length, true);
    view.setUint16(offset + 30, 0, true); // extra field length
    view.setUint16(offset + 32, 0, true); // file comment length
    view.setUint16(offset + 34, 0, true); // disk number start
    view.setUint16(offset + 36, 0, true); // internal file attributes
    view.setUint32(offset + 38, 0, true); // external file attributes
    view.setUint32(offset + 42, localOffsets[i], true);
    offset += 46;

    out.set(nameBytes, offset);
    offset += nameBytes.length;
  }

  // End of Central Directory record (PK\x05\x06)
  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true); // disk number
  view.setUint16(offset + 6, 0, true); // central directory start disk
  view.setUint16(offset + 8, entries.length, true);
  view.setUint16(offset + 10, entries.length, true);
  view.setUint32(offset + 12, centralDirSize, true);
  view.setUint32(offset + 16, centralDirOffset, true);
  view.setUint16(offset + 20, 0, true); // comment length

  return out.buffer;
}

/**
 * Strips XML 1.0 illegal control characters and escapes XML entities safely.
 */
export function escapeXmlText(value: string): string {
  // Remove characters forbidden by XML 1.0 (0x00-0x08, 0x0B, 0x0C, 0x0E-0x1F, 0xFFFE, 0xFFFF)
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '');
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function columnIndexToLetter(colIndex: number): string {
  let n = colIndex + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

export function sanitizeWorksheetName(rawName: string, usedNames: Set<string>): string {
  const base =
    rawName
      .replace(/[\\/?*[\]:]/g, ' ')
      .replace(/^'+|'+$/g, '')
      .trim()
      .slice(0, 31) || 'Sheet';

  let candidate = base;
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const tag = ` ${suffix}`;
    candidate = `${base.slice(0, Math.max(1, 31 - tag.length))}${tag}`;
    suffix++;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function buildWorksheetXml(sheet: XlsxSheetInput): string {
  const maxCols = Math.max(
    sheet.colWidths?.length ?? 0,
    ...sheet.rows.map((r) => r.length),
    1
  );
  const maxRows = Math.max(sheet.rows.length, 1);
  const lastCellRef = `${columnIndexToLetter(maxCols - 1)}${maxRows}`;

  const colsXml =
    sheet.colWidths && sheet.colWidths.length > 0
      ? `<cols>${sheet.colWidths
          .map((wch, idx) => {
            const width = Math.max(4, Math.min(255, Number.isFinite(wch) ? wch : 14));
            return `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`;
          })
          .join('')}</cols>`
      : '';

  const rowXmlParts: string[] = [];
  for (let rIdx = 0; rIdx < sheet.rows.length; rIdx++) {
    const row = sheet.rows[rIdx];
    const rowNum = rIdx + 1;
    const isHeaderRow = rIdx === 0;
    const cellXmlParts: string[] = [];

    for (let cIdx = 0; cIdx < row.length; cIdx++) {
      const val = row[cIdx];
      if (val === null || val === undefined || val === '') continue;
      const cellRef = `${columnIndexToLetter(cIdx)}${rowNum}`;
      const styleAttr = isHeaderRow ? ' s="1"' : '';

      if (typeof val === 'number') {
        if (!Number.isFinite(val)) continue;
        cellXmlParts.push(`<c r="${cellRef}"${styleAttr} t="n"><v>${val}</v></c>`);
      } else {
        const escaped = escapeXmlText(String(val));
        cellXmlParts.push(
          `<c r="${cellRef}"${styleAttr} t="inlineStr"><is><t xml:space="preserve">${escaped}</t></is></c>`
        );
      }
    }

    if (cellXmlParts.length > 0) {
      rowXmlParts.push(`<row r="${rowNum}">${cellXmlParts.join('')}</row>`);
    }
  }

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<dimension ref="A1:${lastCellRef}"/>` +
    '<sheetViews><sheetView workbookViewId="0"/></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="18"/>' +
    colsXml +
    `<sheetData>${rowXmlParts.join('')}</sheetData>` +
    '</worksheet>'
  );
}

/**
 * Generates a valid multi-sheet ECMA-376 `.xlsx` workbook as an ArrayBuffer.
 */
export function buildXlsxWorkbookBuffer(input: XlsxWorkbookInput): ArrayBuffer {
  const createdDate = input.createdDate ?? new Date();
  const isoDate = createdDate.toISOString();
  const title = escapeXmlText(input.title || 'Splitora Report');
  const author = escapeXmlText(input.author || 'Splitora');

  const usedNames = new Set<string>();
  const normalizedSheets = (
    input.sheets.length > 0 ? input.sheets : [{ name: 'Sheet1', rows: [] }]
  ).map((sheet, index) => ({
    ...sheet,
    index: index + 1,
    safeName: sanitizeWorksheetName(sheet.name, usedNames),
  }));

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    normalizedSheets
      .map(
        (s) =>
          `<Override PartName="/xl/worksheets/sheet${s.index}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      )
      .join('') +
    '</Types>';

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
    '</Relationships>';

  const corePropsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
    'xmlns:dcterms="http://purl.org/dc/terms/" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>${title}</dc:title>` +
    `<dc:creator>${author}</dc:creator>` +
    `<cp:lastModifiedBy>${author}</cp:lastModifiedBy>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${isoDate}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${isoDate}</dcterms:modified>` +
    '</cp:coreProperties>';

  const appPropsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">' +
    '<Application>Splitora</Application>' +
    '</Properties>';

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' +
    normalizedSheets
      .map(
        (s) =>
          `<sheet name="${escapeXmlText(s.safeName)}" sheetId="${s.index}" r:id="rId${s.index}"/>`
      )
      .join('') +
    '</sheets>' +
    '</workbook>';

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    normalizedSheets
      .map(
        (s) =>
          `<Relationship Id="rId${s.index}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.index}.xml"/>`
      )
      .join('') +
    `<Relationship Id="rId${normalizedSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    '</Relationships>';

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2">' +
    '<font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><name val="Calibri"/></font>' +
    '</fonts>' +
    '<fills count="2">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '</fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
    '</cellXfs>' +
    '</styleSheet>';

  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: textEncoder.encode(contentTypesXml) },
    { name: '_rels/.rels', data: textEncoder.encode(rootRelsXml) },
    { name: 'docProps/core.xml', data: textEncoder.encode(corePropsXml) },
    { name: 'docProps/app.xml', data: textEncoder.encode(appPropsXml) },
    { name: 'xl/workbook.xml', data: textEncoder.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: textEncoder.encode(workbookRelsXml) },
    { name: 'xl/styles.xml', data: textEncoder.encode(stylesXml) },
    ...normalizedSheets.map((s) => ({
      name: `xl/worksheets/sheet${s.index}.xml`,
      data: textEncoder.encode(buildWorksheetXml(s)),
    })),
  ];

  return buildZipArchive(entries, createdDate);
}

function unescapeXmlText(raw: string): string {
  return raw
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function columnLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

export interface ParsedXlsxWorkbook {
  sheetNames: string[];
  sheets: Record<string, (string | number)[][]>;
  entries: Record<string, string>;
}

/**
 * Lightweight reader for verifying STORE-encoded `.xlsx` buffers produced by
 * `buildXlsxWorkbookBuffer` (checks ZIP signatures, EOCD, and CRC-32 checksums).
 */
export function parseXlsxWorkbookBuffer(buffer: ArrayBuffer): ParsedXlsxWorkbook {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  // Locate End of Central Directory (PK\x05\x06)
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: missing End of Central Directory record.');
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const entries: Record<string, string> = {};

  for (let i = 0; i < entryCount; i++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) {
      throw new Error('Invalid ZIP archive: corrupt central directory header.');
    }
    const compression = view.getUint16(cdOffset + 10, true);
    const expectedCrc = view.getUint32(cdOffset + 16, true);
    const dataSize = view.getUint32(cdOffset + 24, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localOffset = view.getUint32(cdOffset + 42, true);

    if (compression !== 0) {
      throw new Error(`Unsupported ZIP compression method: ${compression}`);
    }

    const name = textDecoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`Invalid ZIP archive: corrupt local header for ${name}`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataBytes = bytes.subarray(dataStart, dataStart + dataSize);

    const actualCrc = crc32(dataBytes);
    if (actualCrc !== expectedCrc) {
      throw new Error(`CRC-32 mismatch for ${name}`);
    }
    entries[name] = textDecoder.decode(dataBytes);
  }

  const workbookXml = entries['xl/workbook.xml'] ?? '';
  const relsXml = entries['xl/_rels/workbook.xml.rels'] ?? '';

  const relTargets = new Map<string, string>();
  const relRegex = /<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g;
  let relMatch: RegExpExecArray | null;
  while ((relMatch = relRegex.exec(relsXml)) !== null) {
    relTargets.set(relMatch[1], relMatch[2]);
  }

  const sheetNames: string[] = [];
  const sheets: Record<string, (string | number)[][]> = {};
  const sheetRegex = /<sheet\b[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g;
  let sheetMatch: RegExpExecArray | null;
  while ((sheetMatch = sheetRegex.exec(workbookXml)) !== null) {
    const sheetName = unescapeXmlText(sheetMatch[1]);
    const target = relTargets.get(sheetMatch[2]);
    sheetNames.push(sheetName);
    if (!target) continue;

    const sheetXml = entries[`xl/${target}`] ?? '';
    const rows: (string | number)[][] = [];
    const rowRegex = /<row\b[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
    let rowMatch: RegExpExecArray | null;
    while ((rowMatch = rowRegex.exec(sheetXml)) !== null) {
      const rowNumber = Number(rowMatch[1]);
      while (rows.length < rowNumber) {
        rows.push([]);
      }
      const targetRow = rows[rowNumber - 1];
      const cellRegex =
        /<c\b[^>]*r="([A-Z]+)\d+"[^>]*t="(n|inlineStr)"[^>]*>([\s\S]*?)<\/c>/g;
      let cellMatch: RegExpExecArray | null;
      while ((cellMatch = cellRegex.exec(rowMatch[2])) !== null) {
        const colIdx = columnLettersToIndex(cellMatch[1]);
        const cellType = cellMatch[2];
        const inner = cellMatch[3];
        if (cellType === 'n') {
          const vMatch = /<v>([\s\S]*?)<\/v>/.exec(inner);
          targetRow[colIdx] = vMatch ? Number(vMatch[1]) : 0;
        } else {
          const tMatch = /<t\b[^>]*>([\s\S]*?)<\/t>/.exec(inner);
          targetRow[colIdx] = tMatch ? unescapeXmlText(tMatch[1]) : '';
        }
      }
    }
    sheets[sheetName] = rows;
  }

  return { sheetNames, sheets, entries };
}

/**
 * Converts a parsed worksheet matrix (row 0 = headers) into row objects for tests.
 */
export function sheetRowsToObjects(
  rows: (string | number)[][] | undefined
): Record<string, string | number>[] {
  if (!rows || rows.length < 2) return [];
  const headers = rows[0].map((h) => String(h ?? ''));
  return rows.slice(1).map((row) => {
    const obj: Record<string, string | number> = {};
    headers.forEach((key, idx) => {
      if (key && row[idx] !== undefined) {
        obj[key] = row[idx];
      }
    });
    return obj;
  });
}
