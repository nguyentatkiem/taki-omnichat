# SFX & MUSIC LIBRARY (tự sinh 100% — royalty-free, dùng thương mại thoải mái)

**191 SFX** ở `assets/sfx/<name>.flac` · **20 track nhạc** ở `assets/music/<mood>.mp3` (mọi track -16 LUFS, loop được).
Gọi trong timeline bằng tên: `{"t": 3.2, "name": "whoosh_4", "gain": -13}` · `{"t0": 0, "t1": 28, "mood": "hype", "gain": -9}`.
Sinh lại / đổi giọng: `$PY scripts/gen_sfx.py assets/sfx --ext flac` · `$PY scripts/gen_music.py assets/music [--seconds 90 --variants 3]`.
Tự đặt SFX theo cảnh: `$PY scripts/auto_sfx.py timeline.json` (luật ở cuối file). File này do script tạo — sửa catalog rồi chạy lại.

## Nhạc nền theo mood

| file | BPM | dài | dùng khi |
|---|---|---|---|
| `hype` | 128 | 60s | năng lượng cao, EDM 128bpm — hook, tuyên bố, recap, chốt |
| `hype_2` | 124 | 62s | năng lượng cao, EDM 128bpm — hook, tuyên bố, recap, chốt |
| `tech` | 110 | 61s | arp điện tử 110bpm — hậu trường, công cụ, AI, dashboard |
| `tech_2` | 116 | 58s | arp điện tử 110bpm — hậu trường, công cụ, AI, dashboard |
| `sad` | 70 | 62s | piano buồn 70bpm — nỗi đau, quá khứ, thất bại |
| `sad_2` | 66 | 58s | piano buồn 70bpm — nỗi đau, quá khứ, thất bại |
| `happy` | 118 | 57s | ukulele + clap 118bpm — vui, kết quả tốt, đời thường |
| `happy_2` | 122 | 63s | ukulele + clap 118bpm — vui, kết quả tốt, đời thường |
| `mellow` | 80 | 60s | lofi electric piano 80bpm — du dương, thư giãn, kể chuyện |
| `mellow_2` | 76 | 63s | lofi electric piano 80bpm — du dương, thư giãn, kể chuyện |
| `lofi` | 84 | 57s | lofi biến thể — hoài niệm, chill |
| `lofi_2` | 72 | 53s | lofi biến thể — hoài niệm, chill |
| `epic` | 90 | 64s | dây + trống trận 90bpm — tầm nhìn, tuyên bố lớn |
| `epic_2` | 90 | 64s | dây + trống trận 90bpm — tầm nhìn, tuyên bố lớn |
| `suspense` | 100 | 58s | ostinato căng 100bpm — vấn đề, rủi ro, bí mật |
| `suspense_2` | 100 | 58s | ostinato căng 100bpm — vấn đề, rủi ro, bí mật |
| `corporate` | 112 | 60s | piano + guitar sáng 112bpm — doanh nghiệp, giới thiệu, hướng dẫn |
| `corporate_2` | 112 | 60s | piano + guitar sáng 112bpm — doanh nghiệp, giới thiệu, hướng dẫn |
| `inspire` | 96 | 60s | piano + strings 96bpm — truyền cảm hứng, câu chuyện vượt khó |
| `inspire_2` | 96 | 60s | piano + strings 96bpm — truyền cảm hứng, câu chuyện vượt khó |

Gain gợi ý (track -16 LUFS, giọng sau xử lý ≈ -18 LUFS): nền dưới giọng **-9 … -11 dB** (đã có duck 6 dB); khoảnh khắc mood (buồn/vui/du dương) **-7 dB**; outro không giọng **-4 dB**.
Đổi mood = cắt cứng đúng đầu câu, crossfade 0.12 s (mặc định của mixer). Dùng `offset` để nhảy vào đoạn sôi động (giây 30+ của track là phần 'lift').

## SFX theo nhóm

### Chuyển cảnh (20)

