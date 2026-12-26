// Registers the Ieum board's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Each action wraps an operation of the running board page (App.page), so the assistant
// and the manual page share one set of rules. js/app.js is imported by the same URL that
// index.html uses, so there is one page state. Operations return {ok: false, reason,
// field} when they refuse input, before changing anything. A throw is reported to the
// agent as an "unknown" outcome.

import { App } from "./js/app.js";
import { BoardData, CATEGORIES, PRIORITIES, RESIDENTS } from "./js/board-data.js";

/**
 * Describes the board's operations as actions the agents can call.
 */
class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.readBoardAction());
    actions.register(SiteActions.searchHandoversAction());
    actions.register(SiteActions.readGuideAction());
    actions.register(SiteActions.addHandoverAction());
    actions.register(SiteActions.completeFollowupAction());
    actions.register(SiteActions.finalizeHandoverAction());
  }

  /**
   * The resident ids, for an enum.
   *
   * :return: The ids, such as ["R-01", ...].
   */
  static residentIds() {
    return BoardData.ids(RESIDENTS);
  }

  /**
   * The category ids, for an enum.
   *
   * :return: The ids.
   */
  static categoryIds() {
    return BoardData.ids(CATEGORIES);
  }

  /**
   * The priority ids, for an enum.
   *
   * :return: The ids.
   */
  static priorityIds() {
    return BoardData.ids(PRIORITIES);
  }

  /**
   * Read today's handover board.
   *
   * :return: The action definition.
   */
  static readBoardAction() {
    return {
      name: "get_shift_board",
      description: "Read today's shift handover board: date, shift, on-duty staff, next shift, the residents, every handover item (itemId, residentId, residentName, category, priority, status, text, author, time), the counts, the board version and whether the shift is finalized. Call it before answering anything about today's handovers, and again in each turn that needs current data: the visitor can also edit the board on the page. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: SiteActions.readBoard,
    };
  }

  /**
   * Return a fresh copy of the board state.
   *
   * :return: The board state as plain JSON data.
   */
  static readBoard() {
    return App.page.getState();
  }

  /**
   * Find handover items by resident, category, status or words.
   *
   * :return: The action definition.
   */
  static searchHandoversAction() {
    return {
      name: "search_handovers",
      description: "Find handover items on today's board by resident, category, status (open or done) or words in the note. Use it when the visitor asks about one resident or one kind of note instead of the whole board. Returns {filters, count, items}. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {
          residentId: {
            type: "string",
            enum: SiteActions.residentIds(),
            description: "Optional. The resident's id from website_get_shift_board, such as R-01.",
          },
          category: {
            type: "string",
            enum: SiteActions.categoryIds(),
            description: "Optional. A category id such as health, medication, meal, mood, activity, appointment, safety or family.",
          },
          status: {
            type: "string",
            enum: ["open", "done"],
            description: "Optional. open for items still to be handled, done for completed items.",
          },
          query: {
            type: "string",
            maxLength: 60,
            description: "Optional. Words to look for in the note text, author, category label or item id.",
          },
        },
        additionalProperties: false,
      },
      execute: SiteActions.searchHandovers,
    };
  }

  /**
   * Run the board's own search.
   *
   * :param args: The validated filters.
   * :return: {filters, count, items}.
   */
  static searchHandovers(args) {
    return App.page.searchHandovers(args || {});
  }

  /**
   * Read the facility's public guide: visiting hours, programs, intake checklist and
   * handover principles.
   *
   * :return: The action definition.
   */
  static readGuideAction() {
    return {
      name: "get_facility_guide",
      description: "Read this facility's public guide: about the house, visiting hours, contact details, programs, the intake document checklist, emergency steps and handover principles. Call it when the visitor asks about visiting, admission paperwork or the house in general. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: SiteActions.readGuide,
    };
  }

  /**
   * Return the public guide.
   *
   * :return: The guide as plain JSON data.
   */
  static readGuide() {
    return App.page.getFacilityGuide();
  }

  /**
   * Add a handover note to the board.
   *
   * :return: The action definition.
   */
  static addHandoverAction() {
    return {
      name: "add_handover",
      description: "Add one handover note to today's open board. Call it only when the visitor asks to leave a note. First call website_get_shift_board if you do not know the resident id. Give the resident id, the category, the priority and the note text in plain Korean. The page can undo this note, so it runs without a confirmation dialog. Refuses when the shift is already finalized. Returns the new itemId, the saved item, the board version and the counts.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["residentId", "category", "priority", "text"],
        properties: {
          residentId: {
            type: "string",
            enum: SiteActions.residentIds(),
            description: "Resident id from website_get_shift_board.",
          },
          category: {
            type: "string",
            enum: SiteActions.categoryIds(),
            description: "Category id: health, medication, meal, mood, activity, appointment, safety or family.",
          },
          priority: {
            type: "string",
            enum: SiteActions.priorityIds(),
            description: "urgent for something to check now, follow_up for the next shift to continue, info for a note to pass on.",
          },
          text: {
            type: "string",
            minLength: 2,
            maxLength: 300,
            description: "The note, as one or two short sentences. Say when, for whom and what to do. Do not write medical diagnoses or medication changes.",
          },
          author: {
            type: "string",
            minLength: 1,
            maxLength: 20,
            description: "Optional. Short name of the staff member leaving the note. Leave out to use the on-duty staff member.",
          },
        },
      },
      execute: SiteActions.addHandover,
    };
  }

  /**
   * Add the note through the page's own function.
   *
   * :param args: The validated arguments.
   * :return: {ok: true, itemId, item, version, counts} or a refusal.
   */
  static addHandover(args) {
    return App.page.addHandover(args);
  }

  /**
   * Mark a follow-up as done.
   *
   * :return: The action definition.
   */
  static completeFollowupAction() {
    return {
      name: "complete_followup",
      description: "Mark one handover item as done. Call it only when the visitor asks, for example when they say an item has been handled. Call website_get_shift_board first if you do not know the itemId. The page can reopen a completed item, so it runs without a confirmation dialog. Refuses an unknown item or an item already done, and refuses when the shift is finalized. Returns the item status, who completed it, the time, the board version and the counts.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["itemId"],
        properties: {
          itemId: {
            type: "string",
            minLength: 2,
            maxLength: 20,
            description: "The item id from website_get_shift_board, such as HO-104.",
          },
          doneBy: {
            type: "string",
            minLength: 1,
            maxLength: 20,
            description: "Optional. Short name of the staff member who handled it. Leave out to use the on-duty staff member.",
          },
        },
      },
      execute: SiteActions.completeFollowup,
    };
  }

  /**
   * Complete the item through the page's own function.
   *
   * :param args: The validated arguments.
   * :return: {ok: true, ...} or a refusal.
   */
  static completeFollowup(args) {
    return App.page.completeFollowup(args.itemId, args.doneBy);
  }

  /**
   * Finalize the shift handover. Irreversible: the runtime asks the visitor first.
   *
   * :return: The action definition.
   */
  static finalizeHandoverAction() {
    return {
      name: "finalize_handover",
      description: "Finalize this shift's handover: lock the board, issue the handover report number and carry every open item over to the next shift. This cannot be undone in the site. The browser asks the visitor to confirm before it runs. Call it when the visitor asks to close, finalize or hand over the shift. In the turn you call it, first call website_get_shift_board and wait for its result: it needs the current board state. Give one short closing line for the next shift. Returns the report number, the time, the carried-over item ids and the counts, or a refusal when the board is already finalized or the closing line is missing.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["closingNote"],
        properties: {
          closingNote: {
            type: "string",
            minLength: 2,
            maxLength: 300,
            description: "One short line the next shift reads first, such as what to check before anything else.",
          },
        },
      },
      execute: SiteActions.finalizeHandover,
    };
  }

  /**
   * Finalize through the page's own function.
   *
   * :param args: The validated arguments.
   * :return: {ok: true, reportId, ...} or a refusal.
   */
  static finalizeHandover(args) {
    return App.page.finalizeHandover(args.closingNote);
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
