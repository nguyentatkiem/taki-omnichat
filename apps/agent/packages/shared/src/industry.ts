/**
 * Ngành kinh doanh Sếp chọn ở DNA (company.industryKey). Một danh mục dùng chung cho mọi luồng: công cụ video hợp ngành,
 * trụ cột nội dung, câu cấm theo luật / chính sách quảng cáo của ngành, gợi ý nhắm Facebook, từ khóa phủ định Google,
 * cách tư vấn trong chat, phong cách ảnh. Chỉ ngành Sếp CHỌN mới khoá công cụ video; ngành đoán từ chữ chỉ để gợi ý chọn.
 */
export const INDUSTRY_KEYS = [
  "bat-dong-san", "fnb", "thoi-trang", "lam-dep", "dich-vu", "dao-tao", "gia-dung", "noi-that", "marketing", "tmdt", "logistics",
  "me-be", "suc-khoe", "cong-nghe", "du-lich", "o-to", "tai-chinh", "khac",
] as const;
export type IndustryKey = (typeof INDUSTRY_KEYS)[number];
/** Mục tiêu Mẫu quảng cáo Meta (connectors/meta/objectives.ts). */
export type IndustryAdObjective = "messages" | "engagement" | "sales" | "traffic";

export interface Industry {
  key: IndustryKey;
  label: string;
  /** Ví dụ nhánh ngành, hiện dưới ô chọn. */
  hint: string;
  /** Nhận ra ngành từ mô tả tự do (DNA cũ, tài liệu nạp) — chỉ để gợi ý. */
  match: RegExp | null;
  /** Công cụ video nên dùng (key FLOW_TOOLS), theo thứ tự ưu tiên. */
  videoBest: string[];
  /** Kịch bản review sản phẩm tự vào công cụ này; null = ngành không có công cụ review riêng. */
  reviewTool: string | null;
  pillars: string[];
  /** Câu không được nói theo luật / chính sách quảng cáo của ngành — cộng vào tuyên bố cấm của DNA. */
  claims: string[];
  /** Cách viết nội dung cho ngành (1–2 câu). */
  content: string;
  ads: { objective: IndustryAdObjective; why: string; ageMin: number; ageMax: number; interests: string[]; note: string };
  /** Từ khóa phủ định Google thêm cho ngành. */
  negatives: string[];
  /** Cách tư vấn / chốt trong chat. */
  sales: string;
  /** Phong cách hình ảnh. */
  visual: string;
}

const NO_ADS = { objective: "messages", why: "", ageMin: 18, ageMax: 65, interests: [], note: "" } as const;

