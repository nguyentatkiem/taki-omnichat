# Hướng dẫn viết `script.json` cho reel

Tài liệu này là **nguồn duy nhất** về cách viết kịch bản cho skill `video-edit-reel-repo` (Edit video AI · kiểu "Repo GitHub / tool AI"). Edit Video Agent đọc nó trước khi viết `script.json` trong thư mục phiên; `taki-reel lint` kiểm đúng các quy tắc ở đây.

## Mục tiêu — phong cách video mẫu (Mem0, CrewAI)

Reel dọc 9:16, 40–55 giây, **người dẫn nói trước camera gần như suốt video** (anh Kiểm — clip tạo trên Google Flow bằng nhân vật `@me`, xem mục "Người dẫn"), đồ hoạ chồng lên theo đúng lúc nói:

- **Mặt kín khung** + chữ to in hoa có khối 3D ở dải trên ("CHATBOT", "1 REPO", "4 AI", "CỰC KỲ") + nhãn nghiêng vàng/trắng/đỏ ("QUÊN KHÁCH?", "LÀM THAY BẠN", "QUAN TRỌNG") + emoji 3D.
- **Chia đôi**: đồ hoạ nửa trên (điện thoại chat, checklist, thẻ agent trượt, terminal, ảnh repo), mặt người dẫn nửa dưới, vạch vàng ở giữa.
- **Đồ hoạ kín khung + mặt trong vòng tròn** viền cầu vồng phía dưới: tên repo chữ khối 3D, chữ to một mình ("NHỚ LÂU", "PHỐI HỢP"), "✗ không phải A → B ✓".
- Phụ đề **chữ in hoa trong hộp đen viền vàng**, từ đang nói tô nền vàng, mỗi cụm ≤ 4 từ.
- Cuối video: **ô bình luận tự gõ từ khoá** (tên repo) + nhãn quà ("Nhận repo + sơ đồ bộ nhớ").

Mỗi video giới thiệu **một thứ dùng được ngay** (repo GitHub, bộ câu lệnh, mẹo tool AI). Người xem phải thấy: *nỗi đau của mình → có 1 repo giải quyết → ví dụ cụ thể → điểm cần lưu ý → nhận link*.

Phiên chưa có clip người dẫn thì dựng bản **giọng máy** (`"presenter": false`, cùng phong cách nhưng không có mặt) để Sếp duyệt lời; kịch bản vẫn viết như lời người dẫn để dùng lại nguyên văn cho Flow.

## Giọng văn

- Người dẫn nói với người xem: xưng **"tôi"**, gọi **"bạn"** (như video mẫu), trừ khi Sếp dặn khác. Câu ngắn, động từ mạnh. Không "Xin chào", không "Hôm nay tôi sẽ giới thiệu", không sáo rỗng ("vô cùng tuyệt vời").
- Mở bằng **nỗi đau cụ thể** của người xem (chatbot quên khách, 1 người ôm 4 việc marketing), không mở bằng tên repo.
- Cụ thể hơn chung chung: nói *việc nó làm* ("chia việc cho 4 agent") thay vì tính từ ("rất thông minh"). Có **một ví dụ đời thật** (khách nhắn shop, làm báo cáo đối thủ…).
- Có **một điểm cần lưu ý** thật lòng (dữ liệu khách, nhiều AI ≠ tốt hơn, cần cấu hình…) và **một câu chốt dạng "không phải A, mà là B"** — đây là chỗ video mẫu tạo uy tín.
- **Trung thực tuyệt đối**: tính năng, con số, lệnh cài chỉ lấy từ dữ liệu nghiên cứu (README, metadata). Ví dụ minh hoạ (đoạn chat, đội agent) phải là cách dùng repo làm được theo README, không bịa kết quả/số liệu. Không chê sản phẩm khác đích danh, không hứa kiếm tiền.

## Lời đọc (`narration`)

