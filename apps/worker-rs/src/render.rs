//! Client of the TS render step (render/render.ts): one `bun render.ts` child for the process,
//! started on first use, one JSON request per line, answers matched by id. The templates, the
//! store's email look and saved designs stay in TS (docs/jobs.md, "Message rendering").
//!
//! Env: `RENDER_CMD` (default `bun`), `RENDER_SCRIPT` (default `apps/worker-rs/render/render.ts`
//! from the working directory), `RENDER_ARGS` (extra arguments before the script, space separated,
//! e.g. `--no-env-file`). The child gets this process's env (DATABASE_URL).

use serde_json::{json, Value as Json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{oneshot, Mutex};

type Pending = Arc<std::sync::Mutex<HashMap<u64, oneshot::Sender<Json>>>>;

struct Running {
    stdin: ChildStdin,
    _child: Child,
}

#[derive(Default)]
pub struct Renderer {
    running: Mutex<Option<Running>>,
    pending: Pending,
    next: AtomicU64,
}

pub struct EmailBody {
    pub subject: String,
    pub html: String,
    pub text: String,
}

impl Renderer {
    async fn start(&self) -> anyhow::Result<Running> {
        let cmd = std::env::var("RENDER_CMD").unwrap_or_else(|_| "bun".into());
        let script = std::env::var("RENDER_SCRIPT").unwrap_or_else(|_| "apps/worker-rs/render/render.ts".into());
        let extra = std::env::var("RENDER_ARGS").unwrap_or_default();
        let mut child = Command::new(cmd)
            .args(extra.split_whitespace())
            .arg(script)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::inherit())
            .kill_on_drop(true)
            .spawn()?;
        let stdout = child.stdout.take().ok_or_else(|| anyhow::anyhow!("render step: no stdout"))?;
        let stdin = child.stdin.take().ok_or_else(|| anyhow::anyhow!("render step: no stdin"))?;
        let pending = self.pending.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(v) = serde_json::from_str::<Json>(&line) else { continue };
                let id = v.get("id").and_then(Json::as_u64).unwrap_or(u64::MAX);
                if let Some(tx) = pending.lock().unwrap().remove(&id) {
                    let _ = tx.send(v);
                }
            }
            // The child ended: fail whatever still waits, so a job errors (and retries) instead of hanging.
            for (_, tx) in pending.lock().unwrap().drain() {
                let _ = tx.send(json!({ "ok": false, "error": "render step stopped" }));
            }
        });
        Ok(Running { stdin, _child: child })
    }

    async fn call(&self, req: Json) -> anyhow::Result<Json> {
        self.call_for(req, 30).await
    }

    async fn call_for(&self, req: Json, secs: u64) -> anyhow::Result<Json> {
        let out = self.call_raw(req, secs).await?;
        if out.get("ok").and_then(Json::as_bool) != Some(true) {
            anyhow::bail!("render step: {}", out.get("error").and_then(Json::as_str).unwrap_or("failed"));
        }
        Ok(out)
    }

    /// The answer as the render step wrote it, `ok: false` included (the caller reads `error`, the
    /// TS error's own message); only a dead child or a timeout is an Err here.
    pub async fn queue_op_raw(&self, req: Json, secs: u64) -> anyhow::Result<Json> {
        self.call_raw(req, secs).await
    }

    async fn call_raw(&self, mut req: Json, secs: u64) -> anyhow::Result<Json> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        req["id"] = json!(id);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, tx);
        {
            let mut guard = self.running.lock().await;
            if guard.is_none() {
                *guard = Some(self.start().await?);
            }
            let line = format!("{}\n", serde_json::to_string(&req)?);
            let r = guard.as_mut().unwrap();
            if let Err(e) = r.stdin.write_all(line.as_bytes()).await {
                // A dead child: start a new one on the next call.
                *guard = None;
                self.pending.lock().unwrap().remove(&id);
                anyhow::bail!("render step: {e}");
            }
            r.stdin.flush().await?;
        }
        let out = tokio::time::timeout(std::time::Duration::from_secs(secs), rx).await.map_err(|_| anyhow::anyhow!("render step timed out"))??;
        Ok(out)
    }

    /// A money sweep step run in TS (render/money.ts, `money:*` ops): one store or order through
    /// the TS core function. Gateways and couriers may be asked, so it gets minutes, not seconds.
    pub async fn money(&self, req: Json) -> anyhow::Result<Json> {
        self.call_for(req, 600).await
    }

    /// The email as the store's channel would send it (brand + saved design + React Email).
    pub async fn email(&self, store: &str, template: &str, data: &Json) -> anyhow::Result<EmailBody> {
        let out = self.call(json!({ "op": "email", "storeId": store, "template": template, "data": data })).await?;
        let s = |k: &str| out.get(k).and_then(Json::as_str).unwrap_or("").to_string();
        Ok(EmailBody { subject: s("subject"), html: s("html"), text: s("text") })
    }

    /// The email as a platform channel renders it (`SesChannel.send`): no store brand or design.
    pub async fn email_plain(&self, template: &str, data: &Json) -> anyhow::Result<EmailBody> {
        let out = self.call(json!({ "op": "emailPlain", "template": template, "data": data })).await?;
        let s = |k: &str| out.get(k).and_then(Json::as_str).unwrap_or("").to_string();
        Ok(EmailBody { subject: s("subject"), html: s("html"), text: s("text") })
    }

    /// TS walks an automation run from the node it stands on (`advanceRun` with the worker's
    /// engine deps): the nodes walked and where the run was parked (status, due time in ms).
    /// Up to 60 nodes, each maybe an outside call, so it gets far longer than a render.
    pub async fn automation_step(&self, store: &str, run: &str) -> anyhow::Result<(i64, Option<(String, Option<i64>)>)> {
        let out = self.call_for(json!({ "op": "automationStep", "storeId": store, "runId": run }), 900).await?;
        let nodes = out.get("nodes").and_then(Json::as_i64).unwrap_or(0);
        let parked = out.get("parked").filter(|p| p.is_object()).map(|p| {
            (p.get("status").and_then(Json::as_str).unwrap_or("").to_string(), p.get("nextAt").and_then(Json::as_i64))
        });
        Ok((nodes, parked))
    }

    /// An owner, gateway or contract alert row emailed as the TS trigger worker does; false when
    /// the row is none of those.
    pub async fn automation_alert(&self, store: &str, outbox: &str) -> anyhow::Result<bool> {
        let out = self.call_for(json!({ "op": "automationAlert", "storeId": store, "outboxId": outbox }), 120).await?;
        Ok(out.get("alert").and_then(Json::as_bool).unwrap_or(false))
    }

    /// An old automation's steps as `parseAutomationSteps` reads them (defaults filled; none when
    /// they do not parse).
    pub async fn automation_steps(&self, raw: &Json) -> anyhow::Result<Vec<Json>> {
        let out = self.call(json!({ "op": "automationSteps", "steps": raw })).await?;
        Ok(out.get("steps").and_then(Json::as_array).cloned().unwrap_or_default())
    }

    /// One due run's merge values with its cart, order and product facts (`automationFacts`).
    pub async fn automation_facts(&self, req: Json) -> anyhow::Result<Json> {
        let mut req = req;
        req["op"] = json!("automationFacts");
        self.call(req).await
    }

    /// One automation email built (`marketingEmail`): subject, html, text, headers.
    pub async fn marketing_email(&self, req: Json) -> anyhow::Result<Json> {
        let mut req = req;
        req["op"] = json!("marketingEmail");
        self.call_for(req, 60).await
    }

    /// One automation WhatsApp template body (`marketingWhatsapp`), the exact string to post.
    pub async fn marketing_whatsapp(&self, req: Json) -> anyhow::Result<String> {
        let mut req = req;
        req["op"] = json!("marketingWhatsapp");
        let out = self.call(req).await?;
        Ok(out.get("body").and_then(Json::as_str).unwrap_or("").to_string())
    }

    /// One campaign message built (`marketingMessage`): the email parts, the WhatsApp body, or a skip.
    pub async fn marketing_message(&self, req: Json) -> anyhow::Result<Json> {
        self.call_for(req, 60).await
    }

    /// The WhatsApp Graph payload for one template message.
    #[allow(dead_code)]
    pub async fn whatsapp(&self, template: &str, data: &Json, to: &str, use_text: bool, language: &str) -> anyhow::Result<Json> {
        let out = self
            .call(json!({ "op": "whatsapp", "template": template, "data": data, "to": to, "useTextMessages": use_text, "templateLanguage": language }))
            .await?;
        Ok(out.get("payload").cloned().unwrap_or(Json::Null))
    }

    /// `JSON.stringify(buildPayload(config, { to: { phone }, template, data }, to))`: the exact
    /// body `WhatsappChannel.send` posts.
    pub async fn whatsapp_body(&self, template: &str, data: &Json, phone: &str, to: &str, use_text: bool, language: &str) -> anyhow::Result<String> {
        let out = self
            .call(json!({ "op": "whatsapp", "template": template, "data": data, "phone": phone, "to": to, "useTextMessages": use_text, "templateLanguage": language }))
            .await?;
        Ok(out.get("body").and_then(Json::as_str).unwrap_or("").to_string())
    }

    /// `parseReturnPolicy(raw)`: `enabled && showLink !== false` (the zod schema stays in TS).
    pub async fn returns_link(&self, raw: Option<&Json>) -> anyhow::Result<bool> {
        let out = self.call(json!({ "op": "returnsLink", "raw": raw.cloned().unwrap_or(Json::Null) })).await?;
        Ok(out.get("show").and_then(Json::as_bool).unwrap_or(false))
    }

    /// Installed apps' links and files for one order email (`appEmailExtras` in TS: the
    /// Affiliates invite, the GST invoices links and PDFs). Files come back base64.
    pub async fn email_extras(&self, store: &str, order: &str, template: &str, storefront: Option<&str>) -> anyhow::Result<(Vec<Json>, Vec<crate::ses::Attachment>)> {
        let out = self.call(json!({ "op": "emailExtras", "storeId": store, "orderId": order, "template": template, "storefrontUrl": storefront })).await?;
        let links = out.get("links").and_then(Json::as_array).cloned().unwrap_or_default();
        let files = out
            .get("attachments")
            .and_then(Json::as_array)
            .map(|a| {
                a.iter()
                    .map(|f| {
                        let s = |k: &str| f.get(k).and_then(Json::as_str).unwrap_or("").to_string();
                        crate::ses::Attachment { filename: s("filename"), content_type: s("contentType"), content_base64: s("content") }
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok((links, files))
    }

    /// Runs one app's job in the TS plugin host (`dispatchAppJob`), as the TS worker does;
    /// `ran` is false when the store does not have the app (or the app has no such job).
    pub async fn app_job(&self, store: &str, plugin: &str, name: &str, data: Json) -> anyhow::Result<bool> {
        let out = self.call(json!({ "op": "appJob", "storeId": store, "pluginId": plugin, "name": name, "data": data })).await?;
        Ok(out.get("ran").and_then(Json::as_bool).unwrap_or(false))
    }

    /// The member report's words (`composeReport`) from the period's labels and the figures.
    pub async fn compose_report(&self, period: &Json, figures: &Json, admin_url: &str) -> anyhow::Result<Json> {
        let out = self.call(json!({ "op": "composeReport", "period": period, "figures": figures, "adminUrl": admin_url })).await?;
        Ok(out.get("report").cloned().unwrap_or(Json::Null))
    }

    /// One of the queue workers' TS parts (`notificationJob`, `giftCards`, `notificationDeliver`,
    /// `pushMessage`, `webPushRequest`, `inboxTemplate`, `pixelSend`, `channelSync`; see
    /// render/render.ts): the request as given, the whole answer back, `secs` to wait.
    pub async fn queue_op(&self, req: Json, secs: u64) -> anyhow::Result<Json> {
        self.call_for(req, secs).await
    }

    /// Messages a merchant can switch off (`messageSwitchable`).
    pub async fn switchable(&self) -> anyhow::Result<Vec<String>> {
        let out = self.call(json!({ "op": "switchable" })).await?;
        Ok(out.get("templates").and_then(Json::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default())
    }
}
