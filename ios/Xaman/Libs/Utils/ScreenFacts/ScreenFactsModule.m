//
//  ScreenFactsModule.m
//  Xaman
//

#import "ScreenFactsModule.h"
#import "ScreenFactsLayoutRules.h"
#import "ScreenFactsReader.h"
#import "ScreenFactsSnapshot.h"

#import <React/RCTUtils.h>

#import <QuartzCore/QuartzCore.h>
#import <dlfcn.h>
#import <objc/message.h>

static NSString *const kScreenFactsEvent = @"ScreenFactsChanged";

// Process wide: the sequence number goes up each time a snapshot differs from the one before it. It outlives a
// reload of the JS side.
static NSDictionary *lastBuilt = nil;
static NSUInteger sequence = 0;

// A second look after a change: some values settle after the call that told the change (an animation of the system).
static const NSTimeInterval kSettleDelay = 0.4;
// The least time between two change events: a window that the user drags changes its size at each frame.
static const NSTimeInterval kMinEventInterval = 0.1;

static void *kGeometryContext = &kGeometryContext;

#pragma mark - the probe view

// A hidden view that fills the window of the app. UIKit tells a view when its safe area, its size or its traits
// change; the window has no notification for these. The view draws nothing and takes no touch.
@interface ScreenFactsProbeView : UIView
@property (nonatomic, copy) void (^onChange)(void);
@end

@implementation ScreenFactsProbeView

- (instancetype)initWithFrame:(CGRect)frame
{
  if ((self = [super initWithFrame:frame])) {
    self.hidden = YES;
    self.userInteractionEnabled = NO;
    self.isAccessibilityElement = NO;
    self.accessibilityElementsHidden = YES;
    self.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    [self useContainerCornerRadius];
  }
  return self;
}

// iOS 26: the corner radius of the view follows that of its container
// (UICornerConfiguration with UICornerRadius.containerConcentricRadius). The view is hidden: nothing is drawn.
// -effectiveRadiusForCorner: of this view then tells the radius (ScreenFactsSnapshot.m).
- (void)useContainerCornerRadius
{
  Class radiusClass = NSClassFromString(@"UICornerRadius");
  Class configurationClass = NSClassFromString(@"UICornerConfiguration");
  SEL radiusSelector = NSSelectorFromString(@"containerConcentricRadius");
  SEL configurationSelector = NSSelectorFromString(@"configurationWithRadius:");
  SEL setter = NSSelectorFromString(@"setCornerConfiguration:");
  if (radiusClass == Nil || configurationClass == Nil || ![radiusClass respondsToSelector:radiusSelector] ||
      ![configurationClass respondsToSelector:configurationSelector] || ![self respondsToSelector:setter]) {
    return;
  }
  @try {
    id radius = ((id (*)(Class, SEL))objc_msgSend)(radiusClass, radiusSelector);
    if (radius == nil) {
      return;
    }
    id configuration = ((id (*)(Class, SEL, id))objc_msgSend)(configurationClass, configurationSelector, radius);
    if (configuration != nil) {
      ((void (*)(id, SEL, id))objc_msgSend)(self, setter, configuration);
    }
  } @catch (NSException *exception) {
    // the view then has no corner radius of its own
  }
}

- (void)changed
{
  if (self.onChange != nil) {
    self.onChange();
  }
}

- (void)safeAreaInsetsDidChange
{
  [super safeAreaInsetsDidChange];
  [self changed];
}

- (void)layoutMarginsDidChange
{
  [super layoutMarginsDidChange];
  [self changed];
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  [self changed];
}

- (void)didMoveToWindow
{
  [super didMoveToWindow];
  [self changed];
}

- (void)traitCollectionDidChange:(UITraitCollection *)previousTraitCollection
{
  [super traitCollectionDidChange:previousTraitCollection];
  [self changed];
}

@end

#pragma mark - the module

@implementation ScreenFactsModule {
  BOOL _hasListeners;
  BOOL _observing;
  BOOL _checkPending;
  BOOL _settlePending;
  BOOL _orientationNotifications;
  CFTimeInterval _lastSentAt;
  NSDictionary *_lastSent;
  ScreenFactsProbeView *_probeView;
  id _hingeInteraction;
  id _hinge;
  __weak UIWindowScene *_observedScene;
}

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

// UIKit is read on the main thread.
- (dispatch_queue_t)methodQueue
{
  return dispatch_get_main_queue();
}