1. **Mỗi cảnh = 1 clip người dẫn ≈ 8 giây: 8–28 từ.** Dưới 5 từ thì gộp với cảnh bên cạnh; trên 28 từ là lỗi (clip Flow không nói hết).
2. **Số**: viết như người nói ("hơn một trăm hai mươi nghìn sao", "bốn agent"). Con số chính xác để trên hình.
3. **Tên riêng tiếng Anh** giữ nguyên tên phổ biến (GitHub, AI, Claude, Python). Tên lạ dễ đọc sai dùng `{Hiển thị|cách đọc}`, ví dụ `{Browser Use|Brao-xơ Diu}` — phụ đề hiện chữ trái, giọng đọc chữ phải. Không đọc tên owner.
4. Không URL, không @handle, không emoji, không ký hiệu (`/`, `→`, `&`) trong lời đọc.
5. **Mốc hiện ý** `[1]`, `[2]`… đặt ngay trước chữ ứng với ý — bắt buộc cho `chat` (từng tin nhắn, + 1 mốc cho `stamp`), `tasks` (từng việc + stamp), `cards` (từng thẻ), `chips` (từng nhãn), `bullets`, `terminal`, `compare` (`[1]` trái, `[2]` phải), `contrast` (`[1]` trước vế "mà là…").

## Cấu trúc file

```json
{
  "format": "repo | top | prompts | tips",
  "topic": "chủ đề ngắn (nội bộ)",
  "title": "tiêu đề video (nội bộ, ≤ 70 ký tự)",
  "badge": "nhãn đỏ trên chữ to ở 2 cảnh đầu (bỏ trống = \"REPO GITHUB MIỄN PHÍ\" với format repo)",
  "caption": "bài đăng: 2–5 dòng, có lời kêu gọi bình luận từ khoá",
  "hashtags": ["#AI", "#GitHub", "..."],
  "pinned_comment": "bình luận ghim (tuỳ chọn), vd link repo",
  "presenter": false,
  "scenes": [ ... ]
}
```

Mọi cảnh có `narration` (bắt buộc) và tuỳ chọn:
- `layout`: `full` (mặt kín khung) · `split` (đồ hoạ trên, mặt dưới) · `pip` (đồ hoạ kín khung, mặt trong vòng tròn) · `none` (chỉ đồ hoạ, vẫn tiếng người dẫn). Bỏ trống = theo loại cảnh (bảng dưới). Không người dẫn thì mọi cảnh tự là `none`.
- `emoji`: 1–3 emoji 3D trang trí, vd `["🤖"]`, `["📦"]`, `["⚠️"]`, `["🚀"]`, `["🤝", "🤖"]`. Với `hook` có `tag` và `repo`, emoji đầu tiên tự gắn ở góc nhãn. Có sẵn ~90 emoji 3D (mặt cười, 🤖 📦 🛒 💰 😵‍💫 ⚠️ 🚀 ✅ ❌ 💡 🔥 🧠 ⚙️ ✨ ⭐ 🎁 💬 🔍 💻 📱 💯 📈 📊 🏆 🎯 ⏳ ⏰ ❤️ 👍 🎉 🤯 🤔 😎 👀 🔒 🔑 📝 📚 🔗 🧩 ⚡ 🤝 💪 💸 📌 📋 📁 💥 🚫 🔔 📣 💎 🛡️ 🌐 🖥️ 🧰 🛠️ 🔄 💵 😱 🤩 🧐 🤓 👏 🙌 👇 ☝️ ✍️ 🗣️ 💾 ☁️ 🌱 👑 ⏱️ 📶 ✉️ 📷 🎞️ 🎨 🎶 🎓 👩‍💻 👨‍💻 🤪 🥵 🥶 💀 👻 👾 🎮 🕹️); emoji khác dùng emoji của máy.
- `emphasis` (từ tô vàng trong phụ đề), `hold` (giây giữ thêm sau khi đọc, 0–4), `transition` (chỉ dùng khi không người dẫn).

Trong chữ hiển thị (headline, tag, title…): bọc `*chữ*` để tô vàng.

### Các loại cảnh

