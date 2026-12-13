#import <XCTest/XCTest.h>
#import <ReactNativeNavigation/RNNOverlayManager.h>
#import "../Xaman/Libs/UI/PinPadView/PinPadViewManager.h"

// UIKit creates UIKey objects. Test the input delivered to the responder after UIKit decodes the key.
@interface XamanPinPadView (Testing)
- (BOOL)handleCharacters:(NSString *)value code:(UIKeyboardHIDUsage)code modifiers:(UIKeyModifierFlags)modifiers;
@end

@interface PinPadViewTest : XCTestCase
@end

@implementation PinPadViewTest {
  UIWindow *_original;
  UIWindow *_window;
  XamanPinPadView *_pad;
  NSMutableArray *_events;
}

- (void)setUp
{
  [super setUp];
  UIWindowScene *scene = UIApplication.sharedApplication.delegate.window.windowScene;
  _original = scene.keyWindow;
  _window = [[UIWindow alloc] initWithWindowScene:scene];
  _window.rootViewController = [UIViewController new];
  [_window makeKeyAndVisible];
  _pad = [[XamanPinPadView alloc] initWithFrame:CGRectMake(0, 60, 200, 200)];
  NSMutableArray *events = [NSMutableArray new];
  _events = events;
  _pad.onPinKey = ^(NSDictionary *event) { [events addObject:event]; };
  [_window.rootViewController.view addSubview:_pad];
}

- (void)tearDown
{
  [_pad removeFromSuperview];
  _window.hidden = YES;
  [_original makeKeyWindow];
  _window = nil;
  _original = nil;
  [super tearDown];
}

- (void)testDigitsAndDeleteOnly
{
  XCTAssertTrue([_pad handleCharacters:@"0" code:UIKeyboardHIDUsageKeypad0 modifiers:UIKeyModifierNumericPad]);
  XCTAssertTrue([_pad handleCharacters:@"1" code:UIKeyboardHIDUsageKeyboard1 modifiers:UIKeyModifierShift]);
  XCTAssertTrue([_pad handleCharacters:@"" code:UIKeyboardHIDUsageKeyboardDeleteOrBackspace modifiers:0]);
  for (NSString *text in @[@"", @"!", @"a", @"12", @"\t", @" ", @"\r"]) {
    XCTAssertFalse([_pad handleCharacters:text code:0 modifiers:0]);
  }
  for (NSNumber *flags in @[@(UIKeyModifierControl), @(UIKeyModifierCommand), @(UIKeyModifierAlternate)]) {
    XCTAssertFalse([_pad handleCharacters:@"1" code:UIKeyboardHIDUsageKeyboard1 modifiers:flags.integerValue]);
  }
  NSArray *expected = @[@{ @"key" : @"0" }, @{ @"key" : @"1" }, @{ @"key" : @"Backspace" }];
  XCTAssertEqualObjects(_events, expected);
}

- (void)testOnlyTheVisiblePadReceivesInput
{
  UIView *cover = [[UIView alloc] initWithFrame:_pad.frame];
  [_pad.superview addSubview:cover];
  XCTAssertFalse([_pad handleCharacters:@"2" code:UIKeyboardHIDUsageKeyboard2 modifiers:0]);
  [cover removeFromSuperview];
  _window.userInteractionEnabled = NO;
  XCTAssertFalse([_pad handleCharacters:@"2" code:UIKeyboardHIDUsageKeyboard2 modifiers:0]);
  _window.userInteractionEnabled = YES;
  [_pad removeFromSuperview];
  XCTAssertFalse([_pad handleCharacters:@"2" code:UIKeyboardHIDUsageKeyboard2 modifiers:0]);
  XCTAssertEqual(_events.count, 0);
}

- (void)testClosingAnOlderOverlayDoesNotTakeFocusFromTheLock
{
  RNNOverlayManager *manager = [RNNOverlayManager new];
  RNNOverlayWindow *older = [[RNNOverlayWindow alloc] initWithWindowScene:_window.windowScene];
  older.rootViewController = [UIViewController new];
  [manager showOverlayWindowAsKeyWindow:older];
  RNNOverlayWindow *lock = [[RNNOverlayWindow alloc] initWithWindowScene:_window.windowScene];
  lock.rootViewController = [UIViewController new];
  [manager showOverlayWindowAsKeyWindow:lock];
  lock.accessibilityModal = YES;
  RNNOverlayWindow *prompt = [[RNNOverlayWindow alloc] initWithWindowScene:_window.windowScene];
  prompt.rootViewController = [UIViewController new];
  [manager showOverlayWindowAsKeyWindow:prompt];
  [manager dismissOverlay:older.rootViewController];
  XCTAssertTrue(prompt.isKeyWindow);
  [manager dismissOverlay:prompt.rootViewController];
  XCTAssertTrue(lock.isKeyWindow);
  XCTAssertEqual(lock.previousWindow, _window);
  XCTAssertFalse([_pad handleCharacters:@"2" code:UIKeyboardHIDUsageKeyboard2 modifiers:0]);
  [manager dismissOverlay:lock.rootViewController];
  XCTAssertTrue(_window.isKeyWindow);

  XCTestExpectation *restored = [self expectationWithDescription:@"The pad receives presses again"];
  dispatch_async(dispatch_get_main_queue(), ^{
    XCTAssertTrue(self->_pad.isFirstResponder);
    XCTAssertTrue([self->_pad handleCharacters:@"2" code:UIKeyboardHIDUsageKeyboard2 modifiers:0]);
    XCTAssertEqual(self->_events.count, 1);
    [restored fulfill];
  });
  [self waitForExpectationsWithTimeout:2 handler:nil];
}

@end