| tên | dài | dùng khi |
|---|---|---|
| `whoosh` | 0.55s | chữ hero/mega vào, đổi cảnh, card trượt |
| `whoosh_2` | 0.35s | chữ hero/mega vào, đổi cảnh, card trượt |
| `whoosh_3` | 0.8s | chữ hero/mega vào, đổi cảnh, card trượt |
| `whoosh_4` | 0.45s | chữ hero/mega vào, đổi cảnh, card trượt |
| `whoosh_5` | 1.1s | chữ hero/mega vào, đổi cảnh, card trượt |
| `whoosh_6` | 0.6s | chữ hero/mega vào, đổi cảnh, card trượt |
| `whoosh_7` | 0.25s | chữ hero/mega vào, đổi cảnh, card trượt |
| `whoosh_8` | 0.7s | chữ hero/mega vào, đổi cảnh, card trượt |
| `whoosh_fast` | 0.18s | jump cut nhanh, pill bật |
| `whoosh_slow` | 1.6s | light leak, chuyển mood chậm |
| `whoosh_deep` | 0.9s | iris tối mở ra, vào panel |
| `whoosh_reverse` | 0.7s | trước khi chữ lớn đập vào (đặt kết thúc đúng frame) |
| `swoosh_up` | 0.3s | chữ/thẻ bay lên, số tăng |
| `swoosh_down` | 0.3s | chữ rơi xuống, rời cảnh |
| `swoosh_up_2` | 0.5s | chữ/thẻ bay lên, số tăng |
| `swoosh_down_2` | 0.5s | chữ rơi xuống, rời cảnh |
| `transition_hit` | 1.1s | đổi cảnh lớn có đập |
| `transition_hit_2` | 2.05s | đổi cảnh lớn có boom |
| `transition_hit_3` | 1.6s | build up ngắn rồi đập |
| `transition_hit_4` | 0.38s | chuyển nhẹ vui |

### Đập / boom (18)

| tên | dài | dùng khi |
|---|---|---|
| `impact` | 0.7s | stamp, chữ mega đập, 100%, kết luận |
| `impact_2` | 0.9s | stamp, chữ mega đập, 100%, kết luận |
| `impact_3` | 0.5s | stamp, chữ mega đập, 100%, kết luận |
| `impact_4` | 1.2s | stamp, chữ mega đập, 100%, kết luận |
| `impact_5` | 0.4s | stamp, chữ mega đập, 100%, kết luận |
| `impact_6` | 0.8s | stamp, chữ mega đập, 100%, kết luận |
| `boom` | 1.6s | slam_bg hook, mở màn, con số lớn |
| `boom_2` | 2.2s | slam_bg hook, mở màn, con số lớn |
| `boom_3` | 1.2s | slam_bg hook, mở màn, con số lớn |
| `boom_4` | 3.0s | slam_bg hook, mở màn, con số lớn |
| `sub_drop` | 1.5s | ngay sau riser, cảnh chuyển lớn |
| `sub_drop_2` | 2.5s | ngay sau riser, cảnh chuyển lớn |
| `sub_drop_3` | 1.0s | ngay sau riser, cảnh chuyển lớn |
| `cinematic_hit` | 2.5s | câu chốt, tiết lộ, title lớn |
| `cinematic_hit_2` | 2.5s | câu chốt, tiết lộ, title lớn |
| `cinematic_hit_3` | 2.5s | câu chốt, tiết lộ, title lớn |
| `braam` | 2.8s | tuyên bố lớn kiểu trailer |
| `braam_2` | 3.5s | tuyên bố lớn kiểu trailer |

### Dồn / riser (11)

| tên | dài | dùng khi |
|---|---|---|
| `riser` | 0.5s | dồn trước khoảnh khắc lớn 0.5s (kết thúc đúng frame đập) |
| `riser_1s` | 1.0s | dồn trước khoảnh khắc lớn 1s (kết thúc đúng frame đập) |
| `riser_2s` | 2.0s | dồn trước khoảnh khắc lớn 2s (kết thúc đúng frame đập) |
| `riser_3s` | 3.0s | dồn trước khoảnh khắc lớn 3s (kết thúc đúng frame đập) |
| `riser_4s` | 4.0s | dồn trước khoảnh khắc lớn 4s (kết thúc đúng frame đập) |
| `downlifter` | 1.0s | sau cú đập, rời cảnh căng |
| `downlifter_2` | 1.6s | sau cú đập, rời cảnh căng |
| `downlifter_3` | 2.5s | sau cú đập, rời cảnh căng |
| `reverse_cymbal` | 0.8s | đặt sao cho kết thúc đúng lúc chữ xuất hiện |
| `reverse_cymbal_2` | 1.5s | đặt sao cho kết thúc đúng lúc chữ xuất hiện |
| `reverse_cymbal_3` | 2.5s | đặt sao cho kết thúc đúng lúc chữ xuất hiện |

### UI / bấm / đếm (36)

