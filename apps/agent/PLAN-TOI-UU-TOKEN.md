# Kế hoạch tối ưu token AI cho backend

Ngày lập: 2026-11-12 (bản 2). Số liệu nền: 7 ngày gần nhất trong `data/dotaka.db` (`model_usage`, `task`, `review_score`, `biz.settings`).

## 1. Nguyên tắc (4 điều không được đụng)

| Không được ảnh hưởng | Rào chắn cụ thể |
|---|---|
| Luồng vận hành | Không bỏ task, không đổi thứ tự brief → strategy → content → review → duyệt → đăng. Task vẫn được tạo, vẫn có `output`, UI (`routes/work.ts`) và autopilot (`autopilot.ts`) vẫn đọc đúng chỗ cũ. Không bỏ lượt follow-up nào chỉ vì đoán. |
| Chất lượng nội dung | Việc ảnh hưởng trực tiếp chất lượng dùng Opus 5.5 effort high (mục 3). Không cắt skill/playbook, không bỏ Review AI, không bỏ soát hình video, không thay câu trả lời khách bằng mẫu cứng. Mọi thay đổi có rủi ro chạy **shadow** (chạy song song, chỉ ghi log), rồi **canary** 1 kênh, chỉ bật toàn bộ khi chỉ số chất lượng không tụt. |
| Feedback loop | `learnDaily` đọc `exemplar`, `approval`, `conversation`, `ad`: giữ nguyên. Lượt duyệt/từ chối của Sếp không đổi. |
| Bộ não AI | `brain-auto.ts` đọc `review_score.result.deterministic` và `criteria`. Lỗi bắt bằng code vẫn ghi vào đúng chỗ đó, cùng định dạng, nên mục "Lỗi hay gặp" vẫn đếm được. Bài học (`lesson`) và mẫu thắng (`exemplar`) vẫn nạp vào prompt như cũ. DNA Agent (nền của bộ não) dùng Opus. |

Mỗi tối ưu có 1 cờ bật/tắt riêng trong cài đặt doanh nghiệp: `off` → `shadow` → `canary` → `on`. Tắt cờ là quay về hành vi cũ ngay, không cần sửa code.

**Chỉ số chất lượng dùng làm cổng** (so với 2 tuần trước khi bật, theo từng kênh):
- Điểm review trung bình và tỷ lệ `pass` lần đầu của `video_script`, `content`, `seo_web`.
- Tỷ lệ Sếp từ chối hoặc sửa bản nháp (`approval.status = 'rejected'`, `exemplar.kind = 'ceo_edit'`).
- Điểm soát hình video (`video_final`).
- Chỉ số sau đăng (reach, tương tác) của bài làm ra trong thời gian bật.
- Với chat (khi bật lại): tỷ lệ chuyển người, tỷ lệ khách trả lời tiếp, số đơn.

Tụt quá 3 điểm hoặc quá 5% ở bất kỳ chỉ số nào → tự tắt cờ về `shadow` và báo Sếp.

## 2. Hiện trạng (7 ngày)

- Tổng khoảng 17 triệu token vào, 3,9 triệu token ra (chưa tính phần cache).
- **Model đang dùng (Claude):** tier `small` = Sonnet 5.5, `medium` = Opus 5.5, `large` = Fable 5.1, effort mặc định `medium`. Kết quả: Opus 5.5 chạy 919 lượt / 10,7M token vào (kể cả việc phụ như brief, trợ lý, báo cáo ads); Fable 5.1 chạy 62 lượt / 1,7M (chiến lược); Sonnet chỉ 222 lượt.
- Lớn nhất: viết kịch bản video 3,0M vào; tác vụ quanh video (creative) 2,9M; Review AI 2,7M; Chiến lược 1,8M; Brief 1,5M.
- 72/188 lượt chấm kịch bản video ra `revise`. Lý do số 1 là "Soát DNA" (79 lần): sai số Zalo, sai link khoá học, nêu giá máy REMIN, nêu thông số phần cứng.
- Autopilot tạo 76 goal/tuần, mỗi goal 1–2 bài, mỗi goal chạy 1 Brief + 1 Chiến lược bằng AI.
- `model_usage` không ghi mục đích gọi, nên 495 lượt "creative" không phân biệt được.
- **Chat khách, follow-up Zalo, phân tích hội thoại, ảnh khách gửi, hội đồng tranh luận: 0 lượt gọi, 0 tin nhắn trong DB.** Các tối ưu cho những phần này có giá trị khi bật lại kênh chat, chưa tiết kiệm gì ở thời điểm hiện tại.