| type | Bố cục mặc định | Trường | Dùng khi |
|---|---|---|---|
| `hook` | full | `headline` (CHỮ TO ≤ 14 ký tự, 1 dòng: "CHATBOT", "1 REPO", "4 AI", "CỰC KỲ"), `highlight` (phần tô vàng, vd "1"), `tag` (nhãn nghiêng ≤ 24 ký tự: "QUÊN KHÁCH?", "BỘ NHỚ CHO AI"), `tag_color` (`yellow`\|`white`\|`red`), `kicker` (nhãn đỏ nhỏ — 2 cảnh đầu tự có badge), `image` | Mở đầu, lời hứa "1 REPO…", và **mọi khoảnh khắc nhấn mạnh** giữa video ("CỰC KỲ / QUAN TRỌNG", "NHIỀU AI / ≠ TỐT HƠN", "MULTI / AGENT · ĐÁNG THỬ"). Dùng 2–4 lần/video. |
| `tasks` | full | `title` ("1 người làm marketing"), `items: [{text, sub?, emoji?}]` (2–4 việc), `stamp` ("QUÁ TẢI!") | Mở bài bằng nỗi đau "ôm quá nhiều việc": thông báo việc dồn lên, dấu đỏ đóng xuống. |
| `repo` | pip | `tagline` (≤ 30 ký tự, viết thường: "bộ nhớ cho AI agent", "đội AI agent"), `repo` (khi có nhiều repo) | Giới thiệu tên repo: link github, TÊN chữ khối 3D, nhãn vàng, số sao. Emoji mặc định 📦. |
| `chat` | split | `title` ("Shop A · Chatbot"), `label` ("Lần 1 · khách nhắn"), `messages: [{from: user\|bot\|note, text}]` (≤ 5, ≤ 50 ký tự), `stamp` ("AI QUÊN SẠCH") | Ví dụ đời thật dạng tin nhắn. `note` = nhãn xanh hệ thống ("Mem0 lưu lại"). |
| `cards` | split | `title` ("Đội 4 AI agent"), `items: [{name, role, emoji?}]` (2–5) | Thẻ trượt ngang, thẻ đang nói nổi lên + ✓ khi xong: đội agent, các bước, các module. |
| `chips` | full | `items: [{text, emoji?}]` (2–4, ≤ 18 ký tự) | Nhãn trắng bay quanh mặt người dẫn khi kể các thứ ("lưu sở thích", "mô hình", "công cụ"). |
| `bullets` | split | `title` (có thể 2 tầng: `"Trước khi lưu \| dữ liệu khách"`), `items: [{text}]` (2–5, ≤ 40 ký tự) | Checklist đánh số, tick xanh theo mốc. |
| `quote` | pip | `text` (CHỮ TO ≤ 16 ký tự: "NHỚ LÂU", "PHỐI HỢP"), `sub` (dòng nhỏ phía trên), `highlight`, `source` | Một từ khoá lớn tóm ý cảnh. |
| `contrast` | pip | `no` (≤ 34 ký tự: "không phải nhớ mọi thứ"), `yes` (≤ 22 ký tự, chữ to xanh: "Nhớ đúng") | Câu chốt "không phải A, mà là B" — gần cuối video. |
| `stat` | pip | `value` ("120K", "+3.104"), `label` (≤ 30 ký tự), `sub` | Một con số gây ấn tượng (số đếm lên, chữ vàng 3D). |
| `image` | split | `asset`, `title`, `motion`, `frame` (`browser\|phone\|card\|none`) | Ảnh/GIF thật của repo — ưu tiên asset động. |
| `scroll` | split | `asset` (loại `tall`), `title` | Cuộn README. |
| `terminal` | split | `title`, `lines: [{cmd}\|{out}]` (≤ 5) | Cách cài/chạy — **chỉ lệnh có thật trong README**. |
| `code` | split | `lang`, `code` (≤ 12 dòng), `title` | Đoạn cấu hình ngắn. |
| `compare` | split | `title`, `left/right: {label, items}` | Trước/sau. |
| `prompt` | pip | `index`, `title`, `prompt` (120–600 ký tự), `tag` | Thẻ câu lệnh (format `prompts`). |
| `rank` | pip | `rank`, `name`, `value`, `sub`, `repo`, `image` | Đếm ngược (format `top`). |
| `cta` | full | `keyword` (từ khoá bình luận — thường là **tên repo**: "Mem0", "CrewAI"), `sub` (quà ≤ 36 ký tự: "Nhận repo + sơ đồ bộ nhớ"), `headline` (mặc định "Bình luận từ khoá") | Cảnh cuối (bắt buộc): ô bình luận tự gõ từ khoá + nhãn quà. |

