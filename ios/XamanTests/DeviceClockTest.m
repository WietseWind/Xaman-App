//
//  DeviceClockTest.m
//  XamanTests
//
//  The two values that JS uses to compare a stored time with the time now (DeviceUtils): the time since
//  the start of the device, and the identity of this run of the device. A real restart of a device is the
//  proof that the identity changes; here: the values exist, are stable, and the clock is the continuous one.
//  Android: android/app/src/test/java/libs/utils/BootIdentityTest.java.
//

#import <XCTest/XCTest.h>
#include <time.h>

#import "../Xaman/Libs/Utils/DeviceUtils.h"

// The methods that React Native makes of the module for JS.
@interface DeviceUtilsModule (Test)
- (void)getElapsedRealtime:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
- (void)getBootId:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
@end

@interface DeviceClockTest : XCTestCase
@end

@implementation DeviceClockTest

- (void)testTheElapsedRealTimeIsTheContinuousClockInWholeSeconds {
  uint64_t before = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) / NSEC_PER_SEC;
  NSNumber *seconds = [DeviceUtilsModule elapsedRealtimeSeconds];
  uint64_t after = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) / NSEC_PER_SEC;
  XCTAssertNotNil(seconds);
  XCTAssertGreaterThan(seconds.unsignedLongLongValue, 0ULL);
  XCTAssertGreaterThanOrEqual(seconds.unsignedLongLongValue, before);
  XCTAssertLessThanOrEqual(seconds.unsignedLongLongValue, after);
}

- (void)testTheElapsedRealTimeCountsSleepToo {
  // the uptime of NSProcessInfo stops while the device sleeps; the continuous clock does not
  uint64_t seconds = [DeviceUtilsModule elapsedRealtimeSeconds].unsignedLongLongValue;
  XCTAssertGreaterThanOrEqual((double)seconds + 1.0, NSProcessInfo.processInfo.systemUptime);
}

- (void)testTheElapsedRealTimeNeverGoesBack {
  uint64_t last = 0;
  for (int i = 0; i < 2000; i++) {
    uint64_t now = [DeviceUtilsModule elapsedRealtimeSeconds].unsignedLongLongValue;
    XCTAssertGreaterThanOrEqual(now, last);
    last = now;
  }
}

- (void)testJsGetsTheSameValueAsAStringOfDigits {
  DeviceUtilsModule *module = [DeviceUtilsModule new];
  __block id answer = nil;
  [module getElapsedRealtime:^(id result) { answer = result; } rejecter:^(NSString *c, NSString *m, NSError *e) {}];
  XCTAssertTrue([answer isKindOfClass:NSString.class]);
  NSString *text = answer;
  XCTAssertGreaterThan(text.length, 0u);
  NSCharacterSet *notDigits = NSCharacterSet.decimalDigitCharacterSet.invertedSet;
  XCTAssertEqual([text rangeOfCharacterFromSet:notDigits].location, (NSUInteger)NSNotFound);
  uint64_t direct = [DeviceUtilsModule elapsedRealtimeSeconds].unsignedLongLongValue;
  XCTAssertLessThanOrEqual(llabs((long long)direct - text.longLongValue), 2LL);
}

- (void)testTheBootSessionIdExistsAndIsStable {
  NSString *first = [DeviceUtilsModule bootSessionId];
  XCTAssertNotNil(first);
  XCTAssertGreaterThanOrEqual(first.length, 8u);
  for (int i = 0; i < 50; i++) {
    XCTAssertEqualObjects([DeviceUtilsModule bootSessionId], first);
  }
}

- (void)testJsGetsTheBootSessionId {
  DeviceUtilsModule *module = [DeviceUtilsModule new];
  __block id answer = nil;
  [module getBootId:^(id result) { answer = result; } rejecter:^(NSString *c, NSString *m, NSError *e) {}];
  XCTAssertEqualObjects(answer, [DeviceUtilsModule bootSessionId]);
}

@end
