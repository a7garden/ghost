//! The shell owns the native child view. Only the local Host has the CDP pipe;
//! neither the web UI nor the page receives its address or the Host credential.
use objc2_web_kit::WKWebView;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    ffi::{c_char, CStr, CString},
    os::{fd::AsRawFd, unix::net::UnixStream},
    sync::{
        atomic::{AtomicBool, Ordering},
        OnceLock,
    },
};

#[derive(Deserialize)]
pub struct Panel {
    path: String,
    proxy: String,
    id: String,
}
static PANEL: OnceLock<Panel> = OnceLock::new();
static LOST: AtomicBool = AtomicBool::new(false);
pub fn lost() -> bool {
    PANEL.get().is_some() && LOST.load(Ordering::Acquire)
}
unsafe extern "C" {
    fn ghost_cef_start(proxy: *const c_char) -> bool;
    fn ghost_cef_action(
        view: *const WKWebView,
        key: *const c_char,
        action: *const c_char,
        x: f64,
        y: f64,
        w: f64,
        h: f64,
    ) -> *const c_char;
    fn ghost_cef_hide();
    fn ghost_cef_disconnect();
}

// Chromium reserves 3 and 4 for --remote-debugging-pipe. Never replace live
// Tauri descriptors. Reserve both before the event loop or fall back to live view.
pub fn prepare() -> Option<Panel> {
    let a = std::fs::File::open("/dev/null").ok()?;
    let b = std::fs::File::open("/dev/null").ok()?;
    if a.as_raw_fd() != 3 || b.as_raw_fd() != 4 {
        return None;
    }
    let root = super::state_root(&super::load_console_config().ok()?);
    let host = super::read_host_file(&root).ok()?;
    let http = reqwest::blocking::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(2))
        .build()
        .ok()?;
    let body = http
        .post(format!("http://127.0.0.1:{}/api/browser/panel", host.port))
        .bearer_auth(host.token)
        .send()
        .ok()?
        .error_for_status()
        .ok()?
        .text()
        .ok()?;
    let panel: Panel = serde_json::from_str(&body).ok()?;
    if !panel.path.starts_with("/tmp/ghost-browser-")
        || panel
            .proxy
            .strip_prefix("http://127.0.0.1:")?
            .parse::<u16>()
            .ok()?
            == 0
    {
        return None;
    }
    let mut host = UnixStream::connect(&panel.path).ok()?;
    // Chromium interprets CDP EOF as a request to quit the entire application.
    // Keep the local end alive while Ghost's normal Host reconnect loop runs.
    let (socket, mut local) = UnixStream::pair().ok()?;
    let mut outgoing = local.try_clone().ok()?;
    let mut sink = host.try_clone().ok()?;
    // SAFETY: these file numbers are our private reservations, still owned here.
    for file in [&a, &b] {
        unsafe {
            let fd = file.as_raw_fd();
            if libc::dup2(socket.as_raw_fd(), fd) < 0
                || libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) < 0
            {
                return None;
            }
        }
    }
    std::mem::forget((a, b));
    std::thread::spawn(move || {
        let _ = std::io::copy(&mut outgoing, &mut sink);
        let _ = std::io::copy(&mut outgoing, &mut std::io::sink());
    });
    std::thread::spawn(move || {
        let _ = std::io::copy(&mut host, &mut local);
        LOST.store(true, Ordering::Release);
        // Only schedules work on the main thread, never touches a view here.
        unsafe {
            ghost_cef_disconnect();
        }
    });
    Some(panel)
}

pub fn start(panel: Panel) {
    let proxy = CString::new(panel.proxy.as_str()).unwrap();
    // AppKit setup, before the first event loop iteration.
    if unsafe { ghost_cef_start(proxy.as_ptr()) } {
        let _ = PANEL.set(panel);
    }
}
pub fn hide() {
    if PANEL.get().is_some() {
        unsafe {
            ghost_cef_hide();
        }
    }
}

pub fn operate(
    parent: &WKWebView,
    key: &str,
    action: &str,
    rect: Option<[f64; 4]>,
) -> Result<Value, String> {
    let panel = PANEL.get().ok_or("Mac 브라우저에 연결하지 못했습니다.")?;
    if lost() {
        return Err("Mac 브라우저 연결이 종료되었습니다. 앱을 다시 열어 주세요.".into());
    }
    if action == "panel" {
        return Ok(json!({"id":panel.id}));
    }
    if action == "hide" || action == "dispose" {
        hide();
        return Ok(Value::Null);
    }
    let [x, y, w, h] = rect.unwrap_or_default();
    if action == "show" {
        let size = parent.bounds().size;
        if ![x, y, w, h].iter().all(|v| v.is_finite() && *v >= 0.)
            || w < 1.
            || h < 1.
            || x + w > size.width + 1.
            || y + h > size.height + 1.
        {
            hide();
            return Err("잘못된 화면 크기입니다.".into());
        }
    }
    if key.len() != 36 || !key.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-') {
        return Err("탭을 찾을 수 없습니다.".into());
    }
    let key = CString::new(key).unwrap();
    let action = CString::new(action).map_err(|_| "잘못된 동작입니다.")?;
    // SAFETY: Tauri's callback runs on the UI thread and keeps the parent alive.
    // Copy the autoreleased JSON before returning from this callback.
    unsafe {
        let result = ghost_cef_action(parent, key.as_ptr(), action.as_ptr(), x, y, w, h);
        if result.is_null() {
            return Err("탭을 열지 못했습니다.".into());
        }
        serde_json::from_slice(CStr::from_ptr(result).to_bytes())
            .map_err(|_| "브라우저 상태를 읽지 못했습니다.".into())
    }
}