`layout: "full"` chỉ hợp `hook`, `tasks`, `chips`, `cta`, `quote`, `stat`; cảnh khác đặt full sẽ tự thành `split`. Đổi bố cục giữa các cảnh liền nhau (full → pip → split → full…) để hình luôn mới — đừng để 3 cảnh liền cùng bố cục.

Asset: chỉ dùng id có trong research (`og`, `page`, `readme`, `home`, `img1`…; video Top có tiền tố `r1-`, `r2-`…). `avatar` không cần gọi.

## Công thức `repo` (theo video mẫu) — 9–11 cảnh, 40–55 giây, 150–210 từ

1. **Nỗi đau** — `hook` full (chữ to + tag câu hỏi) **hoặc** `tasks` (việc dồn lên + "QUÁ TẢI!"). ≤ 20 từ.
2. **Lời hứa** — `hook` full: "1 REPO" + tag lợi ích + emoji. "Có một repo GitHub giúp bạn…"
3. **Tên repo** — `repo` pip: "Tên nó là X…" + bắt đầu ví dụ.
4. **Ví dụ đời thật** — `chat` / `cards` split (1–2 cảnh), có mốc từng tin nhắn/thẻ, có `stamp` khi muốn nhấn thất bại.
5. **Nó làm gì** — `quote` pip (chữ to "NHỚ LÂU") hoặc `bullets`/`image`/`terminal` split.
6. **Ứng dụng / thành phần** — `chips` full quanh mặt.
7. **Lưu ý quan trọng** — `hook` full: "CỰC KỲ" + tag đỏ "QUAN TRỌNG" + ⚠️, rồi `bullets` split (checklist) nếu cần.
8. **Câu chốt** — `contrast` pip: "không phải A → B".
9. **CTA** — `cta` full: "Bình luận {tên repo}, tôi gửi repo và {quà}". `keyword` = tên repo.

### `top` / `prompts` / `tips`

- `top`: `hook` → mỗi repo `rank` (+ 1 cảnh `image`/`chips`/`quote`) → `cta`. Repo mạnh nhất để cuối.
- `prompts`: `hook` (bảo LƯU ngay) → N cảnh `prompt` (lời rất ngắn "Một, [kết quả], dùng câu này.") → `cta`. Câu lệnh trên thẻ phải dùng được ngay.
- `tips`: `hook` gây tò mò → mỗi mẹo 1–2 cảnh → mẹo hay nhất cuối → `cta`.

## Người dẫn (`"presenter": true`)

- Mặt + giọng anh Kiểm đã được quét thành nhân vật **`@me` trên Google Flow**: prompt có `@me` kèm lời thoại → clip anh Kiểm nói đúng câu đó (~8 giây). `taki-reel flow-script "<phiên>"` xuất sẵn mỗi cảnh 1 prompt (`flow/prompts.txt`). Tạo clip trên Flow **tốn tín dụng — chỉ Sếp quyết**.
- Phiên có clip người dẫn (video nguồn) → `"presenter": true`; `taki-reel clips` ghép clip ↔ cảnh theo lời. Lời trong `narration` phải đúng lời người dẫn đã nói trong clip (không bịa lời khác).
- Lời người dẫn tránh từ nhạy cảm như "mật khẩu", "thanh toán", "chuyển tiền", "hack": Flow đã chặn clip có câu "đừng giao cho agent thanh toán hay mật khẩu…" (báo vi phạm chính sách). Nói chung hơn, vd "những việc quan trọng thì tự kiểm tra lại".
- Chỉ dùng mặt/giọng của người đã đồng ý; không lấy ảnh người từ mạng.

## Caption bài đăng

