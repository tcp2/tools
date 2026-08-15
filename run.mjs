import fs from 'fs';
import path from 'path';

const input = process.argv[2] || 'qidian/input/raw/重回1986小乡村/chuong_*.txt';
const out = process.argv[3] || 'qidian/output/重回1986小乡村/重回1986小乡村.json';
const limit = parseInt(process.argv[4], 10) || 30;
const dir = path.dirname(input);
const re = new RegExp('^' + path.basename(input).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');

const files = fs.readdirSync(dir)
  .filter(f => re.test(f) && f.endsWith('.txt') && !f.endsWith('_vi.txt'))
  .filter(f => !fs.existsSync(path.join(dir, path.basename(f, '.txt') + '_vi.txt')))
  .sort()
  .slice(0, limit);

const items = files.map(f => {
  const [title, , ...rest] = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
  return { file: f, title: (title || '').trim(), content: rest.join('\n').trim() };
});

const prompt = `Bạn là dịch giả chuyên nghiệp, dịch toàn bộ nội dung tiểu thuyết nông thôn Trung Quốc sang tiếng Việt.

YÊU CẦU BẮT BUỘC (không được vi phạm):
1. Dịch ĐẦY ĐỦ, KHÔNG bỏ sót, KHÔNG lược bớt, KHÔNG gộp hay xoá bất kỳ câu, đoạn, chi tiết nào.
2. KHÔNG ngắt dòng trong nội dung dịch. Mỗi chương giữ đúng cấu trúc dòng của bản gốc, không tách thêm dòng, không thêm dòng trống.
3. Văn phong tự nhiên, trôi chảy, ngắt câu chuẩn tiếng Việt. Giữ tên nhân vật phiên âm Hán-Việt.
4. Trả về MỘT object JSON hợp lệ cho mỗi chương, đúng định dạng sau:
{"file": "<tên file gốc>", "title": "<tiêu đề gốc>", "title_vi": "<tiêu đề đã dịch>", "content_vi": "<nội dung đã dịch, giữ nguyên 1 dòng như bản gốc>"}
Chỉ trả về JSON, không thêm lời giải thích hay markdown.
5. Tên file JSON đầu ra PHẢI có hậu tố thời gian YYYYMMDD, ví dụ: 重回1986小乡村_20260814.vi.json. Lấy ngày hiện tại làm hậu tố.`;

const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const outFile = out.replace(/\.json$/, `_${stamp}.json`);

const data = { limit, totalPending: items.length, prompt, items };

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(data, null, 2), 'utf8');
console.log(`Da chuyen ${items.length} file -> ${outFile}`);
