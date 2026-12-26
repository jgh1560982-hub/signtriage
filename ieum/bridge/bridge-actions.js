// The read action this site shares with other agent sites, through its action bridge.
// bridge/agent-manifest.json loads this module in the bridge frame, which has no board
// page. It reads only the facility's public guide (the same facts the page shows) and
// never touches the visitor's handover records: those stay in the visitor's own browser.
//
// Only public information is shared here, so every site on the web may read it ("*"),
// after its visitor agrees to contact this site.

import { FACILITY_GUIDE } from "../js/board-data.js";

/**
 * Shares the facility's public guide with partner sites that call this site's network.
 */
class BridgeActions {
  /**
   * Every site on the web. This read returns only facts the public page already shows,
   * such as visiting hours, programs and the intake checklist. No care record is here.
   */
  static EVERY_SITE = ["*"];

  /**
   * Register the shared read with the bridge's registry.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(BridgeActions.readGuideAction());
  }

  /**
   * Describe the shared read of the facility's public guide. It has the name and input
   * of the page's own action (site-actions.js), so the network's instructions fit both.
   *
   * :return: The action definition.
   */
  static readGuideAction() {
    return {
      name: "get_facility_guide",
      description: "Read this facility's public guide: about the house, visiting hours, contact details, programs, the intake document checklist, emergency steps and handover principles. Call it when the visitor asks about visiting, admission paperwork or the house in general. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: BridgeActions.readGuide,
    };
  }

  /**
   * Return a fresh copy of the public guide.
   *
   * :return: The guide as plain JSON data.
   */
  static readGuide() {
    return JSON.parse(JSON.stringify(FACILITY_GUIDE));
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
