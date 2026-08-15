const fs = require("fs");
const { writeFileSync, existsSync, mkdirSync, statSync, createReadStream, readFileSync } = fs;
const readline = require("readline");
const path = require("path");
const AdmZip = require("adm-zip");
const cheerio = require("cheerio");

// ═══════════════════════════════════════════════
// LOAD TÀI NGUYÊN (nhỏ, đọc bình thường)
// ═══════════════════════════════════════════════

const loadDictionary = () => {
    try {
        const dict = JSON.parse(readFileSync('cache/vietphrase.json', 'utf8'));
        const sections = [];
        if (Object.keys(dict.characters || {}).length > 0) {
            sections.push(`[NHAN VAT & DIA DANH]\n${Object.entries(dict.characters).map(([k, v]) => `  ${k} - ${v}`).join('\n')}`);
        }
        if (Object.keys(dict.terms || {}).length > 0) {
            sections.push(`[THUAT NGU TIEN HIEP]\n${Object.entries(dict.terms).map(([k, v]) => `  ${k} - ${v}`).join('\n')}`);
        }
        if (Object.keys(dict.titles || {}).length > 0) {
            sections.push(`[DANH HIEU & KHAC]\n${Object.entries(dict.titles).map(([k, v]) => `  ${k} - ${v}`).join('\n')}`);
        }
        return `--- BO TU DIEN ---\n${sections.join('\n\n')}`;
    } catch {
        console.warn("Khong tim thay vietphrase.json, bo qua tu dien.");
        return "";
    }
};

const loadCorrections = () => {
    try {
        const corrections = JSON.parse(readFileSync('cache/corrections.json', 'utf8'));
        if (!corrections.length) return "";
        const lines = corrections.map(c =>
            `- DUNG dich "${c.wrong}" -> hay dung "${c.correct}"${c.note ? ` (ly do: ${c.note})` : ""}`
        ).join('\n');
        return `--- CAC LOI CAN TRANH ---\n${lines}`;
    } catch {
        return "";
    }
};

// ═══════════════════════════════════════════════
// PASS 1: SCAN FILE - chi luu byte offset, KHONG load content
// File MB lon van chay tot vi readline doc tung dong
// ═══════════════════════════════════════════════

const scanChapterOffsets = (filePath) => {
    return new Promise((resolve, reject) => {
        const chapterRegex = /^第(\d+)章([^\n]*)/;
        const index = [];
        let byteOffset = 0;

        // Detect CRLF hay LF de tinh offset chinh xac
        const rawBuf = Buffer.alloc(4096);
        const fd = fs.openSync(filePath, 'r');
        const bytesRead = fs.readSync(fd, rawBuf, 0, 4096, 0);
        fs.closeSync(fd);
        const sample = rawBuf.slice(0, bytesRead).toString('utf8');
        const lineEnding = sample.includes('\r\n') ? 2 : 1; // CRLF=2, LF=1

        const rl = readline.createInterface({
            input: createReadStream(filePath, { encoding: 'utf8' }),
            crlfDelay: Infinity,
        });

        rl.on('line', (line) => {
            // BUG FIX 1: luon cong offset TRUOC, khong skip dong trong
            // BUG FIX 2: trim fullwidth space 　 truoc khi match
            // BUG FIX 3: dung lineEnding de tinh offset chuan cho ca CRLF va LF
            const lineBytes = Buffer.byteLength(line, 'utf8') + lineEnding;

            const trimmed = line.replace(/^[\s　]+/, ''); // trim ca fullwidth space
            const match = trimmed.match(chapterRegex);
            if (match) {
                index.push({
                    chapterNum: parseInt(match[1], 10),
                    title: trimmed.trim(),
                    byteStart: byteOffset,
                });
            }

            byteOffset += lineBytes; // LUON chay, ke ca dong trong
        });

        rl.on('close', () => {
            if (index.length === 0) {
                return reject(new Error("Khong tim thay chuong nao! Kiem tra format: 第X章"));
            }

            const fileSize = statSync(filePath).size;

            // Khu trung: cung so chuong xuat hien nhieu lan (preview cuoi chuong truoc)
            // -> giu lai occurrence CUOI CUNG (vi tri thuc su cua chuong do)
            const dedupMap = new Map();
            for (const ch of index) {
                dedupMap.set(ch.chapterNum, ch); // ghi de, gia tri cuoi thang
            }
            const deduped = [...dedupMap.values()].sort((a, b) => a.byteStart - b.byteStart);

            const dupCount = index.length - deduped.length;
            if (dupCount > 0) {
                console.log(`Bo ${dupCount} dong tieu de trung (preview cuoi chuong).`);
            }

            const chapters = deduped.map((ch, i) => ({
                ...ch,
                byteEnd: i + 1 < deduped.length ? deduped[i + 1].byteStart : fileSize,
                hasTitleLine: true,
            }));

            const sizeMB = (fileSize / 1024 / 1024).toFixed(2);
            console.log(`Scan xong: ${chapters.length} chuong | ${sizeMB} MB`);
            resolve(chapters);
        });

        rl.on('error', reject);
    });
};

