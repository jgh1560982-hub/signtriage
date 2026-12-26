// The Ieum (이음) shift handover board page.
//
// The page and the assistant's site actions share this one object (App.page), so the
// rules for adding, completing and finalizing a handover live here only. Every
// operation returns {ok: false, reason, field} when it refuses input, before changing
// anything, and returns plain JSON data when it succeeds. A throw means an unexpected
// failure, which the runtime reports to the agent as an "unknown" outcome.

import {
  BoardData,
  CATEGORIES,
  FACILITY,
  FACILITY_GUIDE,
  PRIORITIES,
  RESIDENTS,
  SEED_ITEMS,
  SHIFT,
} from "./board-data.js";

export class HandoverPage {
  /** Where the demo board keeps its state in this browser. */
  static STORAGE_KEY = "ieum-handover-board-v1";

  /** The columns the board shows, in order: open priorities, then done items. */
  static COLUMNS = [
    { key: "urgent", title: "긴급 · 지금 바로" },
    { key: "follow_up", title: "이어서 할 일" },
    { key: "info", title: "전달 사항" },
    { key: "done", title: "완료" },
  ];

  /**
   * :param doc: The page's document.
   * :param options: Optional {storage, now}. Tests pass an in-memory store and a fixed
   *   clock. Without them the page uses localStorage (when available) and new Date().
   */
  constructor(doc, options = {}) {
    this.doc = doc;
    this.storage = options.storage === undefined ? HandoverPage.browserStorage() : options.storage;
    this.now = typeof options.now === "function" ? options.now : () => new Date();
    this.state = this.loadState();
    this.started = false;
  }

  /**
   * Return the browser's localStorage, or null where there is none (Node tests).
   *
   * :return: The storage, or null.
   */
  static browserStorage() {
    try {
      if (typeof localStorage !== "undefined" && localStorage) {
        return localStorage;
      }
    } catch (error) {
      // A browser that blocks storage still gets a working, memory-only board.
    }
    return null;
  }

  /**
   * Make a copy of the seed board for today.
   *
   * :return: The fresh state.
   */
  freshState() {
    const today = BoardData.today(this.now());
    return {
      date: today.date,
      dateLabel: today.label,
      compact: today.compact,
      version: 1,
      nextNumber: 111,
      finalized: null,
      items: SEED_ITEMS.map((item) => ({...item})),
    };
  }

  /**
   * Read the board kept in this browser for today, or start a fresh one.
   *
   * :return: The state.
   */
  loadState() {
    const fresh = this.freshState();
    if (!this.storage) {
      return fresh;
    }
    try {
      const raw = this.storage.getItem(HandoverPage.STORAGE_KEY);
      if (!raw) {
        return fresh;
      }
      const saved = JSON.parse(raw);
      if (
        saved
        && saved.date === fresh.date
        && Array.isArray(saved.items)
        && Number.isInteger(saved.version)
        && Number.isInteger(saved.nextNumber)
      ) {
        return {
          date: fresh.date,
          dateLabel: fresh.dateLabel,
          compact: fresh.compact,
          version: saved.version,
          nextNumber: saved.nextNumber,
          finalized: saved.finalized || null,
          items: saved.items,
        };
      }
    } catch (error) {
      // A corrupt or unreadable saved board falls back to a fresh demo board.
    }
    return fresh;
  }

  /**
   * Keep the current board in this browser, when storage is available.
   */
  save() {
    if (!this.storage) {
      return;
    }
    try {
      this.storage.setItem(HandoverPage.STORAGE_KEY, JSON.stringify(this.state));
    } catch (error) {
      // Storage may be full or blocked; the board still works for this visit.
    }
  }

  /**
   * Fill the select elements, connect the page's events and draw the board.
   */
  start() {
    this.populateSelect(this.byId("add-resident"), RESIDENTS.map((r) => ({
      value: r.residentId,
      label: `${r.name} (${r.residentId} · ${r.room})`,
    })));
    this.populateSelect(this.byId("add-category"), CATEGORIES.map((c) => ({
      value: c.id,
      label: c.label,
    })));
    this.populateSelect(this.byId("add-priority"), PRIORITIES.map((p) => ({
      value: p.id,
      label: p.label,
    })));
    const author = this.byId("add-author");
    if (author && !author.value) {
      author.value = HandoverPage.staffName(SHIFT.onDuty[0]);
    }
    const form = this.byId("add-form");
    if (form) {
      form.addEventListener("submit", (event) => {
        if (event && typeof event.preventDefault === "function") {
          event.preventDefault();
        }
        this.onAddSubmit();
      });
    }
    const finalizeButton = this.byId("finalize-button");
    if (finalizeButton) {
      finalizeButton.addEventListener("click", () => this.openFinalizeDialog());
    }
    const confirmButton = this.byId("finalize-confirm");
    if (confirmButton) {
      confirmButton.addEventListener("click", () => this.onFinalizeConfirm());
    }
    const cancelButton = this.byId("finalize-cancel");
    if (cancelButton) {
      cancelButton.addEventListener("click", () => this.closeFinalizeDialog());
    }
    this.started = true;
    this.render();
  }

