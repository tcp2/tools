// ═══════════════════════════════════════════════
// QIDIAN SCRAPER (Playwright)
// Login: dung storageState save tu bin/login.js (tranh captcha + QR)
// Extract: thu DOM truoc, neu phat hien font obfuscate -> screenshot fallback
// ═══════════════════════════════════════════════

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const STORAGE_STATE = path.resolve(__dirname, '../auth/qidian.storageState.json');
const HEADLESS = process.env.HEADLESS !== 'false';
const SLOWMO = parseInt(process.env.SLOWMO || '0', 10);

// Qidian dung nhieu domain. Day la subset pho bien:
const URLS = {
    home: 'https://www.qidian.com/',
    login: 'https://passport.qidian.com/',
    search: (kw) => `https://www.qidian.com/search?kw=${encodeURIComponent(kw)}`,
    bookInfo: (id) => `https://www.qidian.com/book/${id}/`,
    catalog: (id) => `https://book.qidian.com/info/${id}/#Catalog`,
};

// Selector (dat o 1 cho de update khi qidian doi UI)
const SEL = {
    searchResultItem: '.book-img-text li, .res-book-item',
    searchResultTitle: '.book-mid-info h4 a, h3 a',
    searchResultAuthor: '.book-mid-info .author a:first-child, .author a:first-child, .book-mid-info p.author > a:first-of-type',
    catalogChapterLink: 'a.chapter-name',
    catalogChapterItem: 'li.chapter-item',
    chapterContent: 'main.content, main[id^="c-"], .read-content, .chapter-content, .text-wrap .read-content',
    chapterTitle: 'h1.j_chapterName, .chapter-name, .chapter-content h3, .print h1, .print h2, h1',
};

// Range Private Use Area (PUA): qidian thuong map font vao day -> DOM la gibberish
const PUA_RE = /[-]/g;

// ─── POST-PROCESS: strip noise khoi chapter text ────────────────────────────

/**
 * Clean text lay tu DOM (it noise hon, chu yeu annotation va sidebar item)
 */
const cleanChapterText = (text) => {
    return text
        // So comment trong vong tron: ①②③...⑳ va extended
        .replace(/[①-⑳⑴-⒇⒈-⒛㉑-㉟㊱-㊿]/g, '')
        // So annotation don (dong chi co 1-3 chu so, thuong la comment count badge)
        .replace(/^\d{1,3}\s*$/gm, '')
        // UI sidebar items hay xuat hien
        .replace(/^(目录|书详情|加书架|投票|夜间|设置|客户端|在书架|反馈|指南|举报|旧版|回书架)\s*$/gm, '')
        // Copyright / promo header
        .replace(/本作品由起点中文网[^\n]*/g, '')
        .replace(/@版权所有[^\n]*/g, '')
        // Footer promo + tac gia noi (cat het phan sau)
        .replace(/·作家说[\s\S]*$/, '')
        // Dong "thao luan nong"
        .replace(/讨论热烈[^\n]*/g, '')
        // Reader comment chen vao (dang "书友XXXXXXXX ...")
        .replace(/^书友\d+[^\n]*/gm, '')
        // Nhieu dong trong lien tiep -> 1 dong trong
        .replace(/\n{3,}/g, '\n\n')
        .trim();
};

/**
 * Clean text lay tu OCR (nhieu noise hon: header, sidebar xen, footer)
 * 1. Cat header: lay tu 第X章 tro di
 * 2. Cat footer: cat tai cac anchor cuoi chuong
 * 3. Strip sidebar UI xen giua noi dung
 */
