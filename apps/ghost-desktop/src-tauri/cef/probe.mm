#include "include/capi/cef_app_capi.h"
#include "include/capi/cef_browser_capi.h"
#include "include/capi/cef_client_capi.h"
#include "include/capi/cef_devtools_message_observer_capi.h"
#include "include/cef_api_hash.h"
#include "include/cef_application_mac.h"
#include "include/cef_sandbox_mac.h"
#import <Cocoa/Cocoa.h>
#include <atomic>
#include <dlfcn.h>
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

static cef_browser_t *page;
static NSView *container;
static NSTimer *pump;
static bool ready;
extern "C" bool ghost_cef_start() {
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
  const char *flags[] = {"Ghost",
                         "--remote-debugging-pipe",
                         "--disable-background-networking",
                         "--host-resolver-rules=MAP * ~NOTFOUND",
                         "--proxy-server=http://127.0.0.1:1",
                         "--proxy-bypass-list=<-loopback>"};
  cef_main_args_t args = {6, const_cast<char **>(flags)};
  cef_settings_t settings = {};
  settings.external_message_pump = 1;
  settings.size = sizeof(settings);
  settings.root_cache_path = str([NSTemporaryDirectory()
      stringByAppendingPathComponent:NSUUID.UUID.UUIDString]);
  settings.browser_subprocess_path =
      str([path stringByAppendingPathComponent:
                    @"Probe Helper.app/Contents/MacOS/Probe Helper"]);
  if (!load(cef_initialize)(&args, &settings, nullptr, nullptr))
    return false;
  auto tick = load(cef_do_message_loop_work);
  pump = [NSTimer timerWithTimeInterval:0.01
                                repeats:YES
                                  block:^(NSTimer *) {
                                    tick();
                                  }];
  [[NSRunLoop mainRunLoop] addTimer:pump forMode:NSRunLoopCommonModes];
  ready = true;
  return true;
}
extern "C" bool ghost_cef_mount(NSView *parent, double x, double y, double w,
                                double h) {
  if (![NSThread isMainThread] || !ready)
    return false;
  NSRect rect = NSMakeRect(
      x, parent.isFlipped ? y : parent.bounds.size.height - y - h, w, h);
  if (container) {
    container.frame = rect;
    container.hidden = NO;
    return true;
  }
  container = [[NSView alloc] initWithFrame:rect];
  [parent addSubview:container];
  cef_window_info_t info = {};
  info.size = sizeof(info);
  info.parent_view = (__bridge void *)container;
  info.bounds = {0, 0, (int)w, (int)h};
  info.runtime_style = CEF_RUNTIME_STYLE_ALLOY;
  cef_browser_settings_t bs = {};
  bs.size = sizeof(bs);
  auto client = new Ref<cef_client_t>();
  auto url = str(@"data:text/html,<title>Ghost check</title><input id='draft' "
                 @"value='native draft'><h1>Embedded page</h1>");
  page = load(cef_browser_host_create_browser_sync)(&info, &client->c, &url,
                                                    &bs, nullptr, nullptr);
  if (!page)
    return false;
  auto host = page->get_host(page);
  NSView *view = (__bridge NSView *)host->get_window_handle(host);
  view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  host->base.release(&host->base);
  return true;
}
extern "C" void ghost_cef_hide() { container.hidden = YES; }
#endif
