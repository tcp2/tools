require('dotenv').config();

const Anthropic = require('@anthropic-ai/sdk');
const fs = require("fs");
const { existsSync, statSync } = fs;
const path = require("path");

const {
    loadDictionary,
    loadCorrections,
    scanChapterOffsets,
    scanSingleChapter,
    scanEpubChapters,
    readChapterContent,
    splitIntoBatches,
    sleep,
    appendToOutput,
} = require('./translator_ultils');

const anthropic = new Anthropic({ apiKey: process.env.CLAUDE_API_KEY });

// ═══════════════════════════════════════════════
// CONFIG
// ═══════════════════════════════════════════════

const CONFIG = {
    model: "claude-sonnet-4-6",
    batchSize: 6000,
    maxTokens: 10000,
    temperature: 0.6,
    sourceMode: "multi",     // "multi" = file txt nhieu chuong | "single" = file txt 1 chuong | "epub" = file .epub
    testChapters: 1,         // chi ap dung cho multi mode. null = dich toan bo
    testOrder: "asc",       // "asc" = 2 chuong dau | "desc" = 2 chuong cuoi
    outputDir: "output",
    concurrency: 3,          // so batch chay song song cung luc
    delayBetweenChapters: 500,
};

// ═══════════════════════════════════════════════
// PARSE CLI ARGS
// CLI override CONFIG: --multi | --single | --epub
// Tu dong detect epub neu file co duoi .epub (tru khi co flag khac)
// node service/translator.js path/to/file.txt --epub
// ═══════════════════════════════════════════════

const parseArgs = () => {
    const args = process.argv.slice(2);
    const sourceFile = args.find(a => !a.startsWith('--')) || "input/Kiem_Lai_FULL.txt";

    let sourceMode = null;
    if (args.includes('--single')) sourceMode = 'single';
    else if (args.includes('--multi')) sourceMode = 'multi';
    else if (args.includes('--epub')) sourceMode = 'epub';

    // Auto-detect bang duoi file neu khong co CLI flag
    if (!sourceMode) {
        if (sourceFile.toLowerCase().endsWith('.epub')) sourceMode = 'epub';
        else sourceMode = CONFIG.sourceMode;
    }

    return { sourceFile, sourceMode };
};

// ═══════════════════════════════════════════════
// GOI API DICH TUNG BATCH
// ═══════════════════════════════════════════════

const translateBatch = async (text, batchNum, totalBatches, chapterTitle, systemBlocks) => {
    console.log(`   Batch ${batchNum}/${totalBatches} (${text.length} ky tu)...`);

    const params = {
        model: CONFIG.model,
        max_tokens: CONFIG.maxTokens,
        ...(CONFIG.model !== "claude-opus-4-7" && { temperature: CONFIG.temperature }),
        system: systemBlocks,
        messages: [{
            role: "user",
            content: `Day la doan ${batchNum}/${totalBatches} cua chuong "${chapterTitle}". Dich sang tieng Viet, chi tra ve ban dich:\n\n${text}`
        }],
    };

    let result = '';
    let inputTokens = 0, outputTokens = 0;

    if (text.length > 10000) {
        // Streaming bat buoc khi max_tokens lon
        const stream = await anthropic.messages.stream(params);
        for await (const chunk of stream) {
            if (chunk.type === 'content_block_delta' && chunk.delta?.type === 'text_delta') {
                result += chunk.delta.text;
            }
            if (chunk.type === 'message_delta' && chunk.usage) outputTokens = chunk.usage.output_tokens;
            if (chunk.type === 'message_start' && chunk.message?.usage) inputTokens = chunk.message.usage.input_tokens;
        }
    } else {
        const message = await anthropic.messages.create(params);
        result = message.content[0].text;
        inputTokens = message.usage.input_tokens;
        outputTokens = message.usage.output_tokens;
    }

    console.log(`   Xong batch ${batchNum} | in=${inputTokens} out=${outputTokens} tokens`);
    return result;
};

// ═══════════════════════════════════════════════
// DICH TOAN BO 1 CHUONG
// ═══════════════════════════════════════════════