const cleanOcrText = (text) => {
    // 1. Cat header - lay tu dong co "第X章" tro di
    const chapterTitleRe = /第[一二三四五六七八九十百千零\d]+章/;
    const titleMatch = text.match(chapterTitleRe);
    if (titleMatch) {
        const idx = text.indexOf(titleMatch[0]);
        const lineStart = text.lastIndexOf('\n', idx);
        text = text.slice(lineStart !== -1 ? lineStart + 1 : idx);
    }

    // 2. Cat footer tai cac anchor co dinh
    const footerAnchors = [
        /[-·—]?作家说/,
        /上起点中文网支持我/,
        /下载App/,
        /扫一扫，手机接着读/,
        /目录\s*下一章/,
    ];
    for (const pat of footerAnchors) {
        const m = text.search(pat);
        if (m !== -1) text = text.slice(0, m);
    }

    // 3. Strip noise
    return text
        // Dong "thao luan nong" va metadata chuong
        .replace(/讨论热烈[^\n]*/g, '')
        .replace(/\d+字\d{4}年\d{2}月\d{2}日[^\n]*/g, '') // "2463字2023年03月18日..."
        // Copyright
        .replace(/本作品由起点中文网[^\n]*/g, '')
        .replace(/@版权所有[^\n]*/g, '')
        // Reader comment (书友XXXXXXXX)
        .replace(/^书友\d+[^\n]*/gm, '')
        // Sidebar UI: xoa inline bat ke vi tri (chi UI terms, khong co trong van xuoi)
        .replace(/书详情|在书架|加书架|客户端|回书架/g, '')
        // 目录/投票/夜间/设置: xoa khi co surrounding la space/artifact (khong phai chu Han lien tiep)
        .replace(/(?<![一-鿿])目录(?![一-鿿])/g, '')
        .replace(/(?<![一-鿿])投票(?![一-鿿])/g, '')
        .replace(/(?<![一-鿿])夜间(?![一-鿿，。！？、])/g, '')
        .replace(/(?<![一-鿿])设置(?![一-鿿])/g, '')
        // Icon OCR artifact: :三 □ B C S √ ② 日 xuat hien dau dong hoac giua content
        .replace(/^[:：三□✓√BCSQ②日]\s*/gm, '')    // dau dong
        .replace(/\s+[□✓√BCSQ②]\s+(?=[一-鿿])/g, ' ')  // giua: icon kep boi space + sau la chu Han
        .replace(/(?<=[一-鿿。！？…」])\s+[□✓√BCSQ②]\s*/g, ' ')  // sau chu Han
        // So comment trong vong tron
        .replace(/[①-⑳⑴-⒇⒈-⒛㉑-㉟㊱-㊿]/g, '')
        // So comment cuoi dong (bat ke co space hay khong)
        .replace(/\d{1,3}$/gm, '')
        .replace(/^\d{1,3}\s*$/gm, '')
        // Nhieu dong trong -> 1
        .replace(/\n{3,}/g, '\n\n')
        .trim();
};

// ═══════════════════════════════════════════════
// Class chinh
// ═══════════════════════════════════════════════

class QidianScraper {
    constructor(opts = {}) {
        this.browser = null;
        this.context = null;
        this.page = null;
        this.opts = {
            headless: HEADLESS,
            slowMo: SLOWMO,
            puaThreshold: 0.05, // > 5% ky tu trong PUA -> coi nhu obfuscate
            ...opts,
        };
    }

    async launch() {
        this.browser = await chromium.launch({
            headless: this.opts.headless,
            slowMo: this.opts.slowMo,
            args: ['--disable-blink-features=AutomationControlled'],
        });

        const ctxOpts = {
            viewport: { width: 1366, height: 900 },
            userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
                '(KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36',
            locale: 'zh-CN',
            timezoneId: 'Asia/Shanghai',
        };

        if (fs.existsSync(STORAGE_STATE)) {
            ctxOpts.storageState = STORAGE_STATE;
            console.log('Load session tu', STORAGE_STATE);
        } else {
            console.warn('Khong co storageState, chay an danh. Chay `npm run login` truoc cho an toan.');
        }

        this.context = await this.browser.newContext(ctxOpts);
        // Stealth nhe: bo webdriver flag
        await this.context.addInitScript(() => {
            Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        });

        this.page = await this.context.newPage();
        return this;
    }

    async close() {
        if (this.context) await this.context.close();
        if (this.browser) await this.browser.close();
    }

