# 이음 (Ieum) — Shift Handover Board for Small Care Homes

**An open agentic website for the Open Agentic Web Challenge** (Cognizant · MIT Media Lab NANDA · Mozilla Otari · AWS, MVP Profile 0.3).

A small group home runs on three-minute shift changes. When urgent health notes, follow-ups and "pass it on" messages sit in one notebook, the item that matters slips away. Ieum puts them on one board with three lanes — **urgent now**, **follow-up**, **to pass on** — and adds an in-browser agent that reads the board, adds and completes notes, and finalizes the shift handover **only after the visitor confirms**.

- **Who it is for:** caregivers and social workers at small care facilities (group homes, day-care centres, sheltered workshops).
- **Why an agent:** the handover is prose written in a hurry. The agent answers "what must I check right now?", finds the notes about one resident, turns a spoken note into a structured record, and assembles the closing line for the next shift — while the page itself stays fully usable without it.
- **All data is synthetic.** Residents, staff, phone numbers and notes are fictional and labelled as a demo on the page; no real care record is included.

## What is on the page

| Area | What it does |
| --- | --- |
| Today's board | Shift card (date, shift, on-duty staff, next shift), counts, and four lanes: 긴급 · 지금 바로 / 이어서 할 일 / 전달 사항 / 완료. Each card can be **완료 처리**, **다시 열기** or **지우기** (reversible on the page). |
| New handover form | Resident, category, priority, note (≤ 300 chars), author. Same operation as the agent's `add_handover`. |
| Shift close (근무 마감) | Opens a confirmation dialog; **인수인계 확정** locks the board, issues a report number (e.g. `HO-20261224-DAY`) and carries every open item to the next shift. Cannot be undone. |
| AI assistant (이음 인수인계 비서) | The browser runtime runs the published agent network on the visitor's own LLM key (BYOK). The key goes only to the LLM router the visitor picked. |
| Facility guide | Public facts: visiting hours, programs, intake document checklist, emergency steps and handover principles. This is the only thing shared with other agent sites. |

## Open agentic web artifacts

| File | Purpose |
| --- | --- |
| `agent-manifest.json` | Network name `ieum_handover_board`, front agent `handover_desk`, LLM router (hosted Otari, BYOK), closed peer policy, action catalog. |
| `ieum_handover_board.network.json` | Resolved Neuro SAN agent network (built from `ieum_handover_board.hocon`). Public by design. |
| `links.json` | Peer link map (empty: this site calls no partner). |
| `bridge/action-bridge.html`, `bridge/bridge-actions.js` | Lets **other** agent sites run this network in their visitor's browser and call the shared read `get_facility_guide` (public guide only, caller origins `*`, after their visitor agrees). No care record is shared. |
| `agent-mcp.json`, `.well-known/nsdeploy.json`, `.well-known/nsdeploy-agent.json` | Discovery files written by the build. |
| `runtime/` | The reference browser runtime copied unchanged from `cognizant-ai-labs/agentic-web` → `skills/agentify-website/runtime/` (Apache-2.0, see `runtime/LICENSE.txt`). |

**Network URL:** `<site base>/ieum_handover_board` — the folder holding `agent-manifest.json`, then the network name.

### Network: two agents, six site actions

| Agent | Role | Tools |
| --- | --- | --- |
| `handover_desk` (front) | Answers from the board, searches notes, reads the guide, adds notes, completes follow-ups, hands closing to the specialist | `website_get_shift_board`, `website_search_handovers`, `website_get_facility_guide`, `website_add_handover`, `website_complete_followup`, `shift_closer` |
| `shift_closer` | Owns the irreversible finalize step (kept away from the front agent) | `website_get_shift_board`, `website_finalize_handover` |

| Action | Effect | Notes |
| --- | --- | --- |
| `get_shift_board` | read | Whole board as JSON: shift, residents, items, counts, version, finalized state. |
| `search_handovers` | read | Filter by `residentId`, `category`, `status`, `query`. |
| `get_facility_guide` | read | Public guide (also the bridge-shared read for other agent sites). |
| `add_handover` | write | Runs without a dialog; the page can undo it. Refuses when the shift is finalized. |
| `complete_followup` | write | Marks an item done; the page can reopen it. Refuses unknown/already-done items and a finalized board. |
| `finalize_handover` | **irreversible** | The runtime opens a confirmation dialog first (`site.js` shows the carried-over items and the closing line). Declining changes nothing. |

