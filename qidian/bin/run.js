#!/usr/bin/env node
// Entry point cho pipeline day du.
// Usage:
//   npm run run                 -> scrape + dich
//   npm run scrape              -> chi scrape, save raw zh, khong goi translator
//   node bin/run.js --config config/myList.json

require('dotenv').config();
const path = require('path');
const { runPipeline, processDirectUrl } = require('../service/pipeline');

const args = process.argv.slice(2);
const getArg = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
};

const options = {
    skipTranslate: args.includes('--scrape-only'),
    config: getArg('--config'),
    delayMs: parseInt(getArg('--delay') || '1000', 10),
};

const directUrl = getArg('--url');
if (directUrl) {
    // Test mode: extract + (optional) translate 1 chuong tu URL truc tiep
    processDirectUrl(directUrl, options)
        .then(() => process.exit(0))
        .catch((err) => {
            console.error('Fail:', err);
            process.exit(1);
        });
} else {
    runPipeline(options)
        .then(() => process.exit(0))
        .catch((err) => {
            console.error('Pipeline fail:', err);
            process.exit(1);
        });
}