## 3. Chính sách model mới

Quy tắc: việc **ảnh hưởng trực tiếp đến chất lượng** → **Claude Opus 5.5, effort high**. Còn lại → **Claude Sonnet 5.5, effort high**. Effort mặc định của hệ thống đổi từ `medium` sang `high`.

### Opus 5.5 · high (ảnh hưởng trực tiếp chất lượng)

| Việc | Chỗ gọi | Hiện tại |
|---|---|---|
| Viết bài, kịch bản video, bài SEO | `runtime.ts` (content, video_script, seo_web) | Opus |
| Chiến lược, nghiên cứu thị trường | `runtime.ts` (strategy, market_research) | **Fable 5.1 → Opus 5.5** |
| Kiểm duyệt MKT | `review.ts` `mktReview` | Opus |
| Lập cảnh Flow, kịch bản video AI | `flow-manual.ts`, `video-ai.ts` | Opus |
| Soát khung hình video | `video-qa.ts` | Opus, effort **low → high** |
| Kế hoạch edit + soát bản edit | `pro-edit.ts` | Opus |
| Hướng ảnh blog + chấm ảnh blog | `ntk-image.ts` `artDirect`, `ntkQa` | Opus, effort **low → high** |
| Dựng ảnh bài đăng + soát bố cục | `ai-image.ts`, `post-image.ts` | Opus |
| Đọc tài liệu DNA | `dna-intake.ts` | Opus (DNA là nền của mọi nội dung và của bộ não) |
| Hội đồng tranh luận | `agent-debate.ts` | **Fable 5.1 → Opus 5.5** |
| Nội dung email, quảng cáo Google | `email/sequences.ts`, `google-campaign.ts` | Opus |

### Sonnet 5.5 · high (còn lại)

| Việc | Chỗ gọi | Hiện tại |
|---|---|---|
| Chuẩn hoá brief | `runtime.ts` (brief) | **Opus → Sonnet** |
| Trợ lý Ngân Nguyệt | `assistant.ts` | **Opus → Sonnet** |
| Báo cáo/đề xuất ads, nhắm đối tượng | `ads.ts`, `ad-targeting.ts` | **Opus → Sonnet** |
| Đăng bài, điều khiển Chrome | `browser-publish.ts`, `claude-chrome.ts` | **Opus → Sonnet** |
| Đọc định vị kênh | `channel-positioning.ts` | **Opus → Sonnet**, effort low → high |
| Tóm tắt tuần/tháng cho bộ não | `brain-auto.ts` | Sonnet |
| Phân tích hội thoại, ảnh khách gửi, follow-up Zalo, tóm tắt chuyển người | `chat-insight.ts`, `chat-vision.ts`, `zalo-followup.ts`, `chat-engine` | Sonnet / Opus (sales-flow) → Sonnet |
| Trả lời khách | `chat-engine` | Sonnet, giữ như hiện tại (xem mục cần chốt) |

**Cách làm:**
- Thêm `quality: boolean` vào `GenerateRequest` (đi cùng `purpose` ở giai đoạn 0). Gateway chọn model theo `quality`, không theo `tier`.
- Cài đặt Claude mới: `quality = claude-opus-5-5`, `standard = claude-sonnet-5-5`, `effort = high`. Bỏ các `effort: "low"` cứng trong code.
- **Override riêng từng agent của Sếp (`agent_config.limits.model`) vẫn đứng trên chính sách này.** Hiện chưa agent nào đặt override.
- Provider khác Claude (Codex vẽ ảnh, Grok, Antigravity) giữ nguyên bảng model riêng.

**Lưu ý:**
- Đổi model không làm giảm số token, chỉ giảm chi phí/hạn mức mỗi token. Phần Sonnet chiếm khoảng 2M token/tuần.
- Effort `high` làm tăng token suy nghĩ ở các lượt trước đây chạy `medium`/`low`. Kế hoạch tiết kiệm ở mục 4–5 sẽ bù một phần.
- Chiến lược và tranh luận xuống từ Fable 5.1 (mạnh hơn) về Opus 5.5 theo quy tắc của Sếp. Chiến lược vẫn được theo dõi bằng cổng chất lượng.
- **Cần Sếp chốt:** trả lời khách là nội dung ra ngoài, ảnh hưởng doanh số. Kế hoạch giữ Sonnet để nhanh, nhưng Sếp có thể chuyển sang Opus.

## 4. Lộ trình tiết kiệm token

### Giai đoạn 0: Đo cho đúng (không đổi hành vi, rủi ro 0)

