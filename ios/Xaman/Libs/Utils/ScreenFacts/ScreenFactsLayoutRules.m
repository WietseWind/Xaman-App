//
//  ScreenFactsLayoutRules.m
//  Xaman
//

#import "ScreenFactsLayoutRules.h"

#import <React/RCTBridge.h>
#import <sys/utsname.h>

#import "SceneDelegate.h"
#import "Xaman-Swift.h"

static NSString *const kStoreKey = @"XamanScreenFactsLayoutRules";
static NSString *const kRecordRules = @"rules";
static NSString *const kRecordWriter = @"writer";

static NSString *const kPadShortSideMin = @"padShortSideMin";
static NSString *const kPadLayoutSize = @"padLayoutSize";
static NSString *const kOrientationMask = @"orientationMask";
static NSString *const kSceneMinimumSize = @"sceneMinimumSize";
static NSString *const kSceneMaximumSize = @"sceneMaximumSize";

// Limits of a size from JS, in points. A value outside them is not stored.
static const double kSizeMin = 100.0;
static const double kSizeMax = 10000.0;
static const double kShortSideMax = 100000.0;

static NSUserDefaults *testDefaults = nil;
static NSString * (^testIdentity)(void) = nil;

// What this process knows about the launch. Read from any thread (DeviceUtils), so under a lock.
static NSObject *StateLock(void)
{
  static NSObject *lock;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    lock = [NSObject new];
  });
  return lock;
}
static BOOL launchKnown = NO;
static NSString *identityNow = nil;
static BOOL reloadObserved = NO;
// The orientations came from JS at some time in this process: the system must ask again after a change.
static BOOL orientationsFromJS = NO;

// Per scene (main thread): the size restrictions as the system gave them, and the sides that JS set in this process.
@interface ScreenFactsSceneRecord : NSObject
@property (nonatomic, assign) CGSize systemMinimum;
@property (nonatomic, assign) CGSize systemMaximum;
@property (nonatomic, assign) BOOL minimumFromJS;
@property (nonatomic, assign) BOOL maximumFromJS;
@end

@implementation ScreenFactsSceneRecord
@end

static NSMapTable<UIWindowScene *, ScreenFactsSceneRecord *> *SceneRecords(void)
{
  static NSMapTable *records;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    records = [NSMapTable weakToStrongObjectsMapTable];
  });
  return records;
}

static NSUserDefaults *Defaults(void)
{
  return testDefaults ?: [NSUserDefaults standardUserDefaults];
}

static BOOL FiniteNumber(id value, double *out)
{
  // a BOOL is an NSNumber too: not a number here
  if (![value isKindOfClass:[NSNumber class]] || CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID()) {
    return NO;
  }
  double number = [(NSNumber *)value doubleValue];
  if (!isfinite(number)) {
    return NO;
  }
  *out = number;
  return YES;
}

// {width, height} with both sides inside the limits, or nil.
static NSDictionary *ValidSize(id value)
{
  if (![value isKindOfClass:[NSDictionary class]]) {
    return nil;
  }
  double width = 0.0;
  double height = 0.0;
  if (!FiniteNumber(((NSDictionary *)value)[@"width"], &width) || !FiniteNumber(((NSDictionary *)value)[@"height"], &height)) {
    return nil;
  }
  if (width < kSizeMin || width > kSizeMax || height < kSizeMin || height > kSizeMax) {
    return nil;
  }
  return @{ @"width" : @(width), @"height" : @(height) };
}

static BOOL StoredSize(NSString *key, CGSize *size)
{
  NSDictionary *valid = ValidSize([ScreenFactsLayoutRules stored][key]);
  if (valid == nil) {
    return NO;
  }
  *size = CGSizeMake([valid[@"width"] doubleValue], [valid[@"height"] doubleValue]);
  return YES;
}

@implementation ScreenFactsLayoutRules

+ (void)useDefaults:(NSUserDefaults *)defaults
{
  testDefaults = defaults;
}

+ (void)useLaunchIdentity:(NSString * (^)(void))provider
{
  @synchronized(StateLock()) {
    testIdentity = [provider copy];
    identityNow = nil;
  }
}

+ (void)resetProcessStateForTests
{
  @synchronized(StateLock()) {
    launchKnown = NO;
    identityNow = nil;
    orientationsFromJS = NO;
  }
}

+ (NSString *)launchIdentity
{
  NSString * (^provider)(void) = nil;
  @synchronized(StateLock()) {
    provider = testIdentity;
  }
  if (provider != nil) {
    return provider() ?: @"";
  }
  // "embedded" for the bundle of the store build; the id of the update that expo-updates launched otherwise
  NSString *updateId = [XamanOta launchedUpdateInfo][@"updateId"];
  NSString *build = [NSBundle.mainBundle objectForInfoDictionaryKey:@"CFBundleVersion"];
  struct utsname systemInfo;
  uname(&systemInfo);
  NSString *machine = [NSString stringWithCString:systemInfo.machine encoding:NSUTF8StringEncoding];
  return [NSString stringWithFormat:@"%@|%@|%@", [updateId isKindOfClass:[NSString class]] ? updateId : @"", build ?: @"", machine ?: @""];
}

