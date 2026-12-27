# api-rs: Ask AI (the admin's AI bar)

- `ai.assistant` answers from Rust as oRPC's event stream (`procs/askai.rs`, routed in
  `main.rs` before the normal JSON path): session, `canDetached(ASSISTANT_PERMISSIONS)`, the
  input, the AI gate (switch, burst limit, feature switch, quota, counted call), the page line,
  then the tool loop on the AI Gateway (up to 6 steps), the browser's events (`text`, `source`,
  `proposal`, `error`, `done`) and the tokens.
- All 14 read tools (`askai_reads_a.rs`, `askai_reads_b.rs`, one `// askai:` addition at the end
  of `analytics_query.rs`) and the 5 propose tools (`askai_actions*.rs`).
- `ai.approveAction`, `ai.reviseAction`, `ai.cancelAction`, `ai.undoAction` (routes in
  `kit_routes_writes.rs`, activity rows with source `assistant` for approve and undo, as TS).
  An approved `runAdminAction` (MCP proposals) still goes to TS, before anything changes.
- Tool descriptions, JSON schemas, instructions and the tools' zod programs come from the TS tools:
  `tools/askai_gen.ts` writes `consts/askai.json` and `zod/askai_t_*.json`.
- Admin: `lib/api-rs/forward.ts` sends `ai.assistant` to api-rs on its own (`STREAM_PATHS`) and
  hands Rust's stream to oRPC as an iterator. Once sent it never runs again in TS (503 if no answer).
- Hands back to TS before the stream: a theme editor outline, a store not on INR +
  Asia/Kolkata, OpenRouter, the offline mock model, input zod refuses.
- Known differences: the stream is sent whole when the answer is finished (no new crate for a
  streaming body), so the browser sees the answer at once instead of word by word and no keep-alive
  comments; the model text for a tool input zod refuses does not repeat zod's issue list; a tool
  that fails on a database error tells the model "Error: Failed query".
- Sweep: `PW_ONLY=askai` in `tools/parity_writes.ts` (fake model scripts in `tools/fake_ai.ts`,
  cases in `tools/askai_cases_{a,b,c}.ts`) compares the event stream, the rows and every request
  each side sent the model: 217 of 225 the same (the 8 left are in `apps/api-rs/docs/plan.md`, "Ask AI").
- TS bugs found: #1942 (more than 3 changes per message), #1943 (editing a waiting proposal cuts
  its window), #1944 (productDetails counts archived stock), #1945 (storeSearch on odd entities).
