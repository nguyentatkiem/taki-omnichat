import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft, ArrowRight, Bot, BrainCircuit, Check, CheckCircle2, CircleAlert, Clapperboard, ExternalLink, Gauge, Globe, MessageCircle, Scissors, Octagon, PartyPopper, PlaneTakeoff, RefreshCw, RotateCcw, Settings as SettingsIcon, SlidersHorizontal, Sparkles, Swords, Target, Undo2, UserRound, X,
} from "lucide-react";
import { api, useApi } from "../lib/api";
import { Layout, TOUR_CLOSE_NAV, TOUR_OPEN_NAV } from "../components/Layout";
import { Alert, Button, ConfirmDialog, Field, Loading, Progress, SkeletonRows, cx, inputCls, useToast } from "../components/ui";
import { PROFILE_EVENT, type Profile } from "../components/Account";

/** Trạng thái hướng dẫn — lưu theo tài khoản trên máy chủ (apps/api/src/routes/onboarding.ts), không lưu ở trình duyệt. */
export type OnboardingState = {
  steps: { id: string; required: boolean }[]; done: string[]; skipped: string[]; completedAt: string | null; completed: boolean;
  /** Trạng thái thật của bước thiết lập (máy chủ đo): ok + những thứ còn thiếu. */
  checks?: Record<string, { ok: boolean; missing: string[] }>;
};

/**
 * Bước thiết lập làm trên trang thật của ứng dụng: khi đang ở bước này, cổng cho mở trang đó (kèm thanh hướng dẫn ở chân màn)
 * dù chưa xong hướng dẫn. `#…` = khối data-setup trên trang được cuộn tới.
 */
/** `guide` = bước chỉ dẫn (máy chủ không đo trạng thái thật): vẫn mở trang thật + khoanh từng chỗ, "Tiếp tục hướng dẫn" lúc nào cũng được. */
const SETUP: Record<string, { to: string; also?: string[]; open: string; guide?: boolean }> = {
  ai: { to: "/settings#ai", open: "Mở Cài đặt → Kết nối AI" },
  dna: { to: "/dna", open: "Mở Mục tiêu & DNA" },
  facebook: { to: "/channels#facebook", also: ["/ads/integrations"], open: "Mở Kênh đăng" },
  flow_remix: { to: "/video-flow", open: "Mở Sản xuất video" },
  edit_video: { to: "/edit-video", open: "Mở Edit video AI", guide: true },
  caps: { to: "/settings#caps", open: "Mở Cài đặt → Trần & chính sách", guide: true },
  autopilot: { to: "/autopilot", open: "Mở Lái tự động", guide: true },
  agent_config: { to: "/agents", open: "Mở Agent & Tác vụ", guide: true },
};
/**
 * Mở trang thiết lập ở tab mới: bước đang xem chỉ nằm trong trang hướng dẫn, chuyển trang tại chỗ là mất chỗ đang xem.
 * Giữ `opener` (cùng nguồn) để thanh hướng dẫn ở tab mới đóng tab và quay về đúng tab hướng dẫn.
 */
