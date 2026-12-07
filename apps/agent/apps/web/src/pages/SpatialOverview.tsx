import { Link } from "react-router-dom";
import { ArrowRight, BarChart3, BookOpen, Bot, BrainCircuit, CalendarDays, CheckCircle2, ChevronRight, FileText, MessageCircle, Radio, Target, Zap } from "lucide-react";
import { useApi } from "../lib/api";
import { num, vnd } from "../lib/format";
import { Loading } from "../components/ui";
import { AgentOfficeScene } from "../components/AgentOfficeScene";

const DESTINATIONS = [
  { to: "/plan", icon: CalendarDays, title: "Kế hoạch", hint: "Giao mục tiêu và theo dõi tiến độ", tone: "cyan", index: "01" },
  { to: "/agents", icon: Bot, title: "Đội Agent", hint: "Xem ai đang làm việc gì", tone: "violet", index: "02" },
  { to: "/content", icon: FileText, title: "Nội dung", hint: "Bài viết, kịch bản và bản nháp", tone: "blue", index: "03" },
  { to: "/chat", icon: MessageCircle, title: "Khách hàng", hint: "Hộp thư và hội thoại cần xử lý", tone: "mint", index: "04" },
  { to: "/approvals", icon: CheckCircle2, title: "Cần duyệt", hint: "Ra quyết định ở một nơi", tone: "amber", index: "05" },
  { to: "/ads/flows?type=metrics_pull", icon: Radio, title: "Quảng cáo", hint: "Kênh, chiến dịch và tự động hóa", tone: "rose", index: "06" },
] as const;

const MORE = [
  { to: "/brain", icon: BrainCircuit, label: "Agentic Brain" },
  { to: "/dna", icon: Target, label: "DNA & mục tiêu" },
  { to: "/reports", icon: BarChart3, label: "Báo cáo" },
  { to: "/knowledge", icon: BookOpen, label: "Kho tri thức" },
] as const;

export function SpatialOverview() {
  const { data: overview } = useApi<any>("overview", ["task.", "approval.", "conversation.", "lead.", "metrics."]);
  const { data: system } = useApi<any>("system", ["approval.", "conversation."]);
  const { data: agents } = useApi<any[]>("agents", ["task.", "review."]);
  const { data: tasks } = useApi<any[]>("tasks", ["task.", "review."]);
  if (!overview) return <Loading />;

  const approvals = system?.counts?.approvals ?? overview.approvals?.length ?? 0;
  const unread = system?.counts?.unread ?? 0;
  const running = overview.runningTasks?.length ?? 0;
  const goalPct = overview.goal?.yearTarget ? Math.min(100, Math.round((overview.goal.runRate / overview.goal.yearTarget) * 100)) : 0;

  return (
    <div className="spatial-overview space-y-6 pb-4">
      <AgentOfficeScene agents={agents ?? []} tasks={tasks ?? []} />

      <section aria-labelledby="spatial-areas-heading">
        <div className="spatial-section-heading"><div><span className="spatial-kicker">TRUY CẬP NHANH</span><h2 id="spatial-areas-heading">Bạn muốn làm gì?</h2></div><span className="spatial-heading-help">Chọn một khu vực để bắt đầu</span></div>
        <div className="spatial-destinations">
          {DESTINATIONS.map((item) => (
            <Link key={item.to} to={item.to} className={`spatial-destination spatial-tone-${item.tone}`}>
              <span className="spatial-destination-top"><span className="spatial-icon"><item.icon className="h-6 w-6" aria-hidden /></span><span className="spatial-index">{item.index}</span></span>
              <span className="spatial-destination-title">{item.title}</span>
              <span className="spatial-destination-hint">{item.hint}</span>
              <span className="spatial-destination-arrow"><ArrowRight className="h-4 w-4" aria-hidden /></span>
            </Link>
          ))}
        </div>
      </section>

      <section className="spatial-lower-grid" aria-label="Tình hình hiện tại">
        <div className="spatial-panel">
          <div className="spatial-panel-heading"><div><span className="spatial-kicker">TÌNH HÌNH HÔM NAY</span><h2>Nhìn nhanh hoạt động</h2></div><Zap className="h-5 w-5 text-cyan-500" aria-hidden /></div>
          <div className="spatial-metrics">
            <div><span>Doanh thu 7 ngày</span><strong>{vnd(overview.kpis.revenue.value)}</strong></div>
            <div><span>Khách hàng mới</span><strong>{num(overview.kpis.newCustomers.value)}</strong></div>
            <div><span>Lượt tiếp cận</span><strong>{num(overview.kpis.reach.value)}</strong></div>
          </div>
          {overview.goal?.yearTarget ? <div className="spatial-goal"><div><span>Nhịp mục tiêu năm</span><strong>{goalPct}%</strong></div><div className="spatial-progress"><span style={{ width: `${goalPct}%` }} /></div></div> : <Link to="/dna" className="spatial-hint-link">Thiết lập mục tiêu năm trong DNA <ArrowRight className="h-4 w-4" aria-hidden /></Link>}
        </div>
        <div className="spatial-panel spatial-action-panel">
          <div className="spatial-panel-heading"><div><span className="spatial-kicker">CẦN CHÚ Ý</span><h2>Việc tiếp theo</h2></div><CheckCircle2 className="h-5 w-5 text-amber-500" aria-hidden /></div>
          <Link to="/approvals" className="spatial-action-row"><span className="spatial-action-dot spatial-action-amber" /><span><strong>{approvals} mục cần duyệt</strong><small>Xem và quyết định</small></span><ArrowRight className="h-4 w-4" aria-hidden /></Link>
          <Link to="/chat" className="spatial-action-row"><span className="spatial-action-dot spatial-action-mint" /><span><strong>{unread} hội thoại chưa đọc</strong><small>Chăm sóc khách hàng</small></span><ArrowRight className="h-4 w-4" aria-hidden /></Link>
          <Link to="/agents" className="spatial-action-row"><span className="spatial-action-dot spatial-action-violet" /><span><strong>{running} tác vụ đang chạy</strong><small>Theo dõi đội Agent</small></span><ArrowRight className="h-4 w-4" aria-hidden /></Link>
        </div>
      </section>

      <section className="spatial-more" aria-label="Các khu vực khác"><span>KHÁM PHÁ THÊM</span><div>{MORE.map((item) => <Link key={item.to} to={item.to}><item.icon className="h-4 w-4" aria-hidden />{item.label}<ChevronRight className="h-3.5 w-3.5" aria-hidden /></Link>)}</div></section>
    </div>
  );
}
