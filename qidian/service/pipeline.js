// ═══════════════════════════════════════════════
// PIPELINE: scrape -> (DOM | screenshot+OCR) -> translate
// ═══════════════════════════════════════════════

require('dotenv').config();
const fs = require('fs');
const path = require('path');

const { QidianScraper, cleanOcrText } = require('./scraper');
const ocr = require('./ocr');
const {
    buildSystemBlocks,
    translateChapterFromText,
    formatDuration,
} = require('./translator');

const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'input', 'raw');
const SCREENSHOT_DIR = path.join(ROOT, 'cache', 'screenshots');
const OUTPUT_DIR = path.join(ROOT, 'output');

const sanitizeName = (s) => (s || 'novel').replace(/[\\/:*?"<>|]/g, '_').slice(0, 100);

const ensureDir = (p) => { if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true }); };

// ═══════════════════════════════════════════════
// XU LY 1 CHUONG
// ═══════════════════════════════════════════════

const processChapter = async ({
    scraper,
    chapter,
    novelName,
    outputDir,
    rawDir,
    shotDir,
    systemBlocks,
    force,
    skipTranslate,
}) => {
    const num = chapter.chapterNum;
    const padded = String(num).padStart(3, '0');
    const outFile = path.join(outputDir, `chuong_${padded}.txt`);
    const rawFile = path.join(rawDir, `chuong_${padded}.txt`);

    if (!force && fs.existsSync(outFile)) {
        console.log(`[${novelName}] Chuong ${num}: skip (output da co)`);
        return { num, skipped: true };
    }

    console.log(`\n[${novelName}] Chuong ${num}: ${chapter.title}`);

    // 1. Extract
    const result = await scraper.extractChapter(chapter.url, {
        saveScreenshots: true,
        screenshotDir: path.join(shotDir, `chuong_${padded}`),
        expectedWordCount: chapter.wordCount || 0,
    });

    if (result.locked) {
        console.warn(`   [LOCKED] Chuong ${num} can nap VIP hoac chua mo — bo qua.`);
        return { num, skipped: true, locked: true };
    }

    let zhText = '';
    if (result.source === 'dom') {
        zhText = result.text;
    } else {
        // OCR fallback
        console.log(`   OCR ${result.screenshots.length} mieng...`);
        const raw = await ocr.recognizeMany(result.screenshots, { concurrency: 2 });
        zhText = cleanOcrText(raw);
        console.log(`   Sau clean: ${zhText.length} ky tu`);
    }

    if (!zhText || zhText.trim().length < 20) {
        console.warn(`   Noi dung qua ngan (${zhText.length} ky tu), bo qua chuong nay.`);
        return { num, success: false, error: 'empty content' };
    }

    // 2. Save raw
    ensureDir(rawDir);
    fs.writeFileSync(rawFile, `${result.title}\n\n${zhText}\n`, 'utf8');
    console.log(`   Raw -> ${path.relative(ROOT, rawFile)}`);

    if (skipTranslate) return { num, success: true, skipTranslate: true };

    // 3. Translate
    const start = Date.now();
    if (fs.existsSync(outFile)) fs.unlinkSync(outFile);

    await translateChapterFromText(
        {
            chapterNum: num,
            title: result.title,
            content: zhText,
            hasTitleLine: false, // title da tach roi, can dich them
        },
        outputDir,
        systemBlocks,
    );

    const elapsed = Date.now() - start;
    console.log(`   Dich xong ${formatDuration(elapsed)} -> ${path.relative(ROOT, outFile)}`);
    return { num, success: true, elapsed, source: result.source };
};

// ═══════════════════════════════════════════════
// XU LY 1 NOVEL
// ═══════════════════════════════════════════════

const processNovel = async ({ scraper, novel, options }) => {
    const novelLabel = sanitizeName(novel.name);
    const outputDir = path.join(OUTPUT_DIR, novelLabel);
    const rawDir = path.join(RAW_DIR, novelLabel);
    const shotDir = path.join(SCREENSHOT_DIR, novelLabel);
    ensureDir(outputDir);

    // 1. Resolve bookId
    let bookId = novel.bookId;
    if (!bookId) {
        const found = await scraper.searchNovel(novel.name, novel.author);
        bookId = found.bookId;
    }

    // 2. List + pick chapters
    const allChapters = await scraper.listChapters(bookId);
    const picked = scraper.pickChapters(allChapters, novel.chapters);
    console.log(`[${novelLabel}] Se xu ly ${picked.length}/${allChapters.length} chuong`);

    const systemBlocks = options.skipTranslate ? null : buildSystemBlocks();
    const results = [];

    for (const ch of picked) {
        try {
            const r = await processChapter({
                scraper,
                chapter: ch,
                novelName: novelLabel,
                outputDir,
                rawDir,
                shotDir,
                systemBlocks,
                force: novel.force === true,
                skipTranslate: options.skipTranslate,
            });
            results.push(r);
        } catch (err) {
            console.error(`[${novelLabel}] Loi chuong ${ch.chapterNum}:`, err.message);
            results.push({ num: ch.chapterNum, success: false, error: err.message });
        }
        await new Promise(r => setTimeout(r, options.delayMs || 1000));
    }

    return { novel: novelLabel, bookId, results };
};

