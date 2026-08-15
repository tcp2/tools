#!/usr/bin/env node
// ═══════════════════════════════════════════════
// DEBUG: inspect DOM structure cua trang chapter
// In ra top element co nhieu text Trung nhat de tim selector dung cho content
// Usage: node bin/inspect.js <chapter-url>
// ═══════════════════════════════════════════════

require('dotenv').config();
const { QidianScraper } = require('../service/scraper');

const url = process.argv[2];
if (!url) {
    console.error('Usage: node bin/inspect.js <chapter-url>');
    process.exit(1);
}

(async () => {
    const scraper = new QidianScraper();
    await scraper.launch();

    try {
        console.log(`\nLoad: ${url}`);
        await scraper.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await scraper.page.waitForTimeout(3000);
        await scraper._scrollToBottom();
        await scraper.page.waitForTimeout(1000);

        // Phan tich DOM: tim element co nhieu text Trung
        const candidates = await scraper.page.evaluate(() => {
            const results = [];
            const all = document.querySelectorAll('*');

            for (const el of all) {
                // Bo qua script/style/svg/img
                if (['SCRIPT', 'STYLE', 'SVG', 'IMG', 'NOSCRIPT', 'LINK', 'META'].includes(el.tagName)) continue;

                // Lay text truc tiep cua element (khong gop child elements)
                const directText = Array.from(el.childNodes)
                    .filter(n => n.nodeType === Node.TEXT_NODE)
                    .map(n => n.textContent.trim())
                    .join('');

                // Hoac tat ca text bao gom child
                const allText = (el.textContent || '').trim();

                // Dem ky tu Trung
                const chineseCount = (allText.match(/[一-鿿]/g) || []).length;
                if (chineseCount < 100) continue;  // bo qua element it text

                // Lay info element
                const rect = el.getBoundingClientRect();
                const id = el.id ? `#${el.id}` : '';
                const cls = el.className && typeof el.className === 'string'
                    ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.')
                    : '';
                const tag = el.tagName.toLowerCase();

                // So child element (uoc tinh do "container" cua element)
                const childCount = el.children.length;
                const pCount = el.querySelectorAll('p').length;

                results.push({
                    selector: `${tag}${id}${cls}`,
                    chineseChars: chineseCount,
                    width: Math.round(rect.width),
                    height: Math.round(rect.height),
                    x: Math.round(rect.x),
                    y: Math.round(rect.y),
                    childCount,
                    pCount,
                    preview: allText.slice(0, 80).replace(/\s+/g, ' '),
                });
            }

            // Sap xep theo so ky tu Trung giam dan
            results.sort((a, b) => b.chineseChars - a.chineseChars);
            return results.slice(0, 30);
        });

        console.log(`\n${'='.repeat(100)}`);
        console.log('TOP 30 ELEMENT CO NHIEU TEXT TRUNG');
        console.log('='.repeat(100));

        candidates.forEach((c, i) => {
            console.log(`\n[${i + 1}] ${c.selector}`);
            console.log(`    chars=${c.chineseChars} | size=${c.width}x${c.height} @ (${c.x},${c.y}) | children=${c.childCount} | <p>=${c.pCount}`);
            console.log(`    preview: ${c.preview}...`);
        });

        // Goi y selector
        console.log(`\n${'='.repeat(100)}`);
        console.log('GOI Y');
        console.log('='.repeat(100));
        // Element co <p> tag va vua phai (khong qua to nhu body)
        const goodCandidates = candidates.filter(c =>
            c.pCount >= 3 && c.chineseChars >= 500 && c.width < 1200
        );
        if (goodCandidates.length > 0) {
            console.log('Selector tot nhat (co nhieu <p> + chi chua content):');
            goodCandidates.slice(0, 5).forEach((c, i) => {
                console.log(`   ${i + 1}. ${c.selector}  (${c.chineseChars} chars, ${c.pCount} <p>)`);
            });
        } else {
            console.log('Khong tim duoc element ly tuong, kiem tra top 5 ben tren.');
        }

        console.log(`\nSau khi chon, sua SEL.chapterContent trong service/scraper.js`);
    } catch (err) {
        console.error('Fail:', err.message);
    } finally {
        await scraper.close();
    }
})();
