//! A guest page is a raw WebKit view, never a Tauri webview. It has neither Ghost's
//! IPC scripts nor its cookie store. Only the trusted parent can place or query it.
use block2::DynBlock;
use objc2::{
    define_class, msg_send,
    rc::Retained,
    runtime::{NSObject, ProtocolObject},
    MainThreadOnly,
};
use objc2_foundation::{
    MainThreadMarker, NSError, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString, NSURLRequest,
    NSURL,
};
use objc2_web_kit::{
    WKNavigation, WKNavigationAction, WKNavigationActionPolicy, WKNavigationDelegate, WKWebView,
    WKWebViewConfiguration, WKWebsiteDataStore,
};
use serde_json::{json, Value};
use std::{cell::RefCell, collections::HashMap};

fn destination(raw: &str) -> Option<tauri::Url> {
    let url = tauri::Url::parse(raw).ok()?;
    let host = url.host_str()?.trim_end_matches('.');
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || !host.contains('.')
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.parse::<std::net::IpAddr>().is_ok()
        || host.starts_with('[')
    {
        return None;
    }
    Some(url)
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = RefCell<Option<String>>]
    struct GhostGuestPolicy;
    unsafe impl NSObjectProtocol for GhostGuestPolicy {}
    unsafe impl WKNavigationDelegate for GhostGuestPolicy {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn decide(&self, view: &WKWebView, action: &WKNavigationAction, reply: &DynBlock<dyn Fn(WKNavigationActionPolicy)>) {
            use objc2::DefinedClass;
            let request = unsafe { action.request() };
            let allowed = request.URL().and_then(|u| u.absoluteString()).and_then(|s| destination(&s.to_string())).is_some();
            let target = unsafe { action.targetFrame() };
            let top = target.as_ref().is_none_or(|f| unsafe { f.isMainFrame() });
            if top {
                self.ivars().replace((!allowed).then(|| "공개 HTTPS 웹 주소만 열 수 있습니다.".to_string()));
            }
            reply.call((if allowed && target.is_some() { WKNavigationActionPolicy::Allow } else { WKNavigationActionPolicy::Cancel },));
            if allowed && target.is_none() { unsafe { view.loadRequest(&request); } }
        }
        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn failed(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>, error: &NSError) {
            use objc2::DefinedClass;
            if error.code() != -999 { self.ivars().replace(Some(error.localizedDescription().to_string())); }
        }
    }
);

struct Tab {
    view: Retained<WKWebView>,
    policy: Retained<GhostGuestPolicy>,
}
impl Drop for Tab {
    fn drop(&mut self) {
        unsafe {
            self.view.setNavigationDelegate(None);
            self.view.stopLoading();
        }
        self.view.removeFromSuperview();
    }
}
struct Deck {
    store: Retained<WKWebsiteDataStore>,
    tabs: HashMap<String, Tab>,
}
thread_local! {
    static DECKS: RefCell<HashMap<String, Deck>> = RefCell::new(HashMap::new());
}

pub fn discard(label: &str) {
    DECKS.with_borrow_mut(|decks| {
        decks.remove(label);
    });
}