  /**
   * Return the element with this id, or null when the page has none.
   *
   * :param id: The element id.
   * :return: The element, or null.
   */
  byId(id) {
    try {
      return this.doc.getElementById(id);
    } catch (error) {
      return null;
    }
  }

  /**
   * Turn the first part of a staff entry ("김도담 (사회복지사)") into a short name.
   *
   * :param entry: The staff entry.
   * :return: The name, such as "김도담".
   */
  static staffName(entry) {
    const text = String(entry || "").trim();
    const cut = text.indexOf(" (");
    return cut > 0 ? text.slice(0, cut) : text;
  }

  /**
   * Fill a select element with options, keeping the first one selected.
   *
   * :param select: The select element.
   * :param options: A list of {value, label}.
   */
  populateSelect(select, options) {
    if (!select) {
      return;
    }
    if (typeof select.replaceChildren === "function") {
      select.replaceChildren();
    }
    for (const option of options) {
      const element = this.doc.createElement("option");
      element.setAttribute("value", option.value);
      element.textContent = option.label;
      if (typeof select.appendChild === "function") {
        select.appendChild(element);
      } else if (typeof select.append === "function") {
        select.append(element);
      }
    }
    if (options.length) {
      select.value = options[0].value;
    }
  }

  /**
   * List the board's live counts.
   *
   * :return: The counts of open urgent, follow-up, info, done and all items.
   */
  counts() {
    const counts = {urgent: 0, followUp: 0, info: 0, done: 0, open: 0, total: this.state.items.length};
    for (const item of this.state.items) {
      if (item.status === "done") {
        counts.done += 1;
        continue;
      }
      counts.open += 1;
      if (item.priority === "urgent") {
        counts.urgent += 1;
      } else if (item.priority === "follow_up") {
        counts.followUp += 1;
      } else {
        counts.info += 1;
      }
    }
    return counts;
  }

  /**
   * Add the readable labels to a stored item.
   *
   * :param item: A stored handover item.
   * :return: The item as the page and the agent read it.
   */
  describeItem(item) {
    const resident = BoardData.resident(item.residentId);
    const described = {
      itemId: item.itemId,
      residentId: item.residentId,
      residentName: resident ? resident.name : item.residentId,
      category: item.category,
      categoryLabel: BoardData.categoryLabel(item.category),
      priority: item.priority,
      priorityLabel: BoardData.priorityLabel(item.priority),
      status: item.status,
      text: item.text,
      author: item.author,
      time: item.time,
    };
    if (item.doneBy) {
      described.doneBy = item.doneBy;
    }
    if (item.doneAt) {
      described.doneAt = item.doneAt;
    }
    return described;
  }

  /**
   * The whole board as plain JSON, for the agent's read tool.
   *
   * :return: A fresh copy of the board state.
   */
  getState() {
    const counts = this.counts();
    return {
      facility: {name: FACILITY.name, demoData: true},
      date: this.state.date,
      dateLabel: this.state.dateLabel,
      shift: {
        name: SHIFT.name,
        hours: SHIFT.hours,
        onDuty: [...SHIFT.onDuty],
        nextShift: {...SHIFT.nextShift, onDuty: [...SHIFT.nextShift.onDuty]},
      },
      version: this.state.version,
      finalized: this.state.finalized ? {...this.state.finalized} : {finalized: false},
      counts: counts,
      categories: CATEGORIES.map((c) => ({...c})),
      priorities: PRIORITIES.map((p) => ({...p})),
      residents: RESIDENTS.map((r) => ({...r})),
      items: this.state.items.map((item) => this.describeItem(item)),
    };
  }

  /**
   * The facility's public guide, the same facts the page shows.
   *
   * :return: A fresh copy of the guide.
   */
  getFacilityGuide() {
    return JSON.parse(JSON.stringify(FACILITY_GUIDE));
  }

