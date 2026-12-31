// Server actions as plain functions: React writes its throwing `javascript:` action for them
// (the Rust test swaps in what Rust writes for the form, see `render/account/tests.rs`).
export async function signOutAction() {}
export async function reorderAction() {}
