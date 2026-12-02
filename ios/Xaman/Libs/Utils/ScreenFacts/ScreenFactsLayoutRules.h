//
//  ScreenFactsLayoutRules.h
//  Xaman
//
//  Device rules that native code decides before JS runs (the iPad layout size, the orientations, the window size
//  request), with values that JS can give. See docs/screen-facts.md, "Layout rules".
//
//  Nothing is stored until JS calls ScreenFactsModule.setLayoutRules. With nothing stored every method here
//  answers "no value from JS", and the native code uses its own values, as before.
//

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface ScreenFactsLayoutRules : NSObject

// iPad: the short side of the screen from which the app has a layout size of its own. `fallback` when JS gave none.
+ (CGFloat)padShortSideMinOr:(CGFloat)fallback;

// iPad: the layout size that JS gave. NO when JS gave none (the native rule then makes the size).
+ (BOOL)padLayoutSize:(CGSize *)size;

// The orientations of the app that JS gave (UIInterfaceOrientationMask). 0 when JS gave none.
+ (UIInterfaceOrientationMask)orientationMask;

// The window size request that JS gave: sets the size restrictions of the scene. NO when JS gave none, and nothing
// is changed then.
+ (BOOL)applySceneSizeRestrictions:(nullable UIWindowScene *)windowScene;

// What is stored, in the form of `set:`. An empty dictionary when nothing is stored.
+ (NSDictionary *)stored;

// The valid part of `rules`, in the stored form. Unknown keys and values that are not valid are left out.
+ (NSDictionary *)validated:(nullable NSDictionary *)rules;

// Stores the valid part of `rules` in place of what was stored. An empty or nil dictionary removes everything.
// Returns what is stored after it.
+ (NSDictionary *)set:(nullable NSDictionary *)rules;

// For tests: the user defaults to use (nil = the standard ones).
+ (void)useDefaults:(nullable NSUserDefaults *)defaults;

@end

NS_ASSUME_NONNULL_END