  /**
   * Find handover items, newest board state first.
   *
   * :param args: Optional {residentId, category, status, query}.
   * :return: {filters, count, items}.
   */
  searchHandovers(args = {}) {
    const options = args || {};
    const filters = {
      residentId: options.residentId || null,
      category: options.category || null,
      status: options.status || null,
      query: options.query || null,
    };
    const query = filters.query ? String(filters.query).trim().toLowerCase() : "";
    const items = this.state.items.filter((item) => {
      if (filters.residentId && item.residentId !== filters.residentId) {
        return false;
      }
      if (filters.category && item.category !== filters.category) {
        return false;
      }
      if (filters.status && item.status !== filters.status) {
        return false;
      }
      if (query) {
        const haystack = `${item.text} ${item.author} ${BoardData.categoryLabel(item.category)} ${item.itemId}`.toLowerCase();
        if (!haystack.includes(query)) {
          return false;
        }
      }
      return true;
    });
    return {
      filters: filters,
      count: items.length,
      items: items.map((item) => this.describeItem(item)),
    };
  }

  /**
   * Say whether a new handover note may be added, without changing anything.
   *
   * :param args: {residentId, category, priority, text, author}.
   * :return: {ok: true, text, author} or {ok: false, reason, field}.
   */
  checkAddHandover(args) {
    const input = args || {};
    if (this.state.finalized) {
      return {
        ok: false,
        reason: `이미 이 근무의 인수인계가 확정되었습니다(보고서 ${this.state.finalized.reportId}). 보드는 더 이상 수정할 수 없습니다.`,
      };
    }
    if (!BoardData.resident(input.residentId)) {
      return {ok: false, reason: "등록되지 않은 입주민입니다. 입주민 목록에서 골라 주세요.", field: "residentId"};
    }
    if (!CATEGORIES.some((c) => c.id === input.category)) {
      return {ok: false, reason: "분류를 알 수 없습니다. 목록에 있는 분류 중에서 골라 주세요.", field: "category"};
    }
    if (!PRIORITIES.some((p) => p.id === input.priority)) {
      return {ok: false, reason: "중요도를 알 수 없습니다. 긴급·이어서 할 일·전달 사항 중에서 골라 주세요.", field: "priority"};
    }
    const text = String(input.text || "").trim();
    if (text.length < 2) {
      return {ok: false, reason: "인수인계 내용을 두 글자 이상 적어 주세요.", field: "text"};
    }
    if (text.length > 300) {
      return {ok: false, reason: "인수인계 내용은 300자 이하로 적어 주세요.", field: "text"};
    }
    const givenAuthor = input.author === undefined || input.author === null ? "" : String(input.author).trim();
    const author = (givenAuthor || HandoverPage.staffName(SHIFT.onDuty[0])).slice(0, 20);
    return {ok: true, text: text, author: author};
  }

  /**
   * Add one handover note to the board. Reversible on the page ("지우기").
   *
   * :param args: {residentId, category, priority, text, author}.
   * :return: {ok: true, itemId, item, version, counts} or a refusal.
   */
  addHandover(args) {
    const check = this.checkAddHandover(args);
    if (!check.ok) {
      return check;
    }
    const item = {
      itemId: `HO-${this.state.nextNumber}`,
      residentId: args.residentId,
      category: args.category,
      priority: args.priority,
      status: "open",
      text: check.text,
      author: check.author,
      time: BoardData.clock(this.now()),
    };
    this.state.nextNumber += 1;
    this.state.items.push(item);
    this.state.version += 1;
    this.save();
    this.render();
    return {
      ok: true,
      itemId: item.itemId,
      item: this.describeItem(item),
      version: this.state.version,
      counts: this.counts(),
    };
  }