// A focused guest receives keys before the React workspace. Only handle browser
// shortcuts for that guest, never typing in the conversation or other apps.
pub fn install_shortcuts(app: tauri::AppHandle) {
    use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags as Flags, NSView};
    use tauri::Manager;
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let handler = block2::RcBlock::new(move |ptr: std::ptr::NonNull<NSEvent>| {
        let event = unsafe { ptr.as_ref() };
        let flags = event.modifierFlags();
        if !flags.contains(Flags::Command)
            || flags.intersects(Flags::Option | Flags::Control | Flags::Shift)
        {
            return ptr.as_ptr();
        }
        let Some(window) = event.window(mtm) else {
            return ptr.as_ptr();
        };
        let Some(focus) = window.firstResponder() else {
            return ptr.as_ptr();
        };
        let Some(view) = focus.downcast_ref::<NSView>() else {
            return ptr.as_ptr();
        };
        let label = DECKS.with(|all| {
            all.try_borrow().ok()?.iter().find_map(|(name, deck)| {
                deck.tabs
                    .values()
                    .any(|tab| !tab.view.isHidden() && view.isDescendantOf(&tab.view))
                    .then(|| name.clone())
            })
        });
        let Some(shell) = label.and_then(|name| app.get_webview_window(&name)) else {
            return ptr.as_ptr();
        };
        let key = event
            .charactersIgnoringModifiers()
            .map(|s| s.to_string())
            .unwrap_or_default();
        if !matches!(
            key.as_str(),
            "l" | "t" | "w" | "r" | "[" | "]" | "=" | "-" | "0"
        ) {
            return ptr.as_ptr();
        }
        if matches!(key.as_str(), "l" | "t" | "w") {
            if let Some(parent) = DECKS.with_borrow(|all| {
                all.get(shell.label())
                    .and_then(|deck| deck.tabs.values().next())
                    .and_then(|tab| unsafe { tab.view.superview() })
            }) {
                window.makeFirstResponder(Some(&parent));
            }
        }
        let _ = shell.eval(format!(
            "window.dispatchEvent(new CustomEvent('ghost:browser-key',{{detail:'{key}'}}))"
        ));
        std::ptr::null_mut()
    });
    // AppKit retains the local monitor for the lifetime of this process.
    unsafe {
        let _ =
            NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::KeyDown, &handler);
    }
}

fn operate(
    owner: String,
    parent: &WKWebView,
    key: &str,
    action: &str,
    url: Option<&str>,
    rect: Option<[f64; 4]>,
) -> Result<Value, String> {
    #[cfg(cef_test)]
    if owner == "main" {
        unsafe extern "C" {
            fn ghost_cef_mount(view: *const WKWebView, x: f64, y: f64, w: f64, h: f64) -> bool;
            fn ghost_cef_hide();
        }
        if action == "show" {
            let [x, y, w, h] = rect.ok_or("Missing viewport")?;
            if !unsafe { ghost_cef_mount(parent, x, y, w, h) } {
                return Err("CEF failed".into());
            }
        } else if matches!(action, "hide" | "dispose" | "close") {
            unsafe {
                ghost_cef_hide();
            }
        }
        return Ok(
            json!({"title":"Chromium test","url":"about:blank","loading":false,"back":false,"forward":false,"error":null}),
        );
    }
    let mtm = MainThreadMarker::new().ok_or("WebKit requires the main thread")?;
    DECKS.with_borrow_mut(|decks| apply(decks, owner, parent, key, action, url, rect, mtm))
}