    /**
     * Save storageState (goi sau khi login manual).
     */
    async saveSession() {
        const dir = path.dirname(STORAGE_STATE);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        await this.context.storageState({ path: STORAGE_STATE });
        console.log('Da luu session vao', STORAGE_STATE);
    }

    /**
     * Search truyen theo name + author. Tra ve { bookId, title, author, url } cua match dau.
     */
    async searchNovel(name, author) {
        console.log(`Search: "${name}" - ${author}`);
        await this.page.goto(URLS.search(name), { waitUntil: 'domcontentloaded', timeout: 30000 });
        await this.page.waitForTimeout(1500);

        const results = await this.page.$$eval(SEL.searchResultItem, (items, sel) => {
            return items.map((el) => {
                const titleEl = el.querySelector(sel.title);
                const authorEl = el.querySelector(sel.author);
                const href = titleEl ? titleEl.href : '';
                const m = href.match(/\/book\/(\d+)/);
                return {
                    title: titleEl ? titleEl.textContent.trim() : '',
                    author: authorEl ? authorEl.textContent.trim() : '',
                    url: href,
                    bookId: m ? m[1] : null,
                };
            });
        }, { title: SEL.searchResultTitle, author: SEL.searchResultAuthor });

        if (!results.length) throw new Error(`Search "${name}" khong co ket qua`);

        const exact = results.find(r =>
            r.title.includes(name) && (!author || r.author.includes(author))
        );
        const picked = exact || results[0];
        if (!picked.bookId) throw new Error(`Khong parse duoc bookId tu URL: ${picked.url}`);
        console.log(`  -> ${picked.title} / ${picked.author} (id=${picked.bookId})`);
        return picked;
    }

    /**
     * Lay danh sach chuong tu catalog page.
     * Thu nhieu URL pattern vi qidian doi cau truc thuong xuyen.
     * @returns {Promise<Array<{chapterNum, title, url, isVip}>>}
     */
    async listChapters(bookId) {
        console.log(`List chapters cho book ${bookId}`);

        const candidateUrls = [
            URLS.catalog(bookId),                               // book.qidian.com/info/<id>/#Catalog
            `https://www.qidian.com/book/${bookId}/`,           // www.qidian.com/book/<id>/
            `https://book.qidian.com/info/${bookId}/`,          // book.qidian.com/info/<id>/
            `https://m.qidian.com/book/${bookId}/catalog`,      // mobile (it bi block hon)
        ];

        let items = [];
        let usedUrl = '';
        for (const url of candidateUrls) {
            try {
                console.log(`   Thu URL: ${url}`);
                await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
                // Cho body ton tai (tranh evaluate bi null)
                await this.page.waitForSelector('body', { timeout: 15000 }).catch(() => {});
                await this.page.waitForTimeout(2000);

                // Scroll de catalog lazy-load (defensive: body co the chua attach khi domcontentloaded vua xong)
                await this._safeScrollToBottom();
                await this.page.waitForTimeout(1500);

                // Cho selector catalog xuat hien (max 5s, neu khong co thi tiep tuc thu)
                await this.page.waitForSelector(SEL.catalogChapterLink, { timeout: 5000 }).catch(() => {});

                items = await this.page.$$eval(SEL.catalogChapterItem, (lis) => {
                    return lis.map((li) => {
                        const a = li.querySelector('a.chapter-name');
                        if (!a) return null;
                        const href = a.getAttribute('href') || '';
                        const url = href.startsWith('//') ? 'https:' + href : href;
                        // VIP: li chua <em class="...chapter-locked...">
                        const isVip = !!li.querySelector('.chapter-locked, .iconfont.lock');
                        // wordCount tu title attribute: "... 章节字数：2463"
                        const titleAttr = a.getAttribute('title') || '';
                        const wcMatch = titleAttr.match(/章节字数：(\d+)/);
                        return {
                            title: a.textContent.trim(),
                            url,
                            isVip,
                            wordCount: wcMatch ? parseInt(wcMatch[1]) : 0,
                        };
                    }).filter(Boolean);
                }).catch(() => []);

                if (items.length > 0) {
                    usedUrl = url;
                    break;
                }
                console.log(`   -> 0 chuong, thu URL khac`);
            } catch (err) {
                console.log(`   -> loi: ${err.message.split('\n')[0]}`);
            }
        }

        if (!items.length) {
            const currentUrl = this.page.url();
            const title = await this.page.title().catch(() => '');
            throw new Error(`Khong tim thay chuong nao cho book ${bookId}. Last URL: ${currentUrl} | title: "${title}". Co the bookId sai hoac qidian doi selector (sua SEL.catalogChapterLink trong service/scraper.js).`);
        }

        // Gan chapterNum theo thu tu xuat hien (catalog da sort)
        const chapters = items.map((c, i) => ({ chapterNum: i + 1, ...c }));
        console.log(`  -> ${chapters.length} chuong (vip: ${chapters.filter(c => c.isVip).length}) [tu ${usedUrl}]`);
        return chapters;
    }