- (NSArray<NSString *> *)supportedEvents
{
  return @[ kScreenFactsEvent ];
}

- (void)startObserving
{
  _hasListeners = YES;
  [self attach];
  // the first listener gets the snapshot of now (also after a reload of the JS side)
  [self scheduleCheck];
}

- (void)stopObserving
{
  _hasListeners = NO;
  [self detach];
}

- (void)invalidate
{
  _hasListeners = NO;
  // the block keeps the module until the observers are gone
  RCTExecuteOnMainQueue(^{
    [self detach];
    [self removeProbeView];
  });
  [super invalidate];
}

- (void)dealloc
{
  // the observers hold no reference to the module; the scene is observed with key-value observing, which does
  UIWindowScene *scene = _observedScene;
  if (scene != nil) {
    @try {
      [scene removeObserver:self forKeyPath:@"effectiveGeometry" context:kGeometryContext];
    } @catch (NSException *exception) {
    }
  }
}

#pragma mark probe view, hinge

// The probe view in the window of the app. Made on the first snapshot; moved when the app has another window.
- (void)ensureProbeView
{
  UIWindow *window = [ScreenFactsSnapshot appWindow];
  if (window == nil) {
    return;
  }
  if (_probeView == nil) {
    _probeView = [[ScreenFactsProbeView alloc] initWithFrame:window.bounds];
    __weak ScreenFactsModule *weakSelf = self;
    _probeView.onChange = ^{
      [weakSelf scheduleCheck];
    };
    [self addHingeInteraction];
  }
  if (_probeView.superview != window) {
    [_probeView removeFromSuperview];
    _probeView.frame = window.bounds;
    // behind every other view of the window
    [window insertSubview:_probeView atIndex:0];
    // only this view: the corner radius of a view is known after its layout
    [_probeView layoutIfNeeded];
  }
}

- (void)removeProbeView
{
  _probeView.onChange = nil;
  [_probeView removeFromSuperview];
  _probeView = nil;
  _hingeInteraction = nil;
  _hinge = nil;
}

// iOS 27.1: UIHingeInteraction tells the state of the hinge of a fold phone to a handler.
- (void)addHingeInteraction
{
  Class interactionClass = NSClassFromString(@"UIHingeInteraction");
  SEL initializer = NSSelectorFromString(@"initWithUpdateHandler:");
  if (interactionClass == Nil || ![interactionClass instancesRespondToSelector:initializer] ||
      ![interactionClass conformsToProtocol:@protocol(UIInteraction)]) {
    return;
  }
  __weak ScreenFactsModule *weakSelf = self;
  void (^handler)(id, id) = ^(id interaction, id update) {
    ScreenFactsModule *strongSelf = weakSelf;
    if (strongSelf == nil) {
      return;
    }
    id hinge = nil;
    SEL hingeSelector = NSSelectorFromString(@"hinge");
    if ([update respondsToSelector:hingeSelector]) {
      hinge = ((id (*)(id, SEL))objc_msgSend)(update, hingeSelector);
    }
    strongSelf->_hinge = hinge;
    [strongSelf scheduleCheck];
  };
  @try {
    id interaction = ((id (*)(id, SEL, id))objc_msgSend)([interactionClass alloc], initializer, handler);
    if (interaction != nil) {
      _hingeInteraction = interaction;
      [_probeView addInteraction:(id<UIInteraction>)interaction];
    }
  } @catch (NSException *exception) {
    _hingeInteraction = nil;
  }
}

#pragma mark observers

