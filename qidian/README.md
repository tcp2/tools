# NovelTrans

Automated pipeline to scrape Chinese web novels from Qidian and translate them to Vietnamese using Claude AI.

```
Qidian → Playwright scrape → Claude translate → Vietnamese .txt files
```

---

## Requirements

- Node.js >= 18
- Qidian account (required for VIP chapters)
- Claude API key (Anthropic)
- _(Optional)_ Local OCR server for font-obfuscated pages

---

## Installation

```bash
npm install
npx playwright install chromium
```

Copy and fill in the `.env` file:

```bash
cp .env.example .env
```

```env
CLAUDE_API_KEY=sk-ant-...   # Required
QIDIAN_USER=                # Optional if using QR login
QIDIAN_PASS=                # Optional if using QR login
HEADLESS=true               # Set false to watch browser while debugging
```

---

## First Time: Login to Qidian

Run once to save your session — no need to login again after this:

```bash
npm run login
```

Scan QR or enter credentials. Session is saved to `auth/qidian.storageState.json`.

---

## Novel Config

Edit `config/novels.json`:

```json
{
  "novels": [
    {
      "name": "阵问长生",
      "author": "观虚",
      "bookId": "1036645930",
      "chapters": "all",
      "force": false
    }
  ]
}
```

| Field | Description |
|-------|-------------|
| `name` | Novel title in Chinese |
| `author` | Author name — used to search if no `bookId` |
| `bookId` | Qidian book ID. Get from URL: `qidian.com/book/**1036645930**/` |
| `chapters` | Which chapters to translate (see below) |
| `force` | `true` = re-translate even if output file exists |

**`chapters` options:**

```json
"chapters": "all"                    // All chapters
"chapters": "latest"                 // Latest chapter only
"chapters": [1, 5, 10]              // Specific chapters
"chapters": { "from": 1, "to": 50 } // Range
```

---

## Usage

### Scrape + translate all

```bash
npm run run
```

### Scrape only (save raw Chinese, skip translation)

```bash
npm run scrape
```

### Test a single chapter by URL

```bash
node bin/run.js --url https://www.qidian.com/chapter/1036645930/747314648/
```

Add `--scrape-only` to skip translation:

```bash
node bin/run.js --url <url> --scrape-only
```

### Use a different config file

```bash
node bin/run.js --config config/myList.json
```

---

## Output

```
output/
  {novel name}/
    chuong_001.txt
    chuong_002.txt
    ...

input/raw/
  {novel name}/
    chuong_001.txt    ← original Chinese text
    ...
```

---

## Debug Selector

If the scraper fails to extract content (empty DOM), use the inspect tool to find the correct selector:

```bash
node bin/inspect.js https://www.qidian.com/chapter/1036645930/747314648/
```

It prints the top 30 elements with the most Chinese characters and suggests the best selector. Then update `SEL.chapterContent` in `service/scraper.js`.

---

## Cost Estimate (Claude Sonnet)

Based on real tests with ~2500 chars/chapter:

| | Value |
|--|--|
| Cost per chapter | ~$0.087 |
| 1450 chapters | ~$125 (~3.2M VND) |
| Time per chapter | ~2 minutes |