const translateChapter = async (chapter, sourceFile, systemBlocks, outputDir) => {
    const chapterStart = Date.now();
    console.log(`\nDich: ${chapter.title}`);

    const fileName = `chuong_${String(chapter.chapterNum).padStart(3, '0')}.txt`;
    const outPath = path.join(outputDir, fileName);
    if (existsSync(outPath)) fs.unlinkSync(outPath);

    if (chapter.hasTitleLine !== false) {
        const titleTranslated = await translateBatch(chapter.title, 1, 1, "tieu de", systemBlocks);
        appendToOutput(chapter.chapterNum, titleTranslated + '\n', outputDir);
    }

    let body;
    if (chapter.content !== undefined) {
        body = chapter.content;
    } else {
        const skipTitle = chapter.hasTitleLine !== false;
        body = await readChapterContent(sourceFile, chapter.byteStart, chapter.byteEnd, skipTitle);
    }
    if (!body) return;

    const batches = splitIntoBatches(body, CONFIG.batchSize);
    const totalBatches = batches.length;
    console.log(`   Chia thanh ${totalBatches} batch (body: ${body.length} ky tu) | concurrent=${CONFIG.concurrency}`);

    // Parallel batch voi concurrency limit
    const results = new Array(totalBatches);
    let nextIdx = 0;
    let doneCount = 0;

    const worker = async () => {
        while (nextIdx < totalBatches) {
            const idx = nextIdx++;
            results[idx] = await translateBatch(batches[idx], idx + 1, totalBatches, chapter.title, systemBlocks);
            doneCount++;
            const percent = ((doneCount / totalBatches) * 100).toFixed(1);
            const bar = '#'.repeat(Math.floor(doneCount / totalBatches * 20)).padEnd(20, '-');
            console.log(`   [${bar}] ${percent}% (${doneCount}/${totalBatches} batch xong)`);
        }
    };

    await Promise.all(Array(Math.min(CONFIG.concurrency, totalBatches)).fill(null).map(() => worker()));

    // Ghi theo thu tu sau khi tat ca xong
    for (const translated of results) {
        appendToOutput(chapter.chapterNum, translated, outputDir);
    }

    const elapsed = Date.now() - chapterStart;
    console.log(`   Xong: ${outPath} | thoi gian: ${formatDuration(elapsed)}`);
    return elapsed;
};

// ═══════════════════════════════════════════════
// LOAD CHAPTERS THEO MODE
// ═══════════════════════════════════════════════

const loadChapters = async (sourceFile, sourceMode) => {
    if (sourceMode === 'single') {
        const single = await scanSingleChapter(sourceFile);
        console.log(`Single mode: chuong ${single.chapterNum} - "${single.title}"`);
        return [single];
    }
    if (sourceMode === 'epub') {
        return await scanEpubChapters(sourceFile);
    }
    // multi mode (default)
    return await scanChapterOffsets(sourceFile);
};

const pickChaptersToProcess = (allChapters, sourceMode) => {
    if (sourceMode === 'single') return allChapters;
    if (!CONFIG.testChapters) return allChapters;
    // multi & epub: ap dung testChapters / testOrder
    return CONFIG.testOrder === 'desc'
        ? allChapters.slice(-CONFIG.testChapters)
        : allChapters.slice(0, CONFIG.testChapters);
};

const formatModeLabel = (mode) => {
    if (mode === 'single') return 'SINGLE (1 chuong)';
    if (mode === 'epub') return 'EPUB (.epub)';
    return 'MULTI (nhieu chuong)';
};

// ═══════════════════════════════════════════════
// FORMAT THOI GIAN
// ═══════════════════════════════════════════════

const formatDuration = (ms) => {
    if (ms < 1000) return `${ms}ms`;
    const totalSec = ms / 1000;
    if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
    const min = Math.floor(totalSec / 60);
    const sec = Math.floor(totalSec % 60);
    if (min < 60) return `${min}m ${sec}s`;
    const hr = Math.floor(min / 60);
    const remMin = min % 60;
    return `${hr}h ${remMin}m ${sec}s`;
};

// ═══════════════════════════════════════════════
// MAIN
// ═══════════════════════════════════════════════

// ═══════════════════════════════════════════════
// BUILD SYSTEM BLOCKS - tach ra de pipeline.js reuse
// ═══════════════════════════════════════════════

const buildSystemBlocks = () => {
    const dictionary = loadDictionary();
    const corrections = loadCorrections();
    return [
        {
            type: "text",
            text: `Bạn là dịch giả chuyên nghiệp chuyển ngữ tiểu thuyết Tiên Hiệp Trung Quốc sang tiếng Việt.
                    Yêu cầu:
                    1. Văn phong trang trọng, huyền bí, mang đậm chất kiếm hiệp/tiên hiệp.
                    2. Sử dụng từ Hán-Việt phù hợp (trận pháp, linh thạch, thần thức, tông môn...).
                    3. Câu văn trôi chảy, không lặp từ, ngắt câu chuẩn tiếng Việt.
                    4. Chỉ trả về bản dịch, không thêm chú thích hay giải thích.
                    5. Định dạng đầu ra: mỗi đoạn văn xuống dòng riêng, cách nhau bằng 1 dòng trống. Input có thể là văn bản liền mạch không xuống hàng — hãy tự nhận biết ranh giới đoạn văn qua ngữ nghĩa và dấu câu rồi chia đoạn hợp lý khi dịch.`
        },
        ...(dictionary ? [{ type: "text", text: dictionary, cache_control: { type: "ephemeral" } }] : []),
        ...(corrections ? [{ type: "text", text: corrections, cache_control: { type: "ephemeral" } }] : []),
    ];
};