// ═══════════════════════════════════════════════
// SCAN FILE 1 CHUONG - tao 1 chapter object duy nhat
// Neu dong dau co marker `第X章` -> dung lam title; neu khong -> dung ten file
// ═══════════════════════════════════════════════

const scanSingleChapter = (filePath) => {
    return new Promise((resolve, reject) => {
        const fileSize = statSync(filePath).size;
        const chapterRegex = /^第(\d+)章([^\n]*)/;

        const rl = readline.createInterface({
            input: createReadStream(filePath, { encoding: 'utf8' }),
            crlfDelay: Infinity,
        });

        let firstLine = null;
        rl.on('line', (line) => {
            if (firstLine === null) {
                firstLine = line;
                rl.close();
            }
        });

        rl.on('close', () => {
            const trimmed = (firstLine || '').replace(/^[\s　]+/, '').trim();
            const match = trimmed.match(chapterRegex);

            const baseName = path.basename(filePath, path.extname(filePath));
            const numFromName = baseName.match(/(\d+)/);

            if (match) {
                resolve({
                    chapterNum: parseInt(match[1], 10),
                    title: trimmed,
                    byteStart: 0,
                    byteEnd: fileSize,
                    hasTitleLine: true,
                });
            } else {
                resolve({
                    chapterNum: numFromName ? parseInt(numFromName[1], 10) : 1,
                    title: baseName,
                    byteStart: 0,
                    byteEnd: fileSize,
                    hasTitleLine: false,
                });
            }
        });

        rl.on('error', reject);
    });
};

// ═══════════════════════════════════════════════
// SCAN FILE EPUB - giai nen, doc spine, trich tung chuong
// Tra ve mang chapter object kem san `content` (text da clean HTML)
// ═══════════════════════════════════════════════

const scanEpubChapters = async (filePath) => {
    const zip = new AdmZip(filePath);
    const entries = zip.getEntries();
    const entryMap = new Map(entries.map(e => [e.entryName, e]));

    // 1. container.xml -> tim duong dan OPF
    const containerEntry = entryMap.get('META-INF/container.xml');
    if (!containerEntry) throw new Error('EPUB invalid: thieu META-INF/container.xml');
    const $container = cheerio.load(containerEntry.getData().toString('utf8'), { xmlMode: true });
    const opfPath = $container('rootfile').attr('full-path');
    if (!opfPath) throw new Error('EPUB invalid: khong tim thay rootfile');

    // 2. Parse OPF -> manifest + spine
    const opfEntry = entryMap.get(opfPath);
    if (!opfEntry) throw new Error(`EPUB invalid: thieu ${opfPath}`);
    const $opf = cheerio.load(opfEntry.getData().toString('utf8'), { xmlMode: true });

    const manifest = {};
    $opf('manifest item').each((_, el) => {
        const id = $opf(el).attr('id');
        const href = $opf(el).attr('href');
        const mediaType = $opf(el).attr('media-type');
        if (id && href) manifest[id] = { href, mediaType };
    });

    const opfDir = path.posix.dirname(opfPath);
    const joinPath = (p) => (opfDir === '.' || opfDir === '') ? p : path.posix.join(opfDir, p);

    const spineHrefs = [];
    $opf('spine itemref').each((_, el) => {
        const idref = $opf(el).attr('idref');
        const item = manifest[idref];
        if (!item) return;
        if (!item.mediaType || !/(html|xhtml)/i.test(item.mediaType)) return;
        spineHrefs.push(joinPath(item.href));
    });

    if (spineHrefs.length === 0) throw new Error('EPUB invalid: spine rong');

    // 3. Trich noi dung tung chuong
    const chapters = [];
    let counter = 1;

    for (const href of spineHrefs) {
        const entry = entryMap.get(href);
        if (!entry) continue;
        const xhtml = entry.getData().toString('utf8');
        const $ = cheerio.load(xhtml);
        $('script, style').remove();

        // Title: uu tien h1/h2, fallback <title> cua page
        let title = (
            $('h1').first().text() ||
            $('h2').first().text() ||
            $('title').first().text() ||
            ''
        ).trim().replace(/\s+/g, ' ');

        // Body: walk block elements de giu paragraph, bo phan tu cha co block con
        const blocks = [];
        $('body').find('p, div, h1, h2, h3, h4, h5, h6, li, blockquote').each((_, el) => {
            const $el = $(el);
            const hasBlockChild = $el.children('p, div, h1, h2, h3, h4, h5, h6, li, blockquote').length > 0;
            if (hasBlockChild) return;
            const text = $el.text().trim();
            if (text) blocks.push(text);
        });

        let body = blocks.join('\n\n').trim();
        if (!body) body = ($('body').text() || '').trim();

        // Bo qua trang qua ngan (cover, copyright, blank...)
        if (!body || body.length < 20) {
            console.log(`  Bo qua: ${href} (rong/qua ngan)`);
            continue;
        }

        if (!title) title = `Chuong ${counter}`;

        // Neu title trung voi dau body, tach ra de tranh dich 2 lan
        const firstBlock = (blocks[0] || '').trim();
        if (firstBlock && firstBlock === title) {
            body = blocks.slice(1).join('\n\n').trim();
        }

        chapters.push({
            chapterNum: counter,
            title,
            content: body,
            hasTitleLine: false,
        });
        counter++;
    }

    if (chapters.length === 0) {
        throw new Error('EPUB: khong trich xuat duoc chuong nao');
    }

    console.log(`EPUB scan xong: ${chapters.length} chuong`);
    return chapters;
};