- Dòng 1 là hook dạng chữ (khác câu nói trong video một chút).
- 2–3 dòng nói lợi ích + ví dụ.
- Kết bằng lời kêu gọi **bình luận từ khoá** (giống cảnh CTA) + follow.
- 5–8 hashtag: tiếng Việt không dấu (#congcuAI, #lamviecthongminh) và tiếng Anh (#AI, #GitHub, #OpenSource, #AIAgent).

## Ví dụ đầy đủ (định dạng `repo`)

Số liệu, ví dụ **chỉ để minh hoạ cấu trúc và giọng văn**; khi làm thật mọi tên, số, tính năng phải lấy từ dữ liệu nghiên cứu.

```json
{
  "format": "repo",
  "topic": "crewAI — đội AI agent chia việc",
  "title": "4 AI làm thay 1 người marketing",
  "caption": "Một người ôm cả nghiên cứu, viết content, kiểm bài? Chia cho 4 AI agent 👀\nCrewAI là repo mã nguồn mở giúp bạn dựng đội agent, mỗi con một việc, phối hợp với nhau.\nBình luận CrewAI, tôi gửi repo + mẫu đội 4 AI agent.",
  "hashtags": ["#AI", "#AIAgent", "#GitHub", "#OpenSource", "#congcuAI", "#marketing"],
  "pinned_comment": "Link repo: https://github.com/crewAIInc/crewAI",
  "presenter": false,
  "scenes": [
    { "type": "tasks", "title": "1 người làm marketing",
      "items": [ { "text": "Nghiên cứu đối thủ", "emoji": "🔍" }, { "text": "Phân tích thị trường", "emoji": "📊" }, { "text": "Viết content", "emoji": "📝" }, { "text": "Kiểm tra từng bài", "emoji": "✅" } ],
      "stamp": "QUÁ TẢI!",
      "narration": "Một người làm marketing phải [1] nghiên cứu đối thủ, [2] phân tích thị trường, [3] viết content, [4] rồi kiểm tra từng bài, [5] quá tải." },
    { "type": "hook", "headline": "4 AI", "highlight": "4", "tag": "làm thay bạn", "tag_color": "white", "emoji": ["🤖", "⚙️"],
      "narration": "Có một repo GitHub giúp bạn xây thử đội bốn AI agent, mỗi con phụ trách một việc." },
    { "type": "repo", "tagline": "đội AI agent",
      "narration": "Tên nó là {CrewAI|Cru Ây Ai}, thay vì bắt một AI làm hết, bạn chia việc cho cả đội." },
    { "type": "cards", "title": "Đội 4 AI agent",
      "items": [ { "name": "Agent 1", "role": "Tìm thông tin", "emoji": "🔍" }, { "name": "Agent 2", "role": "Phân tích", "emoji": "🧠" }, { "name": "Agent 3", "role": "Viết báo cáo", "emoji": "📝" }, { "name": "Agent 4", "role": "Kiểm tra", "emoji": "✅" } ],
      "narration": "[1] Agent một tìm thông tin, [2] agent hai phân tích, [3] agent ba viết báo cáo, [4] agent bốn kiểm tra chỗ còn thiếu." },
    { "type": "quote", "sub": "không phải copy tay từ con này sang con khác", "text": "PHỐI HỢP", "emoji": ["🤝", "🤖"],
      "narration": "Hay ở chỗ bạn thiết kế được cách các agent phối hợp, không phải copy kết quả bằng tay." },
    { "type": "chips", "items": [ { "text": "mô hình", "emoji": "🧠" }, { "text": "công cụ", "emoji": "🛠️" }, { "text": "môi trường", "emoji": "💻" } ],
      "narration": "Tất nhiên bạn cần cấu hình [1] mô hình, [2] công cụ [3] và môi trường phù hợp." },
    { "type": "hook", "headline": "NHIỀU AI", "tag": "≠ tốt hơn", "tag_color": "red", "emoji": ["⚠️"],
      "narration": "Nhưng nhớ, nhiều AI chưa chắc đã tốt hơn, quan trọng là cách bạn chia việc." },
    { "type": "contrast", "no": "nhiều AI là xong", "yes": "Chia việc đúng",
      "narration": "Không phải cứ nhiều AI là xong, [1] mà là chia việc cho đúng người đúng chỗ." },
    { "type": "cta", "keyword": "CrewAI", "sub": "Nhận repo + mẫu đội 4 AI agent",
      "narration": "Bình luận CrewAI, tôi gửi link repo và mẫu đội bốn AI agent nhé." }
  ]
}
```

## Ghi file

Write `<thư mục phiên>/script.json` (JSON thuần, đúng cấu trúc trên), rồi `taki-reel lint "<thư mục phiên>"` — sửa hết lỗi, cân nhắc từng cảnh báo.