| tên | dài | dùng khi |
|---|---|---|
| `swipe` | 0.22s | vuốt màn hình điện thoại, lật thẻ |
| `swipe_2` | 0.16s | vuốt màn hình điện thoại, lật thẻ |
| `swipe_3` | 0.3s | vuốt màn hình điện thoại, lật thẻ |
| `swipe_4` | 0.2s | vuốt màn hình điện thoại, lật thẻ |
| `slide` | 0.35s | panel/thẻ trượt vào |
| `slide_2` | 0.55s | panel/thẻ trượt vào |
| `pop` | 0.12s | emoji/pill/tag/chip bật ra |
| `pop_2` | 0.12s | emoji/pill/tag/chip bật ra |
| `pop_3` | 0.12s | emoji/pill/tag/chip bật ra |
| `pop_4` | 0.12s | emoji/pill/tag/chip bật ra |
| `pop_5` | 0.12s | emoji/pill/tag/chip bật ra |
| `pop_6` | 0.12s | emoji/pill/tag/chip bật ra |
| `bubble` | 0.18s | sticker vui, chat bubble |
| `bubble_2` | 0.18s | sticker vui, chat bubble |
| `bubble_3` | 0.18s | sticker vui, chat bubble |
| `blip` | 0.07s | HUD/số nhảy/icon nhỏ |
| `blip_2` | 0.07s | HUD/số nhảy/icon nhỏ |
| `blip_3` | 0.07s | HUD/số nhảy/icon nhỏ |
| `blip_4` | 0.07s | HUD/số nhảy/icon nhỏ |
| `blip_5` | 0.07s | HUD/số nhảy/icon nhỏ |
| `tick` | 0.05s | counter mỗi bước, kim đồng hồ |
| `tick_2` | 0.05s | counter mỗi bước, kim đồng hồ |
| `tick_3` | 0.05s | counter mỗi bước, kim đồng hồ |
| `clock_ticking` | 4.0s | nói về thời gian, deadline (4s loop) |
| `clock_ticking_fast` | 3.0s | áp lực thời gian |
| `countdown_321` | 3.4s | đếm ngược 3-2-1 (beep cuối ở 3.0s) |
| `click` | 0.03s | bấm nút, chọn mục |
| `click_2` | 0.03s | bấm nút, chọn mục |
| `click_3` | 0.03s | bấm nút, chọn mục |
| `click_4` | 0.03s | bấm nút, chọn mục |
| `click_5` | 0.03s | bấm nút, chọn mục |
| `mouse_click` | 0.11s | bấm chuột trên UI showcase |
| `typing_1s` | 1.0s | prompt_box gõ chữ, search bar |
| `typing_2s` | 2.0s | prompt_box gõ chữ, search bar |
| `typing_4s` | 4.0s | prompt_box gõ chữ, search bar |
| `keyboard_enter` | 0.06s | gõ xong bấm Enter |

### Chuông / thông báo / tiền (25)

| tên | dài | dùng khi |
|---|---|---|
| `ding` | 1.2s | kết luận, đáp án, check ✅ |
| `ding_2` | 1.2s | kết luận, đáp án, check ✅ |
| `ding_3` | 1.2s | kết luận, đáp án, check ✅ |
| `ding_4` | 1.2s | kết luận, đáp án, check ✅ |
| `success` | 1.72s | hoàn tất, kết quả tốt |
| `success_2` | 1.5s | đạt mục tiêu |
| `success_3` | 1.2s | check mục cuối checklist |
| `level_up` | 0.79s | nâng cấp, mở khoá |
| `notification` | 0.92s | thông báo đẩy, tin nhắn mới, đơn hàng |
| `notification_2` | 1.03s | thông báo đẩy, tin nhắn mới, đơn hàng |
| `notification_3` | 0.92s | thông báo đẩy, tin nhắn mới, đơn hàng |
| `notification_4` | 0.92s | thông báo đẩy, tin nhắn mới, đơn hàng |
| `notification_5` | 0.92s | thông báo đẩy, tin nhắn mới, đơn hàng |
| `message_sent` | 0.18s | gửi tin nhắn, gửi prompt |
| `error` | 0.45s | sai lầm, ❌, cách cũ |
| `error_2` | 0.58s | sai lầm nhẹ |
| `wrong_buzzer` | 0.8s | câu trả lời sai kiểu gameshow |
| `correct` | 1.17s | đáp án đúng |
| `coin` | 0.44s | tiền, doanh thu, giá |
| `coin_2` | 0.6s | tiền rơi, nhận thưởng |
| `cash_register` | 1.4s | chốt đơn, doanh thu tăng |
| `money_count` | 1.14s | tiền, lương, thu nhập |
| `alarm` | 1.2s | cảnh báo, deadline |
| `phone_vibrate` | 1.3s | điện thoại rung, có cuộc gọi |
| `phone_ring` | 1.3s | cuộc gọi |

