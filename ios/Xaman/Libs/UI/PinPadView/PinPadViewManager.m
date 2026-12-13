#import "PinPadViewManager.h"

// The visible pad itself receives presses. No text field, clipboard, system keyboard
// or app-wide key listener. Only digits and Backspace reach this pad's React handler.
@implementation XamanPinPadView

- (BOOL)canBecomeFirstResponder
{
  return YES;
}

- (void)didMoveToWindow
{
  [super didMoveToWindow];
  NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
  [center removeObserver:self name:UIWindowDidBecomeKeyNotification object:nil];
  [center removeObserver:self name:UIApplicationDidBecomeActiveNotification object:nil];
  if (!self.window) return;

  [center addObserver:self selector:@selector(focusPad:) name:UIWindowDidBecomeKeyNotification object:self.window];
  [center addObserver:self selector:@selector(focusPad:) name:UIApplicationDidBecomeActiveNotification object:nil];
  [self focusPad:nil];
}

- (void)focusPad:(NSNotification *)notification
{
  // Let the overlay manager finish restoring interaction on the window first.
  dispatch_async(dispatch_get_main_queue(), ^{
    // The authentication sheet starts at scale zero. It can take focus before the
    // animation completes, but each press must still pass the visibility check below.
    UIWindow *window = self.window;
    if (!window.isKeyWindow || !window.userInteractionEnabled || self.isFirstResponder) return;
    UIViewController *presented = window.rootViewController.presentedViewController;
    if (presented && ![self isDescendantOfView:presented.view]) return;
    [self becomeFirstResponder];
  });
}

- (BOOL)canReceivePinKey
{
  UIWindow *window = self.window;
  if (!window.isKeyWindow || window.accessibilityElementsHidden ||
      UIApplication.sharedApplication.applicationState != UIApplicationStateActive ||
      (window.windowScene && window.windowScene.activationState != UISceneActivationStateForegroundActive) ||
      CGRectIsEmpty(self.bounds)) {
    return NO;
  }

  for (UIView *view = self; view; view = view.superview) {
    if (view.hidden || view.alpha <= 0.01 || view.accessibilityElementsHidden) return NO;
  }

  // A dialog or another screen may cover the pad within the same window.
  CGPoint middle = CGPointMake(CGRectGetMidX(self.bounds), CGRectGetMidY(self.bounds));
  UIView *hit = [window hitTest:[self convertPoint:middle toView:window] withEvent:nil];
  return [hit isDescendantOfView:self];
}

- (BOOL)handleCharacters:(NSString *)value code:(UIKeyboardHIDUsage)code modifiers:(UIKeyModifierFlags)modifiers
{
  if (!_onPinKey || (modifiers & (UIKeyModifierCommand | UIKeyModifierControl | UIKeyModifierAlternate))) {
    return NO;
  }

  // Use the character produced by this layout (including Shift on AZERTY and the numeric keypad).
  if (code == UIKeyboardHIDUsageKeyboardDeleteOrBackspace) {
    value = @"Backspace";
  } else if (value.length != 1 || [value characterAtIndex:0] < '0' || [value characterAtIndex:0] > '9') {
    return NO;
  }

  if (![self canReceivePinKey]) return NO;
  _onPinKey(@{ @"key" : value });
  return YES;
}

- (void)pressesBegan:(NSSet<UIPress *> *)presses withEvent:(UIPressesEvent *)event
{
  NSMutableSet *unhandled = [presses mutableCopy];
  for (UIPress *press in presses) {
    UIKey *key = press.key;
    if (key && [self handleCharacters:key.characters code:key.keyCode modifiers:key.modifierFlags]) {
      [unhandled removeObject:press];
    }
  }
  if (unhandled.count) [super pressesBegan:unhandled withEvent:event];
}

@end

@implementation PinPadViewManager

RCT_EXPORT_MODULE(XamanPinPadView)
RCT_EXPORT_VIEW_PROPERTY(onPinKey, RCTDirectEventBlock)

- (UIView *)view
{
  return [XamanPinPadView new];
}

@end
