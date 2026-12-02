//
//  ScreenFactsTest.m
//  XamanTests
//
//  The screen facts module (docs/screen-facts.md): the conversion of values, the refusals of the read-by-name
//  function, the snapshot, and the layout rules that JS can give.
//  The same rules are checked on Android in android/app/src/test/java/libs/utils/ScreenFactsReaderTest.java.
//

#import <XCTest/XCTest.h>

#import <React/RCTBridge.h>

#import "../Xaman/Libs/Utils/DeviceUtils.h"
#import "../Xaman/Libs/Utils/ScreenFacts/ScreenFactsLayoutRules.h"
#import "../Xaman/Libs/Utils/ScreenFacts/ScreenFactsModule.h"
#import "../Xaman/Libs/Utils/ScreenFacts/ScreenFactsReader.h"
#import "../Xaman/Libs/Utils/ScreenFacts/ScreenFactsSnapshot.h"

// An object with every kind of property and method the reader can meet. Each getter and method counts its calls:
// a refused name must not call anything.
@interface SFTestTarget : NSObject
@property (nonatomic, assign) NSInteger calls;

@property (nonatomic, readonly) NSInteger count;
@property (nonatomic, readonly) NSUInteger unsignedCount;
@property (nonatomic, readonly) int smallCount;
@property (nonatomic, readonly) CGFloat ratio;
@property (nonatomic, readonly) float single;
@property (nonatomic, readonly) CGFloat notANumber;
@property (nonatomic, readonly) CGFloat infinite;
@property (nonatomic, readonly, getter=isEnabled) BOOL enabled;
@property (nonatomic, readonly) NSString *title;
@property (nonatomic, readonly, nullable) NSString *missingTitle;
@property (nonatomic, readonly) NSNumber *boxed;
@property (nonatomic, readonly) CGRect frame;
@property (nonatomic, readonly) CGSize size;
@property (nonatomic, readonly) CGPoint point;
@property (nonatomic, readonly) UIEdgeInsets insets;
@property (nonatomic, readonly) NSDirectionalEdgeInsets directionalInsets;
@property (nonatomic, readonly) CGAffineTransform transform;
@property (nonatomic, readonly) NSOperatingSystemVersion version;

// not value types
@property (nonatomic, readonly) NSObject *child;
@property (nonatomic, readonly) id anything;
@property (nonatomic, readonly) NSArray *list;
@property (nonatomic, readonly) NSDictionary *map;
@property (nonatomic, readonly) Class kind;
@property (nonatomic, readonly) SEL selectorValue;
@property (nonatomic, readonly) void *pointer;
@property (nonatomic, readonly) void (^block)(void);
@property (nonatomic, readonly) NSRange range;

// a getter that raises an exception
@property (nonatomic, readonly) NSInteger broken;
// a property whose getter has a private name
@property (nonatomic, readonly, getter=_secretValue) NSInteger secret;

// methods that are not properties
- (BOOL)fire;
- (NSInteger)answer;
- (NSInteger)valueWith:(NSInteger)value;
- (void)reset;
- (BOOL)becomeActive;
- (NSString *)isNamed;

// public "properties" without a declaration at run time (the OS declares some in a category)
- (BOOL)isReady;
- (BOOL)hasContent;
- (BOOL)isiOSThing;
- (CGFloat)level;
- (void)setLevel:(CGFloat)level;
@end

@implementation SFTestTarget
- (NSInteger)count { self.calls += 1; return -42; }
- (NSUInteger)unsignedCount { self.calls += 1; return 42; }
- (int)smallCount { self.calls += 1; return 7; }
- (CGFloat)ratio { self.calls += 1; return 2.5; }
- (float)single { self.calls += 1; return 0.5f; }
- (CGFloat)notANumber { self.calls += 1; return NAN; }
- (CGFloat)infinite { self.calls += 1; return INFINITY; }
- (BOOL)isEnabled { self.calls += 1; return YES; }
- (NSString *)title { self.calls += 1; return @"a title"; }
- (NSString *)missingTitle { self.calls += 1; return nil; }
- (NSNumber *)boxed { self.calls += 1; return @(12.5); }
- (CGRect)frame { self.calls += 1; return CGRectMake(1, 2, 3, 4); }
- (CGSize)size { self.calls += 1; return CGSizeMake(5, 6); }
- (CGPoint)point { self.calls += 1; return CGPointMake(7, 8); }
- (UIEdgeInsets)insets { self.calls += 1; return UIEdgeInsetsMake(1, 2, 3, 4); }
- (NSDirectionalEdgeInsets)directionalInsets { self.calls += 1; return NSDirectionalEdgeInsetsMake(1, 2, 3, 4); }
- (CGAffineTransform)transform { self.calls += 1; return CGAffineTransformMake(1, 2, 3, 4, 5, 6); }
- (NSOperatingSystemVersion)version { self.calls += 1; return (NSOperatingSystemVersion){27, 2, 1}; }
- (NSObject *)child { self.calls += 1; return [NSObject new]; }
- (id)anything { self.calls += 1; return @"text"; }
- (NSArray *)list { self.calls += 1; return @[]; }
- (NSDictionary *)map { self.calls += 1; return @{}; }
- (Class)kind { self.calls += 1; return [NSObject class]; }
- (SEL)selectorValue { self.calls += 1; return @selector(description); }
- (void *)pointer { self.calls += 1; return NULL; }
- (void (^)(void))block { self.calls += 1; return nil; }
- (NSRange)range { self.calls += 1; return NSMakeRange(1, 2); }
- (NSInteger)broken { self.calls += 1; [NSException raise:@"SFTest" format:@"broken"]; return 0; }
- (NSInteger)_secretValue { self.calls += 1; return 99; }
- (BOOL)fire { self.calls += 1; return YES; }
- (NSInteger)answer { self.calls += 1; return 42; }
- (NSInteger)valueWith:(NSInteger)value { self.calls += 1; return value; }
- (void)reset { self.calls += 1; }
- (BOOL)becomeActive { self.calls += 1; return YES; }
- (NSString *)isNamed { self.calls += 1; return @"name"; }
- (BOOL)isReady { self.calls += 1; return YES; }
- (BOOL)hasContent { self.calls += 1; return NO; }
- (BOOL)isiOSThing { self.calls += 1; return YES; }
- (CGFloat)level { self.calls += 1; return 0.75; }
- (void)setLevel:(CGFloat)level { self.calls += 1; }
@end

