// ═══════════════════════════════════════════════
// OCR CLIENT - goi local HTTP server
// Default: POST OCR_URL multipart field 'file' = image buffer
// Response: { text: string } hoac plain text
// ═══════════════════════════════════════════════

require('dotenv').config();
const axios = require('axios');
const FormData = require('form-data');

const OCR_URL = process.env.OCR_URL || 'http://localhost:8000/ocr';
const TIMEOUT = parseInt(process.env.OCR_TIMEOUT_MS || '60000', 10);

/**
 * Goi OCR server cho 1 anh.
 * @param {Buffer} imageBuffer - PNG/JPG buffer
 * @param {object} opts - { filename, retries, fieldName }
 * @returns {Promise<string>} text Trung
 */
const recognize = async (imageBuffer, opts = {}) => {
    const {
        filename = 'image.png',
        retries = 2,
        fieldName = 'file',
        url = OCR_URL,
    } = opts;

    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            const form = new FormData();
            form.append(fieldName, imageBuffer, { filename, contentType: 'image/png' });

            const res = await axios.post(url, form, {
                headers: form.getHeaders(),
                timeout: TIMEOUT,
                maxContentLength: Infinity,
                maxBodyLength: Infinity,
            });
            if (res.data && typeof res.data.full_text === 'string') return res.data.full_text;
            throw new Error(`OCR response format khong hop le: ${JSON.stringify(res.data).slice(0, 200)}`);
        } catch (err) {
            lastErr = err;
            const wait = 1000 * (attempt + 1);
            console.warn(`   OCR fail attempt ${attempt + 1}/${retries + 1}: ${err.message}. Retry sau ${wait}ms`);
            if (attempt < retries) await new Promise(r => setTimeout(r, wait));
        }
    }
    throw new Error(`OCR fail sau ${retries + 1} lan: ${lastErr.message}`);
};

/**
 * OCR nhieu anh tuan tu, ghep ket qua.
 * @param {Buffer[]} buffers
 * @param {object} opts - them { concurrency: number, joiner: string }
 */
const recognizeMany = async (buffers, opts = {}) => {
    const { concurrency = 2, joiner = '\n', ...rest } = opts;
    const results = new Array(buffers.length);
    let nextIdx = 0;

    const worker = async () => {
        while (nextIdx < buffers.length) {
            const idx = nextIdx++;
            console.log(`   OCR mieng ${idx + 1}/${buffers.length} (${buffers[idx].length} bytes)`);
            results[idx] = await recognize(buffers[idx], { filename: `part_${idx + 1}.png`, ...rest });
        }
    };

    await Promise.all(Array(Math.min(concurrency, buffers.length)).fill(null).map(() => worker()));
    return results.join(joiner);
};

module.exports = { recognize, recognizeMany };