// ═══════════════════════════════════════════════
// MAIN
// ═══════════════════════════════════════════════

const runPipeline = async (options = {}) => {
    const configPath = options.config || path.join(ROOT, 'config', 'novels.json');
    if (!fs.existsSync(configPath)) {
        throw new Error(`Khong tim thay config: ${configPath}`);
    }
    const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const novels = cfg.novels || [];
    if (!novels.length) {
        console.warn('config/novels.json: khong co truyen nao.');
        return;
    }

    console.log(`Pipeline khoi dong: ${novels.length} truyen`);
    if (options.skipTranslate) console.log('(Mode: scrape-only, khong dich)');

    const scraper = new QidianScraper();
    await scraper.launch();

    const all = [];
    try {
        for (const novel of novels) {
            try {
                const r = await processNovel({ scraper, novel, options });
                all.push(r);
            } catch (err) {
                console.error(`Loi truyen "${novel.name}":`, err.message);
                all.push({ novel: novel.name, error: err.message });
            }
        }
    } finally {
        await scraper.close();
    }

    // Summary
    console.log(`\n${'='.repeat(60)}`);
    console.log('SUMMARY');
    console.log('='.repeat(60));
    for (const n of all) {
        if (n.error) {
            console.log(`  [FAIL] ${n.novel}: ${n.error}`);
            continue;
        }
        const ok = n.results.filter(r => r.success).length;
        const locked = n.results.filter(r => r.locked).length;
        const skipped = n.results.filter(r => r.skipped && !r.locked).length;
        const fail = n.results.filter(r => !r.success && !r.skipped).length;
        console.log(`  [${n.novel}] OK=${ok} LOCKED=${locked} SKIP=${skipped} FAIL=${fail} (book ${n.bookId})`);
    }
    return all;
};

// ═══════════════════════════════════════════════
// TEST 1 CHUONG BANG URL TRUC TIEP
// Bypass search + listChapters, dung de debug scraper
// ═══════════════════════════════════════════════

const processDirectUrl = async (chapterUrl, options = {}) => {
    const outputDir = path.join(OUTPUT_DIR, 'test');
    const rawDir = path.join(RAW_DIR, 'test');
    const shotDir = path.join(SCREENSHOT_DIR, 'test');

    const scraper = new QidianScraper();
    await scraper.launch();

    try {
        console.log(`\nExtract: ${chapterUrl}`);
        const result = await scraper.extractChapter(chapterUrl, {
            saveScreenshots: true,
            screenshotDir: shotDir,
        });

        let zhText = '';
        if (result.source === 'dom') {
            zhText = result.text;
        } else {
            console.log(`OCR ${result.screenshots.length} mieng...`);
            const raw = await ocr.recognizeMany(result.screenshots, { concurrency: 2 });
            zhText = cleanOcrText(raw);
            console.log(`Sau clean: ${zhText.length} ky tu`);
        }

        if (!zhText || zhText.trim().length < 20) {
            console.warn(`Noi dung qua ngan (${zhText.length} ky tu), co the bi block.`);
            return;
        }

        ensureDir(rawDir);
        const rawFile = path.join(rawDir, 'chuong_test.txt');
        fs.writeFileSync(rawFile, `${result.title}\n\n${zhText}\n`, 'utf8');

        console.log(`\nTitle  : ${result.title}`);
        console.log(`Source : ${result.source}`);
        console.log(`Do dai : ${zhText.length} ky tu`);
        console.log(`Raw    : ${path.relative(ROOT, rawFile)}`);
        console.log(`\n--- PREVIEW (500 ky tu dau) ---`);
        console.log(zhText.slice(0, 500));
        console.log('--- END PREVIEW ---');

        if (options.skipTranslate) return;

        ensureDir(outputDir);
        const systemBlocks = buildSystemBlocks();
        await translateChapterFromText(
            { chapterNum: 0, title: result.title, content: zhText, hasTitleLine: false },
            outputDir,
            systemBlocks,
        );
        const outFile = path.join(outputDir, 'chuong_000.txt');
        console.log(`\nOutput : ${path.relative(ROOT, outFile)}`);
    } finally {
        await scraper.close();
    }
};

module.exports = { runPipeline, processNovel, processChapter, processDirectUrl };
