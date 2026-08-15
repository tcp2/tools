#!/usr/bin/env node
// ═══════════════════════════════════════════════
// LOGIN MANUAL VAO QIDIAN
// Mo browser headed, dieu huong toi trang login.
// User scan QR / nhap pass / giai captcha trong browser.
// Khi user da login xong, an Enter trong terminal -> save storageState.
// ═══════════════════════════════════════════════

require('dotenv').config();
const readline = require('readline');
const { QidianScraper, URLS } = require('../service/scraper');

const ask = (q) => new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, (ans) => { rl.close(); resolve(ans.trim()); });
});

const main = async () => {
    console.log('Mo browser de login Qidian...');
    console.log('Sau khi login thanh cong (thay avatar phia tren cung), quay lai terminal va an Enter.\n');

    // FORCE headed cho login
    process.env.HEADLESS = 'false';

    const scraper = new QidianScraper({ headless: false });
    await scraper.launch();

    await scraper.page.goto(URLS.login, { waitUntil: 'domcontentloaded' });
    await scraper.page.waitForTimeout(1500);

    // Neu co credential trong .env -> tu fill (van phai giai captcha thu cong)
    if (process.env.QIDIAN_USER && process.env.QIDIAN_PASS) {
        try {
            // Selector co the doi theo phien ban; lam best-effort
            await scraper.page.fill('input[name="username"], input[type="tel"], #username', process.env.QIDIAN_USER, { timeout: 3000 }).catch(() => {});
            await scraper.page.fill('input[name="password"], input[type="password"], #password', process.env.QIDIAN_PASS, { timeout: 3000 }).catch(() => {});
            console.log('Da pre-fill username/password tu .env. Hoan tat captcha + bam dang nhap.');
        } catch (e) {
            console.warn('Khong fill duoc tu dong, login thu cong di:', e.message);
        }
    } else {
        console.log('Khong co QIDIAN_USER/PASS trong .env -> login thu cong (QR hoac form).');
    }

    await ask('\n>>> Sau khi da login XONG va thay avatar, an Enter de save session... ');

    // Verify login bang cach navigate ve homepage va check element user
    await scraper.page.goto(URLS.home, { waitUntil: 'domcontentloaded' });
    await scraper.page.waitForTimeout(1500);
    const loggedIn = await scraper.page.$('.my-info, .user-info, [class*="login-info"]');
    if (!loggedIn) {
        console.warn('Khong detect duoc avatar login, nhung tao van save session de m luong.');
    } else {
        console.log('Detect login OK.');
    }

    await scraper.saveSession();
    await scraper.close();
    console.log('Done.');
};

main().catch((err) => {
    console.error('Loi login:', err);
    process.exit(1);
});
