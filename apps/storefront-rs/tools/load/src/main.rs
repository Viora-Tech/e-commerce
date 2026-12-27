// Load tool + memory sampler. Usage:
//   load <base_url> <server_pid> <concurrency> <seconds> <label> <path> <host>
// (step 1 copy: fixed path + Host header instead of the product handles)
// 1) samples the server's working set (RSS) for 3 s idle,
// 2) runs a 10 s warm-up at the same concurrency (not counted),
// 3) runs the measured load, sampling RSS every 250 ms,
// 4) prints one JSON line with rps, p50/p90/p99 latency, idle/peak/steady RSS (MB).
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

const HANDLES: &[&str] = &[
    "pulsar-hyperion-pro",
    "es-saturn-pro-gaming-mousepad",
    "es-neptune-pro-gaming-mousepad-1",
    "es-mercury-pro-gaming-mousepad",
    "jinsoku-edgeless-speed-mousepad",
    "superglide-glass-mousepad-v2",
    "wraith-ace-series-ravenfall",
    "es2-esports-mousepad-3mm",
];

// Working set of the server process plus all its child processes (Next runs workers).
fn rss_mb(sys: &mut System, pid: Pid) -> f64 {
    sys.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing().with_memory());
    let mut total = 0u64;
    for (p, proc_) in sys.processes() {
        let mut cur = Some(*p);
        let mut hops = 0;
        while let Some(c) = cur {
            if c == pid { total += proc_.memory(); break; }
            cur = sys.process(c).and_then(|x| x.parent());
            hops += 1;
            if hops > 8 { break; }
        }
    }
    total as f64 / 1_048_576.0
}

async fn run(base: &str, conc: usize, secs: u64, path: &str, host: &str) -> (Vec<u32>, u64) {
    let client = reqwest::Client::builder().pool_max_idle_per_host(conc).build().unwrap();
    let stop = Arc::new(AtomicBool::new(false));
    let mut tasks = Vec::new();
    for w in 0..conc {
        let client = client.clone();
        let stop = stop.clone();
        let base = base.to_string();
        let path = path.to_string();
        let host = host.to_string();
        tasks.push(tokio::spawn(async move {
            let mut lat = Vec::with_capacity(100_000);
            let mut errors = 0u64;
            let mut i = w; let _ = HANDLES;
            while !stop.load(Ordering::Relaxed) {
                let url = format!("{}{}", base, path);
                i += 1;
                let t = Instant::now();
                match client.get(&url).header("host", host.as_str()).send().await {
                    Ok(r) if r.status().is_success() => {
                        let _ = r.bytes().await;
                        lat.push(t.elapsed().as_micros() as u32);
                    }
                    other => {
                        if errors == 0 && w == 0 {
                            match other { Ok(r) => eprintln!("non-2xx: {}", r.status()), Err(e) => eprintln!("error: {e:?}") }
                        }
                        errors += 1;
                        // never spin without yielding (a fast-failing request starves the timer)
                        tokio::task::yield_now().await;
                    }
                }
            }
            (lat, errors)
        }));
    }
    tokio::time::sleep(Duration::from_secs(secs)).await;
    stop.store(true, Ordering::Relaxed);
    let mut all = Vec::new();
    let mut errs = 0;
    for t in tasks {
        let (l, e) = t.await.unwrap();
        all.extend(l);
        errs += e;
    }
    (all, errs)
}

fn pct(sorted: &[u32], p: f64) -> f64 {
    if sorted.is_empty() { return 0.0; }
    let idx = ((sorted.len() as f64 - 1.0) * p).round() as usize;
    sorted[idx] as f64 / 1000.0
}

#[tokio::main(worker_threads = 3)]
async fn main() {
    let a: Vec<String> = std::env::args().collect();
    let base = a[1].clone();
    let pid = Pid::from_u32(a[2].parse().unwrap());
    let conc: usize = a[3].parse().unwrap();
    let secs: u64 = a[4].parse().unwrap();
    let label = a.get(5).cloned().unwrap_or_default();
    let path = a.get(6).cloned().unwrap_or_else(|| "/".into());
    let host = a.get(7).cloned().unwrap_or_else(|| "localhost:3100".into());

    let mut sys = System::new();
    let mut idle = Vec::new();
    for _ in 0..12 { idle.push(rss_mb(&mut sys, pid)); tokio::time::sleep(Duration::from_millis(250)).await; }
    let idle_mb = idle.iter().cloned().fold(0.0, f64::max);

    // warm-up (not measured)
    let _ = run(&base, conc, 10, &path, &host).await;

    let done = Arc::new(AtomicBool::new(false));
    let d2 = done.clone();
    let sampler = tokio::spawn(async move {
        let mut s = System::new();
        let mut v = Vec::new();
        while !d2.load(Ordering::Relaxed) {
            v.push(rss_mb(&mut s, pid));
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        v
    });
    let t0 = Instant::now();
    let (mut lat, errs) = run(&base, conc, secs, &path, &host).await;
    let elapsed = t0.elapsed().as_secs_f64();
    done.store(true, Ordering::Relaxed);
    let samples = sampler.await.unwrap();
    lat.sort_unstable();
    let peak = samples.iter().cloned().fold(0.0, f64::max);
    // steady = median of samples from the second half of the run
    let mut half: Vec<f64> = samples[samples.len() / 2..].to_vec();
    half.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let steady = half[half.len() / 2];
    tokio::time::sleep(Duration::from_secs(5)).await;
    let after = rss_mb(&mut sys, pid);
    println!(
        "{{\"label\":\"{}\",\"path\":\"{}\",\"requests\":{},\"errors\":{},\"rps\":{:.0},\"p50_ms\":{:.2},\"p90_ms\":{:.2},\"p99_ms\":{:.2},\"idle_rss_mb\":{:.1},\"peak_rss_mb\":{:.1},\"steady_rss_mb\":{:.1},\"rss_5s_after_mb\":{:.1}}}",
        label, path, lat.len(), errs, lat.len() as f64 / elapsed, pct(&lat, 0.5), pct(&lat, 0.9), pct(&lat, 0.99), idle_mb, peak, steady, after
    );
}