export const INDUSTRIES: Industry[] = [
  {
    key: "bat-dong-san", label: "Bất động sản", hint: "Dự án, môi giới, căn hộ, đất nền, cho thuê",
    match: /bất động sản|\bbđs\b|nhà đất|căn hộ|chung cư|đất nền|real estate/i,
    videoBest: ["nhan-hieu", "cinematic", "flow-thu-cong", "auto-video"], reviewTool: null,
    pillars: ["Phân tích khu vực, hạ tầng, quy hoạch", "Pháp lý và thủ tục mua bán", "Review dự án / căn mẫu thực tế", "Tài chính: vay, dòng tiền, phương án thanh toán", "Câu chuyện khách đã giao dịch"],
    claims: ["cam kết lợi nhuận", "cam kết tăng giá", "chắc chắn tăng giá", "đảm bảo sinh lời", "bao lời"],
    content: "Nêu rõ pháp lý, vị trí, giá theo DNA; không hứa tăng giá hay lợi nhuận; ưu tiên số liệu có nguồn và hình thật của dự án.",
    ads: { objective: "messages", why: "Khách bất động sản cần tư vấn 1-1 trước khi đi xem — tin nhắn cho khách chất lượng hơn tương tác.", ageMin: 28, ageMax: 55, interests: ["Bất động sản", "Đầu tư bất động sản", "Đầu tư", "Nhà ở", "Thiết kế nội thất"], note: "Bán dự án cụ thể thì nhắm tỉnh/thành quanh dự án; không thu hẹp quá mức theo thu nhập." },
    negatives: ["tuyển dụng", "việc làm", "phòng trọ", "mẫu hợp đồng"],
    sales: "Hỏi mua để ở hay đầu tư, khu vực, tài chính dự kiến, thời điểm mua; chốt bằng lịch hẹn xem nhà / dự án, không chốt giá qua chat.",
    visual: "Ảnh thật của dự án / căn hộ, góc rộng, ánh sáng tự nhiên; không dựng cảnh xa hoa khác thực tế.",
  },
  {
    key: "fnb", label: "F&B (Ăn uống)", hint: "Nhà hàng, quán, đồ ăn vặt, đồ uống, cà phê",
    match: /f&b|\bfnb\b|ăn uống|nhà hàng|quán ăn|cà phê|cafe|trà sữa|đồ ăn|ăn vặt|đồ uống|món ăn|ẩm thực|bánh/i,
    videoBest: ["review-do-an-vat", "review-nha-hang", "cooking-director"], reviewTool: "review-do-an-vat",
    pillars: ["Món mới / món bán chạy (cận cảnh, âm thanh)", "Hậu trường bếp, nguyên liệu", "Khách thật review", "Combo, ưu đãi theo khung giờ", "Không gian quán, góc check-in"],
    claims: ["chữa bệnh", "chữa khỏi", "giảm cân cấp tốc", "tốt hơn thuốc"],
    content: "Kích thích vị giác: cận cảnh, âm thanh, cảm giác khi ăn; nêu giá, địa chỉ, giờ mở cửa theo DNA; không nói công dụng chữa bệnh.",
    ads: { objective: "messages", why: "Khách F&B đặt bàn / đặt món qua tin nhắn; quán có địa chỉ nên nhắm khu vực gần.", ageMin: 18, ageMax: 45, interests: ["Ẩm thực", "Nhà hàng", "Đồ ăn nhanh", "Cà phê", "Ăn vặt"], note: "Quán tại chỗ: nhắm tỉnh/thành có quán (ghi trong DNA); món giao toàn quốc mới để cả nước." },
    negatives: ["công thức", "cách làm", "tuyển dụng", "việc làm", "sang nhượng"],
    sales: "Hỏi số người, giờ đến hoặc địa chỉ giao; gợi ý combo / món bán chạy; chốt bằng đặt bàn hoặc đơn giao.",
    visual: "Cận cảnh món thật bốc khói, màu ấm, ánh sáng tự nhiên, bàn ăn gọn.",
  },
  {
    key: "thoi-trang", label: "Thời trang", hint: "Quần áo, giày dép, túi xách, phụ kiện",
    match: /thời trang|quần áo|váy|đầm|giày dép|túi xách|fashion|outfit/i,
    videoBest: ["review-thoi-trang", "koc-thoi-trang-nu", "nguoi-que-so-sanh"], reviewTool: "review-thoi-trang",
    pillars: ["Phối đồ theo dịp / dáng người", "Mặc thử thật: chất vải, form, size", "Hàng mới về, bộ sưu tập", "Khách mặc thật feedback", "Mẹo chọn size, bảo quản"],
    claims: ["rẻ nhất thị trường", "chất lượng tốt nhất"],
    content: "Cho thấy sản phẩm trên người thật: form, chất vải, màu thật dưới ánh sáng tự nhiên; luôn có cách chọn size.",
    ads: { objective: "messages", why: "Khách thời trang hỏi size, màu qua inbox rồi mới chốt; có website gắn pixel thì dùng Chuyển đổi.", ageMin: 18, ageMax: 40, interests: ["Thời trang", "Mua sắm", "Quần áo", "Giày dép", "Phụ kiện thời trang"], note: "Đồ chỉ cho nữ / nam thì ghi giới tính ở nhóm khách trong DNA." },
    negatives: ["tuyển dụng", "việc làm", "thanh lý", "cách may"],
    sales: "Hỏi chiều cao, cân nặng để tư vấn size, màu muốn; báo còn hàng; chốt đơn COD kèm địa chỉ, SĐT.",
    visual: "Người mẫu mặc đồ thật, toàn thân và cận chất vải, bối cảnh đường phố / studio sáng.",
  },
  {
    key: "lam-dep", label: "Làm đẹp", hint: "Mỹ phẩm, spa, thẩm mỹ, salon tóc, nail",
    match: /làm đẹp|mỹ phẩm|\bspa\b|thẩm mỹ|skincare|chăm sóc da|salon|\bnail\b|nối mi|phun xăm|beauty/i,
    videoBest: ["nhan-hieu", "review-nha-hang", "nguoi-que-so-sanh", "auto-video"], reviewTool: null,
    pillars: ["Quy trình chăm sóc / liệu trình thật", "Kiến thức da, tóc đúng chuyên môn", "Trước – sau (khách đồng ý)", "Thành phần và cách dùng", "Chuyên gia / kỹ thuật viên chia sẻ"],
    claims: ["trị dứt điểm", "khỏi hoàn toàn", "trắng bật tông", "hiệu quả 100%", "không tác dụng phụ", "cam kết hiệu quả"],
    content: "Mỹ phẩm không được nói như thuốc (điều trị, chữa khỏi); viết ở ngôi thứ ba, không ngụ ý người xem đang có khuyết điểm (chính sách Facebook); trước – sau phải là khách thật.",
    ads: { objective: "messages", why: "Khách làm đẹp cần tư vấn tình trạng da / tóc trước khi đặt lịch — tin nhắn ra lịch hẹn.", ageMin: 20, ageMax: 45, interests: ["Mỹ phẩm", "Chăm sóc da", "Làm đẹp", "Spa", "Trang điểm"], note: "Spa / thẩm mỹ viện: nhắm quanh cơ sở; Facebook hạn chế ảnh trước – sau và nội dung gây tự ti ngoại hình." },
    negatives: ["học nghề", "tuyển dụng", "việc làm", "tự làm tại nhà", "giá sỉ"],
    sales: "Hỏi tình trạng da / tóc, đã dùng gì, mong muốn; tư vấn liệu trình hoặc sản phẩm phù hợp; chốt lịch hẹn hoặc đơn kèm cách dùng.",
    visual: "Tông sáng, sạch, da thật không chỉnh quá đà; không ảnh trước – sau gây sốc.",
  },
  {
    key: "dich-vu", label: "Dịch vụ", hint: "Sửa chữa, vệ sinh, sự kiện, tư vấn, cho thuê",
    match: /dịch vụ|sửa chữa|vệ sinh|giặt là|giặt ủi|tổ chức sự kiện/i,
    videoBest: ["nhan-hieu", "review-nha-hang", "auto-video", "flow-thu-cong"], reviewTool: null,
    pillars: ["Trước – sau khi làm dịch vụ", "Quy trình làm việc minh bạch", "Bảng giá, gói dịch vụ", "Câu hỏi khách hay hỏi", "Khách thật đánh giá"],
    claims: ["cam kết 100%", "rẻ nhất thị trường"],
    content: "Chứng minh năng lực bằng việc thật (trước – sau, quy trình), giá minh bạch, thời gian phản hồi rõ.",
    ads: { objective: "messages", why: "Khách dịch vụ cần báo giá theo nhu cầu cụ thể — tin nhắn để báo giá, hẹn lịch.", ageMin: 25, ageMax: 55, interests: ["Gia đình", "Nhà ở", "Chủ doanh nghiệp nhỏ"], note: "Dịch vụ tại chỗ: nhắm đúng tỉnh/thành phục vụ." },
    negatives: ["tuyển dụng", "việc làm", "tự làm"],
    sales: "Hỏi nhu cầu cụ thể, địa điểm, thời gian; báo giá theo gói trong DNA (không bịa); chốt lịch khảo sát / thực hiện.",
    visual: "Đội ngũ làm việc thật, đồng phục, dụng cụ; trước – sau rõ ràng.",
  },
  {
    key: "dao-tao", label: "Đào tạo – Giáo dục", hint: "Khóa học, trung tâm, coaching, học online",
    match: /đào tạo|giáo dục|khóa học|khoá học|học viện|coaching|học online|ngoại ngữ|tiếng anh|trung tâm dạy/i,
    videoBest: ["nhan-hieu", "nhan-hieu-dao-ly", "flow-thu-cong", "auto-video"], reviewTool: null,
    pillars: ["Kiến thức giải 1 vấn đề cụ thể", "Học viên trước – sau", "Phương pháp, giáo trình khác biệt", "Hậu trường lớp học, giảng viên", "Sự kiện, workshop, học thử"],
    claims: ["cam kết thu nhập", "đảm bảo việc làm", "cam kết đầu ra 100%", "làm giàu nhanh"],
    content: "Cho giá trị trước, bán sau; câu chuyện học viên phải thật; không hứa thu nhập hay việc làm.",
    ads: { objective: "messages", why: "Khóa học cần tư vấn lộ trình — tin nhắn hoặc mời học thử ra khách chất lượng.", ageMin: 22, ageMax: 45, interests: ["Giáo dục", "Học trực tuyến", "Phát triển bản thân", "Kinh doanh", "Khởi nghiệp"], note: "Nhắm người ra quyết định: phụ huynh với khóa trẻ em, chủ doanh nghiệp với khóa doanh nghiệp." },
    negatives: ["tuyển dụng", "việc làm", "tải lậu", "pdf"],
    sales: "Hỏi mục tiêu học, trình độ, thời gian rảnh; đề xuất khóa / lộ trình hợp; chốt bằng học thử, lịch khai giảng hoặc đặt cọc.",
    visual: "Lớp học / giảng viên thật, học viên tương tác; tránh ảnh tiền bạc, xe sang.",
  },
  {
    key: "gia-dung", label: "Gia dụng", hint: "Đồ gia dụng, đồ bếp, điện gia dụng",
    match: /gia dụng|đồ bếp|nhà bếp|nồi chiên|máy xay|điện gia dụng|đồ dùng gia đình|home appliance/i,
    videoBest: ["review-gia-dung", "cooking-director", "nguoi-que-so-sanh"], reviewTool: "review-gia-dung",
    pillars: ["Demo công dụng thật trong bếp / nhà", "Trước – sau khi dùng", "Mẹo dùng, vệ sinh sản phẩm", "Thông số, chất liệu, an toàn", "Khách dùng thật feedback"],
    claims: ["không bao giờ hỏng", "dùng vĩnh viễn", "an toàn tuyệt đối"],
    content: "Demo công dụng thật; thông số, chất liệu, bảo hành đúng DNA; nhấn tiện lợi, tiết kiệm thời gian cho người nội trợ.",
    ads: { objective: "messages", why: "Hàng gia dụng chốt COD qua inbox; có website gắn pixel thì dùng Chuyển đổi.", ageMin: 25, ageMax: 50, interests: ["Nội trợ", "Nấu ăn", "Đồ gia dụng", "Nhà bếp", "Gia đình"], note: "Người mua chính thường là nữ 25–45; giao toàn quốc thì không giới hạn khu vực." },
    negatives: ["sửa chữa", "linh kiện", "thanh lý", "tuyển dụng"],
    sales: "Hỏi nhu cầu dùng (mấy người, loại bếp / không gian); tư vấn mẫu hợp, nêu bảo hành; chốt COD kèm địa chỉ, SĐT.",
    visual: "Sản phẩm trong căn bếp / căn nhà thật, sáng sủa, đang được dùng; cận chất liệu.",
  },
  {
    key: "noi-that", label: "Nội thất – Xây dựng", hint: "Nội thất, thiết kế, thi công, vật liệu xây dựng",
    match: /nội thất|xây dựng|thi công|thiết kế nhà|vật liệu|kiến trúc|cửa nhôm|thạch cao/i,
    videoBest: ["review-gia-dung", "cinematic", "nhan-hieu", "flow-thu-cong"], reviewTool: "review-gia-dung",
    pillars: ["Công trình đã thi công", "Quy trình thiết kế – thi công", "Mẹo chọn vật liệu, bố trí", "Báo giá minh bạch theo hạng mục", "Khách nhận nhà, nghiệm thu"],
    claims: ["cam kết không phát sinh", "rẻ nhất thị trường", "bảo hành trọn đời"],
    content: "Lấy công trình thật làm bằng chứng (thi công, nghiệm thu); báo giá theo hạng mục; nêu rõ thời gian thi công.",
    ads: { objective: "messages", why: "Khách nội thất – xây dựng cần khảo sát, báo giá theo công trình — tin nhắn ra lịch khảo sát.", ageMin: 28, ageMax: 55, interests: ["Thiết kế nội thất", "Nội thất", "Xây dựng", "Cải tạo nhà", "Kiến trúc"], note: "Thi công tại chỗ: nhắm đúng tỉnh/thành phục vụ; người mới mua nhà là nhóm nóng." },
    negatives: ["tuyển dụng", "việc làm", "thanh lý", "tự làm"],
    sales: "Hỏi loại công trình, diện tích, phong cách, ngân sách, thời gian; chốt lịch khảo sát / gửi báo giá, không chốt giá khi chưa rõ diện tích.",
    visual: "Không gian thật đã thi công, góc rộng, ánh sáng ấm; cận chất liệu gỗ / đá.",
  },
  {
    key: "marketing", label: "Marketing – Agency", hint: "Agency, truyền thông, quảng cáo, thiết kế, SEO",
    match: /marketing|agency|truyền thông|quảng cáo|\bseo\b|branding|thiết kế đồ họa/i,
    videoBest: ["nhan-hieu", "flow-thu-cong", "auto-video", "nguoi-que-so-sanh"], reviewTool: null,
    pillars: ["Case study khách hàng (số liệu được phép)", "Phân tích xu hướng, thuật toán", "Mẹo marketing thực chiến", "Hậu trường dự án", "Sai lầm hay gặp của chủ doanh nghiệp"],
    claims: ["cam kết doanh thu", "đảm bảo ra đơn", "cam kết top 1", "x10 doanh thu"],
    content: "Chứng minh bằng case study và số liệu được phép công bố; nói bằng ngôn ngữ kết quả kinh doanh, ít thuật ngữ.",
    ads: { objective: "messages", why: "Khách doanh nghiệp cần tư vấn trước khi ký — tin nhắn / đặt lịch tư vấn.", ageMin: 25, ageMax: 55, interests: ["Chủ doanh nghiệp nhỏ", "Tiếp thị kỹ thuật số", "Khởi nghiệp", "Kinh doanh", "Quảng cáo"], note: "Nhắm người ra quyết định (chủ doanh nghiệp, quản lý marketing), không nhắm sinh viên." },
    negatives: ["tuyển dụng", "việc làm", "thực tập", "giáo trình", "luận văn"],
    sales: "Hỏi ngành, quy mô, kênh đang chạy, ngân sách, mục tiêu; đề xuất gói hợp; chốt lịch tư vấn.",
    visual: "Số liệu, dashboard, đội ngũ làm việc thật; hiện đại, gọn.",
  },
  {
    key: "tmdt", label: "Thương mại điện tử", hint: "Shop online đa ngành, Shopee, TikTok Shop, affiliate",
    match: /thương mại điện tử|\btmđt\b|e-?commerce|shopee|tiktok shop|lazada|shop online|bán hàng online|affiliate/i,
    videoBest: ["review-gia-dung", "review-thoi-trang", "review-do-an-vat", "nguoi-que-so-sanh", "koc-thoi-trang-nu"], reviewTool: "review-gia-dung",
    pillars: ["Unbox, review sản phẩm", "So sánh sản phẩm A / B", "Deal, flash sale, mã giảm giá", "Người mua thật feedback", "Mẹo dùng sản phẩm"],
    claims: ["rẻ nhất thị trường", "giá rẻ nhất"],
    content: "Hook 3 giây bằng công dụng hoặc deal; review như người dùng thật; giá và ưu đãi đúng DNA, có hạn rõ ràng.",
    ads: { objective: "sales", why: "Shop có website gắn pixel: tối ưu Chuyển đổi; chưa có pixel thì dùng Tin nhắn.", ageMin: 18, ageMax: 45, interests: ["Mua sắm trực tuyến", "Mua sắm", "Khuyến mãi", "Shopee", "Thương mại điện tử"], note: "Đã có dữ liệu pixel thì ưu tiên tệp mở rộng (Advantage+)." },
    negatives: ["tuyển dụng", "việc làm", "cách bán hàng", "thanh lý"],
    sales: "Hỏi mẫu / màu / size, báo còn hàng và ưu đãi đang có; chốt nhanh đơn COD hoặc gửi link sàn.",
    visual: "Sản phẩm rõ nét trên nền sạch + ảnh đang dùng; giá / ưu đãi chữ to, dễ đọc.",
  },
  {
    key: "logistics", label: "Logistics – Vận chuyển", hint: "Vận chuyển, kho bãi, giao nhận, xuất nhập khẩu",
    match: /logistics|vận chuyển|vận tải|giao nhận|kho bãi|xuất nhập khẩu|forwarder|chuyển phát/i,
    videoBest: ["nhan-hieu", "auto-video", "cinematic", "flow-thu-cong"], reviewTool: null,
    pillars: ["Hậu trường kho, xe, đóng gói", "Bảng giá, tuyến, thời gian giao", "Xử lý sự cố, bảo hiểm hàng", "Kiến thức xuất nhập khẩu, thủ tục", "Khách doanh nghiệp đang dùng"],
    claims: ["giao đúng hẹn 100%", "không bao giờ thất lạc", "rẻ nhất thị trường"],
    content: "Minh bạch tuyến, thời gian, bảng giá, chính sách đền bù; dùng hình kho, xe, quy trình thật.",
    ads: { objective: "messages", why: "Khách logistics cần báo giá theo tuyến, khối lượng — tin nhắn để báo giá.", ageMin: 25, ageMax: 55, interests: ["Xuất nhập khẩu", "Thương mại điện tử", "Bán hàng trực tuyến", "Chủ doanh nghiệp nhỏ"], note: "Khách chính là chủ shop online và doanh nghiệp; nhắm theo hành vi kinh doanh." },
    negatives: ["tuyển dụng", "việc làm", "tài xế", "shipper", "tra cứu vận đơn"],
    sales: "Hỏi loại hàng, khối lượng, tuyến đi – đến, tần suất; báo giá theo bảng trong DNA; chốt lấy hàng hoặc ký hợp đồng.",
    visual: "Kho, xe, nhân viên giao nhận thật; logo trên xe / đồng phục rõ.",
  },
  {
    key: "me-be", label: "Mẹ & Bé", hint: "Sữa, bỉm, đồ chơi, đồ dùng trẻ em",
    match: /mẹ (và|&) bé|mẹ bé|mẹ bỉm|trẻ em|em bé|sữa bột|\bbỉm\b|đồ chơi/i,
    videoBest: ["review-gia-dung", "nguoi-que-so-sanh", "nhan-hieu", "auto-video"], reviewTool: "review-gia-dung",
    pillars: ["Kiến thức chăm con đúng khoa học", "Review đồ dùng cho bé", "Câu chuyện mẹ bỉm", "Mẹo nuôi con", "Combo, ưu đãi"],
    claims: ["thay thế sữa mẹ", "tốt hơn sữa mẹ", "tăng chiều cao vượt trội", "chữa biếng ăn"],
    content: "Luật cấm quảng cáo sữa thay thế sữa mẹ cho trẻ dưới 24 tháng; kiến thức chăm con phải đúng khoa học, không gây hoang mang.",
    ads: { objective: "messages", why: "Mẹ hỏi kỹ trước khi mua cho con — tin nhắn tư vấn chốt đơn tốt.", ageMin: 22, ageMax: 40, interests: ["Làm cha mẹ", "Trẻ sơ sinh", "Đồ dùng trẻ em", "Nuôi dạy con cái"], note: "Facebook không cho nhắm theo tình trạng mang thai; dùng sở thích làm cha mẹ." },
    negatives: ["tuyển dụng", "việc làm", "thanh lý"],
    sales: "Hỏi tuổi bé, cân nặng / tình trạng, đang dùng gì; tư vấn đúng độ tuổi; chốt COD.",
    visual: "Mẹ và bé thật, tông ấm dịu, an toàn; không cảnh trẻ gặp nguy hiểm.",
  },
  {
    key: "suc-khoe", label: "Sức khỏe – TPCN", hint: "Thực phẩm chức năng, phòng khám, nha khoa, thể hình",
    match: /sức khỏe|sức khoẻ|thực phẩm chức năng|\btpcn\b|phòng khám|nha khoa|y tế|dược phẩm|thảo dược|\bgym\b|thể hình|yoga/i,
    videoBest: ["nhan-hieu", "nguoi-que-so-sanh", "auto-video", "flow-thu-cong"], reviewTool: null,
    pillars: ["Kiến thức sức khỏe từ chuyên gia", "Giải đáp hiểu lầm phổ biến", "Quy trình khám / chăm sóc minh bạch", "Câu chuyện khách (đúng quy định)", "Thói quen sống khỏe"],
    claims: ["chữa khỏi", "trị dứt điểm", "thay thế thuốc chữa bệnh", "khỏi hoàn toàn", "không tác dụng phụ", "hiệu quả 100%"],
    content: "Thực phẩm chức năng phải ghi \"Thực phẩm này không phải là thuốc, không có tác dụng thay thế thuốc chữa bệnh\"; không hứa chữa khỏi; viết ở ngôi thứ ba, không ngụ ý người xem đang mắc bệnh (chính sách Facebook).",
    ads: { objective: "messages", why: "Khách sức khỏe cần tư vấn tình trạng riêng — tin nhắn / đặt lịch khám.", ageMin: 30, ageMax: 60, interests: ["Sức khỏe", "Dinh dưỡng", "Thể dục", "Y học cổ truyền", "Chăm sóc sức khỏe"], note: "Không nhắm theo bệnh cụ thể; Facebook từ chối quảng cáo ngụ ý biết bệnh của người xem." },
    negatives: ["tuyển dụng", "việc làm", "giá sỉ"],
    sales: "Hỏi tình trạng, đã dùng / khám gì; tư vấn đúng phạm vi, khuyên gặp bác sĩ khi cần; chốt lịch khám hoặc đơn kèm cách dùng.",
    visual: "Chuyên gia / bác sĩ thật, môi trường sạch; không ảnh bộ phận cơ thể gây khó chịu, không trước – sau.",
  },
  {
    key: "cong-nghe", label: "Công nghệ – Phần mềm", hint: "Phần mềm, SaaS, AI, thiết bị điện tử",
    match: /công nghệ|phần mềm|\bsaas\b|ứng dụng di động|điện thoại|máy tính|thiết bị điện tử|trí tuệ nhân tạo/i,
    videoBest: ["nhan-hieu", "nguoi-que-so-sanh", "flow-thu-cong", "auto-video"], reviewTool: null,
    pillars: ["Demo tính năng giải 1 việc cụ thể", "Trước – sau khi dùng", "Case study khách hàng", "Hướng dẫn, mẹo dùng", "Tính năng mới"],
    claims: ["bảo mật tuyệt đối", "không bao giờ lỗi", "thay thế hoàn toàn nhân sự"],
    content: "Cho thấy sản phẩm chạy thật (màn hình, thao tác); nói bằng việc khách tiết kiệm được, không liệt kê tính năng khô.",
    ads: { objective: "messages", why: "Phần mềm cho doanh nghiệp cần demo — tin nhắn đặt lịch demo; có trang đăng ký gắn pixel thì dùng Chuyển đổi.", ageMin: 22, ageMax: 50, interests: ["Công nghệ", "Phần mềm", "Chủ doanh nghiệp nhỏ", "Khởi nghiệp", "Trí tuệ nhân tạo"], note: "Phần mềm doanh nghiệp: nhắm chủ / quản lý, không nhắm sinh viên." },
    negatives: ["crack", "tải lậu", "tuyển dụng", "việc làm"],
    sales: "Hỏi quy mô, quy trình đang làm, vấn đề cần giải; demo đúng tính năng; chốt dùng thử / lịch demo.",
    visual: "Giao diện sản phẩm thật trên màn hình, người dùng thật; tông hiện đại.",
  },
  {
    key: "du-lich", label: "Du lịch – Khách sạn", hint: "Tour, khách sạn, homestay, resort",
    match: /du lịch|\btour\b|khách sạn|homestay|resort|lữ hành|vé máy bay|villa/i,
    videoBest: ["review-nha-hang", "cinematic", "nhan-hieu", "auto-video"], reviewTool: "review-nha-hang",
    pillars: ["Trải nghiệm điểm đến (cảnh thật)", "Lịch trình gợi ý, chi phí", "Review phòng / dịch vụ", "Ưu đãi theo mùa, combo", "Khách check-in thật"],
    claims: ["rẻ nhất thị trường", "giá rẻ nhất"],
    content: "Cảnh thật, lịch trình và chi phí rõ; giá, tình trạng phòng / tour đúng DNA, có hạn ưu đãi.",
    ads: { objective: "messages", why: "Khách du lịch hỏi ngày, giá, tình trạng phòng trước khi đặt — tin nhắn chốt cọc.", ageMin: 22, ageMax: 50, interests: ["Du lịch", "Khách sạn", "Kỳ nghỉ", "Du lịch bụi", "Đặt phòng trực tuyến"], note: "Chạy trước mùa cao điểm 3–6 tuần; nhắm tỉnh/thành có nhiều khách tới." },
    negatives: ["tuyển dụng", "việc làm", "tự túc", "kinh nghiệm phượt"],
    sales: "Hỏi ngày đi, số người, ngân sách; báo giá và tình trạng phòng / tour theo DNA; chốt đặt cọc giữ chỗ.",
    visual: "Cảnh thật điểm đến / phòng, ánh sáng tự nhiên, người đang trải nghiệm; không ghép cảnh không có thật.",
  },
  {
    key: "o-to", label: "Ô tô – Xe máy", hint: "Showroom, phụ tùng, phụ kiện, chăm sóc xe",
    match: /ô tô|\boto\b|xe hơi|xe máy|xe điện|phụ tùng|\bgara\b|garage|còi xe|phụ kiện xe/i,
    videoBest: ["nhan-hieu", "nguoi-que-so-sanh", "cinematic", "auto-video"], reviewTool: null,
    pillars: ["Lái thử, trải nghiệm thật", "So sánh mẫu xe / phụ tùng", "Mẹo chăm sóc, bảo dưỡng", "Giá lăn bánh, trả góp", "Khách nhận xe / lắp đặt thật"],
    claims: ["an toàn tuyệt đối", "không bao giờ hỏng"],
    content: "Xe / phụ tùng thật, thông số và giá đúng DNA; nhấn trải nghiệm lái và chi phí sở hữu.",
    ads: { objective: "messages", why: "Khách xe cần tư vấn giá lăn bánh, trả góp, lịch lái thử — tin nhắn ra lịch hẹn.", ageMin: 25, ageMax: 55, interests: ["Ô tô", "Xe hơi", "Xe máy", "Lái xe"], note: "Showroom / garage: nhắm tỉnh/thành có cửa hàng." },
    negatives: ["tuyển dụng", "việc làm", "thanh lý"],
    sales: "Hỏi dòng xe, nhu cầu, ngân sách / trả góp; mời lái thử hoặc lắp đặt tại cửa hàng.",
    visual: "Xe / phụ tùng thật, góc 3/4, ánh sáng mạnh, chi tiết sắc nét.",
  },
  {
    key: "tai-chinh", label: "Tài chính – Bảo hiểm", hint: "Bảo hiểm, cho vay, đầu tư, kế toán – thuế",
    match: /tài chính|bảo hiểm|cho vay|tín dụng|ngân hàng|chứng khoán|kế toán|thuế/i,
    videoBest: ["nhan-hieu", "auto-video", "flow-thu-cong", "nguoi-que-so-sanh"], reviewTool: null,
    pillars: ["Kiến thức tài chính dễ hiểu", "Giải thích sản phẩm minh bạch (phí, rủi ro)", "Tình huống thực tế", "Hỏi – đáp", "Quy định mới"],
    claims: ["cam kết lợi nhuận", "không rủi ro", "chắc chắn có lãi", "duyệt vay 100%", "đảm bảo sinh lời", "lãi suất cao nhất"],
    content: "Nêu rõ phí, rủi ro, điều kiện; không hứa lợi nhuận; ưu tiên nội dung giáo dục hơn chào bán gắt.",
    ads: { objective: "messages", why: "Sản phẩm tài chính cần tư vấn riêng — tin nhắn hoặc đặt lịch với chuyên viên.", ageMin: 25, ageMax: 55, interests: ["Tài chính cá nhân", "Đầu tư", "Bảo hiểm", "Tiết kiệm"], note: "Facebook xét kỹ quảng cáo tài chính; không hứa thu nhập, không hình tiền mặt." },
    negatives: ["tuyển dụng", "việc làm", "lừa đảo", "vay nóng"],
    sales: "Hỏi mục tiêu, thu nhập / ngân sách, kỳ hạn; giải thích rủi ro; chốt lịch tư vấn với chuyên viên.",
    visual: "Chuyên viên tư vấn thật, văn phòng; không hình tiền mặt, xe sang.",
  },
  {
    key: "khac", label: "Khác", hint: "Ngành khác — hệ thống đọc ô mô tả ngành bên dưới",
    match: null, videoBest: [], reviewTool: null, pillars: [], claims: [], content: "", ads: { ...NO_ADS, interests: [] }, negatives: [], sales: "", visual: "",
  },
];