+ (void)launchIsKnown
{
  NSString *identity = [self launchIdentity];
  BOOL observe = NO;
  @synchronized(StateLock()) {
    launchKnown = YES;
    identityNow = identity;
    if (!reloadObserved && testIdentity == nil) {
      reloadObserved = YES;
      observe = YES;
    }
  }
  if (observe) {
    // a reload of the JS side can start another bundle (an update that was just installed): look again then
    [[NSNotificationCenter defaultCenter] addObserverForName:RCTJavaScriptWillStartLoadingNotification
                                                      object:nil
                                                       queue:nil
                                                  usingBlock:^(NSNotification *note) {
                                                    dispatch_block_t again = ^{
                                                      [ScreenFactsLayoutRules launchIsKnown];
                                                      [ScreenFactsLayoutRules applyToScenes];
                                                    };
                                                    if ([NSThread isMainThread]) {
                                                      again();
                                                    } else {
                                                      dispatch_async(dispatch_get_main_queue(), again);
                                                    }
                                                  }];
  }
  // values that another bundle wrote do not stay on the device
  id record = [Defaults() objectForKey:kStoreKey];
  if (record != nil && ![self recordIsOfThisLaunch:record]) {
    [Defaults() removeObjectForKey:kStoreKey];
  }
}

+ (BOOL)recordIsOfThisLaunch:(id)record
{
  if (![record isKindOfClass:[NSDictionary class]]) {
    return NO;
  }
  id writer = ((NSDictionary *)record)[kRecordWriter];
  NSString *identity = nil;
  @synchronized(StateLock()) {
    identity = launchKnown ? identityNow : nil;
  }
  return [writer isKindOfClass:[NSString class]] && [(NSString *)writer length] > 0 && identity != nil &&
      [(NSString *)writer isEqualToString:identity];
}

+ (NSDictionary *)validated:(NSDictionary *)rules
{
  NSMutableDictionary *valid = [NSMutableDictionary dictionary];
  if (![rules isKindOfClass:[NSDictionary class]]) {
    return valid;
  }
  double number = 0.0;
  if (FiniteNumber(rules[kPadShortSideMin], &number) && number >= 0.0 && number <= kShortSideMax) {
    valid[kPadShortSideMin] = @(number);
  }
  NSDictionary *padLayoutSize = ValidSize(rules[kPadLayoutSize]);
  if (padLayoutSize != nil) {
    valid[kPadLayoutSize] = padLayoutSize;
  }
  // Only the four orientation bits (1 << 1 ... 1 << 4), and always with portrait: the screens of the app can be
  // in portrait, and UIKit raises an exception when a view controller and the app have no orientation in common.
  if (FiniteNumber(rules[kOrientationMask], &number) && number == floor(number) && number > 0.0 && number <= 30.0 &&
      (((NSUInteger)number) & ~(NSUInteger)UIInterfaceOrientationMaskAll) == 0 &&
      (((NSUInteger)number) & UIInterfaceOrientationMaskPortrait) != 0) {
    valid[kOrientationMask] = @((NSUInteger)number);
  }
  NSDictionary *minimum = ValidSize(rules[kSceneMinimumSize]);
  NSDictionary *maximum = ValidSize(rules[kSceneMaximumSize]);
  // a minimum above the maximum is not a size request: both are left out
  if (minimum != nil && maximum != nil &&
      ([minimum[@"width"] doubleValue] > [maximum[@"width"] doubleValue] ||
       [minimum[@"height"] doubleValue] > [maximum[@"height"] doubleValue])) {
    minimum = nil;
    maximum = nil;
  }
  if (minimum != nil) {
    valid[kSceneMinimumSize] = minimum;
  }
  if (maximum != nil) {
    valid[kSceneMaximumSize] = maximum;
  }
  return valid;
}

+ (NSDictionary *)stored
{
  // nothing applies before the app knows which bundle runs (recordIsOfThisLaunch)
  id record = [Defaults() objectForKey:kStoreKey];
  if (![self recordIsOfThisLaunch:record]) {
    return @{};
  }
  id rules = ((NSDictionary *)record)[kRecordRules];
  // what is stored is checked again at each read: a value that this build does not take is not used
  return [self validated:[rules isKindOfClass:[NSDictionary class]] ? rules : nil];
}