    /**
     * Loc chapters theo config: 'latest' | 'all' | [num] | { from, to }
     */
    pickChapters(allChapters, spec) {
        if (spec === 'latest') return [allChapters[allChapters.length - 1]];
        if (spec === 'all' || !spec) return allChapters;
        if (Array.isArray(spec)) {
            const set = new Set(spec);
            return allChapters.filter(c => set.has(c.chapterNum));
        }
        if (spec && typeof spec === 'object' && 'from' in spec) {
            const from = spec.from || 1;
            const to = spec.to || allChapters.length;
            return allChapters.filter(c => c.chapterNum >= from && c.chapterNum <= to);
        }
        throw new Error(`Spec chapters khong hop le: ${JSON.stringify(spec)}`);
    }

    /**
     * Trich noi dung 1 chuong. Return { title, text, source: 'dom'|'ocr', screenshots? }
     * Neu DOM bi obfuscate -> tra ve { needOcr: true, screenshots: Buffer[] }
     */
    async extractChapter(chapterUrl, opts = {}) {
        const { saveScreenshots = false, screenshotDir = null, expectedWordCount = 0 } = opts;

        await this.page.goto(chapterUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await this.page.waitForSelector('body', { timeout: 15000 }).catch(() => {});
        await this.page.waitForTimeout(3000);

        // Kiem tra trang co hien popup "这是VIP章节 需要订阅后才能阅读" khong
        const isLocked = await this.page.evaluate(() => {
            const bodyText = document.body?.innerText || '';
            if (bodyText.includes('这是VIP章节') || bodyText.includes('订阅本章')) return true;
            const lockSelectors = ['.lock-chapter', '.vip-tips', '.chapter-buy-tips', '.buy-chapter-wrap'];
            return lockSelectors.some(sel => !!document.querySelector(sel));
        }).catch(() => false);

        if (isLocked) {
            const title = await this._safeText(SEL.chapterTitle) || 'Untitled';
            return { title, text: '', source: 'dom', locked: true };
        }

        // Scroll de trigger lazy load
        await this._scrollToBottom();
        await this.page.waitForTimeout(1000);

        // Trich chapter ID tu URL, dung lam selector chinh xac
        const chapId = chapterUrl.match(/\/chapter\/\d+\/(\d+)/)?.[1];
        const primarySel = chapId ? `#c-${chapId}` : SEL.chapterContent;

        // 1. Lay title
        const title = await this._safeText(SEL.chapterTitle) || 'Untitled';

        // 2. Lay raw text tu container - khong phan tich newline, de AI tu xu ly
        const domText = await this._safeText(primarySel) || await this._safeText(SEL.chapterContent);
        const obfuscation = this._detectObfuscation(domText);

        if (domText && domText.length > 20 && !obfuscation.obfuscated) {
            const cleaned = cleanChapterText(domText);
            // Neu catalog co wordCount va text ngan bat thuong (<30%) -> khả năng chi lay được preview
            if (expectedWordCount > 200 && cleaned.length < expectedWordCount * 0.3) {
                console.log(`   DOM ngan bat thuong (${cleaned.length}/${expectedWordCount} ky tu) -> co the bi lock`);
                return { title, text: cleaned, source: 'dom', locked: true };
            }
            console.log(`   DOM ok (${cleaned.length} ky tu, PUA=${(obfuscation.puaRatio * 100).toFixed(1)}%)`);
            return { title, text: cleaned, source: 'dom' };
        }

        console.log(`   DOM ${domText ? 'bi obfuscate' : 'rong'} (PUA=${(obfuscation.puaRatio * 100).toFixed(1)}%) -> screenshot`);

        // 3. An sidebar/UI truoc khi chup de giam noise OCR
        await this._hideSidebarElements();

        // 4. Screenshot fallback
        const screenshots = await this._screenshotContent(SEL.chapterContent);

        if (saveScreenshots && screenshotDir) {
            if (!fs.existsSync(screenshotDir)) fs.mkdirSync(screenshotDir, { recursive: true });
            screenshots.forEach((buf, i) => {
                fs.writeFileSync(path.join(screenshotDir, `part_${String(i + 1).padStart(2, '0')}.png`), buf);
            });
        }

        return { title, screenshots, source: 'ocr', needOcr: true };
    }

    // ─── helpers ────────────────────────────────────────

    /**
     * Lay tung <p> trong container, bo qua child span (annotation/comment count).
     * Fallback ve textContent neu khong co <p> nao.
     */
    async _extractParagraphs(containerSelector) {
        try {
            const containers = containerSelector.split(',').map(s => s.trim());
            for (const sel of containers) {
                const text = await this.page.evaluate((selector) => {
                    const container = document.querySelector(selector);
                    if (!container) return '';
                    const paras = container.querySelectorAll('p');
                    return Array.from(paras)
                        .map(p => {
                            const clone = p.cloneNode(true);
                            clone.querySelectorAll('span').forEach(s => s.remove());
                            return clone.textContent.trim();
                        })
                        .filter(t => t.length > 0)
                        .join('\n');
                }, sel).catch(() => '');

                if (text && text.length > 50) return text;
            }
            return await this._safeText(containerSelector);
        } catch {
            return '';
        }
    }

    async _safeText(selector) {
        try {
            const handle = await this.page.$(selector);
            if (!handle) return '';
            return (await handle.textContent() || '').trim();
        } catch {
            return '';
        }
    }

    _detectObfuscation(text) {
        if (!text) return { obfuscated: true, puaRatio: 0 };
        const puaMatches = text.match(PUA_RE) || [];
        const puaRatio = puaMatches.length / text.length;
        return {
            obfuscated: puaRatio > this.opts.puaThreshold,
            puaRatio,
        };
    }

    /**
     * An sidebar, toolbar, comment badge truoc khi chup screenshot
     * de OCR nhan duoc it noise hon.
     */
    async _hideSidebarElements() {
        await this.page.evaluate(() => {
            const HIDE_SELECTORS = [
                // Sidebar cố định bên phải
                '.chapter-sidebar', '.read-side-bar', '.right-bar', '.float-bar',
                '.j_lock', '.lock-bar', '.side-bar', '.aside', 'aside',
                // Toolbar trên/dưới
                '.read-toolbar', '.chapter-toolbar', '.read-header', '.read-footer',
                '.j_readToolbar', '.toolbar', 'header', 'footer',
                // Comment badge trên paragraph
                '.review-count', '.paragraph-review', '.J_commentWrap',
                '.j_commentIcon', '.comment-icon', '[class*="review"]',
                // Nav breadcrumb
                '.breadcrumb', '.nav-breadcrumb',
                // Banner quang cao
                '.ad', '.advertisement', '[class*="banner"]',
            ];
            HIDE_SELECTORS.forEach(sel => {
                document.querySelectorAll(sel).forEach(el => {
                    el.style.setProperty('display', 'none', 'important');
                    el.style.setProperty('visibility', 'hidden', 'important');
                });
            });
        }).catch(() => {});
        await this.page.waitForTimeout(300);
    }

    async _scrollToBottom() {
        await this.page.evaluate(async () => {
            const getH = () => {
                const b = document.body;
                const e = document.documentElement;
                return Math.max(
                    (b && b.scrollHeight) || 0,
                    (e && e.scrollHeight) || 0,
                    0,
                );
            };
            await new Promise((resolve) => {
                let total = 0;
                const step = 300;
                let stuckCount = 0;
                let lastH = 0;
                const timer = setInterval(() => {
                    window.scrollBy(0, step);
                    total += step;
                    const h = getH();
                    if (h === lastH) stuckCount++; else stuckCount = 0;
                    lastH = h;
                    // dung khi den day hoac khong co body hoac stuck 5 lan
                    if (total >= h || h === 0 || stuckCount > 5) {
                        clearInterval(timer);
                        resolve();
                    }
                }, 100);
            });
        }).catch(() => { /* never throw */ });
    }

    /**
     * Scroll to bottom version "ngu xuan" - cho listChapters: chi 1 lan jump,
     * khong loop, an toan ke ca khi document.body chua dinh.
     */
    async _safeScrollToBottom() {
        await this.page.evaluate(() => {
            try {
                const h = Math.max(
                    (document.body && document.body.scrollHeight) || 0,
                    (document.documentElement && document.documentElement.scrollHeight) || 0,
                );
                if (h > 0) window.scrollTo(0, h);
            } catch (e) { /* nuot */ }
        }).catch(() => {});
    }

    /**
     * Screenshot chapter content. Neu noi dung qua dai -> chia nhieu mieng (each <= 16384px height)
     * de OCR khong bi qua tai.
     */
    async _screenshotContent(selector) {
        const locator = this.page.locator(selector).first();
        const count = await locator.count();
        if (!count) {
            // fallback: slice toan trang theo chieu cao
            return await this._sliceFullPage();
        }

        const box = await locator.boundingBox();
        if (!box || box.height < 1) {
            const buf = await locator.screenshot({ type: 'png' });
            return [buf];
        }

        const MAX_H = 8000;
        if (box.height <= MAX_H) {
            const buf = await locator.screenshot({ type: 'png' });
            return [buf];
        }

        // Cat nhieu mieng theo viewport scroll
        const buffers = [];
        const slices = Math.ceil(box.height / MAX_H);
        for (let i = 0; i < slices; i++) {
            const y = box.y + i * MAX_H;
            const h = Math.min(MAX_H, box.height - i * MAX_H);
            const buf = await this.page.screenshot({
                clip: { x: box.x, y, width: box.width, height: h },
                type: 'png',
            });
            buffers.push(buf);
        }
        return buffers;
    }

    /**
     * Slice fullPage thanh nhieu mieng (~4000px moi mieng)
     * de OCR khong bi qua tai khi image qua to.
     */
    async _sliceFullPage() {
        const totalHeight = await this.page.evaluate(() =>
            Math.max(
                (document.body && document.body.scrollHeight) || 0,
                (document.documentElement && document.documentElement.scrollHeight) || 0,
            )
        ).catch(() => 0);

        const viewport = this.page.viewportSize() || { width: 1366, height: 900 };
        const sliceH = viewport.height;
        const slices = Math.max(1, Math.ceil(totalHeight / sliceH));
        console.log(`   Full page: ${totalHeight}px -> ${slices} mieng (${sliceH}px/mieng)`);

        const buffers = [];
        for (let i = 0; i < slices; i++) {
            await this.page.evaluate((y) => window.scrollTo(0, y), i * sliceH);
            await this.page.waitForTimeout(200);
            const buf = await this.page.screenshot({ type: 'png' });
            buffers.push(buf);
        }
        return buffers;
    }
}

module.exports = { QidianScraper, URLS, SEL, cleanOcrText };