@interface ScreenFactsTest : XCTestCase
@end

@implementation ScreenFactsTest {
  NSUserDefaults *_defaults;
  NSString *_suite;
}

- (void)setUp {
  _suite = [NSString stringWithFormat:@"ScreenFactsTest.%@", NSUUID.UUID.UUIDString];
  _defaults = [[NSUserDefaults alloc] initWithSuiteName:_suite];
  [ScreenFactsLayoutRules useDefaults:_defaults];
}

- (void)tearDown {
  [ScreenFactsLayoutRules useDefaults:nil];
  [_defaults removePersistentDomainForName:_suite];
}

static void AssertRefused(NSDictionary *result, NSString *reason, NSString *what) {
  XCTAssertEqualObjects(result[@"available"], @NO, @"%@", what);
  XCTAssertEqualObjects(result[@"reason"], reason, @"%@", what);
  XCTAssertNil(result[@"value"], @"%@", what);
}

#pragma mark - conversion

- (void)testNumbersThatAreNotFiniteBecomeNull {
  XCTAssertEqualObjects([ScreenFactsReader number:1.5], @1.5);
  XCTAssertEqualObjects([ScreenFactsReader number:0], @0);
  XCTAssertEqualObjects([ScreenFactsReader number:NAN], [NSNull null]);
  XCTAssertEqualObjects([ScreenFactsReader number:INFINITY], [NSNull null]);
  XCTAssertEqualObjects([ScreenFactsReader number:-INFINITY], [NSNull null]);
  // the largest finite value is a number (the default maximum size of a scene)
  XCTAssertEqualObjects([ScreenFactsReader number:CGFLOAT_MAX], @(CGFLOAT_MAX));
}

- (void)testStructs {
  XCTAssertEqualObjects([ScreenFactsReader rect:CGRectMake(1, 2, 3, 4)],
                        (@{ @"x" : @1, @"y" : @2, @"width" : @3, @"height" : @4 }));
  XCTAssertEqualObjects([ScreenFactsReader size:CGSizeMake(5, 6)], (@{ @"width" : @5, @"height" : @6 }));
  XCTAssertEqualObjects([ScreenFactsReader point:CGPointMake(7, 8)], (@{ @"x" : @7, @"y" : @8 }));
  XCTAssertEqualObjects([ScreenFactsReader insets:UIEdgeInsetsMake(1, 2, 3, 4)],
                        (@{ @"top" : @1, @"left" : @2, @"bottom" : @3, @"right" : @4 }));
  XCTAssertEqualObjects([ScreenFactsReader directionalInsets:NSDirectionalEdgeInsetsMake(1, 2, 3, 4)],
                        (@{ @"top" : @1, @"leading" : @2, @"bottom" : @3, @"trailing" : @4 }));
  // a rect with a value that is not finite is still valid JSON
  NSDictionary *rect = [ScreenFactsReader rect:CGRectMake(INFINITY, NAN, CGFLOAT_MAX, 0)];
  XCTAssertTrue([NSJSONSerialization isValidJSONObject:rect]);
  XCTAssertEqualObjects(rect[@"x"], [NSNull null]);
  XCTAssertEqualObjects(rect[@"y"], [NSNull null]);
}

#pragma mark - read by name: values