### Công nghệ / glitch / HUD (27)

| tên | dài | dùng khi |
|---|---|---|
| `glitch` | 0.3s | glitch cut, chữ RGB split, AI |
| `glitch_2` | 0.5s | glitch cut, chữ RGB split, AI |
| `glitch_3` | 0.2s | glitch cut, chữ RGB split, AI |
| `glitch_4` | 0.8s | glitch cut, chữ RGB split, AI |
| `glitch_5` | 0.4s | glitch cut, chữ RGB split, AI |
| `glitch_6` | 1.2s | glitch cut, chữ RGB split, AI |
| `static` | 1.0s | TV nhiễu, mất tín hiệu |
| `static_burst` | 0.15s | cắt glitch |
| `data_burst` | 0.9s | dashboard, số liệu chạy, AI xử lý |
| `data_burst_2` | 1.28s | dashboard, số liệu chạy, AI xử lý |
| `data_burst_3` | 1.88s | dashboard, số liệu chạy, AI xử lý |
| `scan` | 1.2s | HUD quét mặt, AI phân tích |
| `scan_2` | 0.6s | quét ngắn |
| `hud_lock` | 0.57s | HUD khoá mặt xong |
| `hud_lock_2` | 0.3s | khoá mục tiêu |
| `ui_open` | 0.2s | mở/đóng cửa sổ, panel |
| `ui_close` | 0.2s | mở/đóng cửa sổ, panel |
| `beep_computer` | 0.54s | AI/robot trả lời |
| `beep_computer_2` | 0.62s | AI/robot trả lời |
| `beep_computer_3` | 0.7s | AI/robot trả lời |
| `beep_computer_4` | 0.78s | AI/robot trả lời |
| `power_up` | 1.0s | bật lên, kích hoạt AI |
| `power_down` | 1.0s | tắt, thất bại, hết pin |
| `laser` | 0.25s | tia sáng, chữ bắn ra |
| `teleport` | 0.8s | đối tượng xuất hiện thần kỳ |
| `hologram` | 1.5s | UI nổi, hologram |
| `drone_tech` | 3.0s | nền căng dưới cảnh tech (3s) |

### Lấp lánh / phép màu (11)

| tên | dài | dùng khi |
|---|---|---|
| `sparkle` | 1.0s | ✨ xuất hiện, highlight, đẹp |
| `sparkle_2` | 1.3s | ✨ xuất hiện, highlight, đẹp |
| `sparkle_3` | 1.6s | ✨ xuất hiện, highlight, đẹp |
| `sparkle_4` | 1.9s | ✨ xuất hiện, highlight, đẹp |
| `shimmer` | 1.6s | light leak, mood happy, end card |
| `shimmer_2` | 1.6s | light leak, mood happy, end card |
| `shimmer_3` | 1.6s | light leak, mood happy, end card |
| `magic` | 1.5s | biến hoá, trước→sau, AI làm phép |
| `magic_2` | 1.5s | biến hoá, trước→sau, AI làm phép |
| `magic_3` | 1.5s | biến hoá, trước→sau, AI làm phép |
| `fairy_dust` | 2.0s | mood mellow, chuyển nhẹ |

### Foley (đời thực) (19)

| tên | dài | dùng khi |
|---|---|---|
| `camera_shutter` | 0.35s | ảnh chụp màn hình xuất hiện, flash |
| `camera_shutter_2` | 0.84s | nhiều ảnh xuất hiện |
| `flash_pop` | 0.6s | flash trắng |
| `paper` | 0.4s | lật trang, tài liệu |
| `paper_2` | 0.7s | bỏ đi, gạch bỏ |
| `stamp` | 0.35s | stamp ĐÃ DUYỆT/100% |
| `stamp_2` | 0.35s | stamp ĐÃ DUYỆT/100% |
| `pen_scribble` | 0.6s | gạch bỏ chữ, viết tay |
| `zipper` | 0.5s | mở ra, tiết lộ |
| `heartbeat` | 1.05s | hồi hộp, căng thẳng (2 nhịp) |
| `heartbeat_loop` | 4.26s | nền hồi hộp 4s |
| `door_knock` | 0.78s | có người đến, cơ hội |
| `footsteps` | 2.7s | bước tiếp, hành trình |
| `water_drop` | 0.12s | nhẹ nhàng, tinh tế |
| `rubber_band` | 0.6s | hài hước, bật lại |
| `cartoon_slip` | 0.4s | fail hài hước |
| `balloon_pop` | 0.12s | phá vỡ niềm tin sai |
| `crowd_cheer` | 2.5s | thành tựu, ăn mừng (tổng hợp) |
| `applause` | 2.6s | kết thúc, chúc mừng |