1. Thêm cột `purpose` vào `model_usage` và truyền từ mọi chỗ gọi `generate()`, ví dụ `review.mkt`, `video.qa`, `flow.plan`, `image.art_direct`, `image.qa`, `post_image.review_design`.
2. Ghi thêm kích thước từng phần của prompt (system, playbook, context, ảnh) để biết token nằm ở đâu.
3. Ghi `hash(system + user + ảnh)` để đếm số lượt gọi trùng hệt nhau.
4. Chạy 7 ngày để có baseline theo kênh trước khi bật giai đoạn 1.

### Giai đoạn 1: Bớt vòng sửa thừa (chất lượng giữ nguyên hoặc tăng)

**1.1. Bảng "luật cứng" từ DNA + kiểm tra và tự sửa bằng code**
- Lập bảng luật có cấu trúc, Sếp sửa được: hotline chuẩn, tên miền/link được phép, theo từng sản phẩm thì cấm nêu giá, cấm nêu thông số phần cứng (gam, GB, USB-C, mét, chống nước), kênh đạo lý cấm bán hàng trong thân bài.
- Thêm danh sách cụm "văn máy" và ký tự cấm (nối vào `forbiddenHits` của Jev và `stripBanned` sẵn có).
- Trong `review.ts`, chạy bảng luật ở nhóm kiểm tra không dùng AI, trước Review AI.
- Mở rộng `stripBanned` (`runtime.ts:557`) để **tự sửa** các lỗi chắc chắn đúng, không cần diễn đạt lại:
  - Số điện thoại lạ → hotline chuẩn; link sai → link chuẩn.
  - Hashtag vượt số tối đa → cắt bớt các hashtag cuối.
  - Ô CTA trống mà DNA có câu CTA cố định → điền câu đó.
- Lỗi cần diễn đạt lại (thiếu biến thể A/B, sai số chữ mỗi cảnh, nêu giá giữa câu, văn máy) vẫn trả về agent sửa như hiện nay.
- Kết quả ghi vào `review_score.result.deterministic` giữ nhãn cũ (`Soát DNA ...`) để bộ não vẫn đếm. Lượt tự sửa ghi `passed: true`, `detail: "Đã tự sửa: ..."`; bộ não thêm dòng đếm "đã tự sửa".
- **Review AI vẫn chạy đủ như cũ.**

**1.2. Phòng lỗi ngay từ lúc viết**
- Đưa bảng luật cứng thành 1 khối ngắn "LUẬT CỨNG" (300–500 token) vào prompt của content, video_script, seo_web.
- Mỗi vòng sửa tránh được tiết kiệm khoảng 33 nghìn token (viết lại cộng chấm lại).

**1.3. Dùng lại kết quả khi đầu vào trùng hệt** (không ảnh hưởng chất lượng: cùng đầu vào thì cùng kết luận)
- Lượt **chấm** (Review AI, soát hình, soát ảnh): cùng hash đầu vào trong 24 giờ thì dùng lại kết quả cũ. Không áp dụng cho agent viết.
- Ảnh khách gửi (`chat-vision.ts`): ảnh trùng hash thì dùng lại mô tả cũ; bỏ qua sticker và ảnh quá nhỏ (dưới 64px).
- Phân tích hội thoại (`chat-insight.ts`): chỉ chạy lại khi có hội thoại mới hoặc số liệu thống kê đổi so với lần chạy trước. Không đổi thì giữ kết quả cũ. Hàm `deterministicInsight` có sẵn vẫn dùng khi dưới 3 hội thoại.

**1.4. Sắp lại prompt để cache trúng nhiều hơn** (nội dung prompt giữ nguyên, chỉ đổi vị trí)
- **Đọc DNA (`dna-intake.ts:157`):** hiện chạy 2 lượt song song, mỗi lượt gửi cùng tài liệu tới 60.000 ký tự, nên lượt 2 không dùng được cache. Đổi sang: tài liệu và luật chung đặt lên đầu, phần riêng của từng lượt đặt cuối, chạy tuần tự để lượt 2 trúng cache. **Vẫn giữ 2 lượt**, không gộp làm 1, vì tách lượt giúp liệt kê sản phẩm đầy đủ.
- **Trả lời khách (`chat-engine`, dòng ~680):** tên và cách xưng hô từng khách (`callName`, `cShort`) đang nằm trong system prompt, làm phần cache đổi theo từng khách. Chuyển phần này sang tin nhắn người dùng để system prompt giữ cố định. Chạy shadow để kiểm tra cách xưng hô không đổi.