- (void)testReadsValueProperties {
  SFTestTarget *target = [SFTestTarget new];
  NSDictionary<NSString *, id> *expected = @{
    @"count" : @(-42),
    @"unsignedCount" : @42,
    @"smallCount" : @7,
    @"ratio" : @2.5,
    @"single" : @0.5,
    @"notANumber" : [NSNull null],
    @"infinite" : [NSNull null],
    @"enabled" : @YES,
    @"isEnabled" : @YES,
    @"title" : @"a title",
    @"missingTitle" : [NSNull null],
    @"boxed" : @12.5,
    @"frame" : @{ @"x" : @1, @"y" : @2, @"width" : @3, @"height" : @4 },
    @"size" : @{ @"width" : @5, @"height" : @6 },
    @"point" : @{ @"x" : @7, @"y" : @8 },
    @"insets" : @{ @"top" : @1, @"left" : @2, @"bottom" : @3, @"right" : @4 },
    @"directionalInsets" : @{ @"top" : @1, @"leading" : @2, @"bottom" : @3, @"trailing" : @4 },
    @"transform" : @{ @"a" : @1, @"b" : @2, @"c" : @3, @"d" : @4, @"tx" : @5, @"ty" : @6 },
    @"version" : @{ @"majorVersion" : @27, @"minorVersion" : @2, @"patchVersion" : @1 },
  };
  for (NSString *name in expected) {
    NSDictionary *result = [ScreenFactsReader read:name from:target];
    XCTAssertEqualObjects(result[@"available"], @YES, @"%@", name);
    XCTAssertEqualObjects(result[@"value"], expected[name], @"%@", name);
    XCTAssertTrue([result[@"type"] isKindOfClass:[NSString class]], @"%@", name);
    XCTAssertTrue([NSJSONSerialization isValidJSONObject:result], @"%@", name);
  }
  XCTAssertEqual(target.calls, (NSInteger)expected.count);
}

#pragma mark - read by name: refusals

- (void)testRefusesNamesThatAreNotPlainPropertyNames {
  SFTestTarget *target = [SFTestTarget new];
  NSMutableString *tooLong = [NSMutableString string];
  for (int index = 0; index < 65; index++) {
    [tooLong appendString:@"a"];
  }
  NSArray *names = @[
    @"", @" ", @"count ", @" count", @"a.b", @"count.description", @"valueWith:", @"count:", @"a b", @"a-b", @"a+b",
    @"1count", @"cöunt", @"count\n", @"count\0", @"@count", @"@sum.count", @"#", @"count()", @"self.count", @"a_b",
    @"count_", tooLong, @42, @YES, [NSNull null], @[ @"count" ], @{ @"name" : @"count" },
  ];
  for (id name in names) {
    AssertRefused([ScreenFactsReader read:name from:target], ScreenFactsReasonInvalidName, [name description]);
  }
  AssertRefused([ScreenFactsReader read:nil from:target], ScreenFactsReasonInvalidName, @"nil");
  XCTAssertEqual(target.calls, 0);
}

- (void)testRefusesPrivateNames {
  SFTestTarget *target = [SFTestTarget new];
  for (NSString *name in @[ @"_count", @"_", @"__count", @"_secretValue", @"_calls", @"_ivarLayout" ]) {
    AssertRefused([ScreenFactsReader read:name from:target], ScreenFactsReasonPrivateName, name);
  }
  // a public name whose getter is private
  AssertRefused([ScreenFactsReader read:@"secret" from:target], ScreenFactsReasonNotAProperty, @"secret");
  XCTAssertEqual(target.calls, 0);
}

- (void)testRefusesWhatIsNotADeclaredProperty {
  SFTestTarget *target = [SFTestTarget new];
  NSArray<NSString *> *names = @[
    // methods of the class that are not properties: never called
    @"fire", @"answer", @"reset", @"valueWith", @"becomeActive", @"setLevel", @"active",
    // methods of NSObject
    @"init", @"new", @"alloc", @"copy", @"mutableCopy", @"dealloc", @"retain", @"release", @"autorelease", @"class",
    @"self", @"finalize", @"retainCount", @"zone",
    // names that do not exist
    @"unknown", @"Count", @"COUNT", @"isCount", @"isTitle", @"getCount", @"enabledd", @"isenabled",
  ];
  for (NSString *name in names) {
    AssertRefused([ScreenFactsReader read:name from:target], ScreenFactsReasonNotAProperty, name);
  }
  XCTAssertEqual(target.calls, 0);
}

// A public property that the OS declares in a category has no declaration at run time. Its getter is taken when the
// name says that it is a getter, or when the object has the setter too.
- (void)testReadsGettersWithoutADeclaration {
  SFTestTarget *target = [SFTestTarget new];
  NSDictionary<NSString *, id> *expected = @{
    @"isReady" : @YES,
    @"ready" : @YES,
    @"hasContent" : @NO,
    @"isiOSThing" : @YES,
    @"iOSThing" : @YES,
    @"level" : @0.75,
  };
  for (NSString *name in expected) {
    NSDictionary *result = [ScreenFactsReader read:name from:target];
    XCTAssertEqualObjects(result[@"available"], @YES, @"%@", name);
    XCTAssertEqualObjects(result[@"value"], expected[name], @"%@", name);
  }
  XCTAssertEqual(target.calls, (NSInteger)expected.count);
  // a getter name, but an object: refused before the call (there is no declaration that tells its class)
  target.calls = 0;
  AssertRefused([ScreenFactsReader read:@"isNamed" from:target], ScreenFactsReasonUnsupportedType, @"isNamed");
  AssertRefused([ScreenFactsReader read:@"named" from:target], ScreenFactsReasonUnsupportedType, @"named");
  XCTAssertEqual(target.calls, 0);
}