  /**
   * Mark a follow-up as done. Reversible on the page ("다시 열기").
   *
   * :param itemId: The item id, such as "HO-104".
   * :param doneBy: Optional short name of the staff member who did it.
   * :return: {ok: true, ...} or a refusal.
   */
  completeFollowup(itemId, doneBy) {
    if (this.state.finalized) {
      return {
        ok: false,
        reason: `이미 이 근무의 인수인계가 확정되었습니다(보고서 ${this.state.finalized.reportId}). 보드는 더 이상 수정할 수 없습니다.`,
      };
    }
    const id = String(itemId || "").trim();
    const item = this.state.items.find((candidate) => candidate.itemId === id);
    if (!item) {
      return {ok: false, reason: `${id || "해당"} 항목을 보드에서 찾을 수 없습니다. website_get_shift_board로 항목 번호를 다시 확인해 주세요.`, field: "itemId"};
    }
    if (item.status === "done") {
      return {ok: false, reason: `${item.itemId} 항목은 이미 완료 처리되었습니다.`};
    }
    const given = doneBy === undefined || doneBy === null ? "" : String(doneBy).trim();
    const who = (given || HandoverPage.staffName(SHIFT.onDuty[0])).slice(0, 20);
    item.status = "done";
    item.doneBy = who;
    item.doneAt = BoardData.clock(this.now());
    this.state.version += 1;
    this.save();
    this.render();
    return {
      ok: true,
      itemId: item.itemId,
      status: "done",
      doneBy: item.doneBy,
      doneAt: item.doneAt,
      version: this.state.version,
      counts: this.counts(),
    };
  }

  /**
   * Reopen a completed item from the page. Not offered to the agent.
   *
   * :param itemId: The item id.
   * :return: {ok: true, ...} or a refusal.
   */
  reopenItem(itemId) {
    if (this.state.finalized) {
      return {ok: false, reason: "확정된 인수인계는 다시 열 수 없습니다."};
    }
    const item = this.state.items.find((candidate) => candidate.itemId === itemId);
    if (!item) {
      return {ok: false, reason: `${itemId} 항목을 찾을 수 없습니다.`};
    }
    if (item.status !== "done") {
      return {ok: false, reason: `${itemId} 항목은 완료 상태가 아닙니다.`};
    }
    item.status = "open";
    delete item.doneBy;
    delete item.doneAt;
    this.state.version += 1;
    this.save();
    this.render();
    return {ok: true, itemId: item.itemId, status: "open", version: this.state.version, counts: this.counts()};
  }

  /**
   * Remove a note from the page. Not offered to the agent.
   *
   * :param itemId: The item id.
   * :return: {ok: true, ...} or a refusal.
   */
  deleteItem(itemId) {
    if (this.state.finalized) {
      return {ok: false, reason: "확정된 인수인계는 지울 수 없습니다."};
    }
    const index = this.state.items.findIndex((candidate) => candidate.itemId === itemId);
    if (index < 0) {
      return {ok: false, reason: `${itemId} 항목을 찾을 수 없습니다.`};
    }
    this.state.items.splice(index, 1);
    this.state.version += 1;
    this.save();
    this.render();
    return {ok: true, removed: itemId, version: this.state.version, counts: this.counts()};
  }

  /**
   * Say whether the shift handover may be finalized, without changing anything.
   *
   * :param closingNote: One line for the next shift.
   * :return: {ok: true, note, carriedOver, urgent, followUp, info} or a refusal.
   */
  checkFinalize(closingNote) {
    if (this.state.finalized) {
      return {
        ok: false,
        reason: `이미 이 근무의 인수인계가 확정되었습니다(보고서 ${this.state.finalized.reportId}).`,
      };
    }
    const note = String(closingNote || "").trim();
    if (note.length < 2) {
      return {ok: false, reason: "다음 근무자에게 남길 마감 한 줄을 두 글자 이상 적어 주세요.", field: "closingNote"};
    }
    if (note.length > 300) {
      return {ok: false, reason: "마감 한 줄은 300자 이하로 적어 주세요.", field: "closingNote"};
    }
    const open = this.state.items.filter((item) => item.status === "open");
    return {
      ok: true,
      note: note,
      carriedOver: open.map((item) => item.itemId),
      urgent: open.filter((item) => item.priority === "urgent").length,
      followUp: open.filter((item) => item.priority === "follow_up").length,
      info: open.filter((item) => item.priority === "info").length,
      nextShift: `${SHIFT.nextShift.name} (${SHIFT.nextShift.hours})`,
    };
  }

