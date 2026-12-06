// GQ-Client: lightweight seismic client for the gqproxy feed.
// The proxy does all the analysis; this app only renders it and speaks the
// Chinese countdown. No client-side detection, no Java.
mod gq_stream;

use std::fs;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket};
use std::path::PathBuf;
use std::time::{Duration, Instant};

fn extract_host(raw: &str) -> Result<String, String> {
    let (host_port, _) = normalize_server(raw)?;
    if host_port.starts_with('[') {
        if let Some(end) = host_port.find(']') {
            return Ok(host_port[1..end].to_string());
        }
    }
    Ok(host_port
        .rsplit_once(':')
        .map(|(h, _)| h.to_string())
        .unwrap_or(host_port))
}

#[tauri::command]
fn get_live_feed(
    feed: tauri::State<'_, gq_stream::LiveFeedHandle>,
    server: String,
    // i64, not u64: the frontend uses -1 as "send the full station list"
    // (same contract as the browser dev mirror). Tauri deserializes these
    // arguments with serde, and serde rejects -1 for u64 before the command
    // body ever runs — which silently broke the native feed on first poll.
    since_rev: i64,
) -> Result<serde_json::Value, String> {
    let host = extract_host(&server)?;
    feed.ensure_target(&host, 38000);
    Ok(feed.snapshot(since_rev))
}

fn normalize_server(raw: &str) -> Result<(String, String), String> {
    let mut s = raw.trim();
    if let Some(rest) = s.strip_prefix("http://") {
        s = rest;
    } else if let Some(rest) = s.strip_prefix("https://") {
        s = rest;
    }
    s = s.trim_end_matches('/');
    if let Some(rest) = s.strip_suffix("/api/status") {
        s = rest.trim_end_matches('/');
    }
    if s.is_empty() {
        return Err("Dirección de proxy vacía".to_string());
    }
    let has_port = if s.starts_with('[') {
        s.contains("]:")
    } else {
        s.contains(':')
    };
    let host_port = if has_port {
        s.to_string()
    } else {
        format!("{}:8720", s)
    };
    let url = format!("http://{}/api/status", host_port);
    Ok((host_port, url))
}

#[tauri::command]
async fn fetch_status(
    client: tauri::State<'_, reqwest::Client>,
    server: String,
) -> Result<serde_json::Value, String> {
    let (_host_port, url) = normalize_server(&server)?;
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?;
    resp.json::<serde_json::Value>()
        .await
        .map_err(|e| e.to_string())
}

fn lan_broadcast_target() -> Option<SocketAddr> {
    let probe = UdpSocket::bind("0.0.0.0:0").ok()?;
    if probe.connect("192.168.100.1:8730").is_err() && probe.connect("8.8.8.8:80").is_err() {
        return None;
    }
    if let Ok(SocketAddr::V4(v4)) = probe.local_addr() {
        let oct = v4.ip().octets();
        if oct[0] != 127 {
            return Some(SocketAddr::new(
                IpAddr::V4(Ipv4Addr::new(oct[0], oct[1], oct[2], 255)),
                8730,
            ));
        }
    }
    None
}

fn udp_discover_proxy() -> Option<String> {
    let sock = UdpSocket::bind("0.0.0.0:0").ok()?;
    let _ = sock.set_broadcast(true);
    let _ = sock.set_read_timeout(Some(Duration::from_millis(250)));

    let mut targets: Vec<SocketAddr> = vec![
        SocketAddr::new(IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1)), 8730),
        SocketAddr::new(IpAddr::V4(Ipv4Addr::BROADCAST), 8730),
    ];
    if let Some(bcast) = lan_broadcast_target() {
        if !targets.contains(&bcast) {
            targets.push(bcast);
        }
    }

    for target in &targets {
        let _ = sock.send_to(b"VREMDISCOVER", target);
    }

    let deadline = Instant::now() + Duration::from_millis(750);
    let mut buf = [0u8; 256];
    while Instant::now() < deadline {
        match sock.recv_from(&mut buf) {
            Ok((n, addr)) => {
                let reply = String::from_utf8_lossy(&buf[..n]);
                if reply.trim().to_ascii_uppercase().starts_with("GQPROXY") {
                    return Some(addr.ip().to_string());
                }
            }
            Err(_) => {
                // read timeout or transient recv error: keep polling until deadline
            }
        }
    }
    None
}

async fn probe_http_status(client: &reqwest::Client, host_port: &str, timeout: Duration) -> bool {
    let url = format!("http://{}/api/status", host_port);
    match client.get(&url).timeout(timeout).send().await {
        Ok(resp) if resp.status().is_success() => resp.json::<serde_json::Value>().await.is_ok(),
        _ => false,
    }
}

#[tauri::command]
async fn discover_proxy(
    client: tauri::State<'_, reqwest::Client>,
) -> Result<serde_json::Value, String> {
    if probe_http_status(&client, "127.0.0.1:8720", Duration::from_millis(700)).await {
        return Ok(serde_json::json!({
            "found": "127.0.0.1:8720",
            "reachable": true
        }));
    }

    let udp_ip = tauri::async_runtime::spawn_blocking(udp_discover_proxy)
        .await
        .map_err(|e| e.to_string())?;

    if let Some(ip) = udp_ip {
        let host_port = format!("{}:8720", ip);
        if probe_http_status(&client, &host_port, Duration::from_millis(1500)).await {
            return Ok(serde_json::json!({
                "found": host_port,
                "reachable": true
            }));
        }
        return Ok(serde_json::json!({
            "found": host_port,
            "reachable": false,
            "note": format!(
                "Proxy detectado en {} (UDP 8730), pero HTTP :8720 rechazó la conexión (verifica http.host = 0.0.0.0 en config.json del servidor).",
                ip
            )
        }));
    }

    Ok(serde_json::json!({
        "found": null,
        "reachable": false
    }))
}

fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("settings.json"))
}

#[tauri::command]
fn load_settings(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let path = settings_path(&app)?;
    if !path.exists() {
        return Ok(serde_json::json!({}));
    }
    let text = fs::read_to_string(path).map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_settings(app: tauri::AppHandle, settings: serde_json::Value) -> Result<(), String> {
    let path = settings_path(&app)?;
    fs::write(
        path,
        serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let http_client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(2))
        .timeout(Duration::from_secs(4))
        .build()
        .expect("failed to build reqwest client");

    let live_feed = gq_stream::LiveFeedHandle::new();

    tauri::Builder::default()
        .manage(http_client)
        .manage(live_feed)
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            fetch_status,
            load_settings,
            save_settings,
            discover_proxy,
            get_live_feed
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