- (void)testRefusesPropertiesThatAreNotValueTypes {
  SFTestTarget *target = [SFTestTarget new];
  NSArray<NSString *> *names = @[
    @"child", @"anything", @"list", @"map", @"kind", @"selectorValue", @"pointer", @"block", @"range",
    // of NSObject: a class
    @"superclass",
  ];
  for (NSString *name in names) {
    AssertRefused([ScreenFactsReader read:name from:target], ScreenFactsReasonUnsupportedType, name);
  }
  // nothing was called: the type comes from the declaration
  XCTAssertEqual(target.calls, 0);
}

- (void)testAGetterThatRaisesAnExceptionIsARefusal {
  SFTestTarget *target = [SFTestTarget new];
  AssertRefused([ScreenFactsReader read:@"broken" from:target], ScreenFactsReasonException, @"broken");
}

- (void)testNoObject {
  AssertRefused([ScreenFactsReader read:@"count" from:nil], ScreenFactsReasonNoObject, @"nil");
  AssertRefused([ScreenFactsReader read:@"count" from:[NSNull null]], ScreenFactsReasonNoObject, @"NSNull");
  XCTAssertEqualObjects([ScreenFactsReader valueOf:@"count" from:nil], [NSNull null]);
  XCTAssertEqualObjects([ScreenFactsReader valueOfGetter:@"count" from:nil], [NSNull null]);
}

- (void)testValueOfGetterTakesAGetterThatIsNoProperty {
  SFTestTarget *target = [SFTestTarget new];
  XCTAssertEqualObjects([ScreenFactsReader valueOfGetter:@"answer" from:target], @42);
  XCTAssertEqualObjects([ScreenFactsReader valueOfGetter:@"isEnabled" from:target], @YES);
  XCTAssertEqualObjects([ScreenFactsReader valueOfGetter:@"frame" from:target][@"width"], @3);
  // not there, with an argument, an object, no value, an exception, a name that is not valid: NSNull
  for (NSString *name in @[ @"unknown", @"valueWith:", @"child", @"title", @"reset", @"broken", @"a.b", @"_secretValue" ]) {
    XCTAssertEqualObjects([ScreenFactsReader valueOfGetter:name from:target], [NSNull null], @"%@", name);
  }
}