  /**
   * Finalize this shift's handover: lock the board, issue a report number and carry
   * every open item over to the next shift. Cannot be undone in the site (the runtime
   * asks the visitor first).
   *
   * :param closingNote: One line for the next shift.
   * :return: {ok: true, reportId, ...} or a refusal.
   */
  finalizeHandover(closingNote) {
    const check = this.checkFinalize(closingNote);
    if (!check.ok) {
      return check;
    }
    const at = BoardData.clock(this.now());
    const reportId = `HO-${this.state.compact}-${SHIFT.code}`;
    this.state.finalized = {
      finalized: true,
      reportId: reportId,
      at: at,
      closingNote: check.note,
      carriedOver: check.carriedOver,
      nextShift: check.nextShift,
    };
    this.state.version += 1;
    this.save();
    this.render();
    return {
      ok: true,
      reportId: reportId,
      finalizedAt: at,
      closingNote: check.note,
      carriedOver: check.carriedOver,
      carriedOverCount: check.carriedOver.length,
      nextShift: check.nextShift,
      version: this.state.version,
      counts: this.counts(),
    };
  }

  /**
   * Handle the page's "인수인계 추가" form.
   */
  onAddSubmit() {
    const result = this.addHandover({
      residentId: this.byId("add-resident").value,
      category: this.byId("add-category").value,
      priority: this.byId("add-priority").value,
      text: this.byId("add-text").value,
      author: this.byId("add-author").value,
    });
    const message = this.byId("add-message");
    if (!message) {
      return;
    }
    if (result.ok) {
      message.textContent = `인수인계를 추가했습니다 (${result.itemId}).`;
      this.byId("add-text").value = "";
    } else {
      message.textContent = result.reason;
    }
  }

