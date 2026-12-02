//
//  ScreenFactsLayoutRules.m
//  Xaman
//

#import "ScreenFactsLayoutRules.h"

static NSString *const kStoreKey = @"XamanScreenFactsLayoutRules";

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
  // only the four orientation bits (1 << 1 ... 1 << 4), and at least one of them
  if (FiniteNumber(rules[kOrientationMask], &number) && number == floor(number) && number > 0.0 && number <= 30.0 &&
      (((NSUInteger)number) & ~(NSUInteger)UIInterfaceOrientationMaskAll) == 0) {
    valid[kOrientationMask] = @((NSUInteger)number);
  }
  NSDictionary *minimum = ValidSize(rules[kSceneMinimumSize]);
  if (minimum != nil) {
    valid[kSceneMinimumSize] = minimum;
  }
  NSDictionary *maximum = ValidSize(rules[kSceneMaximumSize]);
  if (maximum != nil) {
    valid[kSceneMaximumSize] = maximum;
  }
  return valid;
}

+ (NSDictionary *)stored
{
  id stored = [Defaults() objectForKey:kStoreKey];
  // what is stored is checked again at each read: a value that this build does not take is not used
  return [self validated:[stored isKindOfClass:[NSDictionary class]] ? stored : nil];
}

+ (NSDictionary *)set:(NSDictionary *)rules
{
  NSDictionary *valid = [self validated:rules];
  if (valid.count == 0) {
    [Defaults() removeObjectForKey:kStoreKey];
  } else {
    [Defaults() setObject:valid forKey:kStoreKey];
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
  return value != nil ? (UIInterfaceOrientationMask)value.unsignedIntegerValue : 0;
}

+ (BOOL)applySceneSizeRestrictions:(UIWindowScene *)windowScene
{
  CGSize minimum = CGSizeZero;
  CGSize maximum = CGSizeZero;
  BOOL hasMinimum = StoredSize(kSceneMinimumSize, &minimum);
  BOOL hasMaximum = StoredSize(kSceneMaximumSize, &maximum);
  if (!hasMinimum && !hasMaximum) {
    return NO;
  }
  UISceneSizeRestrictions *restrictions = windowScene.sizeRestrictions;
  if (restrictions != nil) {
    if (hasMaximum) {
      restrictions.maximumSize = maximum;
    }
    if (hasMinimum) {
      restrictions.minimumSize = minimum;
    }
  }
  return YES;
}

@end