// The real objects: an action is never run, an object is never given, a public value is read.
- (void)testRealObjects {
  UIWindow *window = [ScreenFactsSnapshot appWindow];
  XCTAssertNotNil(window);
  BOOL wasKey = window.isKeyWindow;
  BOOL wasHidden = window.isHidden;
  UIViewController *root = window.rootViewController;
  NSUInteger subviews = window.subviews.count;

  NSArray<NSString *> *refused = @[
    @"becomeFirstResponder", @"resignFirstResponder", @"removeFromSuperview", @"makeKeyAndVisible", @"makeKeyWindow",
    @"becomeKeyWindow", @"resignKeyWindow", @"layoutIfNeeded", @"setNeedsLayout", @"sizeToFit", @"dealloc", @"release",
    @"init", @"copy", @"layer", @"rootViewController", @"subviews", @"windowScene", @"screen", @"superview",
    @"backgroundColor", @"traitCollection", @"safeAreaLayoutGuide", @"keyboardLayoutGuide", @"gestureRecognizers",
  ];
  for (NSString *name in refused) {
    NSDictionary *result = [ScreenFactsReader read:name from:window];
    XCTAssertEqualObjects(result[@"available"], @NO, @"%@", name);
  }
  XCTAssertEqual(window.isKeyWindow, wasKey);
  XCTAssertEqual(window.isHidden, wasHidden);
  XCTAssertEqual(window.rootViewController, root);
  XCTAssertEqual(window.subviews.count, subviews);

  UIDevice *device = UIDevice.currentDevice;
  BOOL generating = device.isGeneratingDeviceOrientationNotifications;
  for (NSString *name in @[ @"playInputClick", @"beginGeneratingDeviceOrientationNotifications",
                            @"endGeneratingDeviceOrientationNotifications", @"identifierForVendor" ]) {
    XCTAssertEqualObjects([ScreenFactsReader read:name from:device][@"available"], @NO, @"%@", name);
  }
  XCTAssertEqual(device.isGeneratingDeviceOrientationNotifications, generating);

  UIScreen *screen = window.windowScene.screen ?: UIScreen.mainScreen;
  XCTAssertEqualObjects([ScreenFactsReader read:@"scale" from:screen][@"value"], @(screen.scale));
  XCTAssertEqualObjects([ScreenFactsReader read:@"nativeScale" from:screen][@"value"], @(screen.nativeScale));
  XCTAssertEqualObjects([ScreenFactsReader read:@"bounds" from:screen][@"value"], [ScreenFactsReader rect:screen.bounds]);
  XCTAssertEqualObjects([ScreenFactsReader read:@"nativeBounds" from:screen][@"value"],
                        [ScreenFactsReader rect:screen.nativeBounds]);
  XCTAssertEqualObjects([ScreenFactsReader read:@"maximumFramesPerSecond" from:screen][@"value"],
                        @(screen.maximumFramesPerSecond));
  XCTAssertEqualObjects([ScreenFactsReader read:@"safeAreaInsets" from:window][@"value"],
                        [ScreenFactsReader insets:window.safeAreaInsets]);
  XCTAssertEqualObjects([ScreenFactsReader read:@"bounds" from:window][@"value"], [ScreenFactsReader rect:window.bounds]);
  XCTAssertEqualObjects([ScreenFactsReader read:@"hidden" from:window][@"value"], @(window.isHidden));
  XCTAssertEqualObjects([ScreenFactsReader read:@"isHidden" from:window][@"value"], @(window.isHidden));
  XCTAssertEqualObjects([ScreenFactsReader read:@"isKeyWindow" from:window][@"value"], @(window.isKeyWindow));
  XCTAssertEqualObjects([ScreenFactsReader read:@"windowLevel" from:window][@"value"], @(window.windowLevel));
  XCTAssertEqualObjects([ScreenFactsReader read:@"alpha" from:window][@"value"], @(window.alpha));
  XCTAssertEqualObjects([ScreenFactsReader read:@"isFirstResponder" from:window][@"value"], @(window.isFirstResponder));
  XCTAssertEqualObjects([ScreenFactsReader read:@"canBecomeFirstResponder" from:window][@"value"],
                        @(window.canBecomeFirstResponder));
  UITraitCollection *traits = window.traitCollection;
  XCTAssertEqualObjects([ScreenFactsReader read:@"horizontalSizeClass" from:traits][@"value"], @(traits.horizontalSizeClass));
  XCTAssertEqualObjects([ScreenFactsReader read:@"userInterfaceStyle" from:traits][@"value"], @(traits.userInterfaceStyle));
  XCTAssertEqualObjects([ScreenFactsReader read:@"displayScale" from:traits][@"value"], @(traits.displayScale));
  XCTAssertEqualObjects([ScreenFactsReader read:@"preferredContentSizeCategory" from:traits][@"value"],
                        traits.preferredContentSizeCategory);
  XCTAssertEqualObjects([ScreenFactsReader read:@"systemVersion" from:device][@"value"], device.systemVersion);
  XCTAssertEqualObjects([ScreenFactsReader read:@"model" from:device][@"value"], device.model);
  XCTAssertEqualObjects([ScreenFactsReader read:@"userInterfaceIdiom" from:device][@"value"], @(device.userInterfaceIdiom));
  NSProcessInfo *info = NSProcessInfo.processInfo;
  XCTAssertEqualObjects([ScreenFactsReader read:@"thermalState" from:info][@"value"], @(info.thermalState));
  XCTAssertEqualObjects([ScreenFactsReader read:@"lowPowerModeEnabled" from:info][@"value"], @(info.isLowPowerModeEnabled));
  XCTAssertEqualObjects([ScreenFactsReader read:@"isLowPowerModeEnabled" from:info][@"value"], @(info.isLowPowerModeEnabled));
  XCTAssertEqualObjects([ScreenFactsReader read:@"isiOSAppOnMac" from:info][@"value"], @(info.isiOSAppOnMac));
  XCTAssertEqualObjects([ScreenFactsReader read:@"processorCount" from:info][@"value"], @(info.processorCount));
  XCTAssertEqualObjects([ScreenFactsReader read:@"operatingSystemVersion" from:info][@"value"][@"majorVersion"],
                        @(info.operatingSystemVersion.majorVersion));
}

#pragma mark - roots

- (void)testRoots {
  BOOL known = YES;
  for (id root in @[ @"", @"unknown", @"Screen", @"screen ", @"_screen", @"keyWindow.screen", @"view", @42, [NSNull null],
                     @[ @"screen" ], @{} ]) {
    known = YES;
    XCTAssertNil([ScreenFactsSnapshot objectForRoot:root hinge:nil known:&known], @"%@", root);
    XCTAssertFalse(known, @"%@", root);
  }
  XCTAssertNil([ScreenFactsSnapshot objectForRoot:nil hinge:nil known:&known]);
  XCTAssertFalse(known);

  NSArray<NSString *> *roots = [ScreenFactsSnapshot roots];
  XCTAssertEqual([NSSet setWithArray:roots].count, roots.count);
  for (NSString *root in roots) {
    known = NO;
    id object = [ScreenFactsSnapshot objectForRoot:root hinge:nil known:&known];
    XCTAssertTrue(known, @"%@", root);
    // any name on any root: a result, never an exception
    for (NSString *name in @[ @"bounds", @"frame", @"description", @"unknown", @"becomeFirstResponder", @"_private" ]) {
      NSDictionary *result = [ScreenFactsReader read:name from:object];
      XCTAssertNotNil(result[@"available"], @"%@.%@", root, name);
      XCTAssertTrue([NSJSONSerialization isValidJSONObject:result], @"%@.%@", root, name);
    }
  }
  for (NSString *root in @[ @"screen", @"window", @"windowScene", @"traitCollection", @"device", @"processInfo",
                            @"application", @"statusBarManager" ]) {
    XCTAssertNotNil([ScreenFactsSnapshot objectForRoot:root hinge:nil known:&known], @"%@", root);
  }
  XCTAssertNil([ScreenFactsSnapshot objectForRoot:@"hinge" hinge:nil known:&known]);
  XCTAssertTrue(known);
}

