#pragma once

#include <dispatch/dispatch.h>
#include <cstdint>
#include <mutex>

// CEF schedules work from arbitrary threads, including during cef_initialize.
// A single suspended source retains startup requests until the app is ready.
// Main-queue delivery serializes ticks, even when a tick requests more work.
class MessagePump {
  dispatch_source_t timer;
  std::mutex lock;
  bool immediate = false;

public:
  explicit MessagePump(void (*tick)())
      : timer(dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0,
                                     dispatch_get_main_queue())) {
    dispatch_source_set_event_handler(timer, ^{
      {
        std::lock_guard guard(this->lock);
        this->immediate = false;
      }
      tick();
    });
  }

  void start() { dispatch_resume(timer); }

  void schedule(int64_t delayMs) {
    std::lock_guard guard(lock);
    // Coalesce bursts without pushing an already due tick into the future.
    // CEF recomputes its next deadline when we run that tick.
    if (immediate)
      return;
    immediate = delayMs <= 0;
    auto when = immediate ? DISPATCH_TIME_NOW
                          : delayMs > INT64_MAX / NSEC_PER_MSEC
                                ? DISPATCH_TIME_FOREVER
                                : dispatch_time(DISPATCH_TIME_NOW, delayMs * NSEC_PER_MSEC);
    dispatch_source_set_timer(timer, when, DISPATCH_TIME_FOREVER, 0);
  }
};
