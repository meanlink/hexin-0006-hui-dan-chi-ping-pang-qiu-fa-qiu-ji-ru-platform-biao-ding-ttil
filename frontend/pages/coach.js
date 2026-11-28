import {can, esc, table} from "/ui.js";
import {coordinate, dateLabel} from "../counter.js";
import {action, heading, point, settings, status} from "../components/status.js";
import {confirmBalls, handPreset, loadProfiles, loadSessions, recordThrow, retirePreset, startSession} from "../workbench.js";

const sideLabel = {more: "偏远", less: "偏近", steady: "稳"};
const arrow = {more: "▲", less: "▼", steady: "·"};

// The handed-over preset and the match currently open on the coach page.
let openProfile;
let openSession;

function receipt(row) {
  return `<article class="coach-ticket">
    <header><div><h3>${esc(row.training_group)}</h3><span>${esc(row.code)} · ${esc(row.zone_code)}</span></div>${status(row.state)}</header>
    ${settings(row)}
    ${row.locked_at ? `<p>锁定：${dateLabel(row.locked_at)} · ${esc(row.locked_by)}</p>` : ""}
    ${row.received_by ? `<p>接手：${esc(row.received_by)} · ${dateLabel(row.received_at)}</p>` : ""}
    ${row.state === "locked" && can("operator","admin") ? `<form data-hand="${esc(row.code)}">
      <label>接手教练<input name="coach" minlength="2" maxlength="80" required placeholder="球馆 周教练"></label>
      <button type="submit">登记交接</button></form>` : ""}
    ${row.state === "handed" && can("operator","admin") ? `<button class="court-link" type="button" data-open="${esc(row.code)}">记录实打落点 →</button>` : ""}
    ${row.state !== "retired" && can("admin") ? `<button class="quiet" type="button" data-retire="${esc(row.code)}">退役此档</button>` : ""}
    <p role="status" data-status hidden></p></article>`;
}

function startBlock(profile) {
  if (!can("operator","admin")) return "";
  return `<div class="session-start"><label>新场名称<input name="label" maxlength="80" placeholder="第 2 场"></label>
    <button type="button" data-start="${esc(profile.code)}">开始新场</button>
    <p role="status" data-status hidden></p></div>`;
}

function sessionPicker(profile, sessions, active) {
  if (!sessions.length) {
    return `<p>接手后按场记录实打落点，每场都从交接时的预测落点算起。</p>${startBlock(profile)}`;
  }
  return `<label class="profile-picker">本档场次<select data-session>
      ${sessions.map(item => `<option value="${esc(item.session.code)}"${item.session.code === active ? " selected" : ""}>${esc(item.session.label)} · ${esc(item.session.code)}</option>`).join("")}
    </select></label>${startBlock(profile)}`;
}

function alarmBanner(detail) {
  if (!detail.alarms.length) return "";
  // One alarm per maximal same-direction streak; a longer streak never re-fires.
  return `<div class="alarm-banner" role="alert">${detail.alarms.map(alarm =>
    `<p><strong>连偏报警</strong> · ${alarm.ball_nos[0]}–${alarm.ball_nos[alarm.ball_nos.length - 1]} 号连续 ${alarm.count} 球${sideLabel[alarm.side]}（本段只报一次）</p>`).join("")}</div>`;
}

function segmentsBlock(detail) {
  if (!detail.segments.length) return '<p class="validation-note">当前没有连续同向偏移段。</p>';
  return `<ul class="segment-list">${detail.segments.map(segment => `<li class="segment${segment.alarm ? " segment-alarm" : ""}">
    <strong>${segment.ball_nos[0]}–${segment.ball_nos[segment.ball_nos.length - 1]} 号 ${arrow[segment.side]} ${sideLabel[segment.side]} ${segment.count} 球</strong>
    <span>${segment.alarm ? "已报警（本段仅一次）" : "未满 3 球"} · 确认 ${segment.confirmed}/${segment.count}${segment.pending.length ? ` · 待确认 ${segment.pending.length}` : ""}</span>
  </li>`).join("")}</ul>`;
}