#pragma mark - snapshot

- (void)testSnapshot {
  UIWindow *window = [ScreenFactsSnapshot appWindow];
  UIScreen *screen = window.windowScene.screen ?: UIScreen.mainScreen;
  NSDictionary *snapshot = [ScreenFactsSnapshot snapshotWithProbeView:nil hinge:nil];

  // what goes over the bridge must be JSON
  XCTAssertTrue([NSJSONSerialization isValidJSONObject:snapshot]);
  for (NSString *key in @[ @"platform", @"unit", @"window", @"scene", @"screen", @"statusBar", @"traits", @"sceneTraits",
                           @"screenTraits", @"verticalBar", @"rootViewController", @"hinge", @"device", @"process",
                           @"application", @"accessibility", @"infoPlist", @"layoutRules" ]) {
    XCTAssertNotNil(snapshot[key], @"%@", key);
  }
  XCTAssertEqualObjects(snapshot[@"platform"], @"ios");
  XCTAssertEqualObjects(snapshot[@"unit"], @"pt");
  XCTAssertEqualObjects(snapshot[@"hinge"], [NSNull null]);

  XCTAssertEqualObjects(snapshot[@"window"][@"safeAreaInsets"], [ScreenFactsReader insets:window.safeAreaInsets]);
  XCTAssertEqualObjects(snapshot[@"window"][@"bounds"], [ScreenFactsReader rect:window.bounds]);
  XCTAssertEqualObjects(snapshot[@"window"][@"containerCornerRadii"], [NSNull null]);
  XCTAssertEqualObjects(snapshot[@"screen"][@"bounds"], [ScreenFactsReader rect:screen.bounds]);
  XCTAssertEqualObjects(snapshot[@"screen"][@"nativeBounds"], [ScreenFactsReader rect:screen.nativeBounds]);
  XCTAssertEqualObjects(snapshot[@"screen"][@"scale"], @(screen.scale));
  XCTAssertEqualObjects(snapshot[@"screen"][@"nativeScale"], @(screen.nativeScale));
  XCTAssertEqualObjects(snapshot[@"scene"][@"interfaceOrientation"], @(window.windowScene.interfaceOrientation));
  XCTAssertEqualObjects(snapshot[@"statusBar"][@"hidden"], @(window.windowScene.statusBarManager.isStatusBarHidden));
  XCTAssertEqualObjects(snapshot[@"traits"][@"horizontalSizeClass"], @(window.traitCollection.horizontalSizeClass));
  XCTAssertEqualObjects(snapshot[@"traits"][@"preferredContentSizeCategory"],
                        window.traitCollection.preferredContentSizeCategory);
  XCTAssertEqualObjects(snapshot[@"device"][@"systemVersion"], UIDevice.currentDevice.systemVersion);
  XCTAssertEqualObjects(snapshot[@"device"][@"model"], UIDevice.currentDevice.model);
  XCTAssertEqualObjects(snapshot[@"process"][@"isiOSAppOnMac"], @(NSProcessInfo.processInfo.isiOSAppOnMac));
  XCTAssertEqualObjects(snapshot[@"process"][@"thermalState"], @(NSProcessInfo.processInfo.thermalState));
  XCTAssertEqualObjects(snapshot[@"infoPlist"][@"UISupportedInterfaceOrientations"], @[ @"UIInterfaceOrientationPortrait" ]);
  XCTAssertEqualObjects(snapshot[@"layoutRules"][@"stored"], @{});

  // the vertical bar rule of the app reads the trait `verticalBarEdge` of the window: the snapshot has the same value
  SEL selector = NSSelectorFromString(@"verticalBarEdge");
  id expected = [NSNull null];
  if ([window.traitCollection respondsToSelector:selector]) {
    expected = [window.traitCollection valueForKey:@"verticalBarEdge"];
  }
  XCTAssertEqualObjects(snapshot[@"verticalBar"][@"windowEdge"], expected);
  // no name that is not public goes to JS
  id affecting = snapshot[@"verticalBar"][@"systemTraitsAffectingVerticalBarEdge"];
  if ([affecting isKindOfClass:[NSArray class]]) {
    for (NSString *name in (NSArray *)affecting) {
      XCTAssertFalse([name hasPrefix:@"_"], @"%@", name);
    }
  }
  XCTAssertEqualObjects(snapshot[@"traits"][@"verticalBarEdge"], expected);

  // two snapshots of the same state are equal: no change event without a change
  NSDictionary *again = [ScreenFactsSnapshot snapshotWithProbeView:nil hinge:nil];
  XCTAssertEqualObjects([ScreenFactsSnapshot comparable:snapshot], [ScreenFactsSnapshot comparable:again]);
}

- (void)testTraitsOfNil {
  XCTAssertEqualObjects([ScreenFactsSnapshot traits:nil], @{});
}

