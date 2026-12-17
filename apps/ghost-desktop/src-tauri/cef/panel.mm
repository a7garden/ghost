#include "include/capi/cef_app_capi.h"
#include "include/capi/cef_browser_capi.h"
#include "include/capi/cef_client_capi.h"
#include "include/capi/cef_devtools_message_observer_capi.h"
#include "include/capi/cef_display_handler_capi.h"
#include "include/capi/cef_life_span_handler_capi.h"
#include "include/capi/cef_load_handler_capi.h"
#include "include/capi/cef_request_handler_capi.h"
#include "include/cef_api_hash.h"
#include "include/cef_application_mac.h"
#include "include/cef_sandbox_mac.h"
#import <Cocoa/Cocoa.h>
#include <atomic>
#include <dlfcn.h>
#include <map>
#include <string>
static void *dll;
#define load(sym) ((decltype(&sym))dlsym(dll, #sym))
static void setup(NSString *framework) {
  dll = dlopen(
      [[framework stringByAppendingPathComponent:@"Chromium Embedded Framework"]
          fileSystemRepresentation],
      RTLD_NOW | RTLD_LOCAL | RTLD_FIRST);
  if (!dll) {
    fprintf(stderr, "%s\n", dlerror());
    exit(1);
  }
  if (strcmp(load(cef_api_hash)(CEF_API_VERSION, 0), CEF_API_HASH_PLATFORM) !=
      0)
    abort();
}
#ifdef HELPER
int main(int argc, char **argv) {
  auto sandbox = cef_scoped_sandbox_initialize(argc, argv);
  if (!sandbox)
    return 2;
  @autoreleasepool {
    setup([[[NSBundle mainBundle].bundlePath stringByDeletingLastPathComponent]
        stringByAppendingPathComponent:
            @"Chromium Embedded Framework.framework"]);
    cef_main_args_t args = {argc, argv};
    int status = load(cef_execute_process)(&args, nullptr, nullptr);
    cef_scoped_sandbox_destroy(sandbox);
    return status;
  }
}
#else

#include "message_pump.h"
#import <WebKit/WKWebView.h>
#include <objc/runtime.h>
static BOOL sending;
static IMP previous;
static void dispatch(NSApplication *app, SEL cmd, NSEvent *event) {
  CefScopedSendingEvent scope;
  ((void (*)(id, SEL, NSEvent *))previous)(app, cmd, event);
}
static cef_string_t str(NSString *s) {
  cef_string_t out = {};
  load(cef_string_utf8_to_utf16)(s.UTF8String, strlen(s.UTF8String), &out);
  return out;
}
template <class T> struct Ref {
  T c = {};
  std::atomic_int refs{1};
  Ref() {
    c.base.size = sizeof(T);
    c.base.add_ref = [](cef_base_ref_counted_t *p) { ++((Ref *)p)->refs; };
    c.base.release = [](cef_base_ref_counted_t *p) -> int {
      auto r = (Ref *)p;
      if (--r->refs)
        return 0;
      delete r;
      return 1;
    };
    c.base.has_one_ref = [](cef_base_ref_counted_t *p) -> int {
      return ((Ref *)p)->refs == 1;
    };
    c.base.has_at_least_one_ref = [](cef_base_ref_counted_t *p) -> int {
      return ((Ref *)p)->refs > 0;
    };
  }
};

struct Tab {
  cef_browser_t *page;
  NSView *container;
  std::string title;
};
static std::map<std::string, Tab> tabs;
static NSString *stringOf(const cef_string_t *value) {
  if (!value || !value->str)
    return @"";
  return [NSString stringWithCharacters:(const unichar *)value->str
                                 length:value->length];
}
static NSString *consume(cef_string_userfree_t value) {
  auto s = stringOf(value);
  if (value)
    load(cef_string_userfree_utf16_free)(value);
  return s;
}
// CEF transfers a reference to each ref-counted callback argument.
template <typename T> static void releaseRef(T *object) {
  if (object)
    object->base.release(&object->base);
}
// Only invalidate the visible panel. Guest-controlled titles and addresses
// never become script; the owning WebView reads them via browser_tab.
static void notifyStatus(const Tab &tab) {
  static bool queued = false;
  if (queued || tab.container.hidden)
    return;
  queued = true;
  dispatch_async(dispatch_get_main_queue(), ^{
    queued = false;
    for (const auto &[_, current] : tabs) {
      if (current.container.hidden)
        continue;
      WKWebView *owner = (WKWebView *)current.container.superview;
      [owner evaluateJavaScript:@"window.dispatchEvent(new Event('ghost:browser-status'));void 0"
              completionHandler:nil];
      break;
    }
  });
}

static Tab *findTab(cef_browser_t *browser) {
  const int id = browser->get_identifier(browser);
  for (auto &[_, tab] : tabs)
    if (tab.page->get_identifier(tab.page) == id)
      return &tab;
  return nullptr;
}