function ballsTable(detail) {
  return table(["球号", "距网 / 横向 (cm)", "偏移", "方向", "来源", "确认"], detail.balls.map(ball => [
    ball.ball_no,
    point(ball),
    `${ball.offset_cm > 0 ? "+" : ""}${coordinate(ball.offset_cm)} cm`,
    `${arrow[ball.trend]} ${sideLabel[ball.trend]}`,
    ball.entered_late ? "补录" : "按时",
    ball.confirmed ? `<span class="tag ok">已确认 · ${esc(ball.confirmed_by ?? "")}</span>` : '<span class="tag">待确认</span>',
  ]));
}

function confirmationsBlock(detail) {
  if (!detail.confirmations.length) return '<p class="validation-note">本场还没有确认记录。</p>';
  // Historic confirmation events survive segment merges: both sides stay queryable.
  return `<ul class="confirmation-list">${detail.confirmations.map(event => `<li>
    <strong>${dateLabel(event.confirmed_at)} · ${esc(event.actor)}</strong>
    <span>${event.balls.map(ball => ball.ball_no + " 号").join("、")}</span></li>`).join("")}</ul>`;
}

function recordPanel(detail) {
  if (!can("operator","admin")) return "";
  const next = detail.balls.length ? Math.max(...detail.balls.map(ball => ball.ball_no)) + 1 : 1;
  const pending = detail.balls.filter(ball => !ball.confirmed);
  return `<form data-throw="${esc(detail.session.code)}" class="throw-form">
    <div class="compact-controls">
      <label>球号<input name="ball_no" type="number" min="1" max="999" step="1" value="${next}" required></label>
      <label>距网 (cm)<input name="observed_x" type="number" min="-20" max="170" step=".1" value="${coordinate(detail.baseline_x)}" required></label>
      <label>横向 (cm)<input name="observed_y" type="number" min="-100" max="100" step=".1" value="${coordinate(detail.baseline_y)}" required></label>
    </div>
    <p class="validation-note">缺号可按原球号补录，记录后自动并回原段。</p>
    <div class="button-row"><button type="submit">记录落点</button>
      ${pending.length ? `<button type="button" class="quiet" data-confirm="${esc(detail.session.code)}">确认以上 ${pending.length} 球</button>` : ""}</div>
    <p role="status" data-status hidden></p></form>`;
}

function sessionPanel(detail) {
  const missing = detail.missing_ball_nos;
  return `<section class="court-side session-panel">
    <h2>实打落点 · ${esc(detail.session.label)}</h2>
    <p class="validation-note">交接预测 ${coordinate(detail.baseline_x)} / ${coordinate(detail.baseline_y)} cm · 距网偏移达到 8 cm 起计</p>
    ${alarmBanner(detail)}
    ${missing.length ? `<p class="validation-note">缺号 ${missing.join("、")} 号先按断开计段，补录后重新合并。</p>` : ""}
    <h3>连续偏移段</h3>${segmentsBlock(detail)}
    <h3>逐球记录</h3>${ballsTable(detail)}
    ${recordPanel(detail)}
    <h3>确认记录</h3>${confirmationsBlock(detail)}
  </section>`;
}

async function loadView() {
  const rows = await loadProfiles();
  const locked = rows.filter(row => row.state === "locked");
  const handed = rows.filter(row => row.state === "handed");
  const archive = rows.filter(row => row.state !== "locked" && row.state !== "handed");
  const profile = handed.find(row => row.code === openProfile) ?? handed[0] ?? null;
  let data = null;
  let active = null;
  if (profile) {
    data = await loadSessions(profile.code);
    active = data.sessions.find(item => item.session.code === openSession)?.session.code
      ?? data.sessions[data.sessions.length - 1]?.session.code ?? null;
  }
  return {locked, handed, archive, profile, data, active};
}