  /**
   * Open the page's own confirmation dialog for finalizing the handover.
   */
  openFinalizeDialog() {
    const check = this.checkFinalize(this.finalizeNote());
    const dialog = this.byId("finalize-dialog");
    const text = this.byId("finalize-dialog-text");
    if (text) {
      if (check.ok) {
        text.textContent = `긴급 ${check.urgent}건, 이어서 할 일 ${check.followUp}건, 전달 사항 ${check.info}건 — 모두 ${check.carriedOver.length}건이 ${check.nextShift}로 이월됩니다. 확정한 뒤에는 이 보드를 수정할 수 없습니다.`;
      } else {
        text.textContent = check.reason;
      }
    }
    if (dialog) {
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      } else {
        dialog.hidden = false;
      }
    }
  }

  /**
   * Close the page's finalize confirmation dialog.
   */
  closeFinalizeDialog() {
    const dialog = this.byId("finalize-dialog");
    if (!dialog) {
      return;
    }
    if (typeof dialog.close === "function") {
      dialog.close();
    } else {
      dialog.hidden = true;
    }
  }

  /**
   * The closing line typed on the page, or a plain default when the box is empty.
   *
   * :return: The closing note.
   */
  finalizeNote() {
    const field = this.byId("finalize-closing-note");
    const typed = field ? String(field.value || "").trim() : "";
    return typed || "오늘 근무 인수인계를 확정합니다. 다음 근무자는 긴급 항목부터 확인해 주세요.";
  }

  /**
   * Handle the dialog's confirm button.
   */
  onFinalizeConfirm() {
    const result = this.finalizeHandover(this.finalizeNote());
    this.closeFinalizeDialog();
    const report = this.byId("finalize-report");
    if (report && !result.ok) {
      report.textContent = result.reason;
    }
  }

  /**
   * Draw the whole board from the state.
   */
  render() {
    if (!this.started) {
      return;
    }
    const counts = this.counts();
    this.setText("board-date", `${this.state.dateLabel} (${this.state.date})`);
    this.setText("shift-name", SHIFT.name);
    this.setText("shift-hours", SHIFT.hours);
    this.setText("shift-staff", SHIFT.onDuty.join(", "));
    this.setText("shift-next", `${SHIFT.nextShift.name} ${SHIFT.nextShift.hours} · ${SHIFT.nextShift.onDuty.join(", ")}`);
    this.setText("count-urgent", String(counts.urgent));
    this.setText("count-follow", String(counts.followUp));
    this.setText("count-info", String(counts.info));
    this.setText("count-done", String(counts.done));

    const finalized = this.state.finalized;
    const status = this.byId("board-status");
    if (status) {
      status.hidden = !finalized;
      status.textContent = finalized
        ? `인수인계 확정 · 보고서 ${finalized.reportId} · ${finalized.at} · ${finalized.carriedOver.length}건 ${finalized.nextShift}로 이월 — “${finalized.closingNote}”`
        : "";
    }
    const report = this.byId("finalize-report");
    if (report) {
      report.textContent = finalized ? `확정된 보고서 번호: ${finalized.reportId}` : "";
    }
    const finalizeButton = this.byId("finalize-button");
    if (finalizeButton) {
      finalizeButton.disabled = Boolean(finalized);
    }
    for (const id of ["add-resident", "add-category", "add-priority", "add-text", "add-author"]) {
      const field = this.byId(id);
      if (field) {
        field.disabled = Boolean(finalized);
      }
    }
    this.renderColumns(finalized);
  }

  /**
   * Set the text of the element with this id, when the page has it.
   *
   * :param id: The element id.
   * :param value: The text.
   */
  setText(id, value) {
    const element = this.byId(id);
    if (element) {
      element.textContent = value;
    }
  }

  /**
   * Draw the board's columns and cards.
   *
   * :param finalized: The finalized record, or null while the board is open.
   */
  renderColumns(finalized) {
    const container = this.byId("board-columns");
    if (!container) {
      return;
    }
    if (typeof container.replaceChildren === "function") {
      container.replaceChildren();
    }
    const items = [...this.state.items].sort((a, b) => {
      if (a.time !== b.time) {
        return a.time < b.time ? -1 : 1;
      }
      return a.itemId < b.itemId ? -1 : 1;
    });
    for (const column of HandoverPage.COLUMNS) {
      const columnItems = items.filter((item) => {
        if (column.key === "done") {
          return item.status === "done";
        }
        return item.status === "open" && (item.priority === column.key || (column.key === "info" && item.priority !== "urgent" && item.priority !== "follow_up"));
      });
      const section = this.doc.createElement("section");
      section.setAttribute("class", `column column-${column.key}`);
      const heading = this.doc.createElement("h3");
      heading.setAttribute("class", "column-title");
      heading.textContent = `${column.title} (${columnItems.length})`;
      section.append(heading);
      if (!columnItems.length) {
        const empty = this.doc.createElement("p");
        empty.setAttribute("class", "column-empty");
        empty.textContent = "항목이 없습니다.";
        section.append(empty);
      }
      for (const item of columnItems) {
        section.append(this.buildCard(item, finalized));
      }
      container.append(section);
    }
  }

  /**
   * Build one handover card with its buttons.
   *
   * :param item: The stored item.
   * :param finalized: The finalized record, or null while the board is open.
   * :return: The card element.
   */
  buildCard(item, finalized) {
    const described = this.describeItem(item);
    const card = this.doc.createElement("article");
    card.setAttribute("class", `card card-${item.priority}${item.status === "done" ? " card-done" : ""}`);
    card.setAttribute("data-item-id", item.itemId);

    const top = this.doc.createElement("div");
    top.setAttribute("class", "card-top");
    const tag = this.doc.createElement("span");
    tag.setAttribute("class", `tag tag-${item.category}`);
    tag.textContent = described.categoryLabel;
    const who = this.doc.createElement("strong");
    who.setAttribute("class", "card-resident");
    who.textContent = `${described.residentName} · ${item.residentId}`;
    top.append(tag, who);

    const text = this.doc.createElement("p");
    text.setAttribute("class", "card-text");
    text.textContent = item.text;

    const meta = this.doc.createElement("p");
    meta.setAttribute("class", "card-meta");
    meta.textContent = item.status === "done"
      ? `${item.itemId} · ${item.time} 기록 · ${item.author} · ${item.doneAt || ""} ${item.doneBy || ""} 완료`
      : `${item.itemId} · ${item.time} · ${item.author}`;

    const actions = this.doc.createElement("div");
    actions.setAttribute("class", "card-actions");
    if (item.status === "open") {
      actions.append(this.buildButton("완료 처리", "complete", () => this.completeFollowup(item.itemId), Boolean(finalized)));
    } else {
      actions.append(this.buildButton("다시 열기", "reopen", () => this.reopenItem(item.itemId), Boolean(finalized)));
    }
    actions.append(this.buildButton("지우기", "remove", () => this.deleteItem(item.itemId), Boolean(finalized)));

    card.append(top, text, meta, actions);
    return card;
  }

  /**
   * Build a small button whose click runs one page operation.
   *
   * :param label: The button text.
   * :param kind: A short class name.
   * :param handler: The click handler.
   * :param disabled: Whether the button starts disabled.
   * :return: The button element.
   */
  buildButton(label, kind, handler, disabled) {
    const button = this.doc.createElement("button");
    button.setAttribute("type", "button");
    button.setAttribute("class", `mini-button mini-${kind}`);
    button.textContent = label;
    button.disabled = disabled;
    button.addEventListener("click", handler);
    return button;
  }
}