- (void)testComparable {
  NSDictionary *one = @{ @"seq" : @1, @"window" : @{ @"a" : @1 }, @"hinge" : @{ @"status" : @2, @"angle" : @(1.00) } };
  NSDictionary *two = @{ @"seq" : @9, @"window" : @{ @"a" : @1 }, @"hinge" : @{ @"status" : @2, @"angle" : @(1.04) } };
  NSDictionary *far = @{ @"seq" : @9, @"window" : @{ @"a" : @1 }, @"hinge" : @{ @"status" : @2, @"angle" : @(1.60) } };
  NSDictionary *other = @{ @"seq" : @1, @"window" : @{ @"a" : @2 }, @"hinge" : @{ @"status" : @2, @"angle" : @(1.00) } };
  NSDictionary *none = @{ @"seq" : @1, @"window" : @{ @"a" : @1 }, @"hinge" : [NSNull null] };
  // the sequence number and a small move of the hinge are no change
  XCTAssertEqualObjects([ScreenFactsSnapshot comparable:one], [ScreenFactsSnapshot comparable:two]);
  XCTAssertNotEqualObjects([ScreenFactsSnapshot comparable:one], [ScreenFactsSnapshot comparable:far]);
  XCTAssertNotEqualObjects([ScreenFactsSnapshot comparable:one], [ScreenFactsSnapshot comparable:other]);
  XCTAssertNotEqualObjects([ScreenFactsSnapshot comparable:one], [ScreenFactsSnapshot comparable:none]);
  XCTAssertNil([ScreenFactsSnapshot comparable:one][@"seq"]);
}

#pragma mark - module

- (void)testModuleDoesNothingAtStart {
  XCTAssertFalse([ScreenFactsModule requiresMainQueueSetup]);
  // no constants: React Native has no reason to make the module before JS asks for it
  XCTAssertFalse([ScreenFactsModule instancesRespondToSelector:@selector(constantsToExport)]);
  XCTAssertEqualObjects(RCTBridgeModuleNameForClass([ScreenFactsModule class]), @"ScreenFactsModule");
  XCTAssertEqualObjects([[ScreenFactsModule new] supportedEvents], @[ @"ScreenFactsChanged" ]);
}

#pragma mark - layout rules

- (void)testNothingStoredMeansTheNativeValues {
  XCTAssertEqualObjects([ScreenFactsLayoutRules stored], @{});
  XCTAssertEqual([ScreenFactsLayoutRules padShortSideMinOr:600.0], 600.0);
  CGSize size = CGSizeMake(-1, -1);
  XCTAssertFalse([ScreenFactsLayoutRules padLayoutSize:&size]);
  XCTAssertEqual(size.width, -1);
  XCTAssertEqual([ScreenFactsLayoutRules orientationMask], (UIInterfaceOrientationMask)0);
  UIWindowScene *scene = [ScreenFactsSnapshot appWindow].windowScene;
  CGSize minimum = scene.sizeRestrictions.minimumSize;
  CGSize maximum = scene.sizeRestrictions.maximumSize;
  XCTAssertFalse([ScreenFactsLayoutRules applySceneSizeRestrictions:scene]);
  XCTAssertFalse([ScreenFactsLayoutRules applySceneSizeRestrictions:nil]);
  XCTAssertTrue(CGSizeEqualToSize(scene.sizeRestrictions.minimumSize, minimum));
  XCTAssertTrue(CGSizeEqualToSize(scene.sizeRestrictions.maximumSize, maximum));
}

- (void)testStoresOnlyValidValues {
  NSDictionary *rules = @{
    @"padShortSideMin" : @700,
    @"padLayoutSize" : @{ @"width" : @402, @"height" : @874 },
    @"orientationMask" : @(UIInterfaceOrientationMaskAllButUpsideDown),
    @"sceneMinimumSize" : @{ @"width" : @320, @"height" : @568 },
    @"sceneMaximumSize" : @{ @"width" : @430, @"height" : @932 },
    @"unknown" : @"left out",
  };
  NSDictionary *stored = [ScreenFactsLayoutRules set:rules];
  NSMutableDictionary *expected = [rules mutableCopy];
  [expected removeObjectForKey:@"unknown"];
  XCTAssertEqualObjects(stored, expected);
  XCTAssertEqualObjects([ScreenFactsLayoutRules stored], expected);
  XCTAssertEqual([ScreenFactsLayoutRules padShortSideMinOr:600.0], 700.0);
  CGSize size = CGSizeZero;
  XCTAssertTrue([ScreenFactsLayoutRules padLayoutSize:&size]);
  XCTAssertTrue(CGSizeEqualToSize(size, CGSizeMake(402, 874)));
  XCTAssertEqual([ScreenFactsLayoutRules orientationMask], UIInterfaceOrientationMaskAllButUpsideDown);

  // an empty object removes everything
  XCTAssertEqualObjects([ScreenFactsLayoutRules set:@{}], @{});
  XCTAssertEqualObjects([ScreenFactsLayoutRules stored], @{});
  XCTAssertEqual([ScreenFactsLayoutRules padShortSideMinOr:600.0], 600.0);
  XCTAssertEqual([ScreenFactsLayoutRules orientationMask], (UIInterfaceOrientationMask)0);
}

