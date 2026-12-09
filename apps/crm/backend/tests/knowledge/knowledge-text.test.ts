/**
 * knowledge-text.test.ts — GĐ3 bước 8: đọc tệp (txt/md/docx/pdf THẬT, dựng trong test), chia đoạn, bảng giá, FAQ, truy vấn tìm.
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  buildTsQuery, chunkText, cleanText, extractText, faqChunks, fileTypeOf, priceLine, priceListChunks, queryTerms, searchTextOf,
  validateFaqRows, validatePriceRows,
} from '../../src/modules/knowledge/knowledge-text.js';

/** PDF tối thiểu một trang, chữ ASCII (font chuẩn Helvetica). Tự tính bảng xref. */
function tinyPdf(lines: string[]): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td 14 TL ${lines.map((l) => `(${l.replace(/[()\\]/g, '\\$&')}) Tj T*`).join(' ')} ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

async function tinyDocx(paragraphs: string[]): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('đọc tệp', () => {
  it('loại tệp theo đuôi', () => {
    expect([fileTypeOf('a.TXT'), fileTypeOf('b.md'), fileTypeOf('c.docx'), fileTypeOf('d.pdf'), fileTypeOf('e.doc'), fileTypeOf('f')]).toEqual(['text', 'text', 'docx', 'pdf', null, null]);
  });
  it('txt/md: UTF-8, bỏ BOM, gọn khoảng trắng, chữ Việt dựng sẵn (NFC)', async () => {
    const t = await extractText(Buffer.from('﻿# Học phí\r\n\r\n\r\n\r\nKhoá   AI\tcơ bản  ', 'utf8'), 'x.md');
    expect(t).toBe('# Học phí\n\nKhoá AI cơ bản');
    expect(cleanText('Học')).toBe('Học');
  });
  it('docx thật (mammoth)', async () => {
    const t = await extractText(await tinyDocx(['Chương trình AI Business System', 'Học phí 15.900.000đ, học 3 ngày.']), 'gioi-thieu.docx');
    expect(t).toContain('Chương trình AI Business System');
    expect(t).toContain('Học phí 15.900.000đ');
  });
  it('pdf thật (pdfjs legacy) — lấy lớp chữ', async () => {
    const t = await extractText(tinyPdf(['AI Business System', 'Hoc phi 15.900.000 VND']), 'bang-gia.pdf');
    expect(t).toContain('AI Business System');
    expect(t).toContain('15.900.000');
  });
  it('lỗi rõ ràng: đuôi lạ 415, tệp hỏng 422, rỗng 422, quá 10 MB 413', async () => {
    await expect(extractText(Buffer.from('x'), 'a.doc')).rejects.toMatchObject({ status: 415 });
    await expect(extractText(Buffer.from('không phải pdf'), 'a.pdf')).rejects.toMatchObject({ status: 422 });
    await expect(extractText(Buffer.from('không phải docx'), 'a.docx')).rejects.toMatchObject({ status: 422 });
    await expect(extractText(Buffer.from('   \n\n '), 'a.txt')).rejects.toMatchObject({ status: 422 });
    await expect(extractText(Buffer.alloc(10 * 1024 * 1024 + 1, 97), 'a.txt')).rejects.toMatchObject({ status: 413 });
  });
});

describe('chia đoạn', () => {
  it('gộp đoạn văn tới ~max; tiêu đề markdown mở đoạn mới; không đoạn nào vượt max', () => {
    const text = ['# Giới thiệu', 'Đoạn một.', 'Đoạn hai.', '## Học phí', 'Giá 15.900.000đ.', 'x'.repeat(3000)].join('\n\n');
    const chunks = chunkText(text, 500);
    expect(chunks[0]).toBe('# Giới thiệu\n\nĐoạn một.\n\nĐoạn hai.');
    expect(chunks[1].startsWith('## Học phí')).toBe(true);
    expect(chunks.every((c) => c.length <= 500)).toBe(true);
    expect(chunks.join('').replace(/\s/g, '').length).toBe(text.replace(/[\s]/g, '').length);
  });
  it('ổn định: cùng chữ → cùng đoạn', () => {
    const t = 'A. '.repeat(900);
    expect(chunkText(t, 300)).toEqual(chunkText(t, 300));
  });
});

