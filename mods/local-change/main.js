// @ts-check

import { View, div } from "gpui-kit";
import { h_flex, v_flex, Button } from "gpui-base";
import { appHome, checking, exec, panes, spaces, terminals, theme } from "herdr";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {Record<string, `#${string}`>} ThemeColors */
/** @typedef {{id: string, title: string, timestamp: string}} Conversation */
/**
 * @typedef {object} Patch
 * @property {string} id
 * @property {string} path
 * @property {"add" | "delete" | "update" | "move"} kind
 * @property {string} preview
 * @property {boolean} truncated
 */
/** @typedef {{changes?: Patch[], limited?: boolean, error?: string}} PatchHistory */

/** @param {string | null | undefined} title */
const normalizeTitle = title => (title ?? "").normalize("NFC").trim().replace(/\s+/gu, " ");
/** @param {import("herdr").PaneInfo} pane */
const isCodex = pane => pane.app === "codex" || pane.program?.key === "codex";

function context() {
  const space = spaces().find(space => space.active);
  const tab = space?.tabs.find(tab => tab.active);
  const candidates = panes().filter(pane => pane.tab === tab?.id && pane.terminal);
  const codexPanes = candidates.filter(isCodex);
  const pane = codexPanes.find(pane => pane.focused) ?? codexPanes[0]
    ?? candidates.find(pane => pane.focused) ?? candidates[0];
  const terminal = terminals().find(terminal => terminal.address === pane?.terminal);
  const codex = Boolean(pane && isCodex(pane));
  const session = codex
    ? /** @type {string | null} */ (terminal?.report?.agent_session_id ?? null)
    : null;
  const liveTitle = codex ? normalizeTitle(pane.title) : "";
  // Codex appends the folder or project name to its conversation title.
  const separator = liveTitle.lastIndexOf(" | ");
  const title = separator >= 0 ? liveTitle.slice(0, separator)
    : liveTitle.toLowerCase() === "codex" ? "" : liveTitle;
  return { pane, remote: Boolean(space?.machine), session, title };
}

/**
 * @param {string} id
 * @param {string} label
 * @param {ThemeColors} t
 * @param {(event: import("gpui-kit").ClickEvent, cx: Context) => void} click
 */
function action(id, label, t, click) {
  return Button.new(id).px(7).h(24).rounded(5).text_size(12)
    .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
    .accessibility_label(label).on_click(click).child(label);
}

export default class LocalChange extends View {
  /** @type {string} */ key;
  /** @type {object | null} */ request;
  /** @type {string | null} */ session;
  /** @type {string | null} */ error;
  /** @type {string | null} */ selected;
  /** @type {Patch[]} */ changes;
  /** @type {Conversation[]} */ conversations;

  /**
   * @param {Context} cx
   * @param {string | null} [session]
   * @param {string} [matchTitle]
   */
  load(cx, session = this.session, matchTitle = "") {
    if (checking() || this.remote || !this.cwd) return;
    const request = {};
    this.request = request;
    this.session = session;
    this.loading = true;
    this.error = null;

    cx.spawn(async cx => {
      try {
        /**
         * @param {"list" | "changes"} action
         * @param {string} argument
         * @returns {Promise<unknown>}
         */
        const read = async (action, argument) => {
          const result = await exec("python3", [
            "-I", `${appHome()}/mods/local-change/sessions.py`, action, argument,
          ], { timeout: 10000 });
          if (result.code !== 0) throw new Error("Couldn’t read the local Codex transcripts.");
          return JSON.parse(result.stdout);
        };
        if (!session) {
          const conversations = /** @type {Conversation[]} */ (await read("list", this.cwd));
          if (this.request !== request) return;
          this.conversations = conversations;
          const matches = matchTitle
            ? conversations.filter(entry => normalizeTitle(entry.title) === matchTitle)
            : [];
          if (matches.length !== 1) return;
          session = matches[0].id;
        }
        const data = /** @type {PatchHistory} */ (await read("changes", session));
        if (this.request !== request) return;
        this.session = session;
        this.error = data.error ?? null;
        this.changes = data.changes ?? [];
        this.limited = data.limited;
        if (!this.changes.some(change => change.id === this.selected)) {
          this.selected = this.changes[0]?.id;
        }
      } catch (error) {
        if (this.request === request) this.error = String(error);
      } finally {
        if (this.request === request) {
          this.loading = false;
          cx.notify();
        }
      }
    });
  }