static cef_client_t *clientForPage() {
  auto client = new Ref<cef_client_t>();
  client->c.get_life_span_handler = [](cef_client_t *) {
    auto handler = new Ref<cef_life_span_handler_t>();
    // The NSWindow is Ghost's, never let a tab send performClose: to it.
    handler->c.do_close = [](cef_life_span_handler_t *,
                             cef_browser_t *browser) -> int {
      auto host = browser->get_host(browser);
      NSView *view = (__bridge NSView *)host->get_window_handle(host);
      [view removeFromSuperview];
      releaseRef(host);
      releaseRef(browser);
      return 1;
    };
    handler->c.on_before_popup =
        [](cef_life_span_handler_t *, cef_browser_t *browser,
           cef_frame_t *frame, int, const cef_string_t *url,
           const cef_string_t *, cef_window_open_disposition_t, int gesture,
           const cef_popup_features_t *, cef_window_info_t *, cef_client_t **,
           cef_browser_settings_t *, cef_dictionary_value_t **, int *) -> int {
      if (gesture && [stringOf(url) hasPrefix:@"https://"])
        frame->load_url(frame, url);
      releaseRef(frame);
      releaseRef(browser);
      return 1;
    };
    return &handler->c;
  };
  client->c.get_request_handler = [](cef_client_t *) {
    auto handler = new Ref<cef_request_handler_t>();
    handler->c.on_before_browse = [](cef_request_handler_t *,
                                     cef_browser_t *browser, cef_frame_t *frame,
                                     cef_request_t *request, int, int) -> int {
      auto url = consume(request->get_url(request));
      releaseRef(request);
      releaseRef(frame);
      releaseRef(browser);
      return !([url hasPrefix:@"https://"] || [url hasPrefix:@"http://"] ||
               [url isEqual:@"about:blank"] || [url hasPrefix:@"about:blank#"]);
    };
    return &handler->c;
  };
  client->c.get_load_handler = [](cef_client_t *) {
    auto handler = new Ref<cef_load_handler_t>();
    handler->c.on_loading_state_change =
        [](cef_load_handler_t *, cef_browser_t *b, int, int, int) {
          if (auto tab = findTab(b))
            notifyStatus(*tab);
          releaseRef(b);
        };
    return &handler->c;
  };
  client->c.get_display_handler = [](cef_client_t *) {
    auto handler = new Ref<cef_display_handler_t>();
    handler->c.on_title_change = [](cef_display_handler_t *, cef_browser_t *b,
                                    const cef_string_t *title) {
      if (auto tab = findTab(b)) {
        tab->title = stringOf(title).UTF8String ?: "";
        notifyStatus(*tab);
      }
      releaseRef(b);
    };
    handler->c.on_address_change = [](cef_display_handler_t *, cef_browser_t *b,
                                      cef_frame_t *frame, const cef_string_t *) {
      if (frame && frame->is_main(frame)) {
        if (auto tab = findTab(b))
          notifyStatus(*tab);
      }
      releaseRef(frame);
      releaseRef(b);
    };
    return &handler->c;
  };
  return &client->c;
}
// The embedded CEF runtime, like NSApp, lives for the process lifetime.
static MessagePump *pump;
static cef_app_t *browserApp() {
  auto app = new Ref<cef_app_t>();
  app->c.get_browser_process_handler = [](cef_app_t *) {
    auto handler = new Ref<cef_browser_process_handler_t>();
    handler->c.on_schedule_message_pump_work =
        [](cef_browser_process_handler_t *, int64_t delayMs) {
          pump->schedule(delayMs);
        };
    return &handler->c;
  };
  return &app->c;
}
static bool ready;
extern "C" bool ghost_cef_start(const char *proxy) {
  if (ready)
    return true;
  Class cls = object_getClass(NSApp);
  class_addMethod(cls, @selector(isHandlingSendEvent),
                  imp_implementationWithBlock(^BOOL(id) {
                    return sending;
                  }),
                  "B@:");
  class_addMethod(cls, @selector(setHandlingSendEvent:),
                  imp_implementationWithBlock(^(id, BOOL v) {
                    sending = v;
                  }),
                  "v@:B");
  class_addProtocol(cls, @protocol(CefAppProtocol));
  auto method = class_getInstanceMethod(cls, @selector(sendEvent:));
  previous = method_getImplementation(method);
  class_replaceMethod(cls, @selector(sendEvent:), (IMP)dispatch,
                      method_getTypeEncoding(method));
  auto path = NSBundle.mainBundle.privateFrameworksPath;
  setup([path
      stringByAppendingPathComponent:@"Chromium Embedded Framework.framework"]);
  // No local debugging port. Descriptors 3/4 are the harness's private pipe.
  std::string server = std::string("--proxy-server=") + proxy;
  const char *flags[] = {
      "Ghost", "--remote-debugging-pipe", "--disable-background-networking",
      // Incognito RequestContext only (cache_path is empty). Never read the
      // personal Chromium Safe Storage item or enable persistent credentials.
      "--use-mock-keychain", "--disable-save-password-bubble",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
      server.c_str(),
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--proxy-bypass-list=<-loopback>"};
  cef_main_args_t args = {9, const_cast<char **>(flags)};
  cef_settings_t settings = {};
  settings.external_message_pump = 1;
  settings.size = sizeof(settings);
  settings.root_cache_path = str([NSTemporaryDirectory()
      stringByAppendingPathComponent:NSUUID.UUID.UUIDString]);
  settings.browser_subprocess_path =
      str([path stringByAppendingPathComponent:
                    @"Ghost Helper.app/Contents/MacOS/Ghost Helper"]);
  pump = new MessagePump(load(cef_do_message_loop_work));
  // As with create_browser_sync below, the C API takes the reference.
  if (!load(cef_initialize)(&args, &settings, browserApp(), nullptr))
    return false;
  pump->schedule(0);
  pump->start();
  ready = true;
  return true;
}
extern "C" bool ghost_cef_focus(NSView *view, bool move) {
  for (auto &[_, tab] : tabs) {
    if (tab.container.hidden || ![view isDescendantOf:tab.container])
      continue;
    if (move)
      [view.window makeFirstResponder:tab.container.superview];
    return true;
  }
  return false;
}
extern "C" void ghost_cef_disconnect() {
  dispatch_async(dispatch_get_main_queue(), ^{
    auto retired = std::move(tabs);
    tabs.clear();
    for (auto &[_, tab] : retired) {
      [tab.container removeFromSuperview];
      if (tab.page->is_valid(tab.page)) {
        auto host = tab.page->get_host(tab.page);
        host->close_browser(host, 1);
        releaseRef(host);
      }
      releaseRef(tab.page);
      [tab.container release];
    }
  });
}
extern "C" void ghost_cef_hide() {
  for (auto &[_, tab] : tabs)
    tab.container.hidden = YES;
}
extern "C" const char *ghost_cef_action(NSView *parent, const char *key,
                                        const char *action, double x, double y,
                                        double w, double h) {
  if (!ready || ![NSThread isMainThread])
    return nullptr;
  std::string op(action);
  if (op == "prepare" && !tabs.count(key)) {
    if (tabs.size() >= 12)
      return nullptr;
    auto container = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 800, 600)];
    container.hidden = YES;
    [parent addSubview:container];
    cef_window_info_t info = {};
    info.size = sizeof(info);
    info.parent_view = (__bridge void *)container;
    info.bounds = {0, 0, 800, 600};
    info.runtime_style = CEF_RUNTIME_STYLE_ALLOY;
    cef_browser_settings_t bs = {};
    bs.size = sizeof(bs);
    auto client = clientForPage();
    auto url = str([NSString stringWithFormat:@"about:blank#%s", key]);
    auto page = load(cef_browser_host_create_browser_sync)(
        &info, client, &url, &bs, nullptr, nullptr);
    // create_browser_sync takes ownership of the client reference.
    if (url.dtor)
      url.dtor(url.str);
    if (!page) {
      [container removeFromSuperview];
      [container release];
      return nullptr;
    }
    auto host = page->get_host(page);
    NSView *view = (__bridge NSView *)host->get_window_handle(host);
    view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    host->base.release(&host->base);
    tabs.emplace(key, Tab{page, container, {}});
  }
  if (!tabs.count(key))
    return nullptr;
  auto &tab = tabs.at(key);
  auto page = tab.page;
  if (op == "close") {
    auto container = tab.container;
    tabs.erase(key);
    [container removeFromSuperview];
    auto host = page->get_host(page);
    host->close_browser(host, 1);
    host->base.release(&host->base);
    page->base.release(&page->base);
    [container release];
    return "null";
  }
  if (!page->is_valid(page))
    return nullptr;
  if (op == "show") {
    for (auto &[k, other] : tabs)
      if (k != key)
        other.container.hidden = YES;
    tab.container.frame = NSMakeRect(
        x, parent.isFlipped ? y : parent.bounds.size.height - y - h, w, h);
    tab.container.hidden = NO;
  } else if (op == "back")
    page->go_back(page);
  else if (op == "forward")
    page->go_forward(page);
  else if (op == "reload")
    page->reload(page);
  else if (op == "stop")
    page->stop_load(page);
  else if (op == "larger" || op == "smaller" || op == "actual") {
    auto host = page->get_host(page);
    host->set_zoom_level(host, op == "actual"
                                   ? 0
                                   : host->get_zoom_level(host) +
                                         (op == "larger" ? 0.5 : -0.5));
    host->base.release(&host->base);
  } else if (op != "status" && op != "prepare")
    return nullptr;
  auto frame = page->get_main_frame(page);
  NSString *url = frame ? consume(frame->get_url(frame)) : @"";
  if (frame)
    frame->base.release(&frame->base);
  auto data = [NSJSONSerialization dataWithJSONObject:@{
    @"statusEvents" : @YES,
    @"title" : [NSString stringWithUTF8String:tab.title.c_str()] ?: @"",
    @"url" : url,
    @"back" : @(!!page->can_go_back(page)),
    @"forward" : @(!!page->can_go_forward(page)),
    @"loading" : @(!!page->is_loading(page))
  }
                                              options:0
                                                error:nil];
  return [[[NSString alloc] initWithData:data
                                encoding:NSUTF8StringEncoding] autorelease]
      .UTF8String;
}
#endif