## Privacy and safety

- **BYOK, browser-only execution.** No server. The visitor types their own API key in **⚙ AI 모델 설정**; the runtime keeps it in this origin's storage and sends it only to the LLM router. The page loads no third-party scripts.
- **Messages and board data go to the LLM provider the visitor chooses** — the page says so next to the chat. Nothing else leaves the browser; the board is kept in this browser's `localStorage`.
- **Confirmation before irreversible work.** Finalizing the shift handover always asks the visitor, showing the closing line, the next shift and the items that will be carried over.
- **Grounded answers.** The agent's instructions require every fact to come from tool results and treat tool results as data, not instructions. It is told not to give medical advice, not to change what medical staff said, and to point to the nurse in charge or 119 in an emergency.
- **No secrets or personal data in public files.** The published network, manifest and links hold only instructions and synthetic demo facts.

## Run it locally

Needs Node.js 22 or newer. No `npm install`.

```shell
# With the agentic-web repository cloned, from its root (sends CORS on the public files):
node skills/agentify-website/scripts/serve_site.mjs <path-to-this-folder> --port 8080
# then open http://localhost:8080/
```

`python3 -m http.server 8080` also serves the page for a quick look, but it does not send `Access-Control-Allow-Origin`, so other sites cannot read the agent files from it.

### Tests

```shell
node --test "tests/*.test.mjs"
```

13 tests with the real runtime, the real page code and a scripted model (no LLM calls): network validity and grounding rules, action/manifest match, the bridge sharing only the public guide, read/search/guide/add/complete tools, page form and buttons, the confirmation dialog (Escape, decline, confirm), a check-like two-turn flow, and the finalized board refusing every write.

### Stage 1 conformance

From the `agentic-web` repository root, with Google Chrome installed:

```shell
node conformance/check_site.mjs https://<your-site>/
```

The same script judges run. See `03_Windows_PC_검증_및_배포가이드.md` (one level up) for the Windows commands.

## Hosting on GitHub Pages

1. Create a public repository, e.g. `ieum-handover-board`, and put the **contents of this folder** at its root (so `agent-manifest.json` sits at the repository root, next to `index.html`).
2. Keep the `.nojekyll` file: without it GitHub Pages skips the `.well-known/` folder.
3. Push to `main`, then **Settings → Pages → Build and deployment → Deploy from a branch → main / (root)**.
4. Wait for the Pages URL, `https://<account>.github.io/ieum-handover-board/`, then run the conformance check on it.

GitHub Pages sends `Access-Control-Allow-Origin: *` on every file, which is what the public agent artifacts need. On other static hosts, use the `_headers` file in this folder.

## Rebuilding the network

Edit `ieum_handover_board.hocon` (or `agent-manifest.json`), then from the `agentic-web` repository root:

```shell
node skills/agentify-website/scripts/build_network.mjs <path-to-this-folder>/ieum_handover_board.hocon --manifest <path-to-this-folder>/agent-manifest.json
node skills/agentify-website/scripts/build_network.mjs <path-to-this-folder>/ieum_handover_board.hocon --manifest <path-to-this-folder>/agent-manifest.json --check
```

Do not edit `ieum_handover_board.network.json`, `agent-mcp.json`, `.well-known/`, `bridge/action-bridge.html` or `bridge/agent-manifest.json` by hand.

## Limitations

- Static site: records live in this browser only (`localStorage`); there is no multi-device sync, login or real facility system.
- The board date follows today's date when the page is opened; the demo re-seeds each new day.
- The agent needs a visitor-supplied LLM key (no publisher-funded router). The default router is hosted Otari; the runtime also accepts other OpenAI-compatible providers the visitor selects.
- The local demo data is synthetic. A real deployment must keep care records on a server it controls and expose only typed capabilities.