// ═══════════════════════════════════════════════
// PASS 2: DOC NOI DUNG TUNG CHUONG theo byte range
// Chi load dung phan can dung vao RAM
// `skipTitleLine = true` -> bo qua dong dau (title), default true cho multi-mode
// ═══════════════════════════════════════════════

const readChapterContent = (filePath, byteStart, byteEnd, skipTitleLine = true) => {
    return new Promise((resolve, reject) => {
        const chunks = [];
        const stream = createReadStream(filePath, {
            encoding: 'utf8',
            start: byteStart,
            end: byteEnd - 1,
        });

        stream.on('data', (chunk) => chunks.push(chunk));
        stream.on('end', () => {
            const raw = chunks.join('');
            if (!skipTitleLine) {
                resolve(raw.trim());
                return;
            }
            const firstNewline = raw.indexOf('\n');
            const body = firstNewline === -1 ? "" : raw.slice(firstNewline + 1).trim();
            resolve(body);
        });
        stream.on('error', reject);
    });
};

// ═══════════════════════════════════════════════
// CHIA BATCH (cat thong minh theo cau)
// ═══════════════════════════════════════════════

const splitIntoBatches = (text, batchSize) => {
    const batches = [];
    let remaining = text;

    while (remaining.length > 0) {
        if (remaining.length <= batchSize) {
            batches.push(remaining);
            break;
        }

        let cutAt = batchSize;
        const searchZone = remaining.slice(batchSize - 200, batchSize + 200);

        const newlineIdx = searchZone.lastIndexOf('\n');
        const periodIdx = Math.max(
            searchZone.lastIndexOf('。'), // 。
            searchZone.lastIndexOf('！'), // ！
            searchZone.lastIndexOf('？'), // ？
        );

        if (newlineIdx !== -1) {
            cutAt = batchSize - 200 + newlineIdx + 1;
        } else if (periodIdx !== -1) {
            cutAt = batchSize - 200 + periodIdx + 1;
        }

        batches.push(remaining.slice(0, cutAt));
        remaining = remaining.slice(cutAt);
    }

    return batches;
};

// ═══════════════════════════════════════════════
// HELPER NHO
// ═══════════════════════════════════════════════

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// ═══════════════════════════════════════════════
// GHI FILE OUTPUT (append tung batch)
// ═══════════════════════════════════════════════

const appendToOutput = (chapterNum, content, outputDir) => {
    if (!existsSync(outputDir)) mkdirSync(outputDir, { recursive: true });
    const fileName = `chuong_${String(chapterNum).padStart(3, '0')}.txt`;
    const filePath = path.join(outputDir, fileName);
    fs.appendFileSync(filePath, content + '\n', 'utf8');
    return filePath;
};

// ═══════════════════════════════════════════════
// THEM CORRECTION VAO FILE
// ═══════════════════════════════════════════════

const addCorrection = (wrong, correct, note = "") => {
    const filePath = 'cache/corrections.json';
    let corrections = [];
    try {
        corrections = JSON.parse(readFileSync(filePath, 'utf8'));
    } catch {
        corrections = [];
    }

    // Tránh trùng lặp
    const exists = corrections.find(c => c.wrong === wrong);
    if (exists) {
        exists.correct = correct;
        exists.note = note;
        console.log(`🔄 Đã cập nhật correction: "${wrong}" → "${correct}"`);
    } else {
        corrections.push({ wrong, correct, note });
        console.log(`✅ Đã thêm correction: "${wrong}" → "${correct}"`);
    }

    writeFileSync(filePath, JSON.stringify(corrections, null, 2), 'utf8');
};

module.exports = {
    loadDictionary,
    loadCorrections,
    scanChapterOffsets,
    scanSingleChapter,
    scanEpubChapters,
    readChapterContent,
    splitIntoBatches,
    sleep,
    appendToOutput,
    addCorrection,
};