+ (NSDictionary *)set:(NSDictionary *)rules
{
  // the values are of the bundle that runs at this moment
  [self launchIsKnown];
  NSString *identity = nil;
  @synchronized(StateLock()) {
    identity = identityNow;
  }
  NSDictionary *valid = [self validated:rules];
  if (valid.count == 0 || identity.length == 0) {
    [Defaults() removeObjectForKey:kStoreKey];
  } else {
    [Defaults() setObject:@{ kRecordRules : valid, kRecordWriter : identity } forKey:kStoreKey];
  }
  return [self stored];
}

+ (CGFloat)padShortSideMinOr:(CGFloat)fallback
{
  NSNumber *value = [self stored][kPadShortSideMin];
  return value != nil ? (CGFloat)value.doubleValue : fallback;
}

+ (BOOL)padLayoutSize:(CGSize *)size
{
  return StoredSize(kPadLayoutSize, size);
}

+ (UIInterfaceOrientationMask)orientationMask
{
  NSNumber *value = [self stored][kOrientationMask];
  if (value == nil) {
    return 0;
  }
  @synchronized(StateLock()) {
    orientationsFromJS = YES;
  }
  return (UIInterfaceOrientationMask)value.unsignedIntegerValue;
}

+ (void)restoreSceneSizeRestrictions:(UIWindowScene *)windowScene
{
  UISceneSizeRestrictions *restrictions = windowScene.sizeRestrictions;
  if (restrictions == nil) {
    return;
  }
  ScreenFactsSceneRecord *record = [SceneRecords() objectForKey:windowScene];
  if (record == nil) {
    // the first call for a scene is before the app sets anything (scene connect): what the system gave
    record = [ScreenFactsSceneRecord new];
    record.systemMinimum = restrictions.minimumSize;
    record.systemMaximum = restrictions.maximumSize;
    [SceneRecords() setObject:record forKey:windowScene];
    return;
  }
  // the minimum first: the system does not take a maximum below the present minimum
  if (record.minimumFromJS) {
    record.minimumFromJS = NO;
    restrictions.minimumSize = record.systemMinimum;
  }
  if (record.maximumFromJS) {
    record.maximumFromJS = NO;
    restrictions.maximumSize = record.systemMaximum;
  }
}

+ (void)applySceneSizeRestrictions:(UIWindowScene *)windowScene
{
  UISceneSizeRestrictions *restrictions = windowScene.sizeRestrictions;
  ScreenFactsSceneRecord *record = [SceneRecords() objectForKey:windowScene];
  if (restrictions == nil || record == nil) {
    return;
  }
  CGSize minimum = CGSizeZero;
  CGSize maximum = CGSizeZero;
  BOOL hasMinimum = StoredSize(kSceneMinimumSize, &minimum);
  BOOL hasMaximum = StoredSize(kSceneMaximumSize, &maximum);
  if (!hasMinimum && !hasMaximum) {
    return;
  }
  // The two sides must agree after the change. One side from JS and the other from the native rule (or from the
  // system) can cross: the side that JS did not give then moves to the value of JS.
  CGSize minimumNow = restrictions.minimumSize;
  CGSize maximumNow = restrictions.maximumSize;
  if (hasMaximum) {
    if (!hasMinimum && (minimumNow.width > maximum.width || minimumNow.height > maximum.height)) {
      restrictions.minimumSize = CGSizeMake(MIN(minimumNow.width, maximum.width), MIN(minimumNow.height, maximum.height));
      record.minimumFromJS = YES;
    }
    restrictions.maximumSize = maximum;
    record.maximumFromJS = YES;
  }
  if (hasMinimum) {
    if (!hasMaximum && (maximumNow.width < minimum.width || maximumNow.height < minimum.height)) {
      restrictions.maximumSize = CGSizeMake(MAX(maximumNow.width, minimum.width), MAX(maximumNow.height, minimum.height));
      record.maximumFromJS = YES;
    }
    restrictions.minimumSize = minimum;
    record.minimumFromJS = YES;
  }
}

+ (void)applyToScenes
{
  BOOL askOrientations = NO;
  @synchronized(StateLock()) {
    askOrientations = orientationsFromJS;
  }
  BOOL hasRules = [self stored].count > 0;
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (![scene isKindOfClass:[UIWindowScene class]]) {
      continue;
    }
    UIWindowScene *windowScene = (UIWindowScene *)scene;
    ScreenFactsSceneRecord *record = [SceneRecords() objectForKey:windowScene];
    // with nothing from JS now, and nothing from JS on this scene before, there is nothing to do
    if (hasRules || record.minimumFromJS || record.maximumFromJS) {
      [SceneDelegate keepPadWindowSize:windowScene];
    }
    if (hasRules || askOrientations) {
      for (UIWindow *window in windowScene.windows) {
        UIViewController *root = window.rootViewController;
        if (@available(iOS 16.0, *)) {
          [root setNeedsUpdateOfSupportedInterfaceOrientations];
        }
      }
    }
  }
  if (!hasRules) {
    @synchronized(StateLock()) {
      orientationsFromJS = NO;
    }
  }
}

@end
