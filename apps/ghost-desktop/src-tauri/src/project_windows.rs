use super::{host_origin_matches, load_host_page, workspace_window_builder, DesktopHost};
use std::{
    borrow::Cow,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent},
    AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WindowEvent,
};

const WINDOW_PREFIX: &str = "project-tab-";
const MAX_ID_LENGTH: usize = 128;
const CLOSE_EVENT: &str =
    "window.dispatchEvent(new Event('ghost:project-window-close', { cancelable: true }));";

/// Tauri's live window registry also records the assignment: the separator in
/// `project-tab-<scope>:<tab>` cannot occur in either ID.
struct ProjectTab<'a> {
    scope_id: &'a str,
    tab_id: &'a str,
}

impl<'a> ProjectTab<'a> {
    fn new(scope_id: &'a str, tab_id: &'a str) -> Result<Self, &'static str> {
        if !valid_scope_id(scope_id) || !valid_tab_id(tab_id) {
            return Err("프로젝트 또는 탭 ID가 올바르지 않습니다.");
        }
        Ok(Self { scope_id, tab_id })
    }

    fn from_label(label: &'a str) -> Option<Self> {
        let (scope_id, tab_id) = label.strip_prefix(WINDOW_PREFIX)?.split_once(':')?;
        Self::new(scope_id, tab_id).ok()
    }

    fn label(&self) -> String {
        format!("{WINDOW_PREFIX}{}:{}", self.scope_id, self.tab_id)
    }

    fn window_url(&self, mut base: Url) -> Url {
        base.set_path("/");
        base.set_query(None);
        base.query_pairs_mut()
            .append_pair("workspace-tab", self.tab_id)
            .append_pair("workspace-project", self.scope_id);
        base.set_fragment(Some(&format!("/scopes/{}", self.scope_id)));
        base
    }

    fn matches_ui(&self, url: &Url) -> bool {
        url.path() == "/"
            && url.query_pairs().eq([
                (Cow::Borrowed("workspace-tab"), Cow::Borrowed(self.tab_id)),
                (
                    Cow::Borrowed("workspace-project"),
                    Cow::Borrowed(self.scope_id),
                ),
            ])
    }
}

fn valid_scope_id(id: &str) -> bool {
    (1..=MAX_ID_LENGTH).contains(&id.len())
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn valid_tab_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit()
            }
        })
}

fn caller_url(window: &WebviewWindow, state: &DesktopHost) -> Result<Url, String> {
    let url = window.url().map_err(|error| error.to_string())?;
    if url.scheme() == "http" && host_origin_matches(&state.origin, &url) {
        Ok(url)
    } else {
        Err("현재 호스트에 연결된 창에서만 프로젝트 탭을 이동할 수 있습니다.".into())
    }
}

fn show_and_focus(window: &WebviewWindow) -> tauri::Result<()> {
    window.unminimize()?;
    window.show()?;
    window.set_focus()
}

fn open(window: &WebviewWindow, tab: &ProjectTab<'_>) -> Result<(), String> {
    let app = window.app_handle();
    let state = app.state::<DesktopHost>();
    if state.exiting.load(Ordering::Acquire) {
        return Err("앱이 종료 중입니다.".into());
    }
    let url = caller_url(window, &state)?;
    let label = tab.label();
    if let Some(existing) = app.get_webview_window(&label) {
        return show_and_focus(&existing).map_err(|error| error.to_string());
    }

    let origin = state.origin.clone();
    let loaded = Arc::new(AtomicBool::new(false));
    let page_loaded = loaded.clone();
    let detached = workspace_window_builder(
        app,
        label,
        WebviewUrl::External(tab.window_url(url)),
        &state.origin,
    )
    .inner_size(900.0, 700.0)
    .min_inner_size(520.0, 480.0)
    .on_navigation(move |url| host_origin_matches(&origin, url))
    .on_new_window(|_, _| NewWindowResponse::Deny)
    .on_page_load(move |_, payload| {
        // On macOS, Started is WebKit's committed navigation. Before that,
        // Wry queues scripts without their response callbacks.
        if payload.event() == PageLoadEvent::Started {
            page_loaded.store(true, Ordering::Release);
        }
    })
    .build()
    .map_err(|error| format!("프로젝트 탭 창을 열지 못했습니다: {error}"))?;
    bind_close_button(&detached, loaded);
    Ok(())
}

fn bind_close_button(window: &WebviewWindow, loaded: Arc<AtomicBool>) {
    let detached = window.clone();
    window.on_window_event(move |event| {
        let WindowEvent::CloseRequested { api, .. } = event else {
            return;
        };
        let state = detached.app_handle().state::<DesktopHost>();
        if state.exiting.load(Ordering::Acquire) || !loaded.load(Ordering::Acquire) {
            return;
        }
        let Some(tab) = ProjectTab::from_label(detached.label()) else {
            return;
        };
        if !caller_url(&detached, &state).is_ok_and(|url| tab.matches_ui(&url)) {
            return;
        }

        let pending = detached.clone();
        // The renderer acknowledges synchronously, then persists the return
        // before invoking its own close command. A failed write leaves it open.
        // If the page loaded without the renderer, there is no listener to ask.
        match detached.eval_with_callback(CLOSE_EVENT, move |unhandled| {
            if unhandled == "true" {
                if let Err(error) = pending.destroy() {
                    eprintln!("[ghost] 프로젝트 탭 창을 닫지 못했습니다: {error}");
                }
            }
        }) {
            Ok(()) => api.prevent_close(),
            Err(error) => eprintln!("[ghost] 프로젝트 탭에 닫기 요청을 보내지 못했습니다: {error}"),
        }
    });
}

