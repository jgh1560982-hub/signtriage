// Starts the Ieum shift handover board page. index.html loads this module.
//
// App.page is the running page. The assistant's site actions (site-actions.js) and its
// confirmation dialog (site.js) use it too, so the agent and the manual page share the
// board's records and rules.

import { HandoverPage } from "./board-page.js";

export class App {
  /** The running board page, set when this module loads. */
  static page = null;

  /**
   * Create the board page and draw it.
   *
   * :param doc: The page's document.
   * :return: The running board page.
   */
  static start(doc) {
    const page = new HandoverPage(doc);
    page.start();
    return page;
  }
}

App.page = App.start(document);
