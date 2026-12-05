import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildXlsxWorkbookBuffer,
  columnIndexToLetter,
  escapeXmlText,
  parseXlsxWorkbookBuffer,
  sanitizeWorksheetName,
  sheetRowsToObjects,
} from './xlsxWriter.ts';

test('xlsxWriter builds a valid CRC-verified multi-sheet OOXML workbook with XML escaping and column widths', () => {
  const buf = buildXlsxWorkbookBuffer({
    title: 'Goa & Friends <2026>',
    author: 'Splitora',
    createdDate: new Date('2026-11-24T12:00:00.000Z'),
    sheets: [
      {
        name: 'Summary',
        colWidths: [20, 16],
        rows: [
          ['Metric', 'Value'],
          ['Hotel & Café "Deluxe"', 4500.5],
          ['Special <tag> & \'quotes\'\u0000\u0007', 0],
        ],
      },
      {
        name: 'Very Long Worksheet Name: With / Illegal * Chars [123456789]',
        colWidths: [14, 14],
        rows: [
          ['ColA', 'ColB'],
          ['Hello', 42],
        ],
      },
    ],
  });

  // PKZIP magic header PK\x03\x04
  const bytes = new Uint8Array(buf);
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);

  // Verify CRC-32 checksums, ZIP central directory, and XML contents
  const parsed = parseXlsxWorkbookBuffer(buf);
  assert.equal(parsed.sheetNames.length, 2);
  assert.equal(parsed.sheetNames[0], 'Summary');
  assert.ok(parsed.sheetNames[1].length <= 31);
  assert.doesNotMatch(parsed.sheetNames[1], /[\\/?*[\]:]/);

  assert.equal(parsed.sheets['Summary'][0][0], 'Metric');
  assert.equal(parsed.sheets['Summary'][1][0], 'Hotel & Café "Deluxe"');
  assert.equal(parsed.sheets['Summary'][1][1], 4500.5);
  assert.equal(parsed.sheets['Summary'][2][0], "Special <tag> & 'quotes'");
  assert.equal(parsed.sheets['Summary'][2][1], 0);

  const objects = sheetRowsToObjects(parsed.sheets['Summary']);
  assert.equal(objects[0]['Metric'], 'Hotel & Café "Deluxe"');
  assert.equal(objects[0]['Value'], 4500.5);

  // Metadata and column widths present in archive
  assert.match(parsed.entries['docProps/core.xml'], /Goa &amp; Friends &lt;2026&gt;/);
  assert.match(parsed.entries['xl/worksheets/sheet1.xml'], /<col min="1" max="1" width="20" customWidth="1"\/>/);
});

test('xlsxWriter helper utilities handle multi-letter Excel columns, duplicate sheet names, and control chars', () => {
  assert.equal(columnIndexToLetter(0), 'A');
  assert.equal(columnIndexToLetter(25), 'Z');
  assert.equal(columnIndexToLetter(26), 'AA');
  assert.equal(columnIndexToLetter(27), 'AB');

  const used = new Set<string>();
  assert.equal(sanitizeWorksheetName('Expenses', used), 'Expenses');
  assert.equal(sanitizeWorksheetName('Expenses', used), 'Expenses 2');
  assert.equal(sanitizeWorksheetName('expenses', used), 'expenses 3');

  assert.equal(escapeXmlText('A\u0000B<C>&"D"\'E'), 'AB&lt;C&gt;&amp;&quot;D&quot;&apos;E');
});
