import { NavLink } from "react-router-dom";
import { Clapperboard, Scissors } from "lucide-react";
import { cx } from "./ui";

/** Hai mục của trang Sản xuất video: tạo video trên Google Flow, và Edit video AI (Remotion) — tách riêng, cùng thanh chuyển. */
const SECTIONS = [
  { to: "/video-flow", label: "Tạo video Flow", sub: "Google Flow · Veo 3", icon: Clapperboard },
  { to: "/edit-video", label: "Edit video AI", sub: "Remotion · theo skill của Sếp", icon: Scissors },
];
export function VideoSectionTabs() {
  return (
    <nav aria-label="Các mục sản xuất video" className="-mt-2 mb-5 grid gap-2 sm:grid-cols-2">
      {SECTIONS.map((s) => (
        <NavLink key={s.to} to={s.to} className={({ isActive }) => cx("flex min-w-0 items-center gap-3 rounded-xl border px-3.5 py-2.5 transition", isActive ? "border-blue-500 bg-blue-500/5 ring-2 ring-blue-500/15" : "border-line hover:bg-soft")}>
          {({ isActive }) => (
            <>
              <span className={cx("grid h-9 w-9 shrink-0 place-items-center rounded-lg", isActive ? "bg-blue-600 text-white" : "bg-blue-500/10 text-blue-600")}><s.icon className="h-[18px] w-[18px]" aria-hidden /></span>
              <span className="min-w-0"><span className="block truncate text-sm font-semibold text-ink">{s.label}</span><span className="block truncate text-xs text-muted">{s.sub}</span></span>
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}
