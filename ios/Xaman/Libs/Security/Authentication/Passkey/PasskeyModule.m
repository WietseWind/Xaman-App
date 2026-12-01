//
//  PasskeyModule.m
//  Xaman
//
//  Passkeys for JS: isSupported, isPrfSupported, create, get. The work is in Passkey.swift.
//  React Native makes this module on the first JS call; it has no constants and no set-up.
//

#import "PasskeyModule.h"
#import "Xaman-Swift.h"

@implementation PasskeyModule

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup {
  return NO;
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

RCT_EXPORT_METHOD(create:(NSString *)requestJson
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [Passkey create:requestJson ?: @"" completion:^(NSString *response, NSString *code, NSString *message) {
    if (response != nil) {
      resolve(response);
    } else {
      reject(code ?: @"FAILED", message, nil);
    }
  }];
}

RCT_EXPORT_METHOD(get:(NSString *)requestJson
                  preferImmediatelyAvailable:(BOOL)preferImmediatelyAvailable
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [Passkey get:requestJson ?: @""
      preferImmediatelyAvailable:preferImmediatelyAvailable
      completion:^(NSString *response, NSString *code, NSString *message) {
    if (response != nil) {
      resolve(response);
    } else {
      reject(code ?: @"FAILED", message, nil);
    }
  }];
}

@end