Cổng bật giai đoạn 1: shadow 3 ngày, đối chiếu luật code với `dnaViolations` của Review AI (luật code báo lỗi mà AI không thấy thì xem lại luật), rồi canary 1 kênh 1 tuần.

### Giai đoạn 2: Gọn đầu vào (bắt buộc shadow + canary)

**2.1. Brief cho goal tự động dựng bằng code**
- Goal autopilot đã có sẵn trong `params.autopilot`: kênh, sản phẩm, số bài, ngân sách 0, định dạng, chủ đề.
- Dựng brief từ các tham số này, dựa trên hàm sẵn có ở `packages/agents/src/index.ts:142`, cùng schema `Brief`. Goal Sếp tự giao vẫn dùng AI.
- Brief được đưa vào prompt Chiến lược và agent viết, nên phải shadow so từng trường, rồi canary 1 kênh 2 tuần.

**2.2. Cắt phần trùng trong prompt Chiến lược** (28 nghìn token vào mỗi lần)
- Theo số đo giai đoạn 0, bỏ phần lặp: mô tả goal đã có trong brief JSON, DNA lặp giữa system và context.
- Đưa phần không đổi lên đầu để cache trúng nhiều hơn. Không bỏ tri thức, bài học, mẫu thắng.

**2.3. Soát bố cục ảnh bài đăng bằng đo vị trí** (`post-image.ts` `reviewDesign`)
- Đo bằng code trên trình duyệt đang dựng ảnh: chữ đè chữ/hình, tràn mép, cỡ chữ nhỏ, nhãn TOFU/MOFU.
- Shadow, rồi chỉ bỏ gọi AI cho ảnh code thấy sạch khi code và AI kết luận giống nhau ≥ 95% trên ít nhất 50 ảnh.

**2.4. Tóm tắt chuyển nhân viên** (`chat-engine` `summarize`, 2 chỗ)
- Thay bằng mẫu có cấu trúc: tên, SĐT, sản phẩm, ý định, mức lead, lý do chuyển, nguyên văn 3 tin cuối của khách.
- Đây là thông tin nội bộ cho nhân viên, không phải nội dung gửi khách. Shadow để nhân viên sales so 2 bản vài ngày trước khi bỏ AI.

**2.5. Follow-up Zalo: lọc trước bằng tín hiệu chắc chắn** (`zalo-followup.ts`)
- Bỏ qua không gọi model khi đã có tín hiệu cứng: đơn đã tạo/đã thanh toán, đã đặt lịch hẹn, hội thoại đã đóng/chặn/đang do người xử lý.
- Từ khoá từ chối ("không mua", "đừng nhắn") chỉ chạy shadow, vì đoán sai sẽ làm mất lượt follow-up.

### Không làm (vì vi phạm nguyên tắc)

- **Dùng lại 1 chiến lược cho nhiều goal cùng kênh/tuần:** mỗi goal autopilot có chủ đề riêng, dùng lại sẽ lặp chủ đề.
- **Bỏ Review AI khi đã trượt kiểm tra code, hoặc chỉ gọi khi điểm sát ngưỡng** (mục 5 của AI kia): gợi ý sửa của Review AI là đầu vào cho vòng sửa, và nằm trong `criteria` mà bộ não đang đọc. Chỉ nhận phần thêm danh sách cụm văn máy/ký tự cấm vào kiểm tra code (đã đưa vào 1.1).
- **Trả lời khách bằng mẫu cứng cho lời chào/cảm ơn/câu phản đối** (mục 2): prompt chat yêu cầu nói tự nhiên, kịch bản chốt đơn ghi "diễn đạt tự nhiên theo hội thoại". Mẫu cứng làm khách thấy máy móc. Chỉ nhận phần dời tên khách ra khỏi system prompt (1.4).
- **Gửi nguyên văn tin nhắc mẫu thay vì sinh lại** (mục 6): cùng lý do.
- **Gộp 2 lượt đọc DNA thành 1, trích bảng giá bằng code** (mục 1): rủi ro sót sản phẩm/giá, mà DNA là nền của mọi nội dung. Chỉ nhận phần chạy tuần tự để dùng cache (1.4).
- **Hội đồng tranh luận: "dừng sớm khi đồng thuận"** (mục 9): code đã có sẵn (`consensusOf` trong `agent-debate.ts`), lịch sử thảo luận cũng đã có giới hạn độ dài. Phần hạ model đã nằm trong chính sách model (Fable → Opus).
- Cắt skill/playbook, bỏ soát khung hình video, bỏ soát ảnh blog.

## 5. Ước tính tiết kiệm (cần giai đoạn 0 xác nhận)