// ═══════════════════════════════════════════════
// PUBLIC API - dich 1 chuong tu noi dung text co san (dung cho pipeline scrape)
// chapterObj: { chapterNum, title, content, hasTitleLine? }
// ═══════════════════════════════════════════════

const translateChapterFromText = async (chapterObj, outputDir, systemBlocks) => {
    if (!systemBlocks) systemBlocks = buildSystemBlocks();
    return await translateChapter(chapterObj, null, systemBlocks, outputDir);
};

// ═══════════════════════════════════════════════
// MAIN (CLI)
// ═══════════════════════════════════════════════

const main = async () => {
    const { sourceFile, sourceMode } = parseArgs();

    if (!existsSync(sourceFile)) {
        console.error(`Khong tim thay file: ${sourceFile}`);
        process.exit(1);
    }

    const sizeMB = (statSync(sourceFile).size / 1024 / 1024).toFixed(2);
    console.log(`\nBat dau pipeline dich thuat`);
    console.log(`Source: ${sourceFile} (${sizeMB} MB)`);
    console.log(`Mode: ${formatModeLabel(sourceMode)}`);
    console.log(`Model: ${CONFIG.model} | Batch: ${CONFIG.batchSize} ky tu | Concurrent: ${CONFIG.concurrency} | Temp: ${CONFIG.temperature}`);
    if (sourceMode !== 'single' && CONFIG.testChapters) {
        console.log(`TEST MODE: chi dich ${CONFIG.testChapters} chuong`);
    }

    const systemBlocks = buildSystemBlocks();

    // Load chapters theo mode
    const allChapters = await loadChapters(sourceFile, sourceMode);
    const chaptersToProcess = pickChaptersToProcess(allChapters, sourceMode);

    console.log(`\nSe dich ${chaptersToProcess.length}/${allChapters.length} chuong\n`);

    const totalStart = Date.now();
    const results = [];

    for (const chapter of chaptersToProcess) {
        try {
            const elapsed = await translateChapter(chapter, sourceFile, systemBlocks, CONFIG.outputDir);
            results.push({ num: chapter.chapterNum, title: chapter.title, success: true, elapsed });
        } catch (err) {
            console.error(`Loi chuong ${chapter.chapterNum}:`, err.message);
            results.push({ num: chapter.chapterNum, title: chapter.title, success: false, error: err.message });
        }

        const isLast = chapter === chaptersToProcess[chaptersToProcess.length - 1];
        if (!isLast) await sleep(CONFIG.delayBetweenChapters);
    }

    const totalElapsed = Date.now() - totalStart;
    const successResults = results.filter(r => r.success && typeof r.elapsed === 'number');
    const sumChapterMs = successResults.reduce((s, r) => s + r.elapsed, 0);
    const avgPerChapter = successResults.length > 0 ? sumChapterMs / successResults.length : 0;

    console.log(`\n${'='.repeat(50)}`);
    results.forEach(r => {
        const timeLabel = r.success && typeof r.elapsed === 'number' ? ` (${formatDuration(r.elapsed)})` : '';
        console.log(`  ${r.success ? 'OK' : 'FAIL'} Chuong ${r.num}: ${r.title}${timeLabel}`);
        if (!r.success) console.log(`       ${r.error}`);
    });
    console.log(`${'-'.repeat(50)}`);
    console.log(`Tong thoi gian:    ${formatDuration(totalElapsed)}`);
    if (successResults.length > 0) {
        console.log(`TB / chuong:       ${formatDuration(avgPerChapter)} (${successResults.length} chuong OK)`);
    }
    console.log(`Output: ./${CONFIG.outputDir}/`);
    console.log(`${'='.repeat(50)}\n`);
};

// ═══════════════════════════════════════════════
// EXPORTS - cho pipeline.js dung
// ═══════════════════════════════════════════════

module.exports = {
    CONFIG,
    buildSystemBlocks,
    translateBatch,
    translateChapter,
    translateChapterFromText,
    formatDuration,
};

// Chi chay main() khi file duoc invoke truc tiep (`node service/translator.js`)
if (require.main === module) {
    main().catch(err => {
        console.error("Loi:", err);
        process.exit(1);
    });
}