- (void)attach
{
  if (_observing) {
    return;
  }
  _observing = YES;
  [self ensureProbeView];

  NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
  NSMutableArray<NSNotificationName> *names = [NSMutableArray arrayWithArray:@[
    UIApplicationDidBecomeActiveNotification,
    UIApplicationWillEnterForegroundNotification,
    UISceneDidActivateNotification,
    UISceneWillEnterForegroundNotification,
    UISceneWillConnectNotification,
    UISceneDidDisconnectNotification,
    UIWindowDidBecomeKeyNotification,
    UIWindowDidBecomeVisibleNotification,
    UIDeviceOrientationDidChangeNotification,
    UIContentSizeCategoryDidChangeNotification,
    UIScreenModeDidChangeNotification,
    NSProcessInfoPowerStateDidChangeNotification,
    NSProcessInfoThermalStateDidChangeNotification,
    UIAccessibilityBoldTextStatusDidChangeNotification,
    UIAccessibilityReduceMotionStatusDidChangeNotification,
    UIAccessibilityReduceTransparencyStatusDidChangeNotification,
    UIAccessibilityDarkerSystemColorsStatusDidChangeNotification,
    UIAccessibilityInvertColorsStatusDidChangeNotification,
    UIAccessibilityGrayscaleStatusDidChangeNotification,
    UIAccessibilityVoiceOverStatusDidChangeNotification,
    UIAccessibilitySwitchControlStatusDidChangeNotification,
    UIAccessibilityAssistiveTouchStatusDidChangeNotification,
    UIAccessibilityShouldDifferentiateWithoutColorDidChangeNotification,
    UIAccessibilityOnOffSwitchLabelsDidChangeNotification,
    UIAccessibilityPrefersCrossFadeTransitionsStatusDidChangeNotification,
    UIAccessibilityGuidedAccessStatusDidChangeNotification,
  ]];
  // Deprecated for scenes, but the system still posts them when the status bar changes.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
  [names addObject:UIApplicationDidChangeStatusBarFrameNotification];
  [names addObject:UIApplicationDidChangeStatusBarOrientationNotification];
#pragma clang diagnostic pop
  // iOS 27: looked up by its symbol, so that the file builds with an older SDK
  NSNotificationName __unsafe_unretained *reducedResourceUsage = (NSNotificationName __unsafe_unretained *)dlsym(
      RTLD_DEFAULT, "UIApplicationSystemPrefersReducedResourceUsageDidChangeNotification");
  if (reducedResourceUsage != NULL && *reducedResourceUsage != nil) {
    [names addObject:*reducedResourceUsage];
  }
  for (NSNotificationName name in names) {
    [center addObserver:self selector:@selector(somethingChanged:) name:name object:nil];
  }

  // The thermal state notification only comes after the state was read once.
  (void)NSProcessInfo.processInfo.thermalState;

  // UIDevice.orientation is "unknown" until the device generates orientation notifications. Nestable: this module
  // ends what it began (detach).
  [UIDevice.currentDevice beginGeneratingDeviceOrientationNotifications];
  _orientationNotifications = YES;

  [self observeScene];
}

- (void)detach
{
  if (!_observing) {
    return;
  }
  _observing = NO;
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  if (_orientationNotifications) {
    _orientationNotifications = NO;
    [UIDevice.currentDevice endGeneratingDeviceOrientationNotifications];
  }
  [self unobserveScene];
}

// UIWindowScene.effectiveGeometry (iOS 16) is key-value observing compliant: it changes when the system gives the
// scene another size or orientation.
- (void)observeScene
{
  UIWindowScene *scene = [ScreenFactsSnapshot appWindow].windowScene;
  if (scene == _observedScene) {
    return;
  }
  [self unobserveScene];
  if (scene == nil) {
    return;
  }
  if (@available(iOS 16.0, *)) {
    [scene addObserver:self forKeyPath:@"effectiveGeometry" options:0 context:kGeometryContext];
    _observedScene = scene;
  }
}

- (void)unobserveScene
{
  UIWindowScene *scene = _observedScene;
  _observedScene = nil;
  if (scene != nil) {
    @try {
      [scene removeObserver:self forKeyPath:@"effectiveGeometry" context:kGeometryContext];
    } @catch (NSException *exception) {
    }
  }
}

- (void)observeValueForKeyPath:(NSString *)keyPath
                      ofObject:(id)object
                        change:(NSDictionary<NSKeyValueChangeKey, id> *)change
                       context:(void *)context
{
  if (context != kGeometryContext) {
    [super observeValueForKeyPath:keyPath ofObject:object change:change context:context];
    return;
  }
  __weak ScreenFactsModule *weakSelf = self;
  RCTExecuteOnMainQueue(^{
    [weakSelf scheduleCheck];
  });
}

- (void)somethingChanged:(NSNotification *)notification
{
  __weak ScreenFactsModule *weakSelf = self;
  RCTExecuteOnMainQueue(^{
    [weakSelf scheduleCheck];
  });
}

#pragma mark snapshot, change event

// The snapshot of now, with its sequence number.
- (NSDictionary *)buildSnapshot
{
  [self ensureProbeView];
  NSDictionary *snapshot = [ScreenFactsSnapshot snapshotWithProbeView:_probeView hinge:_hinge];
  NSDictionary *comparable = [ScreenFactsSnapshot comparable:snapshot];
  if (lastBuilt == nil || ![lastBuilt isEqualToDictionary:comparable]) {
    lastBuilt = comparable;
    sequence += 1;
  }
  NSMutableDictionary *result = [snapshot mutableCopy];
  result[@"seq"] = @(sequence);
  return result;
}