function draw(root, view) {
  const {locked, handed, archive, profile, data, active} = view;
  const detail = data?.sessions.find(item => item.session.code === active) ?? null;
  root.innerHTML = `<div class="bounce coach-page">${heading("教练交接", "按场记录实打落点，连偏报警只报一次")}
    <div class="coach-layout">
      <div>
        <section class="court-side"><h2>待交预设</h2>
          ${locked.map(receipt).join("") || '<p>当前没有待交的预设。锁定后在这里签收。</p><a href="#dial">前往档位配球 →</a>'}
        </section>
        <section class="court-side"><h2>已接手预设</h2>
          ${handed.map(receipt).join("") || '<p>当前没有已接手的预设。教练接手后即可开始实打记录。</p>'}
        </section>
      </div>
      <section class="court-side"><h2>预设档案</h2>${archive.map(receipt).join("") || '<p>暂无训练档案。</p>'}</section>
    </div>
    ${profile && data ? `<section class="court-side session-area">
      <h2>${esc(profile.training_group)} · ${esc(profile.zone_code)} · ${esc(profile.code)}</h2>
      ${sessionPicker(profile, data.sessions, active)}
      ${detail ? sessionPanel(detail) : '<p>点击「开始新场」后即可按球号记录实打落点。</p>'}
    </section>` : ""}</div>`;

  root.querySelectorAll("[data-hand]").forEach(form => form.onsubmit = event => {
    event.preventDefault();
    action(event.submitter, form.closest(".coach-ticket"), async () => {
      await handPreset(form.dataset.hand, new FormData(form).get("coach"));
      openProfile = form.dataset.hand;
      openSession = undefined;
      await render(root);
    });
  });
  root.querySelectorAll("[data-retire]").forEach(button => button.onclick = () => action(
    button, button.closest(".coach-ticket"), async () => { await retirePreset(button.dataset.retire); await render(root); }));
  root.querySelectorAll("[data-open]").forEach(button => button.onclick = async () => {
    openProfile = button.dataset.open;
    openSession = undefined;
    await render(root);
  });
  root.querySelectorAll("[data-start]").forEach(button => button.onclick = () => action(
    button, button.closest(".session-start"), async () => {
      const label = button.closest(".session-start")?.querySelector("input[name=label]")?.value ?? "";
      const result = await startSession(button.dataset.start, label);
      openProfile = button.dataset.start;
      openSession = result.session.code;
      await render(root);
    }));
  root.querySelectorAll("[data-session]").forEach(select => select.onchange = async () => {
    openSession = select.value;
    await render(root);
  });
  root.querySelectorAll("[data-throw]").forEach(form => form.onsubmit = event => {
    event.preventDefault();
    action(event.submitter, form, async () => {
      const fields = Object.fromEntries(new FormData(form));
      await recordThrow(form.dataset.throw, Number(fields.ball_no), Number(fields.observed_x), Number(fields.observed_y));
      openProfile = profile.code;
      openSession = form.dataset.throw;
      await render(root);
    });
  });
  root.querySelectorAll("[data-confirm]").forEach(button => button.onclick = () => {
    // The request carries exactly the ball codes rendered above. A ball patched
    // in after this snapshot is absent from the list and stays pending.
    const codes = detail ? detail.balls.filter(ball => !ball.confirmed).map(ball => ball.code) : [];
    action(button, button.closest(".session-panel"), async () => {
      if (!codes.length) return;
      await confirmBalls(button.dataset.confirm, codes);
      openProfile = profile.code;
      openSession = button.dataset.confirm;
      await render(root);
    });
  });
}

async function render(root) {
  draw(root, await loadView());
}

export async function coachPage(root) {
  openProfile = undefined;
  openSession = undefined;
  await render(root);
}