/** Thứ tự đoán ngành: ngành đặc thù trước, ngành chung chung ("dịch vụ", "marketing") sau. */
const GUESS_ORDER: IndustryKey[] = ["bat-dong-san", "me-be", "suc-khoe", "lam-dep", "fnb", "thoi-trang", "gia-dung", "noi-that", "o-to", "du-lich", "logistics", "tai-chinh", "dao-tao", "tmdt", "cong-nghe", "marketing", "dich-vu"];

export const industryByKey = (key: unknown): Industry | null => INDUSTRIES.find((i) => i.key === key) ?? null;

/** Ngành Sếp đã chọn trong DNA; null khi chưa chọn hoặc chọn "Khác" (không có quy tắc riêng). */
export function chosenIndustry(dna: unknown): Industry | null {
  const i = industryByKey((dna as { company?: { industryKey?: unknown } } | null)?.company?.industryKey);
  return i && i.key !== "khac" ? i : null;
}

/** Đoán ngành từ mô tả tự do — chỉ để gợi ý ô chọn, không khoá gì. */
export function guessIndustry(text: unknown): IndustryKey | null {
  const t = String(text ?? "");
  if (!t.trim()) return null;
  return GUESS_ORDER.find((k) => industryByKey(k)!.match!.test(t)) ?? null;
}

/** Tuyên bố cấm của DNA + của ngành đã chọn (không trùng). */
export function dnaForbidden(dna: unknown): string[] {
  const own = ((dna as { forbiddenClaims?: unknown } | null)?.forbiddenClaims ?? []) as string[];
  const seen = new Set(own.map((c) => String(c).trim().toLowerCase()));
  return [...own, ...(chosenIndustry(dna)?.claims ?? []).filter((c) => !seen.has(c.toLowerCase()))];
}

/** Khối hướng dẫn ngành cho prompt của agent nội dung (rỗng khi chưa chọn ngành). */
export function industryBrief(dna: unknown): string {
  const i = chosenIndustry(dna);
  if (!i) return "";
  return [
    `TỐI ƯU THEO NGÀNH ${i.label.toUpperCase()} (DNA đã chọn):`,
    `- Cách viết: ${i.content}`,
    `- Trụ cột nội dung hiệu quả: ${i.pillars.join("; ")}.`,
    `- Hình ảnh: ${i.visual}`,
  ].join("\n");
}