describe('bảng giá, câu hỏi thường gặp', () => {
  it('dòng giá viết 15.900.000đ (lớp kiểm tra đọc được); 0đ ghi rõ miễn phí', () => {
    expect(priceLine({ name: 'AI Business System', priceVnd: 15_900_000, note: 'học 3 ngày' })).toBe('- AI Business System: 15.900.000đ — học 3 ngày');
    expect(priceLine({ name: 'Webinar', priceVnd: 0 })).toBe('- Webinar: miễn phí (0đ)');
  });
  it('bảng giá → đoạn có tiêu đề + "học phí" (tìm trúng); chia khi dài', () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ name: `Khoá ${i}`, priceVnd: 1_000_000 * (i + 1) }));
    const chunks = priceListChunks('Bảng giá TAKI', rows, 300);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.startsWith('Bảng giá TAKI (bảng giá, học phí, chi phí):') && c.length <= 300)).toBe(true);
    expect(chunks.join('\n')).toContain('- Khoá 39: 40.000.000đ');
  });
  it('FAQ: mỗi cặp một đoạn; câu trả lời quá dài thì chia, giữ câu hỏi', () => {
    expect(faqChunks([{ q: 'Học ở đâu?', a: 'Hà Nội.' }])).toEqual(['Hỏi: Học ở đâu?\nĐáp: Hà Nội.']);
    const long = faqChunks([{ q: 'Lịch?', a: 'Câu. '.repeat(400) }], 300);
    expect(long.length).toBeGreaterThan(1);
    expect(long.every((c) => c.startsWith('Hỏi: Lịch?'))).toBe(true);
  });
  it('kiểm dòng: giá phải là số đồng nguyên ≥ 0, tên bắt buộc; FAQ đủ hỏi + đáp', () => {
    expect(validatePriceRows([{ name: ' Khoá  A ', priceVnd: 990000, note: '' }])).toEqual([{ name: 'Khoá A', priceVnd: 990000 }]);
    expect(() => validatePriceRows([])).toThrow(/ít nhất/);
    expect(() => validatePriceRows([{ name: 'A', priceVnd: 1.5 }])).toThrow(/Dòng 1/);
    expect(() => validatePriceRows([{ name: 'A', priceVnd: '15tr' }])).toThrow(/số đồng/);
    expect(() => validatePriceRows([{ name: '', priceVnd: 1 }])).toThrow(/tên/);
    expect(() => validateFaqRows([{ q: 'Hỏi?', a: '' }])).toThrow(/Câu 1/);
    expect(validateFaqRows([{ q: 'Hỏi?', a: 'Đáp.' }])).toEqual([{ q: 'Hỏi?', a: 'Đáp.' }]);
  });
});

describe('truy vấn tìm (bỏ dấu, gần đúng)', () => {
  it('bỏ dấu, bỏ từ đệm, giữ từ khoá', () => {
    expect(queryTerms('Anh ơi cho em hỏi học phí khoá AI bao nhiêu ạ?')).toEqual(['hoc', 'phi', 'khoa', 'ai', 'bao', 'nhieu']);
    expect(queryTerms('ok ạ')).toEqual([]);
    expect(queryTerms("'; DROP TABLE x; --")).toEqual(['drop', 'table', 'x']);
  });
  it('tsquery: tiền tố cho từ ≥ 3 ký tự + cụm 2 từ', () => {
    expect(buildTsQuery(['hoc', 'phi', 'ai'])).toBe('hoc:* | phi:* | ai | (hoc <-> phi) | (phi <-> ai)');
    expect(buildTsQuery([])).toBeNull();
  });
  it('chữ để tìm của đoạn gồm cả tiêu đề, bỏ dấu', () => {
    expect(searchTextOf('Bảng giá', 'Khoá ĐÀO TẠO')).toBe('bang gia khoa dao tao');
  });
});
