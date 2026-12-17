#import <Foundation/Foundation.h>
#include "../src-tauri/cef/message_pump.h"
#include <algorithm>
#include <cassert>
#include <vector>

static int ticks;
static bool running, measuring, waiting;
static double delivered;
static void recordTick() {
  ++ticks;
  if (waiting) {
    delivered = NSProcessInfo.processInfo.systemUptime;
    waiting = false;
    CFRunLoopStop(CFRunLoopGetMain());
  }
}
static MessagePump *pump;
static void tick() {
  assert([NSThread isMainThread] && !running);
  running = true;
  recordTick();
  if (!measuring && ticks == 1)
    pump->schedule(0); // A tick can request another, but must not recurse.
  running = false;
}

static void runFor(double seconds) {
  [[NSRunLoop mainRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:seconds]];
}

static void measure(bool fixed) {
  measuring = true;
  ticks = 0;
  NSTimer *timer = nil;
  if (fixed) {
    timer = [NSTimer timerWithTimeInterval:0.01 repeats:YES block:^(NSTimer *) {
      recordTick();
    }];
    [[NSRunLoop mainRunLoop] addTimer:timer forMode:NSRunLoopCommonModes];
  }
  runFor(1);
  int idle = ticks;
  if (!fixed)
    assert(idle == 0);

  std::vector<double> waits;
  for (int i = 0; i < 200; ++i) {
    runFor((1 + i % 9) * 0.001);
    waiting = true;
    auto start = NSProcessInfo.processInfo.systemUptime;
    if (!fixed)
      pump->schedule(0);
    CFRunLoopRunInMode(kCFRunLoopDefaultMode, 1, false);
    assert(!waiting);
    waits.push_back(1e6 * (delivered - start));
  }
  [timer invalidate];
  std::sort(waits.begin(), waits.end());
  printf("%s: idle ticks/s=%d; request to tick (us) p50=%.1f p95=%.1f\n",
         fixed ? "10ms" : "scheduled", idle, waits[99], waits[189]);
}

int main() {
  @autoreleasepool {
    pump = new MessagePump(tick);
    dispatch_apply(1000, dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^(size_t) {
      pump->schedule(0);
    });
    assert(ticks == 0);
    pump->start();
    runFor(0.1);
    assert(ticks == 2);
    pump->schedule(10000);
    pump->schedule(20);
    runFor(0.1);
    assert(ticks == 3);
    pump->schedule(10000);
    pump->schedule(-1);
    runFor(0.1);
    assert(ticks == 4);
    measure(true);
    measure(false);
  }
}