const openSetup = (id: string) => {
  const [path, hash] = SETUP[id].to.split("#");
  window.open(`${path}?guide=${id}${hash ? `#${hash}` : ""}`, "_blank"); // ?guide: đã xong hướng dẫn (xem lại) vẫn hiện thanh chỉ từng chỗ
};
/** Tab thiết lập → tab hướng dẫn (window.opener): "đã xong bước `id`, sang bước kế". */
const CONTINUE_MSG = "taki-onboarding-continue";
const setupPaths = (id: string) => (SETUP[id] ? [SETUP[id].to.split("#")[0], ...(SETUP[id].also ?? [])] : []);
/**
 * Bước thiết lập ứng với trang đang mở: bước hiện tại hoặc bước đã qua (quay lại bước trước để chỉnh — vd đang ở bước 8,
 * lùi về bước 5 bấm "Mở Cài đặt → Kết nối AI"). Bước chưa tới thì không mở được.
 */
const setupStepAt = (s: OnboardingState, path: string, prefer?: string) => {
  const cur = s.steps.findIndex((x) => !s.done.includes(x.id) && !s.skipped.includes(x.id));
  const reached = s.steps.slice(0, s.completed || cur < 0 ? s.steps.length : cur + 1).filter((x) => setupPaths(x.id).includes(path));
  // Nhiều bước cùng 1 trang (Cài đặt: Kết nối AI + Trần & chính sách) → ưu tiên bước mở trang này (?guide=…).
  return (reached.find((x) => x.id === prefer) ?? (s.completed ? undefined : reached[0]))?.id;
};

const Ctx = createContext<{ state: OnboardingState | null; setState: (s: OnboardingState) => void }>({ state: null, setState: () => {} });

/**
 * Chưa đi hết hướng dẫn → mọi màn chính chuyển về /onboarding (giữ trang định vào để quay lại sau khi xong).
 * /onboarding luôn mở được: lần đầu là bắt buộc, sau khi xong là chế độ "xem lại".
 */
export function OnboardingGate({ children }: { children: ReactNode }) {
  const loc = useLocation();
  const [state, setState] = useState<OnboardingState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    api.get<OnboardingState>("onboarding").then(setState, (e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  if (!state) {
    return (
      <div className="grid h-full place-items-center p-4">
        {error ? <Alert tone="danger" title="Không tải được trạng thái hướng dẫn" action={<Button size="sm" onClick={load}>Thử lại</Button>}>{error}</Alert> : <Loading />}
      </div>
    );
  }
  const onTutorial = loc.pathname === "/onboarding";
  const guide = new URLSearchParams(loc.search).get("guide") ?? "";
  const setup = setupStepAt(state, loc.pathname, guide);
  if (!onTutorial && !state.completed && !setup) return <Navigate to="/onboarding" replace state={{ from: loc.pathname + loc.search }} />;
  return (
    <Ctx.Provider value={{ state, setState }}>
      {onTutorial ? <Onboarding /> : children}
      {setup && <SetupBar id={setup} />}
    </Ctx.Provider>
  );
}

/** `target` = mốc data-tour trong Layout: giao diện thật hiện phía sau, chỗ đó được khoanh sáng. Không có / không thấy (điện thoại) → thẻ ở giữa màn. */
type StepDef = { title: string; icon: any; intro: ReactNode; points?: ReactNode[]; target?: string };
const STEPS: Record<string, StepDef> = {
  welcome: {
    title: "Chào mừng đến với Agentic AI",
    icon: Sparkles,
    intro: "Đây là phòng marketing chạy bằng AI: các Agent lên kế hoạch, viết nội dung, đăng bài, chăm khách và chạy quảng cáo — còn bạn là người ra quyết định cuối cùng.",
    points: [
      "Hướng dẫn gồm vài bước ngắn: làm quen giao diện và thiết lập những thứ bắt buộc (kết nối AI, DNA doanh nghiệp, trần an toàn) để ứng dụng chạy được. Kết nối Facebook, tạo bản Remix Tool Flow và làm quen Edit video AI làm sau cũng được.",
      "Các bước có nhãn \"Bắt buộc\" cần đi hết thì mới vào được ứng dụng.",
      "Tiến độ được lưu theo tài khoản: đổi máy hay mở lại vẫn tiếp tục đúng chỗ, xong rồi thì không phải làm lại.",
      "Muốn xem lại sau: bấm ảnh đại diện góc phải trên → \"Xem lại hướng dẫn\", hoặc vào Cài đặt.",
    ],
  },
  profile: {
    title: "Cho trợ lý biết bạn là ai",
    icon: UserRound,
    intro: "Trợ lý AI xưng \"em\" và gọi bạn theo cách bạn chọn. Điền đủ tất cả thông tin và lưu để tiếp tục.",
  },
  map: {
    title: "Bản đồ ứng dụng",
    icon: BrainCircuit,
    target: "sidebar",
    intro: "Thanh menu bên trái (đang khoanh sáng) chia thành 5 nhóm. Trên điện thoại: thanh dưới cùng + nút Menu.",
    points: [
      <><b>Điều hành</b> — Tổng quan, Mục tiêu & DNA, Kế hoạch, Lái tự động, Agent & Tác vụ, Duyệt & Phê duyệt.</>,
      <><b>Nội dung & kênh</b> — viết bài, video, đăng bài, chat với khách, chốt đơn, chăm khách, Zalo, Email.</>,
      <><b>Quảng cáo</b> — AI Agent Ads: luồng tự vận hành, tạo chiến dịch nhanh, thống kê.</>,
      <><b>Đo lường & tri thức</b> — báo cáo, kho tri thức, skill & nhân viên MKT.</>,
      <><b>Hệ thống</b> — tích hợp, Cổng AI (MCP), lịch sử hoạt động, Cài đặt.</>,
      "Nên bắt đầu ở \"Mục tiêu & DNA\" để AI viết đúng giọng thương hiệu.",
    ],
  },
  approvals: {
    title: "Duyệt & Phê duyệt ở đây",
    icon: CheckCircle2,
    target: "nav:/approvals",
    intro: "Mục đang khoanh sáng là nơi bạn duyệt việc AI đề xuất trước khi nó ra bên ngoài.",
    points: [
      "Bài viết, tin nhắn gửi khách, thay đổi quảng cáo… chờ bạn bấm Duyệt hoặc Từ chối.",
      "Số đỏ cạnh mục này = số việc đang chờ bạn.",
      "Muốn bớt việc duyệt tay: bật tự động phê duyệt bài đạt điểm cao ngay trong trang này.",
    ],
  },
  ai: {
    title: "Kết nối bộ não AI",
    icon: Bot,
    target: "ai-status",
    intro: "Các Agent cần một mô hình AI thật để làm việc. Bấm nút bên dưới để mở Cài đặt → Kết nối AI và đăng nhập 1 tài khoản.",
    points: [
      "Chọn nhà cung cấp: Claude, ChatGPT (Codex), Antigravity hoặc Grok → bấm Đăng nhập và làm theo cửa sổ hiện ra.",
      "Ô khoanh sáng phải chuyển sang LIVE. Còn \"sandbox\" = AI chưa chạy thật, chưa qua được bước này.",
    ],
  },
  dna: {
    title: "Nhập DNA doanh nghiệp",
    icon: Target,
    target: "nav:/dna",
    intro: "Mọi Agent (chat, nội dung, video, quảng cáo) đọc DNA để nói đúng về doanh nghiệp của bạn. Cần điền tối thiểu các mục dưới đây.",
    points: [
      "Nhanh nhất: bấm \"Nạp DNA\" → dán giới thiệu công ty / tải tài liệu → AI tự điền → xem lại và lưu.",
      "Hoặc tự điền từng thẻ: Thương hiệu (tên, ngành, định vị), Khách hàng mục tiêu, Sản phẩm / Dịch vụ.",
    ],
  },
  facebook: {
    title: "Kết nối Facebook",
    icon: Globe,
    target: "nav:/channels",
    intro: "Để AI đăng bài, trả lời bình luận và đồng bộ Messenger, cần nối ít nhất 1 Fanpage. Chưa sẵn sàng thì bấm Làm sau — nối ở mục Kênh đăng bất cứ lúc nào.",
    points: [
      "Kênh đăng → \"Các hộp Chrome Facebook\": mở Chrome Facebook, đăng nhập Facebook 1 lần → Kiểm tra đăng nhập → chọn Fanpage.",
      "Hoặc nối Fanpage bằng token ở Trung tâm tích hợp.",
      "Trên Windows, nếu cửa sổ Chrome không hiện, hãy chạy máy chủ bằng start-taki.cmd trên màn hình chính.",
    ],
  },
  flow_remix: {
    title: "Tạo bản Remix của Tool Flow",
    icon: Clapperboard,
    target: "nav:/video-flow",
    intro: "Video AI chạy trên các Tool Google Flow dùng chung. Tạo 1 bản Remix (bản sao) của Tool vào project Flow của chính bạn để video không bị dừng vì thiếu quyền, rồi dán link bản sao vào Sản xuất video. Chưa cần làm video thì bấm Làm sau.",
    points: [
      <>Ở <b>Sản xuất video</b>, chọn công cụ → bấm link <b>Tool Flow</b> để mở Tool trên Google Flow (đăng nhập đúng tài khoản Google dùng cho Chrome Flow).</>,
      <>Trong Tool, bấm <b>Remix</b> → chọn project Flow của bạn. Flow mở bản sao tên <i>"Remix of …"</i>.</>,
      <>Sao chép link trên thanh địa chỉ của bản sao (dạng <code className="rounded bg-soft px-1">flow.google.com/project/…/tool/…</code>).</>,
      <>Quay lại Sản xuất video → bấm <b>Dùng link bản sao</b> → dán link → <b>Lưu</b>. Thấy nhãn <b>bản sao của Sếp</b> là xong.</>,
    ],
  },
  edit_video: {
    title: "Edit video AI",
    icon: Scissors,
    target: "nav:/edit-video",
    intro: "Đưa video của bạn (quay điện thoại, livestream, bài giảng) hoặc video Flow đã làm — AI dựng lại theo skill edit của bạn, rồi bạn gõ lệnh ở khung chat để chỉnh từng chỗ. Chưa cần thì bấm Làm sau.",
    points: [
      <><b>Skill edit của Sếp</b>: tải skill (SKILL.md / cả thư mục) mô tả phong cách, hiệu ứng — hoặc dùng skill có sẵn. Tải lại cùng tên = cập nhật.</>,
      <><b>Phiên edit mới</b>: chọn <b>Edit từ video</b> hoặc <b>Video tin tức</b> (từ link bài báo) → công cụ dựng (HyperFrames / Remotion) → tải video hoặc tick video Flow đã làm.</>,
      <>Ghi <b>Yêu cầu edit</b> (độ dài, đoạn cần lấy, câu mở đầu, chữ trên hình), chọn khung hình, nhạc nền → <b>Bắt đầu edit</b>. AI dựng bản v1.</>,
      <>Gõ lệnh ở <b>khung chat</b> ("cắt bớt 3 giây đầu", "đổi phụ đề sang chữ vàng") → ra v2, v3… Ưng ý thì bấm <b>Gửi duyệt</b>.</>,
      <>Cần <b>Claude CLI</b> đã đăng nhập và Edit Video Agent đang bật; trang báo "chưa sẵn sàng" nếu thiếu.</>,
    ],
  },
  caps: {
    title: "Trần & chính sách an toàn",
    icon: Gauge,
    intro: "Giới hạn cứng mà AI không bao giờ vượt, kể cả khi bật tự động. Xem lại các con số và bấm Lưu để tiếp tục.",
    points: ["Đổi lại bất cứ lúc nào ở Cài đặt → Trần & chính sách."],
  },
  settings: {
    title: "Cài đặt ở đây",
    icon: SettingsIcon,
    target: "nav:/settings",
    intro: "Mọi thiết lập bạn vừa làm đều chỉnh lại được ở mục Cài đặt đang khoanh sáng.",
    points: [
      <><b>Kết nối AI</b> — đổi tài khoản, nhà cung cấp, model theo tầng; xem chi phí AI 7 ngày.</>,
      <><b>Trần & chính sách</b> — ngân sách, số bài/ngày, ngưỡng điểm bài, hạn duyệt, công cụ tạo ảnh.</>,
      <><b>Cấu hình AI Agent</b> — bật/tắt Agent, mức tự chủ, ngân sách token.</>,
      <><b>Dừng khẩn cấp</b>, <b>Tài khoản của tôi</b>, <b>Người dùng & phân quyền</b>, xem lại hướng dẫn.</>,
      "DNA doanh nghiệp: Mục tiêu & DNA · Facebook và kênh đăng: Kênh đăng / Trung tâm tích hợp.",
    ],
  },
  autopilot: {
    title: "Bật Lái tự động",
    icon: PlaneTakeoff,
    target: "nav:/autopilot",
    intro: "Cấu hình 1 lần, hệ thống tự chạy cả chuỗi: chọn sản phẩm/khóa học, mở chiến dịch, viết bài và kịch bản, làm video, lên lịch đăng.",
    points: [
      "Vào Lái tự động → xem thẻ \"Điều kiện để chạy thật\" (cần đủ DNA, kết nối AI, kênh đăng).",
      "Chỉnh thẻ \"Cấu hình\" rồi bấm \"Lưu cấu hình\" và bật lái tự động.",
      "Nên giữ bật \"Mọi bài / kịch bản chờ Sếp duyệt trước khi đăng\" trong thời gian đầu.",
      "Hệ thống chỉ dừng chờ bạn ở bước không đảo ngược được: đăng công khai, chạy quảng cáo, sửa DNA/giá.",
    ],
  },
  agent_config: {
    title: "Tuỳ chỉnh AI Agent theo ý bạn",
    icon: SlidersHorizontal,
    target: "nav:/agents",
    intro: "Mỗi Agent (nội dung, quảng cáo, chat, phân tích…) đều chỉnh được ở mục Agent & Tác vụ đang khoanh sáng.",
    points: [
      "Bật / tắt từng Agent và đặt mức tự chủ: L0 chỉ gợi ý → L1 soạn nháp chờ duyệt → L2 tự làm trong trần → L3 tự động hoàn toàn.",
      "Giao việc riêng cho 1 Agent và theo dõi mọi tác vụ đang chạy.",
      "Ngân sách token/ngày cho từng Agent: Cài đặt → Cấu hình AI Agent.",
      "Gán skill, nhân viên MKT cho Agent: Đo lường & tri thức → Skill & Nhân viên MKT.",
    ],
  },
  safety: {
    title: "Nút Dừng khẩn cấp",
    icon: Octagon,
    target: "kill-switch",
    intro: "Nút đang khoanh sáng trên thanh đầu trang dừng ngay mọi tác động ra ngoài khi có gì bất thường.",
    points: [
      "Chọn dừng riêng: đăng bài, quảng cáo, bot chat — hoặc toàn hệ thống.",
      "Việc đang xếp hàng sẽ bị chặn; bạn mở lại bất cứ lúc nào.",
    ],
  },
  assistant: {
    title: "Trợ lý & Hội đồng Agent",
    icon: MessageCircle,
    target: "nav:#council",
    intro: "Bạn không cần tự đi từng màn — cứ nói việc cần làm.",
    points: [
      <><Swords className="inline h-4 w-4" aria-hidden /> <b>Hội đồng Agent</b> (đang khoanh sáng): hỏi cả đội Agent cùng lúc, để chúng tranh luận và đề xuất phương án.</>,
      <><MessageCircle className="inline h-4 w-4" aria-hidden /> <b>Trợ lý</b> — nút tròn góc phải dưới: hỏi số liệu, giao việc, nhờ viết bài bằng tiếng Việt tự nhiên.</>,
    ],
  },
};

function Onboarding() {
  const { state, setState } = useContext(Ctx);
  const s = state!;
  const nav = useNavigate();
  const loc = useLocation();
  const toast = useToast();
  const review = s.completed; // đã xong → xem lại tự do, không ghi gì lên máy chủ
  const from = (loc.state as { from?: string } | null)?.from;
  const steps = s.steps;
  const passed = (id: string) => s.done.includes(id) || s.skipped.includes(id);
  // Tiếp tục đúng chỗ đang dở (kể cả sau khi đổi máy): bước đầu tiên chưa làm.
  const [i, setI] = useState(() => (review ? 0 : Math.max(0, steps.findIndex((x) => !passed(x.id)))));
  const [finishing, setFinishing] = useState(() => !review && steps.every((x) => passed(x.id)));
  const [busy, setBusy] = useState(false);
  const [ack, setAck] = useState(false);
  const step = steps[i];
  const def = STEPS[step?.id] ?? { title: step?.id, icon: Sparkles, intro: "" };
  // Bước chưa mở khoá = có bước bắt buộc phía trước chưa làm.
  const unlocked = (k: number) => review || steps.slice(0, k).every((x) => !x.required || s.done.includes(x.id));
  const leave = () => nav(from && from !== "/onboarding" ? from : "/", { replace: true });

  const advance = async (body: { skipped?: boolean; ack?: boolean } = {}) => {
    if (review) {
      if (i + 1 < steps.length) setI(i + 1); else leave();
      return;
    }
    setBusy(true);
    try {
      const next = await api.post<OnboardingState>(`onboarding/steps/${step.id}`, body);
      setState(next);
      if (i + 1 < steps.length) setI(i + 1); else setFinishing(true);
    } catch (e: any) { toast(e.message, "err"); } finally { setBusy(false); }
  };
  const finish = async () => {
    setBusy(true);
    try {
      const next = await api.post<OnboardingState>("onboarding/complete");
      toast("Đã hoàn thành hướng dẫn — chúc bạn làm việc hiệu quả!");
      setState(next); // completed → Gate mở lại các màn chính
      leave();
    } catch (e: any) { toast(e.message, "err"); } finally { setBusy(false); }
  };

  // Bước thiết lập: lấy lại trạng thái thật (vừa thiết lập xong ở trang khác thì thấy ngay).
  const setupStep = !!SETUP[step?.id] && !SETUP[step?.id].guide;
  // Bước chỉ dẫn (Trần & chính sách, Lái tự động, AI Agent): nút mở trang thật ở tab mới, trang đó khoanh từng chỗ cần bấm.
  const guideOpen = SETUP[step?.id]?.guide && (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-blue-500/20 bg-blue-500/5 p-3">
      <Button variant="soft" icon={ExternalLink} onClick={() => openSetup(step.id)}>{SETUP[step.id].open}</Button>
      <span className="text-xs text-muted">Mở ở tab mới — trang đó khoanh sáng từng chỗ cần bấm.</span>
    </div>
  );
  const refresh = useCallback(() => api.get<OnboardingState>("onboarding").then(setState, (e) => toast(e.message, "err")), [setState, toast]);
  useEffect(() => { if (setupStep && !finishing) void refresh(); }, [setupStep, finishing, i, refresh]);
  // Thiết lập ở tab khác xong rồi quay lại tab này → kiểm lại ngay.
  useEffect(() => {
    if (!setupStep || finishing || review) return;
    const onBack = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("focus", onBack);
    document.addEventListener("visibilitychange", onBack);
    return () => { window.removeEventListener("focus", onBack); document.removeEventListener("visibilitychange", onBack); };
  }, [setupStep, finishing, review, refresh]);
  // Tab thiết lập bấm "Tiếp tục hướng dẫn" (đã đánh dấu bước xong trên máy chủ) → tab này sang bước kế, nếu vẫn đang ở đúng bước đó.
  const onContinue = useRef<(id: string, next: OnboardingState | null) => void>(() => {});
  onContinue.current = (id, next) => {
    if (finishing || step?.id !== id) return;
    if (next) setState(next);
    if (i + 1 < steps.length) setI(i + 1); else if (review) leave(); else setFinishing(true);
  };
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin === window.location.origin && e.data?.type === CONTINUE_MSG && typeof e.data.id === "string") onContinue.current(e.data.id, e.data.state ?? null);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);
  const check = s.checks?.[step?.id];
  const rect = useTargetRect(finishing ? undefined : def.target);
  const back = <Button icon={ArrowLeft} disabled={i === 0 || busy} onClick={() => setI(i - 1)}>Quay lại</Button>;
  let body: ReactNode, footer: ReactNode;
  if (finishing) {
    body = (
      <div className="space-y-3 py-2 text-center">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-ok-soft text-ok-ink"><PartyPopper className="h-7 w-7" aria-hidden /></span>
        <h2 className="text-xl font-bold">Bạn đã sẵn sàng!</h2>
        <p className="text-sm text-muted">Đã đi hết các bước bắt buộc. Bạn có thể xem lại hướng dẫn bất cứ lúc nào từ menu ảnh đại diện hoặc trang Cài đặt.</p>
      </div>
    );
    footer = (
      <>
        <Button icon={ArrowLeft} disabled={busy} onClick={() => { setFinishing(false); setI(steps.length - 1); }}>Quay lại</Button>
        <Button variant="primary" icon={CheckCircle2} loading={busy} onClick={finish}>Bắt đầu sử dụng</Button>
      </>
    );
  } else if (step.id === "profile" && !review) {
    body = <><StepHead def={def} i={i} n={steps.length} required={step.required} /><ProfileStep busy={busy} back={back} onSaved={() => advance()} /></>;
    footer = null; // nút nằm trong ProfileStep (cần dữ liệu form)
  } else if (step.id === "caps" && !review) {
    body = <><StepHead def={def} i={i} n={steps.length} required={step.required} /><div className="mb-4 mt-3">{guideOpen}</div><CapsStep busy={busy} back={back} onSaved={() => advance({ ack: true })} /></>;
    footer = null;
  } else {
    body = (
      <div className="space-y-4">
        <StepHead def={def} i={i} n={steps.length} required={step.required} />
        <p className="leading-relaxed text-ink/90">{def.intro}</p>
        {def.points && (
          <ul className="space-y-2">
            {def.points.map((p, k) => <li key={k} className="flex gap-2.5 text-sm leading-relaxed"><Check className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-hidden /><span className="min-w-0">{p}</span></li>)}
          </ul>
        )}
        {guideOpen}
        {setupStep && <SetupChecklist id={step.id} check={check} review={review} onRefresh={refresh} onOpen={() => openSetup(step.id)} />}
        {step.id === "safety" && !review && (
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-soft/50 p-3 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-blue-600" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>Tôi đã hiểu: việc có tác động ra ngoài sẽ chờ tôi duyệt theo mức tự chủ đã đặt, và tôi có thể bấm <b>Dừng khẩn cấp</b> bất cứ lúc nào.</span>
          </label>
        )}
      </div>
    );
    footer = (
      <>
        {back}
        <div className="flex flex-wrap justify-end gap-2">
          {!step.required && !review && <Button variant="ghost" disabled={busy} onClick={() => advance({ skipped: true })}>Làm sau</Button>}
          {/* Bước thiết lập chưa xong: nút chính là mở trang thiết lập (Tiếp tục chỉ hiện khi máy chủ đã thấy thiết lập thật) */}
          {setupStep && !review && !check?.ok ? (
            <Button variant="primary" icon={ExternalLink} disabled={!check} onClick={() => openSetup(step.id)}>{SETUP[step.id].open}</Button>
          ) : (
            <Button variant="primary" icon={ArrowRight} iconRight loading={busy} disabled={!review && step.id === "safety" && !ack}
              onClick={() => advance(step.id === "safety" ? { ack } : {})}>
              {review && i === steps.length - 1 ? "Xong" : "Tiếp tục"}
            </Button>
          )}
        </div>
      </>
    );
  }

  return (
    <>
      {/* Giao diện thật làm nền — chỉ để xem, không bấm/tab vào được */}
      <div inert className="h-full">
        <Layout tour>
          <SkeletonRows rows={6} />
        </Layout>
      </div>
      <Spotlight target={rect} wide={finishing || !def.target}>
        <div className="shrink-0 space-y-2 border-b border-line px-5 pb-3 pt-4">
          <div className="flex items-center gap-2">
            <p className="flex-1 text-xs font-semibold uppercase tracking-wider text-muted">{review ? "Xem lại hướng dẫn" : "Hướng dẫn bắt đầu"}</p>
            {review && <Button size="sm" variant="ghost" icon={X} aria-label="Đóng hướng dẫn" onClick={leave} />}
          </div>
          <Progress value={finishing ? 100 : Math.round((i / steps.length) * 100)} label="Tiến độ hướng dẫn" />
          <div className="flex flex-wrap gap-1.5" aria-label="Các bước">
            {steps.map((x, k) => (
              <button key={x.id} type="button" disabled={!unlocked(k) || busy} onClick={() => { setFinishing(false); setI(k); }}
                aria-label={`Bước ${k + 1}: ${STEPS[x.id]?.title ?? x.id}`} title={STEPS[x.id]?.title} aria-current={!finishing && k === i ? "step" : undefined}
                className={cx("h-2 rounded-full transition-all disabled:cursor-not-allowed", !finishing && k === i ? "w-6 bg-blue-600" : s.done.includes(x.id) ? "w-2 bg-ok" : unlocked(k) ? "w-2 bg-muted/50" : "w-2 bg-line-strong")} />
            ))}
          </div>
        </div>
        {/* Nội dung dài thì cuộn trong thẻ; nút ở chân thẻ luôn hiện */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 scroll-thin">{body}</div>
        {footer && <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </Spotlight>
    </>
  );
}

function StepHead({ def, i, n, required }: { def: StepDef; i: number; n: number; required: boolean }) {
  return (
    <div className="flex items-start gap-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-300"><def.icon className="h-5 w-5" aria-hidden /></span>
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted">Bước {i + 1}/{n} · {required ? <span className="text-rose-600 dark:text-rose-400">Bắt buộc</span> : "Tuỳ chọn"}</p>
        <h2 className="text-lg font-bold leading-tight">{def.title}</h2>
      </div>
    </div>
  );
}

/**
 * Vị trí phần tử mang mốc data-tour đang hiện trên màn (bỏ qua bản ẩn, vd menu máy tính khi đang ở điện thoại). Đo lại liên tục vì
 * giao diện nền còn đang tải. Mục menu không thấy (điện thoại: menu là ngăn kéo) → mở ngăn kéo để khoanh đúng mục; đổi bước thì đóng lại.
 * Cả thanh menu ("sidebar") trên điện thoại thì không mở ngăn kéo (che kín màn, không còn chỗ đặt thẻ) → thẻ ở giữa màn.
 */
type Target = { rect: DOMRect; hole: Hole } | null;
function useTargetRect(target?: string): Target {
  const [rect, setRect] = useState<Target>(null);
  useEffect(() => {
    setRect(null);
    window.dispatchEvent(new Event(TOUR_CLOSE_NAV));
    if (!target) return;
    let scrolled = false, opened = false;
    const find = () => [...document.querySelectorAll<HTMLElement>(`[data-tour="${target}"]`)].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    const measure = () => {
      const el = find();
      if (!el && !opened && (target.startsWith("nav:") || target === "ai-status")) { opened = true; window.dispatchEvent(new Event(TOUR_OPEN_NAV)); }
      // Điện thoại: đưa mục lên sát đầu ngăn kéo → thẻ hướng dẫn bên dưới đủ chỗ, không phải cuộn.
      // scrollMargin: chừa chỗ cho viền khung (holeIn kẹp trong vùng menu → mục sát mép thì viền bị cắt vào mục).
      if (el && !scrolled) { el.style.scrollMargin = "16px"; el.scrollIntoView({ block: window.innerWidth < 768 ? "start" : "nearest" }); scrolled = true; }
      const r = el?.getBoundingClientRect() ?? null;
      const h = el ? holeIn(el) : null;
      setRect((p) => {
        if (!r) return p ? null : p;
        const same = p && p.rect.x === r.x && p.rect.y === r.y && p.rect.width === r.width && p.rect.height === r.height && JSON.stringify(p.hole) === JSON.stringify(h);
        return same ? p : { rect: r, hole: h };
      });
    };
    // Cuộn / đổi cỡ: đo lại ngay trước khung hình kế (khung bám đúng mục, không trễ).
    let raf = 0;
    const onMove = () => { if (!raf) raf = window.requestAnimationFrame(() => { raf = 0; measure(); }); };
    // Đo sau khi ngăn kéo của bước trước đã đóng (tránh khoanh nhầm bản trong ngăn kéo sắp đóng).
    const first = window.setTimeout(measure, 60);
    const t = window.setInterval(measure, 250);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => { window.clearTimeout(first); window.clearInterval(t); window.cancelAnimationFrame(raf); window.removeEventListener("scroll", onMove, true); window.removeEventListener("resize", onMove); };
  }, [target]);
  useEffect(() => () => void window.dispatchEvent(new Event(TOUR_CLOSE_NAV)), []);
  return rect;
}

/** Phủ tối toàn màn, khoanh sáng viền trắng quanh `target`; thẻ hướng dẫn đặt cạnh ô sáng (không vừa thì ở giữa màn). */
function Spotlight({ target, wide, children }: { target: Target; wide?: boolean; children: ReactNode }) {
  const rect = target?.rect ?? null;
  const card = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(0);
  const [, relayout] = useState(0);
  useEffect(() => {
    const r = () => relayout((x) => x + 1);
    window.addEventListener("resize", r);
    return () => window.removeEventListener("resize", r);
  }, []);
  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const vw = window.innerWidth, vh = window.innerHeight, M = 16, GAP = 18, PAD = 6;
  const w = Math.min(wide || !rect ? 560 : 400, vw - 2 * M);
  let pos: CSSProperties;
  if (!rect) pos = { left: (vw - w) / 2, top: Math.max(M, (vh - h) / 2), maxHeight: vh - 2 * M };
  else {
    const clampTop = (t: number) => Math.min(Math.max(M, t), Math.max(M, vh - M - h));
    if (rect.right + PAD + GAP + w <= vw - M) pos = { left: rect.right + PAD + GAP, top: clampTop(rect.top - 24), maxHeight: vh - 2 * M };
    else if (rect.left - PAD - GAP - w >= M) pos = { left: rect.left - PAD - GAP - w, top: clampTop(rect.top - 24), maxHeight: vh - 2 * M };
    else {
      const left = Math.min(Math.max(M, rect.left + rect.width / 2 - w / 2), vw - M - w);
      const below = vh - rect.bottom, above = rect.top;
      pos = below >= above
        ? { left, top: rect.bottom + PAD + GAP, maxHeight: below - PAD - GAP - M }
        : { left, bottom: vh - rect.top + PAD + GAP, maxHeight: above - PAD - GAP - M };
    }
  }
  // Ô sáng kẹp trong phần nhìn thấy của mục (holeIn: màn hình, vùng cuộn menu…); mục khuất hẳn → chỉ còn nền tối.
  const hole = target?.hole;
  return (
    <div className="fixed inset-0 z-[80]" role="dialog" aria-modal="true" aria-label="Hướng dẫn sử dụng">
      {hole && hole !== "off" ? (
        <div aria-hidden className="pointer-events-none fixed rounded-xl ring-2 ring-white"
          style={{ ...hole, boxShadow: "0 0 0 9999px rgb(2 6 23 / 0.62), 0 0 0 6px rgb(255 255 255 / 0.25)" }} />
      ) : <div aria-hidden className="fixed inset-0 bg-slate-950/60" />}
      <div ref={card} className="fixed flex flex-col overflow-hidden rounded-2xl border border-line bg-card shadow-pop transition-[left,top] duration-300 ease-out motion-reduce:transition-none" style={{ ...pos, width: w }}>
        {children}
      </div>
    </div>
  );
}

/** Bước giới thiệu: mọi ô đều bắt buộc (máy chủ kiểm lại cùng điều kiện trong routes/onboarding.ts). */
type ProfileForm = { name: string; title: string; email: string; phone: string; addressAs: string };
const DEFAULT_TITLE = "Chủ doanh nghiệp"; // DEFAULT_PROFILE trong @dotaka/db
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function profileErrors(f: ProfileForm): Partial<Record<keyof ProfileForm, string>> {
  const e: Partial<Record<keyof ProfileForm, string>> = {};
  if (!f.name.trim()) e.name = "Cần họ tên";
  if (!f.title.trim()) e.title = "Cần chức danh";
  if (!EMAIL_RE.test(f.email.trim())) e.email = f.email.trim() ? "Email chưa đúng" : "Cần email";
  const digits = f.phone.replace(/\D/g, "").length;
  if (!/^[0-9+ .()-]*$/.test(f.phone) || digits < 9 || digits > 15) e.phone = f.phone.trim() ? "Số điện thoại chưa đúng (9–15 chữ số)" : "Cần số điện thoại";
  if (!f.addressAs.trim()) e.addressAs = "Cần cách gọi";
  return e;
}

function ProfileStep({ busy, back, onSaved }: { busy: boolean; back: ReactNode; onSaved: () => void }) {
  const toast = useToast();
  const { data } = useApi<Profile>("account");
  const [f, setF] = useState<ProfileForm | null>(null);
  const [touched, setTouched] = useState<Partial<Record<keyof ProfileForm, boolean>>>({});
  const [saving, setSaving] = useState(false);
  // Không điền sẵn giá trị mặc định (tên = cách gọi khi chưa lưu, chức danh "Chủ doanh nghiệp") → người dùng phải tự nhập.
  useEffect(() => {
    if (data && !f) setF({ name: data.name === data.addressAs ? "" : data.name, title: data.title === DEFAULT_TITLE ? "" : data.title, email: data.email ?? "", phone: data.phone ?? "", addressAs: data.addressAs });
  }, [data, f]);
  if (!f) return <Loading />;
  const errors = profileErrors(f);
  const ok = Object.keys(errors).length === 0;
  const set = (k: keyof ProfileForm) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const blur = (k: keyof ProfileForm) => () => setTouched((t) => ({ ...t, [k]: true }));
  const err = (k: keyof ProfileForm) => (touched[k] ? errors[k] : undefined);
  const save = async () => {
    setSaving(true);
    try {
      await api.put("account", { ...f, email: f.email.trim(), phone: f.phone.trim() });
      window.dispatchEvent(new Event(PROFILE_EVENT));
      onSaved();
    } catch (e: any) { toast(e.message, "err"); } finally { setSaving(false); }
  };
  return (
    <div className="mt-4 space-y-4">
      <p className="leading-relaxed text-ink/90">{STEPS.profile.intro}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Họ tên hiển thị" required error={err("name")}><input className={inputCls} value={f.name} maxLength={80} onChange={set("name")} onBlur={blur("name")} placeholder="VD: Nguyễn Văn A" autoComplete="name" autoFocus /></Field>
        <Field label="Chức danh" required error={err("title")}><input className={inputCls} value={f.title} maxLength={80} onChange={set("title")} onBlur={blur("title")} placeholder="VD: Chủ doanh nghiệp, CEO" autoComplete="organization-title" /></Field>
        <Field label="Email" required error={err("email")}><input className={inputCls} type="email" value={f.email} maxLength={120} onChange={set("email")} onBlur={blur("email")} placeholder="VD: ban@congty.vn" autoComplete="email" /></Field>
        <Field label="Số điện thoại" required error={err("phone")}><input className={inputCls} type="tel" inputMode="tel" value={f.phone} maxLength={20} onChange={set("phone")} onBlur={blur("phone")} placeholder="VD: 0912 345 678" autoComplete="tel" /></Field>
        <Field label="Trợ lý gọi bạn là" required error={err("addressAs")} hint={`Trợ lý xưng "em" và gọi bạn là "${f.addressAs || "Sếp"}".`}>
          <input className={inputCls} value={f.addressAs} maxLength={30} onChange={set("addressAs")} onBlur={blur("addressAs")} placeholder="Sếp" />
        </Field>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 sticky -bottom-4 -mb-4 border-t border-line bg-card pb-4 pt-3">
        {back}
        <Button variant="primary" icon={ArrowRight} iconRight loading={saving || busy} disabled={!ok} onClick={save}>Lưu & tiếp tục</Button>
      </div>
    </div>
  );
}

/** Bước thiết lập: còn thiếu gì (máy chủ đo trạng thái thật) + mở đúng trang để làm. */
function SetupChecklist({ id, check, review, onRefresh, onOpen }: { id: string; check?: { ok: boolean; missing: string[] }; review: boolean; onRefresh: () => Promise<unknown>; onOpen: () => void }) {
  const [checking, setChecking] = useState(false);
  const recheck = async () => { setChecking(true); try { await onRefresh(); } finally { setChecking(false); } };
  return (
    <div className="space-y-3">
      {!check ? <Loading /> : check.ok ? (
        <Alert tone="ok" title="Đã thiết lập xong">{review ? "Chỉnh lại bất cứ lúc nào ở trang thiết lập." : "Bấm Tiếp tục để sang bước sau, hoặc mở trang thiết lập để chỉnh lại."}</Alert>
      ) : (
        <Alert tone="warn" title={review ? "Còn thiếu" : "Còn thiếu — làm xong ở trang thiết lập rồi quay lại"}>
          <ul className="mt-1 space-y-1">{check.missing.map((m) => <li key={m} className="flex gap-2"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span className="min-w-0">{m}</span></li>)}</ul>
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        {/* Chưa xong (lần đầu) thì nút mở nằm ở chân thẻ; đã xong thì chân thẻ là Tiếp tục → nút mở ở đây, không bao giờ mất */}
        {(review || check?.ok) && <Button variant="soft" icon={ExternalLink} onClick={onOpen}>{SETUP[id].open}</Button>}
        {!check?.ok && <Button variant="ghost" icon={RefreshCw} loading={checking} onClick={recheck}>Kiểm tra lại</Button>}
      </div>
    </div>
  );
}

/**
 * Chỉ từng chỗ trên trang thiết lập thật: mỗi "chỗ" khoanh sáng 1 khối/nút (mốc data-coach hoặc id) kèm lời dặn bấm gì, điền gì.
 * `optional` = khối chỉ có khi đã chọn đúng tuỳ chọn (vd ô Antigravity) → không thấy thì bỏ qua; khối khác chưa hiện thì vẫn dặn, không khoanh.
 */
type Spot = { sel: string; title: string; text: ReactNode; optional?: boolean };
const COACH: Record<string, Spot[]> = {
  ai: [
    { sel: '[data-coach="ai-provider"]', title: "Chọn nhà cung cấp AI", text: "Bấm vào ô của dịch vụ bạn đang có tài khoản: Claude, Grok, ChatGPT hoặc Antigravity. Ô đang dùng có viền xanh và dấu tích." },
    { sel: '[data-coach="ai-chatgpt"]', title: "Nếu dùng ChatGPT", text: <>Gõ tên hồ sơ (vd: <i>Công ty</i>) → bấm <b>Thêm hồ sơ</b> → bấm <b>Đăng nhập</b> và đăng nhập ChatGPT trong cửa sổ mở ra → bấm <b>Dùng hồ sơ này</b>.</> },
    { sel: '[data-coach="ai-grok"]', title: "Nếu dùng Grok", text: <>Bấm <b>Đăng nhập Grok (Trình duyệt)</b>, hoặc dán khóa <b>XAI_API_KEY</b> vào ô rồi bấm <b>Lưu khóa & Kích hoạt Grok</b>.</> },
    { sel: '[data-coach="ai-antigravity"]', title: "Nếu dùng Antigravity", text: <>Mở Terminal, gõ <code className="rounded bg-soft px-1">agy</code> và đăng nhập Google 1 lần, rồi bấm <b>Chạy thử 1 lượt</b>.</>, optional: true },
    { sel: '[data-coach="ai-status"]', title: "Kiểm tra AI đã chạy thật", text: <>Dòng này phải chuyển <b>màu xanh</b>. Dùng Claude: mở Terminal, gõ <code className="rounded bg-soft px-1">claude</code> và đăng nhập 1 lần, rồi quay lại đây.</> },
  ],
  dna: [
    { sel: '[data-coach="dna-import"]', title: "Cách nhanh nhất: Nạp DNA", text: <>Bấm <b>Nạp DNA</b> → dán bài giới thiệu công ty hoặc tải tài liệu lên → AI tự điền → xem lại rồi bấm <b>Lưu</b>.</> },
    { sel: '[data-coach="dna-meter"]', title: "Xem mục nào còn thiếu", text: <>Các ô <b>viền vàng</b> là mục chưa điền — bấm vào ô để mở đúng phần cần điền.</> },
    { sel: "#coach-dna-brand", title: "Thương hiệu", text: <>Bấm <b>Sửa</b> → điền <b>Tên doanh nghiệp</b>, <b>Ngành</b> và <b>Định vị</b> → <b>Lưu</b>.</> },
    { sel: "#coach-dna-audience", title: "Khách hàng mục tiêu", text: <>Bấm <b>Sửa</b> (hoặc <b>Thêm nhóm khách hàng</b>) → tên nhóm khách, nỗi đau, mong muốn → <b>Lưu</b>.</> },
    { sel: "#coach-dna-products", title: "Sản phẩm / Dịch vụ", text: <>Bấm <b>Thêm sản phẩm</b> → tên, giá, mô tả, link → <b>Lưu</b>. Cần ít nhất 1 sản phẩm.</> },
  ],
  facebook: [
    { sel: '[data-coach="fb-show"]', title: "Mở cửa sổ Chrome Facebook", text: <>Bấm <b>Hiện cửa sổ</b> → một cửa sổ Chrome riêng mở ra. Đăng nhập Facebook <b>1 lần</b> trong cửa sổ đó.</> },
    { sel: '[data-coach="fb-check"]', title: "Kiểm tra đăng nhập", text: <>Đăng nhập xong, bấm <b>Kiểm tra đăng nhập</b> để hệ thống xác nhận.</> },
    { sel: '[data-coach="fb-pages"]', title: "Quét Fanpage", text: <>Bấm <b>Quét Page Business Suite</b> để lấy danh sách Fanpage bạn quản lý.</> },
    { sel: '[data-coach="fb-select"]', title: "Chọn Fanpage", text: <>Bấm <b>Chọn & Gắn Page</b> ở Fanpage muốn AI đăng bài. Danh sách này hiện ra sau khi quét.</> },
  ],
  flow_remix: [
    { sel: '[data-coach="video-tools"]', title: "Chọn công cụ video", text: <>Bấm vào công cụ bạn muốn dùng (vd <b>Review Đồ Ăn Vặt</b>). Mỗi công cụ có 1 Tool Flow riêng — muốn dùng công cụ nào thì Remix Tool của công cụ đó.</> },
    { sel: '[data-coach="flow-tool-link"]', title: "Mở Tool trên Google Flow", text: <>Bấm link này → Tool mở ở tab mới. Trong Tool bấm <b>Remix</b> → chọn project của bạn → sao chép link bản sao trên thanh địa chỉ.</> },
    { sel: '[data-coach="flow-remix-btn"]', title: "Dùng link bản sao", text: <>Quay lại đây, bấm <b>Dùng link bản sao</b> để hiện ô dán link.</> },
    { sel: '[data-coach="flow-remix-input"]', title: "Dán link và Lưu", text: <>Dán link dạng <code className="rounded bg-soft px-1">flow.google.com/project/…/tool/…</code> → bấm <b>Lưu</b>. Thấy nhãn <b>bản sao của Sếp</b> là xong.</> },
  ],
  edit_video: [
    { sel: "#coach-edit-skills", title: "Skill edit của Sếp", text: <>Danh sách skill edit (bấm tiêu đề thẻ để mở / thu gọn). Gạt công tắc để <b>bật / tắt</b> từng skill, bấm hình con mắt để xem nội dung.</> },
    { sel: '[data-coach="edit-skill-upload"]', title: "Tải skill lên", text: <>Bấm <b>Tải skill lên</b> → chọn file <b>SKILL.md</b>, nhiều tệp hoặc cả thư mục. Tải lại cùng tên là cập nhật.</> },
    { sel: '[data-coach="edit-mode"]', title: "Chọn kiểu video", text: <><b>Edit từ video</b> (video của bạn / video Flow) hoặc <b>Video tin tức</b> (dán link bài báo).</> },
    { sel: '[data-coach="edit-renderer"]', title: "Công cụ dựng", text: <><b>HyperFrames</b> (chỉ cần Node + FFmpeg) hoặc <b>Remotion</b> (cài bằng <code className="rounded bg-soft px-1">pnpm video-ai:install</code>). Tick <b>Duyệt bảng cắt</b> nếu muốn xem kế hoạch trước khi dựng.</>, optional: true },
    { sel: '[data-coach="edit-sources"]', title: "Nguồn video", text: <>Bấm <b>Tải video của Sếp</b> (nhiều file được) và/hoặc tick video Flow đã làm — chọn dùng thành phẩm hay từng clip.</>, optional: true },
    { sel: '[data-coach="edit-brief"]', title: "Yêu cầu edit", text: <>Ghi càng rõ càng tốt: độ dài, đoạn cần lấy, câu mở đầu, chữ trên màn hình. Phong cách chung nằm trong skill.</> },
    { sel: '[data-coach="edit-music"]', title: "Nhạc nền", text: <>Để AI tự chọn, chọn đúng 1 bài trong thư viện, hoặc không nhạc. Tải nhạc của bạn lên thư viện ở đây.</> },
    { sel: '[data-coach="edit-start"]', title: "Bắt đầu edit", text: <>Đủ thông tin thì bấm <b>Bắt đầu edit</b> — AI dựng bản v1. Còn thiếu gì thì dòng vàng phía trên nút sẽ báo.</> },
    { sel: "#coach-edit-sessions", title: "Các phiên edit", text: <>Bấm vào 1 phiên để mở: xem các bản v1, v2…, gõ lệnh ở <b>khung chat</b> để chỉnh, ưng ý thì bấm <b>Gửi duyệt</b>.</> },
    { sel: '[data-coach="edit-chat"]', title: "Khung chat chỉnh video", text: <>Gõ lệnh như "cắt bớt 3 giây đầu", "thêm zoom ở câu hook" → Enter. Mỗi lệnh ra 1 bản mới.</>, optional: true },
    { sel: '[data-coach="edit-send"]', title: "Gửi duyệt", text: <>Ưng bản nào thì bấm <b>Gửi duyệt</b> — video vào hộp Duyệt, duyệt xong mới đăng.</>, optional: true },
  ],
  caps: [
    { sel: '[data-coach="caps-fields"]', title: "Đặt các giới hạn", text: <>Sửa <b>ngân sách quảng cáo/ngày</b>, số quảng cáo, số bài/ngày/kênh, ngưỡng điểm bài, hạn duyệt. AI không bao giờ vượt các con số này.</> },
    { sel: '[data-coach="caps-save"]', title: "Lưu", text: <>Sửa xong bấm <b>Lưu</b>. Gạt <b>Tự tạo ảnh</b> thì lưu ngay, không cần bấm Lưu.</> },
  ],
  autopilot: [
    { sel: "#coach-autopilot-pre", title: "Điều kiện để chạy thật", text: <>Mục nào còn đỏ thì bấm vào để mở đúng trang cần làm (DNA, kết nối AI, kênh đăng…). Đủ hết thì thẻ báo <b>Đủ điều kiện</b>.</> },
    { sel: "#coach-autopilot-config", title: "Cấu hình", text: <>Chọn khóa học / sản phẩm, kênh đăng, số bài mỗi ngày… rồi bấm <b>Lưu cấu hình</b>.</> },
    { sel: '[data-coach="autopilot-approval"]', title: "Giữ bật duyệt trước khi đăng", text: <>Nên để <b>BẬT</b> thời gian đầu: mọi bài / kịch bản chờ bạn duyệt rồi mới đăng.</> },
    { sel: '[data-coach="autopilot-enable"]', title: "Bật lái tự động", text: <>Đủ điều kiện và đã lưu cấu hình thì bấm <b>Bật lái tự động</b>. Muốn dừng: bấm <b>Tạm dừng</b> ở cùng chỗ.</>, optional: true },
  ],
  agent_config: [
    { sel: "#coach-agents-team", title: "Đội agent", text: <>Mỗi dòng là 1 Agent. Gạt công tắc bên phải để <b>bật / tắt</b> Agent đó.</> },
    { sel: '[data-coach="agents-row"]', title: "Chỉnh từng Agent", text: <>Bấm vào tên Agent để mở: chọn <b>Mức tự chủ</b> (L0 gợi ý → L3 tự động), model AI và ngân sách token/ngày.</> },
    { sel: '[data-coach="agents-assign"]', title: "Giao việc riêng", text: <>Bấm <b>Giao việc riêng</b> để nhờ 1 Agent làm 1 việc ngoài luồng tự động — xong là dừng.</> },
  ],
};

const DIM = "rgb(2 6 23 / 0.45)";
/** Khung khoanh (toạ độ màn hình) · "off" = mục đã cuộn ra khỏi vùng nội dung (chỉ còn nền xám) · null = không khoanh. */
type Hole = { left: number; top: number; width: number; height: number } | "off" | null;
/**
 * Khung quanh `el`, kẹp trong phần thật sự nhìn thấy được của nó: màn hình ∩ mọi vùng cuộn chứa nó (<main> dưới header,
 * menu trái…) trừ thanh điều hướng dưới trên điện thoại (fixed, nằm đè lên đáy <main>) — không bao giờ đè header / menu / thanh dưới.
 * RING = viền trắng + quầng sáng vẽ ra ngoài khung → lùi vào đúng chừng đó ở mép kẹp.
 */
function holeIn(el: HTMLElement): Hole {
  const PAD = 6, RING = 8;
  const r = el.getBoundingClientRect();
  let minL = 0, minT = 0, maxR = window.innerWidth, maxB = window.innerHeight;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (!/auto|scroll/.test(s.overflowX + s.overflowY)) continue; // chỉ vùng cuộn (thẻ overflow-hidden để bo góc thì bỏ qua)
    const c = p.getBoundingClientRect();
    minL = Math.max(minL, c.left); minT = Math.max(minT, c.top); maxR = Math.min(maxR, c.right); maxB = Math.min(maxB, c.bottom);
  }
  const bar = document.querySelector<HTMLElement>('nav[aria-label="Điều hướng nhanh"]');
  const br = bar && !bar.contains(el) ? bar.getBoundingClientRect() : null;
  if (br && br.height > 0) maxB = Math.min(maxB, br.top);
  minL += RING; minT += RING; maxR -= RING; maxB -= RING;
  const left = Math.max(minL, r.left - PAD), top = Math.max(minT, r.top - PAD);
  const width = Math.min(maxR, r.right + PAD) - left, height = Math.min(maxB, r.bottom + PAD) - top;
  return width > 0 && height > 0 ? { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) } : "off";
}

const findSpot = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }) ?? null;

/**
 * Thanh hướng dẫn ở chân màn khi đang thiết lập trên trang thật: chỉ từng chỗ (khoanh sáng, Trước / Tiếp), nhắc việc còn thiếu,
 * tự kiểm lại vài giây một lần; xong thì mời quay lại hướng dẫn. Trang vẫn bấm được bình thường (lớp khoanh không chặn chuột).
 */
function SetupBar({ id }: { id: string }) {
  const { state, setState } = useContext(Ctx);
  const nav = useNavigate();
  const toast = useToast();
  const check = state?.checks?.[id];
  const ok = !!SETUP[id]?.guide || !!check?.ok; // bước chỉ dẫn: không có trạng thái để đo → tiếp tục lúc nào cũng được
  const spots = COACH[id] ?? [];
  const [k, setK] = useState(0);
  const [hole, setHole] = useState<Hole>(null);
  const [found, setFound] = useState<boolean[]>([]);
  useEffect(() => {
    const t = window.setInterval(() => api.get<OnboardingState>("onboarding").then(setState, () => {}), 3000);
    return () => window.clearInterval(t);
  }, [setState]);
  // Khối nào đang có trên trang (bỏ qua khối tuỳ chọn không hiện khi bấm Trước / Tiếp).
  useEffect(() => {
    const scan = () => setFound((p) => { const n = spots.map((x) => !!findSpot(x.sel)); return n.join() === p.join() ? p : n; });
    scan();
    const t = window.setInterval(scan, 500);
    return () => window.clearInterval(t);
  }, [spots]);
  const usable = spots.map((x, j) => !x.optional || found[j]);
  // Tab này do hướng dẫn mở (openSetup) → đóng tab, về tab hướng dẫn; mở thẳng thì chuyển trang như thường.
  // `done` ("Tiếp tục hướng dẫn"): đánh dấu bước xong trên máy chủ trước, rồi báo tab hướng dẫn sang bước kế (CONTINUE_MSG);
  // đường nav("/onboarding") mở bước đầu tiên chưa làm = bước kế.
  const [busy, setBusy] = useState(false);
  const back = async (done = false) => {
    let next: OnboardingState | null = null;
    if (done && state && !state.completed && !state.done.includes(id) && !state.skipped.includes(id)) {
      setBusy(true);
      try { next = await api.post<OnboardingState>(`onboarding/steps/${id}`, id === "caps" ? { ack: true } : {}); setState(next); }
      catch (e: any) { toast(e.message, "err"); return; }
      finally { setBusy(false); }
    }
    const from = window.opener as Window | null;
    if (!from || from.closed) return nav("/onboarding");
    if (done) try { from.postMessage({ type: CONTINUE_MSG, id, state: next }, window.location.origin); } catch { /* bỏ qua */ }
    try { from.focus(); } catch { /* bỏ qua */ }
    window.close();
    window.setTimeout(() => { if (!window.closed) nav("/onboarding"); }, 150); // trình duyệt không cho đóng → chuyển trang
  };
  const move = (dir: 1 | -1) => { let j = k + dir; while (j >= 0 && j < spots.length && !usable[j]) j += dir; if (j >= 0 && j < spots.length) setK(j); };
  const spot = spots[k];
  // Cuộn tới chỗ đang chỉ (phần trên còn tải thì cuộn lại tới khi đứng yên), rồi bám theo vị trí khi cuộn / đổi bố cục.
  useEffect(() => {
    if (!spot) { setHole(null); return; }
    let n = 0, still = 0, last = NaN;
    const settle = window.setInterval(() => {
      const el = findSpot(spot.sel);
      const top = el ? Math.round(el.getBoundingClientRect().top + window.scrollY) : NaN;
      // Đưa đầu khối lên ngay dưới thanh tiêu đề (khối cao vẫn thấy nút Sửa / Thêm ở đầu, không bị thanh hướng dẫn che).
      if (el && top !== last) { el.style.scrollMarginTop = "84px"; el.scrollIntoView({ block: "start" }); still = 0; } else if (el) still++;
      if (++n > 25 || still >= 4) window.clearInterval(settle);
      last = top;
    }, 160);
    const measure = () => {
      const el = document.querySelector('[aria-modal="true"]') ? null : findSpot(spot.sel); // đang mở hộp thoại → không khoanh đè
      const h = el ? holeIn(el) : null;
      setHole((p) => (p === h || (p && h && p !== "off" && h !== "off" && p.left === h.left && p.top === h.top && p.width === h.width && p.height === h.height) ? p : h));
    };
    // Cuộn / đổi cỡ: đo lại ngay trước khung hình kế (gộp nhiều sự kiện trong 1 khung) → khung bám đúng mục, không trễ.
    let raf = 0;
    const onMove = () => { if (!raf) raf = window.requestAnimationFrame(() => { raf = 0; measure(); }); };
    measure();
    const t = window.setInterval(measure, 200); // bố cục đổi mà không cuộn (khối tải xong, mở rộng…)
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => { window.clearInterval(settle); window.clearInterval(t); window.cancelAnimationFrame(raf); window.removeEventListener("scroll", onMove, true); window.removeEventListener("resize", onMove); };
  }, [spot]);
  const def = STEPS[id];
  const shown = spots.filter((_, j) => usable[j]).length;
  const pos = spots.slice(0, k + 1).filter((_, j) => usable[j]).length;
  return (
    <>
      {/* Không transition: khung phải nhảy đúng chỗ theo từng khung hình khi cuộn. Mục ra khỏi vùng nội dung → vẫn giữ nền xám. */}
      {hole === "off" ? (
        <div aria-hidden className="pointer-events-none fixed inset-0 z-[64]" style={{ background: DIM }} />
      ) : hole && (
        <div aria-hidden className="pointer-events-none fixed z-[64] rounded-xl ring-2 ring-white"
          style={{ ...hole, boxShadow: `0 0 0 9999px ${DIM}, 0 0 0 6px rgb(59 130 246 / 0.45)` }} />
      )}
      <div role="status" aria-label="Hướng dẫn thiết lập" className="fixed inset-x-4 bottom-20 z-[65] mx-auto max-w-2xl rounded-2xl border border-line bg-card p-3 shadow-pop md:bottom-4">
        <div className="flex items-start gap-3">
          <span className={cx("grid h-9 w-9 shrink-0 place-items-center rounded-xl", check?.ok ? "bg-ok-soft text-ok-ink" : "bg-blue-500/10 text-blue-600 dark:text-blue-300")}>
            {check?.ok ? <CheckCircle2 className="h-5 w-5" aria-hidden /> : <def.icon className="h-5 w-5" aria-hidden />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-muted">
              Hướng dẫn bắt đầu · {def.title}{spot ? ` · chỗ ${pos}/${shown}` : ""}
              {check?.ok && <span className="ml-1.5 font-semibold text-ok-ink">· Đã thiết lập xong</span>}
            </p>
            {/* Đã xong vẫn chỉ từng chỗ: mở lại để chỉnh (đổi tài khoản AI, sửa DNA…) cũng cần biết bấm vào đâu */}
            {spot ? (
              <>
                <p className="text-sm font-semibold text-ink">{spot.title}</p>
                <p className="text-sm leading-snug text-ink/90">{spot.text}</p>
                {!found[k] && <p className="mt-0.5 text-xs text-muted">Mục này chưa hiện trên trang — làm các chỗ trước rồi quay lại.</p>}
                {!check?.ok && !!check?.missing.length && <p className="mt-1 text-xs text-warn-ink">Còn thiếu: {check.missing.join(" · ")}</p>}
              </>
            ) : <p className="text-sm font-semibold text-ink">{check?.ok ? "Đã thiết lập xong — quay lại hướng dẫn để làm bước tiếp theo." : def.title}</p>}
          </div>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          {spots.length > 0 ? (
            <div className="flex gap-1.5">
              <Button size="sm" icon={ArrowLeft} disabled={pos <= 1} onClick={() => move(-1)}>Trước</Button>
              <Button size="sm" variant="soft" icon={ArrowRight} iconRight disabled={pos >= shown} onClick={() => move(1)}>Tiếp</Button>
            </div>
          ) : <span />}
          <Button size="sm" variant={ok ? "primary" : "ghost"} icon={ok ? ArrowRight : Undo2} iconRight={ok} loading={busy} onClick={() => void back(ok)}>
            {ok ? "Tiếp tục hướng dẫn" : "Quay lại hướng dẫn"}
          </Button>
        </div>
      </div>
    </>
  );
}

/** Trần & chính sách: nhập ngay trong hướng dẫn, lưu thật vào Cài đặt (PUT /v1/settings) rồi mới qua bước. */
type CapsForm = Record<"maxTotalDailyAdBudget" | "maxAdsCreatedPerDay" | "maxPostsPerDayPerChannel" | "postScoreThreshold" | "explorationPct" | "approvalExpiryHours", string>;
const CAPS_FIELDS: { k: keyof CapsForm; label: string; hint?: string; min: number; max?: number; step?: number }[] = [
  { k: "maxTotalDailyAdBudget", label: "Ngân sách quảng cáo/ngày (VND)", min: 1, step: 100000 },
  { k: "maxAdsCreatedPerDay", label: "Số quảng cáo tạo mới tối đa/ngày", min: 0 },
  { k: "maxPostsPerDayPerChannel", label: "Số bài tối đa/ngày/kênh", min: 0 },
  { k: "postScoreThreshold", label: "Ngưỡng điểm bài viết (0–100)", hint: "Bài dưới ngưỡng bị chặn / trả về sửa", min: 0, max: 100 },
  { k: "explorationPct", label: "Tỷ lệ thử nghiệm (%)", hint: "Phần dành cho thử ý tưởng mới", min: 0, max: 100 },
  { k: "approvalExpiryHours", label: "Hạn duyệt (giờ)", hint: "Quá hạn, yêu cầu duyệt tự hết hiệu lực", min: 1 },
];
function CapsStep({ busy, back, onSaved }: { busy: boolean; back: ReactNode; onSaved: () => void }) {
  const toast = useToast();
  const { data } = useApi<any>("settings");
  const [f, setF] = useState<CapsForm | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (data && !f) { const st = data.settings; setF(Object.fromEntries(CAPS_FIELDS.map(({ k }) => [k, String(st.caps?.[k] ?? st[k] ?? "")])) as CapsForm); }
  }, [data, f]);
  if (!f) return <Loading />;
  const bad = (x: (typeof CAPS_FIELDS)[number]) => { const v = f[x.k]; const n = Number(v); return v.trim() === "" || !Number.isInteger(n) || n < x.min || (x.max != null && n > x.max); };
  const ok = CAPS_FIELDS.every((x) => !bad(x));
  const save = async () => {
    setSaving(true);
    const n = (k: keyof CapsForm) => Number(f[k]);
    try {
      await api.put("settings", {
        caps: { maxTotalDailyAdBudget: n("maxTotalDailyAdBudget"), maxAdsCreatedPerDay: n("maxAdsCreatedPerDay"), maxPostsPerDayPerChannel: n("maxPostsPerDayPerChannel") },
        postScoreThreshold: n("postScoreThreshold"), explorationPct: n("explorationPct"), approvalExpiryHours: n("approvalExpiryHours"),
      });
      onSaved();
    } catch (e: any) { toast(e.message, "err"); } finally { setSaving(false); }
  };
  return (
    <div className="mt-4 space-y-4">
      <p className="leading-relaxed text-ink/90">{STEPS.caps.intro}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {CAPS_FIELDS.map((x) => (
          <Field key={x.k} label={x.label} required error={bad(x) ? "Cần số nguyên hợp lệ" : undefined} hint={x.k === "maxTotalDailyAdBudget" ? `${Number(f[x.k] || 0).toLocaleString("vi-VN")} ₫` : x.hint}>
            <input type="number" inputMode="numeric" className={inputCls} value={f[x.k]} min={x.min} max={x.max} step={x.step ?? 1} onChange={(e) => setF({ ...f, [x.k]: e.target.value })} />
          </Field>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 sticky -bottom-4 -mb-4 border-t border-line bg-card pb-4 pt-3">
        {back}
        <Button variant="primary" icon={ArrowRight} iconRight loading={saving || busy} disabled={!ok} onClick={save}>Lưu & tiếp tục</Button>
      </div>
    </div>
  );
}

/** Thông tin hướng dẫn cho trang Cài đặt: thời điểm hoàn thành + nút xem lại. */
export function OnboardingCard() {
  const { data } = useApi<OnboardingState>("onboarding");
  const { setState } = useContext(Ctx);
  const nav = useNavigate();
  const toast = useToast();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  // Xoá tiến độ trên máy chủ → cổng chặn tự đưa về /onboarding (bắt buộc lại từ bước 1, xong quay về Cài đặt).
  const reset = async () => {
    setBusy(true);
    try {
      setState(await api.post<OnboardingState>("onboarding/reset", { confirm: true }));
      toast("Đã đặt lại hướng dẫn — bắt đầu lại từ bước 1");
    } catch (e: any) { toast(e.message, "err"); setBusy(false); setAsk(false); }
  };
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="min-w-0 flex-1 basis-60 text-sm text-muted">
        {data?.completedAt ? `Đã hoàn thành lúc ${new Date(data.completedAt).toLocaleString("vi-VN")} — lưu theo tài khoản, không phải làm lại khi đổi máy.` : "Xem lại các bước giới thiệu ứng dụng."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button icon={RotateCcw} variant="ghost" onClick={() => setAsk(true)}>Làm lại từ đầu</Button>
        <Button icon={Sparkles} onClick={() => nav("/onboarding")}>Xem lại hướng dẫn</Button>
      </div>
      <ConfirmDialog open={ask} title="Làm lại hướng dẫn từ đầu?" confirmLabel="Làm lại từ đầu" loading={busy} onConfirm={reset} onCancel={() => setAsk(false)}>
        Tiến độ hướng dẫn sẽ bị xoá và bạn cần đi lại đủ các bước bắt buộc mới dùng tiếp được ứng dụng (trên mọi máy). Hồ sơ tài khoản và dữ liệu khác giữ nguyên.
      </ConfirmDialog>
    </div>
  );
}
