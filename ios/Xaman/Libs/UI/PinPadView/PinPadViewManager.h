#import <React/RCTView.h>
#import <React/RCTViewManager.h>

@interface XamanPinPadView : RCTView
@property (nonatomic, copy) RCTDirectEventBlock onPinKey;
@end

@interface PinPadViewManager : RCTViewManager
@end