- (void)testRefusesValuesThatAreNotValid {
  NSArray *badSizes = @[
    @"402x874", @402, @[ @402, @874 ], [NSNull null], @{}, @{ @"width" : @402 }, @{ @"width" : @"402", @"height" : @874 },
    @{ @"width" : @0, @"height" : @874 }, @{ @"width" : @(-402), @"height" : @874 }, @{ @"width" : @99, @"height" : @874 },
    @{ @"width" : @402, @"height" : @10001 }, @{ @"width" : @(NAN), @"height" : @874 },
    @{ @"width" : @(INFINITY), @"height" : @874 }, @{ @"width" : @YES, @"height" : @874 },
  ];
  for (id bad in badSizes) {
    for (NSString *key in @[ @"padLayoutSize", @"sceneMinimumSize", @"sceneMaximumSize" ]) {
      XCTAssertEqualObjects([ScreenFactsLayoutRules validated:@{ key : bad }], @{}, @"%@ %@", key, bad);
    }
  }
  for (id bad in @[ @"600", @(-1), @(NAN), @(INFINITY), @100001, @YES, [NSNull null], @{}, @[] ]) {
    XCTAssertEqualObjects([ScreenFactsLayoutRules validated:@{ @"padShortSideMin" : bad }], @{}, @"%@", bad);
  }
  // 0 is a valid threshold: every iPad screen is then at or above it
  XCTAssertEqualObjects([ScreenFactsLayoutRules validated:@{ @"padShortSideMin" : @0 }], @{ @"padShortSideMin" : @0 });
  // the orientation bits are 2, 4, 8 and 16
  for (id bad in @[ @0, @1, @3, @31, @32, @64, @(-2), @(2.5), @(NAN), @"30", @YES, [NSNull null] ]) {
    XCTAssertEqualObjects([ScreenFactsLayoutRules validated:@{ @"orientationMask" : bad }], @{}, @"%@", bad);
  }
  for (NSNumber *good in @[ @2, @4, @8, @16, @6, @24, @26, @30 ]) {
    XCTAssertEqualObjects([ScreenFactsLayoutRules validated:@{ @"orientationMask" : good }], @{ @"orientationMask" : good });
  }
  for (id bad in @[ @"rules", @42, @[], [NSNull null] ]) {
    XCTAssertEqualObjects([ScreenFactsLayoutRules validated:bad], @{}, @"%@", bad);
    XCTAssertEqualObjects([ScreenFactsLayoutRules set:bad], @{}, @"%@", bad);
  }
  XCTAssertEqualObjects([ScreenFactsLayoutRules validated:nil], @{});

  // a value that got into the store in another way is not used
  [_defaults setObject:@{ @"padShortSideMin" : @"700", @"orientationMask" : @1, @"padLayoutSize" : @{ @"width" : @1 } }
                forKey:@"XamanScreenFactsLayoutRules"];
  XCTAssertEqualObjects([ScreenFactsLayoutRules stored], @{});
  [_defaults setObject:@"not a dictionary" forKey:@"XamanScreenFactsLayoutRules"];
  XCTAssertEqualObjects([ScreenFactsLayoutRules stored], @{});
  XCTAssertEqual([ScreenFactsLayoutRules padShortSideMinOr:600.0], 600.0);
}

// The rules of the app without a value from JS, and with one.
- (void)testNativeRulesUseTheValuesFromJS {
  UIApplication *application = UIApplication.sharedApplication;
  id<UIApplicationDelegate> delegate = application.delegate;
  UIWindow *window = [ScreenFactsSnapshot appWindow];
  BOOL pad = [DeviceUtilsModule isPadDevice];
  CGSize padLayout = [DeviceUtilsModule padLayoutSize];
  UIInterfaceOrientationMask mask = [delegate application:application supportedInterfaceOrientationsForWindow:window];

  // nothing stored: the rule of AppDelegate.m
  XCTAssertEqual(mask, padLayout.width > 0.0 ? UIInterfaceOrientationMaskAll : UIInterfaceOrientationMaskPortrait);
  if (!pad) {
    XCTAssertTrue(CGSizeEqualToSize(padLayout, CGSizeZero));
  }

  [ScreenFactsLayoutRules set:@{
    @"orientationMask" : @(UIInterfaceOrientationMaskLandscape),
    @"padLayoutSize" : @{ @"width" : @402, @"height" : @874 },
    @"padShortSideMin" : @0,
  }];
  XCTAssertEqual([delegate application:application supportedInterfaceOrientationsForWindow:window],
                 UIInterfaceOrientationMaskLandscape);
  if (pad) {
    XCTAssertTrue(CGSizeEqualToSize([DeviceUtilsModule padLayoutSize], CGSizeMake(402, 874)));
  } else {
    // an iPhone never has a layout size of its own, whatever JS gave
    XCTAssertTrue(CGSizeEqualToSize([DeviceUtilsModule padLayoutSize], CGSizeZero));
  }
  // a threshold above the screen: no layout size on an iPad
  [ScreenFactsLayoutRules set:@{ @"padShortSideMin" : @100000 }];
  XCTAssertTrue(CGSizeEqualToSize([DeviceUtilsModule padLayoutSize], CGSizeZero));

  [ScreenFactsLayoutRules set:nil];
  XCTAssertEqual([delegate application:application supportedInterfaceOrientationsForWindow:window], mask);
  XCTAssertTrue(CGSizeEqualToSize([DeviceUtilsModule padLayoutSize], padLayout));
}

@end