> Costs vary by chapter length and model. See [Anthropic Pricing](https://www.anthropic.com/pricing).

---

## Translator Config

Edit `CONFIG` in `service/translator.js`:

```js
const CONFIG = {
    model: "claude-sonnet-4-6",
    batchSize: 6000,     // Max chars per batch (matched to maxTokens)
    maxTokens: 10000,    // Max output tokens
    temperature: 0.6,    // 0 = consistent, 1 = more creative
    concurrency: 3,      // Parallel batches per chapter
};
```

Streaming is automatically enabled when a batch exceeds 10,000 characters.

---

## Project Structure

```
NovelTrans/
├── bin/
│   ├── run.js          # Main entry point
│   ├── login.js        # Qidian login, saves session
│   └── inspect.js      # DOM selector debug tool
├── service/
│   ├── scraper.js      # Playwright Qidian scraper
│   ├── translator.js   # Claude API translation
│   ├── pipeline.js     # Scrape → translate orchestration
│   └── ocr.js          # OCR fallback for obfuscated fonts
├── config/
│   └── novels.json     # Novel list and settings
├── auth/
│   └── qidian.storageState.json  # Login session (auto-generated)
├── input/raw/          # Raw Chinese source text
├── output/             # Translated Vietnamese output
└── .env                # API keys and config
```

---

---

# NovelTrans (Tiếng Việt)

Pipeline tự động scrape tiểu thuyết từ Qidian và dịch sang tiếng Việt bằng Claude AI.

```
Qidian → Playwright scrape → Claude dịch → file .txt tiếng Việt
```

---

## Yêu cầu

- Node.js >= 18
- Tài khoản Qidian (để scrape chương VIP)
- Claude API key (Anthropic)
- _(Optional)_ OCR server local nếu trang bị obfuscate font

---

## Cài đặt

```bash
npm install
npx playwright install chromium
```

Tạo file `.env` từ template:

```bash
cp .env.example .env
```

Điền vào `.env`:

```env
CLAUDE_API_KEY=sk-ant-...   # Bắt buộc
QIDIAN_USER=                # Optional nếu dùng QR login
QIDIAN_PASS=                # Optional nếu dùng QR login
HEADLESS=true               # false để xem browser khi debug
```

---

## Lần đầu: Đăng nhập Qidian

Chạy một lần để lưu session, các lần sau không cần login lại:

```bash
npm run login
```

Quét QR hoặc nhập tài khoản/mật khẩu. Session được lưu tại `auth/qidian.storageState.json`.

---

## Cấu hình truyện

Sửa file `config/novels.json`:

```json
{
  "novels": [
    {
      "name": "阵问长生",
      "author": "观虚",
      "bookId": "1036645930",
      "chapters": "all",
      "force": false
    }
  ]
}
```

| Trường | Mô tả |
|--------|-------|
| `name` | Tên truyện (tiếng Trung) |
| `author` | Tác giả — dùng để tìm kiếm nếu không có `bookId` |
| `bookId` | ID truyện trên Qidian. Lấy từ URL: `qidian.com/book/**1036645930**/` |
| `chapters` | Chương cần dịch (xem bên dưới) |
| `force` | `true` = dịch lại dù file output đã tồn tại |

**Tùy chọn `chapters`:**

```json
"chapters": "all"                    // Toàn bộ
"chapters": "latest"                 // Chỉ chương mới nhất
"chapters": [1, 5, 10]              // Các chương cụ thể
"chapters": { "from": 1, "to": 50 } // Khoảng từ-đến
```

---

## Chạy

### Scrape + dịch toàn bộ

```bash
npm run run
```

### Chỉ scrape, không dịch (lưu raw tiếng Trung)

```bash
npm run scrape
```

### Test 1 chương từ URL trực tiếp

```bash
node bin/run.js --url https://www.qidian.com/chapter/1036645930/747314648/
```

Thêm `--scrape-only` để chỉ scrape không dịch:

```bash
node bin/run.js --url <url> --scrape-only
```

### Dùng config khác

```bash
node bin/run.js --config config/myList.json
```

---

## Output

```
output/
  {tên truyện}/
    chuong_001.txt
    chuong_002.txt
    ...

input/raw/
  {tên truyện}/
    chuong_001.txt    ← bản gốc tiếng Trung
    ...
```

---

## Debug selector

Nếu scraper không lấy được nội dung (DOM rỗng), dùng tool inspect để tìm selector đúng:

```bash
node bin/inspect.js https://www.qidian.com/chapter/1036645930/747314648/
```

Tool sẽ in ra top 30 element có nhiều chữ Trung nhất và gợi ý selector tốt nhất. Sau đó cập nhật `SEL.chapterContent` trong `service/scraper.js`.

---

## Chi phí ước tính (Claude Sonnet)

Dựa trên test thực tế với truyện ~2500 ký tự/chương:

| | Giá trị |
|--|--|
| Chi phí/chương | ~$0.087 |
| 1450 chương | ~$125 (~3.2 triệu VND) |
| Thời gian/chương | ~2 phút |

> Giá có thể thay đổi theo độ dài chương và model. Xem [Anthropic Pricing](https://www.anthropic.com/pricing).

---

## Cấu hình translator

Sửa `CONFIG` trong `service/translator.js`:

```js
const CONFIG = {
    model: "claude-sonnet-4-6",
    batchSize: 6000,     // Ký tự tối đa mỗi batch (khớp với maxTokens)
    maxTokens: 10000,    // Output token tối đa
    temperature: 0.6,    // 0 = nhất quán, 1 = sáng tạo hơn
    concurrency: 3,      // Số batch chạy song song trong 1 chương
};
```

Streaming tự động bật khi batch > 10000 ký tự.

---

## Cấu trúc project

```
NovelTrans/
├── bin/
│   ├── run.js          # Entry point chính
│   ├── login.js        # Đăng nhập Qidian, lưu session
│   └── inspect.js      # Debug DOM selector
├── service/
│   ├── scraper.js      # Playwright scrape Qidian
│   ├── translator.js   # Gọi Claude API dịch thuật
│   ├── pipeline.js     # Kết nối scrape → dịch
│   └── ocr.js          # OCR fallback khi font bị obfuscate
├── config/
│   └── novels.json     # Danh sách truyện cần dịch
├── auth/
│   └── qidian.storageState.json  # Session login (tự tạo)
├── input/raw/          # Bản gốc tiếng Trung
├── output/             # Bản dịch tiếng Việt
└── .env                # API keys và config
```