  /** @param {Context} cx */
  render(cx) {
    const { pane, remote, session, title } = context();
    const key = JSON.stringify([pane?.terminal, pane?.cwd, remote, session, title]);
    if (key !== this.key) {
      this.key = key;
      this.request = null;
      this.cwd = pane?.cwd;
      this.remote = remote;
      this.binding = pane?.terminal ? `conversation:${key}` : null;
      this.session = session ?? ((this.binding && localStorage.getItem(this.binding)) || null);
      this.error = null;
      this.loading = false;
      this.changes = [];
      this.conversations = [];
      this.selected = null;
      this.load(cx, this.session, title);
    }

    const t = /** @type {ThemeColors} */ (theme());
    const message = this.remote ? "Select a pane on this Mac to browse local Codex conversations."
      : !this.cwd ? "Focus a terminal to see its Codex conversation."
      : this.error ?? (this.loading ? "Loading Codex history…"
      : this.session ? (this.changes.length ? null : "No recorded patches in this conversation.")
      : this.conversations.length ? "Choose the Codex conversation for this pane."
      : "No local Codex conversations found for this folder.");
    const selected = this.changes.find(change => change.id === this.selected);
    /** @param {string | null} id @param {Context} cx */
    const choose = (id, cx) => {
      if (this.binding) localStorage.setItem(this.binding, id ?? "");
      this.selected = null;
      this.changes = [];
      this.conversations = [];
      this.load(cx, id || null);
    };

    return v_flex().id("local-change").size_full().min_h(0).overflow_hidden()
      .text_color(t.foreground).text_size(13)
      .child(h_flex().h(32).flex_none().px(14).gap(5).items_center()
        .child(div().font_medium().child("local change"))
        .child(div().flex_1())
        .when(Boolean(this.session), el => el.child(action("local-conversations", "Conversations", t, (_e, cx) => choose(null, cx))))
        .when(Boolean(this.cwd && !this.remote), el => el.child(action("local-refresh", "Refresh", t, (_e, cx) => this.load(cx, this.session, title)))))
      .when(Boolean(this.session), el => el.child(div().px(14).text_size(11).text_color(t.muted)
        .child(`Conversation ${this.session.slice(0, 8)}${this.limited ? " · Latest 150 patches" : ""}`)))
      .when(Boolean(message), el => el.child(div().px(14).py(7).text_color(t.muted).child(message)))
      .when(!this.session && !this.remote, el => el.child(
        v_flex().id("local-conversation-list").flex_1().min_h(0).overflow_y_scroll().px(8)
          .children(this.conversations.map(entry => {
            const date = entry.timestamp.slice(0, 10);
            const label = entry.title || `Codex · ${entry.id.slice(0, 8)}`;
            return div().id(entry.id).px(7).py(6).flex_none().rounded(5).hover(s => s.bg(t.hover))
              .accessibility_label(label).on_click((_e, cx) => choose(entry.id, cx))
              .child(div().truncate().child(label))
              .child(div().text_size(11).text_color(t.muted).child(`${date} · ${entry.id.slice(0, 8)}`));
          }))))
      .when(Boolean(this.session && this.changes.length), el => el
        .child(v_flex().id("local-patch-list").max_h(190).min_h(0).overflow_y_scroll().p(7)
          .children(this.changes.map(change => {
            const path = change.path.startsWith(`${this.cwd}/`) ? change.path.slice(this.cwd.length + 1) : change.path;
            return h_flex().id(change.id).gap(8).items_center().h(25).px(7).flex_none().rounded(5)
              .when(change.id === this.selected, row => row.bg(t.selected))
              .hover(s => s.bg(t.hover)).tooltip(change.path)
              .on_click((_e, cx) => { this.selected = change.id; cx.notify(); })
              .child(div().text_size(11).text_color(t.muted).child(change.kind))
              .child(div().min_w(0).truncate().child(path));
          }))))
      .when(Boolean(selected), el => el.child(v_flex().id("local-patch-preview").flex_1().min_h(0)
        .border_t(1).border_color(t.border).overflow_y_scroll().px(12).py(7)
        .font_family("JetBrains Mono").text_size(11)
        .children((selected.preview || "(empty patch)").split("\n").map(line =>
          div().flex_none().child(line || " ").when(line.startsWith("+"), row => row.text_color(t.ansi2))
            .when(line.startsWith("-"), row => row.text_color(t.ansi1))))
        .when(selected.truncated, preview => preview.child(div().text_color(t.muted).child("Patch preview shortened.")))));
  }
}
