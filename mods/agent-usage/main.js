import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, readTextFile, home, theme, layout, props, checking } from "herdr";

const AGY_TTL_MS = 5 * 60 * 1000;
const CLAUDE_CACHE_REL = ".cache/herdr-agent-usage/claude.json";

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

function clampPct(n) {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function formatAge(ms) {
  if (!ms) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 45) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function formatReset(resetsAtMs) {
  if (!resetsAtMs || !Number.isFinite(resetsAtMs)) return null;
  const diffMs = resetsAtMs - Date.now();
  if (diffMs <= 0) return "Window reset";
  const totalMins = Math.ceil(diffMs / 60000);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return `Resets in ${days}d ${hours}h`;
  if (hours > 0) return `Resets in ${hours}h ${mins}m`;
  return `Resets in ${mins}m`;
}

function parseAgyUsage(stdout) {
  const parsed = JSON.parse(stdout);
  const groups = parsed?.command?.data?.groups ?? [];
  const gemini = groups.find((g) => /gemini/i.test(g?.name ?? ""));
  if (!gemini) throw new Error("Gemini quota group not found in agy output");

  const toBucket = (matchFn) => {
    const b = (gemini.buckets ?? []).find(matchFn);
    if (!b || typeof b.remaining_fraction !== "number") return null;
    const resetsAt = b.reset_time ? Date.parse(b.reset_time) : null;
    return {
      remainingPct: clampPct(b.remaining_fraction * 100),
      resetsAt: Number.isFinite(resetsAt) ? resetsAt : null,
    };
  };

  return {
    fiveHour: toBucket((b) => b.window === "5h" || b.id === "gemini-5h"),
    weekly: toBucket((b) => b.window === "weekly" || b.id === "gemini-weekly"),
  };
}

function parseClaudeCache(text) {
  const data = JSON.parse(text);
  const toBucket = (entry) => {
    if (!entry || typeof entry.used_percentage !== "number") return null;
    const resetsAt = typeof entry.resets_at === "number" ? entry.resets_at * 1000 : null;
    const expired = Boolean(resetsAt && resetsAt <= Date.now());
    return {
      remainingPct: expired ? 100 : clampPct(100 - entry.used_percentage),
      resetsAt,
      expired,
    };
  };
  return {
    updatedAt: typeof data.updated_at === "number" ? data.updated_at * 1000 : null,
    fiveHour: toBucket(data.five_hour),
    weekly: toBucket(data.seven_day),
  };
}

function barColor(pct, t) {
  if (pct <= 15) return t.ansi1;
  if (pct <= 40) return t.blocked;
  return t.ansi2;
}

export default class AgentUsage extends View {
  init() {
    this.wasVisible = false;
    this.agy = { status: "idle", fetchedAt: null, fiveHour: null, weekly: null, error: null };
    this.claude = { status: "idle", fetchedAt: null, updatedAt: null, fiveHour: null, weekly: null, error: null };
  }

  isVisible() {
    const root = layout();
    const panel = findNode(root, "panel");
    const body = findNode(root, "panel-body");
    const inPanel = Boolean(body?.children?.some((c) => c.id === "usage" || c.content?.mod === "agent-usage"));
    return inPanel ? Boolean(!panel?.hidden && body?.active === "usage") : true;
  }

  onOpen(cx) {
    this.refreshClaude(cx, false);
    this.refreshAgy(cx, false, false);
  }

  refreshAll(cx) {
    this.refreshClaude(cx, true);
    this.refreshAgy(cx, true, true);
  }

  refreshAgy(cx, force, notifyNow) {
    if (this.agy.status === "loading") return;
    if (!force && this.agy.fetchedAt && Date.now() - this.agy.fetchedAt < AGY_TTL_MS) return;

    this.agy = { ...this.agy, status: "loading", error: null };
    if (notifyNow) cx.notify();

    cx.spawn(async (cx) => {
      try {
        const res = await exec("agy", ["usage", "--json"], { timeout: 15000 });
        if (res.code !== 0) {
          throw new Error((res.stderr || res.stdout || `exit ${res.code}`).trim().split("\n")[0]);
        }
        const parsed = parseAgyUsage(res.stdout);
        this.agy = {
          status: "ok",
          fetchedAt: Date.now(),
          fiveHour: parsed.fiveHour,
          weekly: parsed.weekly,
          error: null,
        };
      } catch (e) {
        this.agy = {
          ...this.agy,
          status: "error",
          error: String(e?.message ?? e),
        };
      }
      cx.notify();
    });
  }

  refreshClaude(cx, notifyNow) {
    if (this.claude.status === "loading") return;
    this.claude = { ...this.claude, status: "loading", error: null };
    if (notifyNow) cx.notify();

    const cachePath = `${home()}/${CLAUDE_CACHE_REL}`;
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(cachePath);
        if (text === null || !text.trim()) {
          this.claude = {
            status: "missing",
            fetchedAt: Date.now(),
            updatedAt: null,
            fiveHour: null,
            weekly: null,
            error: null,
          };
        } else {
          const parsed = parseClaudeCache(text);
          this.claude = {
            status: "ok",
            fetchedAt: Date.now(),
            updatedAt: parsed.updatedAt,
            fiveHour: parsed.fiveHour,
            weekly: parsed.weekly,
            error: null,
          };
        }
      } catch (e) {
        this.claude = {
          ...this.claude,
          status: "error",
          error: String(e?.message ?? e),
        };
      }
      cx.notify();
    });
  }

  renderMeter(label, bucket, t) {
    if (!bucket) {
      return v_flex().gap(4)
        .child(h_flex().items_center().justify_between()
          .child(div().text_size(12).text_color(t.muted).child(label))
          .child(div().text_size(12).text_color(t.dim).child("—")));
    }

    const pct = bucket.remainingPct;
    const color = barColor(pct, t);
    const resetText = bucket.expired ? "Window reset — awaiting next turn" : formatReset(bucket.resetsAt);

    return v_flex().gap(5)
      .child(h_flex().items_center().justify_between()
        .child(div().text_size(12).text_color(t.muted).child(label))
        .child(div().text_size(12.5).font_semibold().text_color(color).child(`${pct}% left`)))
      .child(div().w_full().h(6).rounded(3).bg(t.border).overflow_hidden()
        .when(pct > 0, (el) => el.child(div().h_full().w(`${pct}%`).rounded(3).bg(color))))
      .when(Boolean(resetText), (el) => el.child(div().text_size(11).text_color(t.dim).child(resetText)));
  }

  renderCard(id, title, badge, freshness, bodyEl, t) {
    return v_flex().id(id).p(12).gap(10).rounded(8).bg(t.raised).border_1().border_color(t.border)
      .child(h_flex().items_center().gap(6)
        .child(div().text_size(13).font_semibold().text_color(t.foreground).child(title))
        .when(Boolean(badge), (el) => el.child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(badge)))
        .child(div().flex_1())
        .when(Boolean(freshness), (el) => el.child(div().text_size(11).text_color(t.dim).child(freshness))))
      .child(bodyEl);
  }

  renderAgyCard(t) {
    const s = this.agy;
    const freshness = s.status === "loading" ? "Loading…" : s.fetchedAt ? `Updated ${formatAge(s.fetchedAt)}` : "";

    let body;
    if (s.status === "error" && !s.fiveHour && !s.weekly) {
      body = v_flex().gap(4)
        .child(div().text_size(12).text_color(t.ansi1).child("Could not read Agy quota"))
        .child(div().text_size(11).text_color(t.dim).child(s.error ?? "Check that `agy` is installed and signed in."));
    } else if (s.status === "loading" && !s.fiveHour && !s.weekly) {
      body = div().text_size(12).text_color(t.dim).child("Running `agy usage --json`…");
    } else {
      body = v_flex().gap(12)
        .child(this.renderMeter("5-hour window", s.fiveHour, t))
        .child(this.renderMeter("Weekly window", s.weekly, t))
        .when(Boolean(s.error), (el) => el.child(div().text_size(11).text_color(t.ansi1).child(`Last refresh failed: ${s.error}`)));
    }

    return this.renderCard("usage-agy", "Agy", "Gemini", freshness, body, t);
  }

  renderClaudeCard(t) {
    const s = this.claude;
    const freshness = s.status === "loading"
      ? "Reading…"
      : s.updatedAt
        ? `Last turn ${formatAge(s.updatedAt)}`
        : "";

    let body;
    if (s.status === "missing") {
      body = v_flex().gap(4)
        .child(div().text_size(12).text_color(t.muted).child("No Claude usage cache yet"))
        .child(div().text_size(11).text_color(t.dim).child(`Waiting for ~/.cache/herdr-agent-usage/claude.json from Claude Code's statusline.`));
    } else if (s.status === "error") {
      body = v_flex().gap(4)
        .child(div().text_size(12).text_color(t.ansi1).child("Could not read Claude cache"))
        .child(div().text_size(11).text_color(t.dim).child(s.error ?? ""));
    } else {
      body = v_flex().gap(12)
        .child(this.renderMeter("5-hour window", s.fiveHour, t))
        .child(this.renderMeter("7-day window", s.weekly, t));
    }

    return this.renderCard("usage-claude", "Claude", "Statusline", freshness, body, t);
  }

  render(cx) {
    const visible = !checking() && this.isVisible();
    if (visible && !this.wasVisible) {
      this.wasVisible = true;
      this.onOpen(cx);
    } else if (!visible && this.wasVisible) {
      this.wasVisible = false;
    }

    const t = theme();
    const bare = props()?.bare === true;
    const busy = this.agy.status === "loading" || this.claude.status === "loading";

    return v_flex().id("agent-usage").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, (el) => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, (el) => el.text_size(12.5))
        .when(!bare, (el) => el.border_b(1).border_color(t.border))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Usage"))
        .child(div().flex_1())
        .child(h_flex().id("usage-refresh").h(24).px(8).gap(5).items_center().rounded(6)
          .text_size(11.5).text_color(busy ? t.dim : t.muted)
          .when(!busy, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)))
          .on_click((_e, cx) => { if (!busy) this.refreshAll(cx); })
          .child(svg("mods/agent-usage/refresh.svg").size(12).when(busy, (el) => el.spin(900)))
          .child(busy ? "Refreshing…" : "Refresh")))
      .child(v_flex().id("usage-body").flex_1().min_h(0).overflow_y_scroll().p(12).gap(12)
        .child(this.renderAgyCard(t))
        .child(this.renderClaudeCard(t))
        .child(div().px(2).text_size(11).text_color(t.dim).child("Updates on open (Agy cached 5m) or on Refresh. No background polling.")));
  }
}