| Hạng mục | Token/tuần ước tính | Rủi ro chất lượng |
|---|---|---|
| Chính sách model (mục 3) | Không bớt token; ~2M token chuyển từ Opus sang Sonnet (rẻ hơn), chiến lược từ Fable sang Opus. Effort high làm tăng một phần token suy nghĩ | Việc chất lượng vẫn Opus |
| 1.1 + 1.2: bớt khoảng một nửa vòng sửa do DNA/lỗi máy móc | ~1,0–1,2M | Không (thường còn tăng) |
| 1.3 + 1.4: dùng lại kết quả trùng, sắp prompt cho cache | Chưa biết, chờ đo; chat/vision/insight hiện 0 | Không |
| 2.1: brief code cho goal tự động | ~1,5M vào + 0,28M ra | Thấp, có canary |
| 2.2: gọn prompt Chiến lược | ~0,4–0,5M | Thấp, có canary |
| 2.3: soát bố cục ảnh bằng code | Chưa biết, chờ đo | Thấp, có shadow |
| 2.4 + 2.5: tóm tắt chuyển người, lọc follow-up | Hiện 0 (chat chưa chạy) | Thấp, có shadow |
| **Tổng phần bớt token** | **~3–3,5M/tuần (~18–20%)**, trước khi trừ phần tăng do effort high | |

## 6. Thứ tự triển khai

1. Giai đoạn 0 (`purpose`, `quality`) + chính sách model mục 3. Làm chung vì cùng sửa `generate()`.
2. 1.1 + 1.2: shadow 3 ngày → canary 1 tuần → bật.
3. 1.3 + 1.4: bật ngay phần dùng lại kết quả chấm; phần chat chạy shadow.
4. 2.1: shadow → canary 2 tuần.
5. 2.2, 2.3 sau khi có số đo giai đoạn 0. 2.4, 2.5 khi kênh chat chạy lại.

Mỗi bước: viết test cho code mới, chạy `pnpm typecheck` và `pnpm test`. Không chạy thử tạo video để đo; dùng số liệu vận hành thật sau khi bật cờ.

## 7. Trạng thái triển khai (2026-11-12)

Đã làm xong trong code, chưa commit. Typecheck, 1.540 test và build web đều qua. Đã chạy thử trên bản sao DB (không gọi AI).

| Cờ (`biz.settings.tokenOpt.flags`) | Việc | Mặc định |
|---|---|---|
| `modelPolicy` | Opus 5.5 high cho việc chất lượng, Sonnet 5.5 high cho việc còn lại | **on** |
| `judgeReuse` | Dùng lại kết quả chấm trùng đầu vào trong 24 giờ (Review AI, soát video, soát ảnh) | **on** |
| `dnaIntakeSequential` | Đọc DNA 2 lượt tuần tự, chung tiền tố để trúng cache | **on** |
| `chatInsightSkip` / `chatVisionSkip` | Phân tích hội thoại / ảnh khách: dữ liệu không đổi thì dùng lại kết quả | **on** |
| `hardRules` / `autoFix` | Luật cứng DNA bằng code / tự sửa SĐT, link, hashtag | shadow |
| `autopilotBrief` | Brief bằng code cho goal tự động | shadow |
| `layoutCheck` | Đo bố cục ảnh bài đăng bằng Chrome | shadow |
| `handoffSummary` / `followupPrefilter` | Tóm tắt chuyển người bằng mẫu / lọc follow-up | shadow |
| `hardRulesPrompt` / `chatPromptCache` | Khối LUẬT CỨNG trong prompt / dời tên khách khỏi system prompt chat | off |

- **Đo:** `model_usage` có thêm `purpose`, `quality`, `effort`, `prompt_chars`, `input_hash`, `reused`. Bảng mới: `llm_cache`, `token_opt_log`.
- **Xem / đổi cờ:** `GET /v1/token-opt` (cờ, tỷ lệ khớp shadow, token 7 ngày theo mục đích, chất lượng 7 ngày); `POST /v1/token-opt/flag` `{ key, mode, canary? }`.
- **Cổng chất lượng:** chạy cùng job `learn.daily`. Cờ ở canary/on làm tụt chất lượng thì tự lùi về shadow và báo. Riêng `modelPolicy` chỉ báo, không tự lùi.
- **Luật cứng:** suy từ DNA (hotline, SĐT trong CTA, tên miền). Sếp bổ sung trong `biz.settings.hardRules` các mục `linkMap`, `bans`, `phones`, `primaryPhone`.
- **Chưa làm:** 2.2 (gọn prompt Chiến lược), chờ số đo giai đoạn 0.