#[tauri::command]
pub(super) async fn open_project_tab_window(
    window: WebviewWindow,
    scope_id: String,
    tab_id: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("주 창에서만 프로젝트 탭을 새 창으로 열 수 있습니다.".into());
    }
    ProjectTab::new(&scope_id, &tab_id)?;
    let (sender, mut receiver) = tauri::async_runtime::channel(1);
    let app = window.app_handle().clone();
    app.run_on_main_thread(move || {
        let tab = ProjectTab {
            scope_id: &scope_id,
            tab_id: &tab_id,
        };
        let _ = sender.try_send(open(&window, &tab));
    })
    .map_err(|error| error.to_string())?;
    receiver
        .recv()
        .await
        .ok_or_else(|| "프로젝트 탭 창을 열지 못했습니다.".to_string())?
}

#[tauri::command]
pub(super) fn close_project_tab_window(window: WebviewWindow) -> Result<(), String> {
    ProjectTab::from_label(window.label()).ok_or("이 창은 분리한 프로젝트 탭이 아닙니다.")?;
    caller_url(&window, &window.app_handle().state::<DesktopHost>())?;
    window.destroy().map_err(|error| error.to_string())
}

#[tauri::command]
pub(super) fn focus_project_workspace(
    window: WebviewWindow,
    scope_id: String,
) -> Result<(), String> {
    let tab =
        ProjectTab::from_label(window.label()).ok_or("이 창은 분리한 프로젝트 탭이 아닙니다.")?;
    if tab.scope_id != scope_id {
        return Err("탭이 속한 프로젝트만 주 창에서 열 수 있습니다.".into());
    }
    let app = window.app_handle();
    let state = app.state::<DesktopHost>();
    let mut target = caller_url(&window, &state)?;
    target.set_path("/");
    target.set_query(None);
    target.set_fragment(Some(&format!("/scopes/{}", tab.scope_id)));
    let main = app
        .get_webview_window("main")
        .ok_or("Ghost 창을 찾지 못했습니다.")?;
    if !main.url().is_ok_and(|current| {
        current == target
            || (host_origin_matches(&state.origin, &current) && showing_documents(&current))
    }) {
        main.navigate(target).map_err(|error| error.to_string())?;
    }
    show_and_focus(&main).map_err(|error| error.to_string())
}

/// Raising the main window must not unload a possibly unsaved project document.
fn showing_documents(url: &Url) -> bool {
    url.fragment()
        .and_then(|hash| hash.split_once('?'))
        .is_some_and(|(path, query)| {
            path.starts_with("/scopes/")
                && query.split('&').find_map(|pair| pair.strip_prefix("view=")) == Some("documents")
        })
}

pub(super) fn reconnect(app: &AppHandle, base: &Url) {
    for (label, window) in app.webview_windows() {
        if let Some(tab) = ProjectTab::from_label(&label) {
            if let Err(error) = load_host_page(&window, tab.window_url(base.clone())) {
                eprintln!("[ghost] 프로젝트 탭 창을 다시 연결하지 못했습니다: {error}");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TAB_ID: &str = "a4bdc54d-91a8-48eb-9a02-30aa952ca497";

    #[test]
    fn detached_label_round_trips_to_the_original_host_route() {
        let tab = ProjectTab::new("scope_01", TAB_ID).unwrap();
        let label = tab.label();
        let registered = ProjectTab::from_label(&label).unwrap();
        let base = Url::parse("http://127.0.0.1:5555/?old=query#/home").unwrap();
        let route = registered.window_url(base);
        assert_eq!(
            route.as_str(),
            "http://127.0.0.1:5555/?workspace-tab=a4bdc54d-91a8-48eb-9a02-30aa952ca497&workspace-project=scope_01#/scopes/scope_01"
        );
        assert!(tab.matches_ui(&route));
        assert!(!ProjectTab::new("scope_02", TAB_ID)
            .unwrap()
            .matches_ui(&route));
    }

    #[test]
    fn unregistered_labels_and_route_delimiters_are_rejected() {
        for label in [
            "main",
            "overlay",
            "project-tab-:tab",
            "project-tab-scope:tab:extra",
        ] {
            assert!(ProjectTab::from_label(label).is_none());
        }
        for id in ["", "a/b", "a?b", "a#b", "a&b", "a:b", "%2f", "대화"] {
            assert!(ProjectTab::new(id, TAB_ID).is_err());
            assert!(ProjectTab::new("scope", id).is_err());
        }
        assert!(valid_scope_id(&"a".repeat(MAX_ID_LENGTH)));
        assert!(!valid_scope_id(&"a".repeat(MAX_ID_LENGTH + 1)));
        assert!(!valid_tab_id("a4bdc54d-91a8-48eb-9a02-30aa952ca49z"));
    }

    #[test]
    fn only_the_current_loopback_origin_is_trusted() {
        let origin = Arc::new(std::sync::Mutex::new(Some("http://127.0.0.1:5555".into())));
        let check = |url| host_origin_matches(&origin, &Url::parse(url).unwrap());
        assert!(check("http://127.0.0.1:5555/#/scopes/test"));
        assert!(!check("http://127.0.0.1:5556/"));
        assert!(!check("http://localhost:5555/"));
        assert!(!check("http://owner@127.0.0.1:5555/"));
        assert!(!check("https://127.0.0.1:5555/"));
        assert!(!check("about:blank"));
    }

    #[test]
    fn opening_main_leaves_the_project_document_route_unchanged() {
        let check = |hash| {
            let mut url = Url::parse("http://127.0.0.1:5555/").unwrap();
            url.set_fragment(Some(hash));
            showing_documents(&url)
        };
        assert!(check("/scopes/project?file=notes.md&view=documents"));
        assert!(!check("/scopes/project?view=chat"));
        assert!(!check("/work/item?view=documents"));
    }
}