// Many signals come for one change (a turn of the device: size, safe area, traits, orientation). They are taken
// together: one look at the next turn of the main queue, and one more after the values have settled. Two events
// are at least kMinEventInterval apart.
- (void)scheduleCheck
{
  if (!_hasListeners || _checkPending) {
    return;
  }
  _checkPending = YES;
  __weak ScreenFactsModule *weakSelf = self;
  NSTimeInterval wait = kMinEventInterval - (CACurrentMediaTime() - _lastSentAt);
  if (wait <= 0.0) {
    dispatch_async(dispatch_get_main_queue(), ^{
      [weakSelf check:YES];
    });
  } else {
    // an event went out a moment ago: the next look is when the interval is over (it sees the values of then)
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(wait * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
      [weakSelf check:YES];
    });
  }
}

- (void)check:(BOOL)settleAfter
{
  _checkPending = NO;
  if (!_hasListeners) {
    return;
  }
  if (_observing) {
    // the app can have another window or scene now
    [self observeScene];
  }
  NSDictionary *snapshot = [self buildSnapshot];
  NSDictionary *comparable = [ScreenFactsSnapshot comparable:snapshot];
  BOOL changed = _lastSent == nil || ![_lastSent isEqualToDictionary:comparable];
  if (changed) {
    _lastSent = comparable;
    _lastSentAt = CACurrentMediaTime();
    [self sendEventWithName:kScreenFactsEvent body:snapshot];
  }
  if (settleAfter && !_settlePending) {
    _settlePending = YES;
    __weak ScreenFactsModule *weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(kSettleDelay * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
      ScreenFactsModule *strongSelf = weakSelf;
      if (strongSelf != nil) {
        strongSelf->_settlePending = NO;
        [strongSelf check:NO];
      }
    });
  }
}

#pragma mark JS API

RCT_EXPORT_METHOD(getSnapshot:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
{
  @try {
    resolve([self buildSnapshot]);
  } @catch (NSException *exception) {
    reject(@"SNAPSHOT_FAILED", exception.reason ?: @"", nil);
  }
}

// The snapshot as the answer of the call itself: for code that runs while the JS bundle loads. The JS thread waits
// for the main thread here.
RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(getSnapshotSync)
{
  __block NSDictionary *snapshot = nil;
  RCTUnsafeExecuteOnMainQueueSync(^{
    @try {
      snapshot = [self buildSnapshot];
    } @catch (NSException *exception) {
      snapshot = nil;
    }
  });
  return snapshot ?: (id)kCFNull;
}

RCT_EXPORT_METHOD(getRoots:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve([ScreenFactsSnapshot roots]);
}

// One public property of one of the roots, by its name. Always resolves: { available, value, type } or
// { available: NO, reason }.
RCT_EXPORT_METHOD(read:(id)root
                  name:(id)name
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  BOOL known = NO;
  id target = [ScreenFactsSnapshot objectForRoot:root hinge:_hinge known:&known];
  if (!known) {
    resolve(@{ @"available" : @NO, @"reason" : ScreenFactsReasonUnknownRoot });
    return;
  }
  resolve([ScreenFactsReader read:name from:target]);
}

RCT_EXPORT_METHOD(getLayoutRules:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve(@{ @"supported" : @YES, @"stored" : [ScreenFactsLayoutRules stored] });
}

// Values from JS for rules that native code decides (docs/screen-facts.md, "Layout rules"). The valid part of
// `rules` takes the place of what was stored; an empty object removes everything.
RCT_EXPORT_METHOD(setLayoutRules:(id)rules
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  NSDictionary *stored = [ScreenFactsLayoutRules set:[rules isKindOfClass:[NSDictionary class]] ? rules : nil];
  UIWindow *window = [ScreenFactsSnapshot appWindow];
  // the window size request and the orientations are used at once; the iPad layout size at the next start of JS
  [ScreenFactsLayoutRules applySceneSizeRestrictions:window.windowScene];
  if (@available(iOS 16.0, *)) {
    [window.rootViewController setNeedsUpdateOfSupportedInterfaceOrientations];
  }
  [self scheduleCheck];
  resolve(@{ @"supported" : @YES, @"stored" : stored });
}

@end