### Trống / scratch / tape stop (11)

| tên | dài | dùng khi |
|---|---|---|
| `kick` | 0.5s | nhấn nhịp từ khoá |
| `kick_2` | 0.7s | nhấn nhịp |
| `snare` | 0.3s | nhấn chữ |
| `clap` | 0.3s | pop hero vui |
| `clap_2` | 0.3s | pop hero vui |
| `drum_roll` | 3.2s | chuẩn bị công bố (2s) |
| `tom_hits` | 0.84s | epic, tuyên bố |
| `cymbal_crash` | 2.0s | mở đầu đoạn mới |
| `tape_stop` | 0.8s | khựng lại, 'nhưng mà…' |
| `record_scratch` | 0.5s | phủ định bất ngờ, 'khoan đã' |
| `vinyl_rewind` | 1.2s | quay về quá khứ, 'trước đây' |

### Stinger nhạc ngắn (6)

| tên | dài | dùng khi |
|---|---|---|
| `stinger_happy` | 1.6s | kết câu vui |
| `stinger_sad` | 1.6s | câu buồn, thất bại |
| `stinger_epic` | 1.6s | tuyên bố lớn |
| `stinger_mystery` | 1.6s | bí mật, hé lộ |
| `stinger_win` | 1.6s | chiến thắng |
| `stinger_tension` | 1.6s | căng thẳng, rủi ro |

### Nền / không khí (7)

| tên | dài | dùng khi |
|---|---|---|
| `tension_drone` | 4.0s | nền căng dưới con số đau (4s) |
| `tension_drone_2` | 6.0s | nền căng (6s) |
| `wind` | 4.0s | cô đơn, trống rỗng (4s) |
| `vinyl_crackle` | 5.0s | mood mellow/hoài niệm (5s loop) |
| `rain` | 5.0s | mood sad (5s) |
| `office_room` | 5.0s | cảnh làm việc (5s) |
| `crowd_murmur` | 4.0s | sự kiện, đông người (4s) |

## Luật tự đặt SFX (`auto_sfx.py`)

| Module / sự kiện | SFX | gain |
|---|---|---|
| hero (kinetic.hero_t) | whoosh (xoay vòng 5 biến thể) | -13 |
| label_words từng từ | whoosh_fast | -24 |
| sub / emoji / pill / tag / sticker | pop (xoay vòng) | -16…-20 |
| mega | impact (+ whoosh_reverse nếu `behind`) | -10 |
| counter | tick mỗi 0.12 s → ding (pct) / impact (clock) | -24 / -14 |
| stamp | stamp | -9 |
| slam_bg / flash_ring | boom / flash_pop | -11 / -12 |
| light_leak / iris | whoosh_slow + shimmer / whoosh_deep | -16 / -14 |
| ui_showcase | camera_shutter | -16 |
| checklist_panel | ui_open, click mỗi mục, success_3 cuối | -14…-18 |
| prompt_box | typing_Ns + keyboard_enter + success | -18 / -14 |
| orbit | whoosh_3 + sparkle | -14 / -16 |
| mood sad / happy / mellow | downlifter / stinger_happy / fairy_dust | -14 |
| mosaic / mosaic_wall | whoosh + swipe / whoosh_2 + impact | -13…-22 |
| step_cards | swoosh_up mỗi thẻ + ding | -16 / -14 |
| end_card | cinematic_hit + shimmer | -10 |
| broll (theo template) | chart→data_burst+ding · notifications→notification · chat→message_sent/pop · money_rain→cash_register · countdown→countdown_321 · clock→clock_ticking · typewriter/search→typing · glitch/matrix/code→glitch · rocket→riser_2s · versus→transition_hit · emoji_burst→impact_5+sparkle | -14…-20 |
| fx shake / punch / whip / glitch / flash / blur_in / zoom_in | impact_3 / kick / whoosh_fast / glitch / flash_pop / whoosh_2 / whoosh_reverse | -14 |

Mọi hit đặt sớm 1 frame; cùng họ âm cách nhau < 0.12 s bị gộp. `--density 0.6` bớt pop/tick cho video nhẹ nhàng.
