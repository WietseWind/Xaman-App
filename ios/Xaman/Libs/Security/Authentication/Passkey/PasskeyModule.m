//
//  PasskeyModule.m
//  Xaman
//
//  Passkeys for JS: isSupported, isPrfSupported, isLargeBlobSupported, create, get, cancel. The work is in
//  Passkey.swift.
//  React Native makes this module on the first JS call; it has no constants and no set-up.
//
//  A rejection has the error value as its code. When the system gave the error, its raw values are in
//  userInfo (the shape is in docs/passkeys.md), so that JS can correct the error value.
//

#import "PasskeyModule.h"
#import "Xaman-Swift.h"

static NSString *const PasskeyRawErrorDomain = @"PasskeyModule";

@implementation PasskeyModule

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

static void PasskeyFinish(RCTPromiseResolveBlock resolve, RCTPromiseRejectBlock reject,
                          NSString *response, NSString *code, NSString *message, NSDictionary *native) {
  if (response != nil) {
    resolve(response);
    return;
  }
  NSError *error = native != nil ? [NSError errorWithDomain:PasskeyRawErrorDomain code:0 userInfo:native] : nil;
  reject(code ?: @"FAILED", message, error);
}

RCT_EXPORT_METHOD(isSupported:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve(@([Passkey isSupported]));
}

RCT_EXPORT_METHOD(isPrfSupported:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve(@([Passkey isPrfSupported]));
}

RCT_EXPORT_METHOD(isLargeBlobSupported:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  resolve(@([Passkey isLargeBlobSupported]));
}

RCT_EXPORT_METHOD(cancel:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [Passkey cancel:^(BOOL ended) {
    resolve(@(ended));
  }];
}

RCT_EXPORT_METHOD(create:(NSString *)requestJson
                  settings:(NSDictionary *)settings
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [Passkey create:requestJson ?: @""
         settings:settings
       completion:^(NSString *response, NSString *code, NSString *message, NSDictionary *native) {
    PasskeyFinish(resolve, reject, response, code, message, native);
  }];
}

RCT_EXPORT_METHOD(get:(NSString *)requestJson
                  settings:(NSDictionary *)settings
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [Passkey get:requestJson ?: @""
      settings:settings
    completion:^(NSString *response, NSString *code, NSString *message, NSDictionary *native) {
    PasskeyFinish(resolve, reject, response, code, message, native);
  }];
}

@end