#[allow(clippy::too_many_arguments)]
fn apply(
    decks: &mut HashMap<String, Deck>,
    owner: String,
    parent: &WKWebView,
    key: &str,
    action: &str,
    url: Option<&str>,
    rect: Option<[f64; 4]>,
    mtm: MainThreadMarker,
) -> Result<Value, String> {
    use objc2::DefinedClass;
    if action == "dispose" {
        decks.remove(&owner);
        return Ok(Value::Null);
    }
    let deck = decks.entry(owner).or_insert_with(|| Deck {
        store: unsafe { WKWebsiteDataStore::nonPersistentDataStore(mtm) },
        tabs: HashMap::new(),
    });
    if action == "close" {
        deck.tabs.remove(key);
        return Ok(Value::Null);
    }
    if action == "hide" {
        for tab in deck.tabs.values() {
            tab.view.setHidden(true);
        }
        return Ok(Value::Null);
    }
    let target = if action == "open" {
        Some(destination(url.unwrap_or_default()).ok_or("공개 HTTPS 웹 주소만 열 수 있습니다.")?)
    } else {
        None
    };
    if target.is_some() && !deck.tabs.contains_key(key) {
        if deck.tabs.len() >= 12 {
            return Err("탭을 하나 닫아 주세요.".into());
        }
        // SAFETY: all WebKit objects live on the UI thread. The delegate is weak in WebKit,
        // so retain it next to the view until the view is explicitly detached.
        unsafe {
            let config = WKWebViewConfiguration::new(mtm);
            config.setWebsiteDataStore(&deck.store);
            let view = WKWebView::initWithFrame_configuration(
                WKWebView::alloc(mtm),
                NSRect::ZERO,
                &config,
            );
            let policy: Retained<GhostGuestPolicy> = msg_send![
                super(GhostGuestPolicy::alloc(mtm).set_ivars(RefCell::new(None))),
                init
            ];
            view.setNavigationDelegate(Some(ProtocolObject::from_ref(&*policy)));
            view.setAllowsBackForwardNavigationGestures(true);
            view.setHidden(true);
            parent.addSubview(&view);
            deck.tabs.insert(key.into(), Tab { view, policy });
        }
    }
    let tab = deck.tabs.get(key).ok_or("열린 탭이 없습니다.")?;
    let view = &tab.view;
    if action == "show" {
        let [x, y, w, h] = rect.ok_or("화면 범위가 없습니다.")?;
        let size = parent.bounds().size;
        if ![x, y, w, h].iter().all(|v| v.is_finite() && *v >= 0.)
            || w < 1.
            || h < 1.
            || x + w > size.width + 1.
            || y + h > size.height + 1.
        {
            view.setHidden(true);
            return Err("화면 크기를 확인할 수 없습니다.".into());
        }
        for (id, other) in &deck.tabs {
            other.view.setHidden(id != key);
        }
        let top = if parent.isFlipped() {
            y
        } else {
            size.height - y - h
        };
        view.setFrame(NSRect::new(NSPoint::new(x, top), NSSize::new(w, h)));
    }
    unsafe {
        match action {
            "open" => {
                let nsurl = NSURL::URLWithString(&NSString::from_str(target.unwrap().as_str()))
                    .ok_or("주소 오류")?;
                view.loadRequest(&NSURLRequest::requestWithURL(&nsurl));
            }
            "back" => {
                view.goBack();
            }
            "forward" => {
                view.goForward();
            }
            "reload" => {
                tab.policy.ivars().replace(None);
                view.reload();
            }
            "stop" => view.stopLoading(),
            "larger" => view.setPageZoom((view.pageZoom() + 0.1).min(3.0)),
            "smaller" => view.setPageZoom((view.pageZoom() - 0.1).max(0.5)),
            "actual" => view.setPageZoom(1.0),
            "show" | "status" => (),
            _ => return Err("지원하지 않는 동작입니다.".into()),
        }
        Ok(
            json!({"title":view.title().map(|s|s.to_string()), "url":view.URL().and_then(|u|u.absoluteString()).map(|s|s.to_string()),
                "back":view.canGoBack(), "forward":view.canGoForward(), "loading":view.isLoading(), "error":*tab.policy.ivars().borrow()}),
        )
    }
}

#[tauri::command]
pub async fn browser_tab(
    window: tauri::WebviewWindow,
    key: String,
    action: String,
    url: Option<String>,
    rect: Option<[f64; 4]>,
) -> Result<Value, String> {
    if key.len() > 64 || url.as_ref().is_some_and(|s| s.len() > 8192) {
        return Err("주소가 너무 깁니다.".into());
    }
    let owner = window.label().to_owned();
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    window
        .with_webview(move |webview| {
            // Tauri's macOS PlatformWebview::inner points at the live parent WKWebView for this callback.
            let parent = unsafe { &*webview.inner().cast::<WKWebView>() };
            let _ = tx.try_send(operate(owner, parent, &key, &action, url.as_deref(), rect));
        })
        .map_err(|e| e.to_string())?;
    rx.recv().await.ok_or("브라우저 연결이 끊겼습니다.")?
}

#[cfg(test)]
mod tests {
    use super::destination;
    #[test]
    fn guest_does_not_load_host_or_privileged_schemes() {
        assert!(destination("https://example.org/path?q=1").is_some());
        for blocked in [
            "http://127.0.0.1:62062",
            "https://127.1",
            "https://[::1]",
            "https://ghost.localhost",
            "file:///tmp/test",
            "tauri://localhost",
            "javascript:alert(1)",
            "https://user:pass@example.org",
        ] {
            assert!(destination(blocked).is_none());
        }
    }
}
