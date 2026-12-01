//
//  Passkey.swift
//  Xaman
//
//  Platform passkeys through AuthenticationServices. WebAuthn JSON in, WebAuthn JSON out.
//  Nothing in this file runs until JS calls PasskeyModule (docs/passkeys.md).
//

import AuthenticationServices
import CryptoKit
import Foundation
import UIKit

/* Error values ==================================================================== */
// The same strings on Android (PasskeyErrors.java) and in JS (src/common/libs/passkey.ts).
enum PasskeyErrorCode {
  static let cancelled = "CANCELLED"
  static let noCredential = "NO_CREDENTIAL"
  static let notSupported = "NOT_SUPPORTED"
  static let notConfigured = "NOT_CONFIGURED"
  static let domainNotAssociated = "DOMAIN_NOT_ASSOCIATED"
  static let invalidOptions = "INVALID_OPTIONS"
  static let credentialExcluded = "CREDENTIAL_EXCLUDED"
  static let prfNotSupported = "PRF_NOT_SUPPORTED"
  static let inProgress = "IN_PROGRESS"
  static let failed = "FAILED"
}

struct PasskeyFailure: Error, Equatable {
  let code: String
  let message: String

  static func invalid(_ message: String) -> PasskeyFailure {
    return PasskeyFailure(code: PasskeyErrorCode.invalidOptions, message: message)
  }
}

/* base64url ==================================================================== */
enum PasskeyBase64Url {
  static func encode(_ data: Data) -> String {
    return data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  // Strict: the URL-safe alphabet only, no padding (the WebAuthn JSON form). nil for anything else.
  static func decode(_ value: String) -> Data? {
    let bytes = Array(value.utf8)
    if bytes.count % 4 == 1 {
      return nil
    }
    for byte in bytes {
      let isAlpha = (byte >= 65 && byte <= 90) || (byte >= 97 && byte <= 122)
      let isDigit = byte >= 48 && byte <= 57
      if !isAlpha && !isDigit && byte != 45 && byte != 95 {
        return nil
      }
    }
    var base64 = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    while base64.count % 4 != 0 {
      base64.append("=")
    }
    return Data(base64Encoded: base64)
  }
}

/* Options ==================================================================== */
struct PasskeyPrfValues: Equatable {
  let first: Data
  let second: Data?
}

struct PasskeyCreationOptions: Equatable {
  let rpId: String
  let challenge: Data
  let userId: Data
  let userName: String
  let displayName: String?
  let userVerification: String?
  let excludeCredentials: [Data]
  // the request has extensions.prf
  let prfRequested: Bool
  // extensions.prf.eval, when given
  let prfEval: PasskeyPrfValues?
}

struct PasskeyRequestOptions: Equatable {
  let rpId: String
  let challenge: Data
  let allowCredentials: [Data]
  let userVerification: String?
  let prfRequested: Bool
  let prfEval: PasskeyPrfValues?
  let prfEvalByCredential: [Data: PasskeyPrfValues]
}

// Reads PublicKeyCredentialCreationOptionsJSON / PublicKeyCredentialRequestOptionsJSON (WebAuthn level 3).
// Throws PasskeyFailure: INVALID_OPTIONS for a request that is not well formed, NOT_SUPPORTED for a well formed
// request that a platform passkey cannot serve.
enum PasskeyOptionsParser {
  static let es256 = -7
  static let userVerificationValues = ["required", "preferred", "discouraged"]

  static func creation(json: String) throws -> PasskeyCreationOptions {
    let root = try object(json)

    guard let rp = root["rp"] as? [String: Any] else {
      throw PasskeyFailure.invalid("rp is missing")
    }
    let rpId = try string(rp["id"], "rp.id")

    guard let user = root["user"] as? [String: Any] else {
      throw PasskeyFailure.invalid("user is missing")
    }
    let userId = try bytes(user["id"], "user.id")
    if userId.count > 64 {
      throw PasskeyFailure.invalid("user.id is longer than 64 bytes")
    }
    let userName = try string(user["name"], "user.name")
    var displayName: String?
    if let value = user["displayName"], !(value is NSNull) {
      guard let text = value as? String else {
        throw PasskeyFailure.invalid("user.displayName is not a string")
      }
      displayName = text
    }

    let challenge = try bytes(root["challenge"], "challenge")

    // Apple platform passkeys are ES256 only
    if let params = root["pubKeyCredParams"], !(params is NSNull) {
      guard let list = params as? [Any] else {
        throw PasskeyFailure.invalid("pubKeyCredParams is not a list")
      }
      let hasEs256 = list.contains { item in
        guard let entry = item as? [String: Any] else { return false }
        return (entry["type"] as? String) == "public-key" && integer(entry["alg"]) == es256
      }
      if !list.isEmpty && !hasEs256 {
        throw PasskeyFailure(code: PasskeyErrorCode.notSupported, message: "pubKeyCredParams has no ES256 (-7)")
      }
    }

    var userVerification: String?
    if let selection = root["authenticatorSelection"], !(selection is NSNull) {
      guard let selection = selection as? [String: Any] else {
        throw PasskeyFailure.invalid("authenticatorSelection is not an object")
      }
      if (selection["authenticatorAttachment"] as? String) == "cross-platform" {
        throw PasskeyFailure(
          code: PasskeyErrorCode.notSupported,
          message: "authenticatorAttachment cross-platform: only platform passkeys"
        )
      }
      userVerification = knownUserVerification(selection["userVerification"])
    }

    let excludeCredentials = try descriptors(root["excludeCredentials"], "excludeCredentials")
    let prf = try prfInput(root["extensions"], allowByCredential: false)

    return PasskeyCreationOptions(
      rpId: rpId,
      challenge: challenge,
      userId: userId,
      userName: userName,
      displayName: displayName,
      userVerification: userVerification,
      excludeCredentials: excludeCredentials,
      prfRequested: prf.requested,
      prfEval: prf.eval
    )
  }

  static func request(json: String) throws -> PasskeyRequestOptions {
    let root = try object(json)

    let rpId = try string(root["rpId"], "rpId")
    let challenge = try bytes(root["challenge"], "challenge")
    let allowCredentials = try descriptors(root["allowCredentials"], "allowCredentials")
    let prf = try prfInput(root["extensions"], allowByCredential: true)

    if !prf.byCredential.isEmpty {
      if allowCredentials.isEmpty {
        throw PasskeyFailure.invalid("extensions.prf.evalByCredential needs allowCredentials")
      }
      for credentialId in prf.byCredential.keys where !allowCredentials.contains(credentialId) {
        throw PasskeyFailure.invalid("extensions.prf.evalByCredential has a credential that is not in allowCredentials")
      }
    }

    return PasskeyRequestOptions(
      rpId: rpId,
      challenge: challenge,
      allowCredentials: allowCredentials,
      userVerification: knownUserVerification(root["userVerification"]),
      prfRequested: prf.requested,
      prfEval: prf.eval,
      prfEvalByCredential: prf.byCredential
    )
  }

  /* Helpers ==================================================================== */
  private static func object(_ json: String) throws -> [String: Any] {
    guard let data = json.data(using: .utf8),
          let parsed = try? JSONSerialization.jsonObject(with: data, options: []),
          let root = parsed as? [String: Any]
    else {
      throw PasskeyFailure.invalid("the options are not a JSON object")
    }
    return root
  }

  private static func string(_ value: Any?, _ name: String) throws -> String {
    guard let text = value as? String, !text.isEmpty else {
      throw PasskeyFailure.invalid("\(name) is missing")
    }
    return text
  }

  private static func bytes(_ value: Any?, _ name: String) throws -> Data {
    guard let text = value as? String, !text.isEmpty else {
      throw PasskeyFailure.invalid("\(name) is missing")
    }
    guard let data = PasskeyBase64Url.decode(text), !data.isEmpty else {
      throw PasskeyFailure.invalid("\(name) is not base64url")
    }
    return data
  }

  // JSON numbers only: true and false are NSNumber too, and are not an algorithm
  private static func integer(_ value: Any?) -> Int? {
    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else {
      return nil
    }
    return number.intValue
  }

  // An unknown value counts as not given (WebAuthn: unknown enumeration values are ignored)
  private static func knownUserVerification(_ value: Any?) -> String? {
    guard let text = value as? String, userVerificationValues.contains(text) else {
      return nil
    }
    return text
  }

  // Entries of another type than "public-key" are ignored (WebAuthn)
  private static func descriptors(_ value: Any?, _ name: String) throws -> [Data] {
    guard let value = value, !(value is NSNull) else {
      return []
    }
    guard let list = value as? [Any] else {
      throw PasskeyFailure.invalid("\(name) is not a list")
    }
    var result: [Data] = []
    for item in list {
      guard let entry = item as? [String: Any] else {
        throw PasskeyFailure.invalid("\(name) has an entry that is not an object")
      }
      if (entry["type"] as? String) != "public-key" {
        continue
      }
      result.append(try bytes(entry["id"], "\(name).id"))
    }
    return result
  }

  private static func prfValues(_ value: Any?, _ name: String) throws -> PasskeyPrfValues {
    guard let entry = value as? [String: Any] else {
      throw PasskeyFailure.invalid("\(name) is not an object")
    }
    let first = try bytes(entry["first"], "\(name).first")
    var second: Data?
    if let value = entry["second"], !(value is NSNull) {
      second = try bytes(value, "\(name).second")
    }
    return PasskeyPrfValues(first: first, second: second)
  }

  private static func prfInput(
    _ extensions: Any?,
    allowByCredential: Bool
  ) throws -> (requested: Bool, eval: PasskeyPrfValues?, byCredential: [Data: PasskeyPrfValues]) {
    guard let extensions = extensions, !(extensions is NSNull) else {
      return (false, nil, [:])
    }
    guard let extensions = extensions as? [String: Any] else {
      throw PasskeyFailure.invalid("extensions is not an object")
    }
    guard let value = extensions["prf"], !(value is NSNull) else {
      return (false, nil, [:])
    }
    guard let prf = value as? [String: Any] else {
      throw PasskeyFailure.invalid("extensions.prf is not an object")
    }

    var eval: PasskeyPrfValues?
    if let value = prf["eval"], !(value is NSNull) {
      eval = try prfValues(value, "extensions.prf.eval")
    }

    var byCredential: [Data: PasskeyPrfValues] = [:]
    if let value = prf["evalByCredential"], !(value is NSNull) {
      if !allowByCredential {
        throw PasskeyFailure.invalid("extensions.prf.evalByCredential is not allowed in create")
      }
      guard let map = value as? [String: Any] else {
        throw PasskeyFailure.invalid("extensions.prf.evalByCredential is not an object")
      }
      for (key, entry) in map {
        guard let credentialId = PasskeyBase64Url.decode(key), !credentialId.isEmpty else {
          throw PasskeyFailure.invalid("extensions.prf.evalByCredential has a key that is not base64url")
        }
        byCredential[credentialId] = try prfValues(entry, "extensions.prf.evalByCredential")
      }
    }

    return (true, eval, byCredential)
  }
}

/* Error mapping ==================================================================== */
enum PasskeyErrorMapper {
  static let authorizationErrorDomain = "com.apple.AuthenticationServices.AuthorizationError"

  // ASAuthorizationError has no own code for "no passkey for this request" and "the app is not associated with the
  // domain": the system reports them as canceled (1001) and failed (1004), and only the text tells them apart.
  static func code(domain: String, code: Int, text: String) -> String {
    guard domain == authorizationErrorDomain else {
      return PasskeyErrorCode.failed
    }
    let lower = text.lowercased()
    switch code {
    case 1001: // canceled
      return lower.contains("no credentials available") ? PasskeyErrorCode.noCredential : PasskeyErrorCode.cancelled
    case 1004: // failed
      return lower.contains("not associated with domain")
        ? PasskeyErrorCode.domainNotAssociated
        : PasskeyErrorCode.failed
    case 1006: // matchedExcludedCredential (iOS 18)
      return PasskeyErrorCode.credentialExcluded
    case 1010: // deviceNotConfiguredForPasskeyCreation (iOS 26)
      return PasskeyErrorCode.notConfigured
    default:
      return PasskeyErrorCode.failed
    }
  }
}

/* Responses ==================================================================== */
// RegistrationResponseJSON / AuthenticationResponseJSON (WebAuthn level 3), as a JSON string.
enum PasskeyResponseBuilder {
  static func registration(
    credentialId: Data,
    clientDataJSON: Data,
    attestationObject: Data,
    attachment: String?,
    prfEnabled: Bool?,
    prfResults: PasskeyPrfValues?
  ) -> String? {
    let id = PasskeyBase64Url.encode(credentialId)
    var result: [String: Any] = [
      "id": id,
      "rawId": id,
      "type": "public-key",
      "response": [
        "clientDataJSON": PasskeyBase64Url.encode(clientDataJSON),
        "attestationObject": PasskeyBase64Url.encode(attestationObject),
        "transports": ["internal", "hybrid"],
      ] as [String: Any],
      "clientExtensionResults": extensionResults(prfEnabled: prfEnabled, prfResults: prfResults),
    ]
    if let attachment = attachment {
      result["authenticatorAttachment"] = attachment
    }
    return serialize(result)
  }

  static func assertion(
    credentialId: Data,
    clientDataJSON: Data,
    authenticatorData: Data,
    signature: Data,
    userHandle: Data?,
    attachment: String?,
    prfResults: PasskeyPrfValues?
  ) -> String? {
    let id = PasskeyBase64Url.encode(credentialId)
    var response: [String: Any] = [
      "clientDataJSON": PasskeyBase64Url.encode(clientDataJSON),
      "authenticatorData": PasskeyBase64Url.encode(authenticatorData),
      "signature": PasskeyBase64Url.encode(signature),
    ]
    if let userHandle = userHandle, !userHandle.isEmpty {
      response["userHandle"] = PasskeyBase64Url.encode(userHandle)
    }
    var result: [String: Any] = [
      "id": id,
      "rawId": id,
      "type": "public-key",
      "response": response,
      "clientExtensionResults": extensionResults(prfEnabled: nil, prfResults: prfResults),
    ]
    if let attachment = attachment {
      result["authenticatorAttachment"] = attachment
    }
    return serialize(result)
  }

  private static func extensionResults(prfEnabled: Bool?, prfResults: PasskeyPrfValues?) -> [String: Any] {
    var prf: [String: Any] = [:]
    if let prfEnabled = prfEnabled {
      prf["enabled"] = prfEnabled
    }
    if let prfResults = prfResults {
      var results: [String: Any] = ["first": PasskeyBase64Url.encode(prfResults.first)]
      if let second = prfResults.second {
        results["second"] = PasskeyBase64Url.encode(second)
      }
      prf["results"] = results
    }
    return prf.isEmpty ? [:] : ["prf": prf]
  }

  private static func serialize(_ value: [String: Any]) -> String? {
    guard let data = try? JSONSerialization.data(withJSONObject: value, options: []) else {
      return nil
    }
    return String(data: data, encoding: .utf8)
  }
}

/* Authorization ==================================================================== */
typealias PasskeyCompletion = (_ response: String?, _ code: String?, _ message: String?) -> Void

// One request at a time. Keeps the controller and itself alive until the system answers. Main thread only.
@available(iOS 16.0, *)
final class PasskeyAuthorization: NSObject, ASAuthorizationControllerDelegate,
  ASAuthorizationControllerPresentationContextProviding {
  private static var current: PasskeyAuthorization?

  private let completion: PasskeyCompletion
  private let window: UIWindow
  private var controller: ASAuthorizationController?

  private init(window: UIWindow, completion: @escaping PasskeyCompletion) {
    self.window = window
    self.completion = completion
  }

  static func start(request: ASAuthorizationRequest, preferImmediatelyAvailable: Bool, completion: @escaping PasskeyCompletion) {
    if current != nil {
      completion(nil, PasskeyErrorCode.inProgress, "Another passkey request is open")
      return
    }
    guard let window = keyWindow() else {
      completion(nil, PasskeyErrorCode.failed, "No window to show the passkey sheet in")
      return
    }

    let authorization = PasskeyAuthorization(window: window, completion: completion)
    let controller = ASAuthorizationController(authorizationRequests: [request])
    controller.delegate = authorization
    controller.presentationContextProvider = authorization
    authorization.controller = controller
    current = authorization

    if preferImmediatelyAvailable {
      controller.performRequests(options: .preferImmediatelyAvailableCredentials)
    } else {
      controller.performRequests()
    }
  }

  private static func keyWindow() -> UIWindow? {
    let windows = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .filter { $0.activationState == .foregroundActive || $0.activationState == .foregroundInactive }
      .flatMap { $0.windows }
    return windows.first { $0.isKeyWindow } ?? windows.first
  }

  private func finish(_ response: String?, _ code: String?, _ message: String?) {
    PasskeyAuthorization.current = nil
    controller = nil
    completion(response, code, message)
  }

  private static func data(_ key: SymmetricKey) -> Data {
    return key.withUnsafeBytes { Data($0) }
  }

  func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
    return window
  }

  func authorizationController(
    controller: ASAuthorizationController,
    didCompleteWithAuthorization authorization: ASAuthorization
  ) {
    if let credential = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialRegistration {
      guard let attestationObject = credential.rawAttestationObject else {
        finish(nil, PasskeyErrorCode.failed, "The system gave no attestation object")
        return
      }
      var attachment: String?
      if #available(iOS 16.6, *) {
        attachment = credential.attachment == .platform ? "platform" : "cross-platform"
      }
      var prfEnabled: Bool?
      var prfResults: PasskeyPrfValues?
      if #available(iOS 18.0, *), let prf = credential.prf {
        prfEnabled = prf.isSupported
        if let first = prf.first {
          prfResults = PasskeyPrfValues(
            first: PasskeyAuthorization.data(first),
            second: prf.second.map { PasskeyAuthorization.data($0) }
          )
        }
      }
      let response = PasskeyResponseBuilder.registration(
        credentialId: credential.credentialID,
        clientDataJSON: credential.rawClientDataJSON,
        attestationObject: attestationObject,
        attachment: attachment,
        prfEnabled: prfEnabled,
        prfResults: prfResults
      )
      finishWith(response)
      return
    }

    if let credential = authorization.credential as? ASAuthorizationPlatformPublicKeyCredentialAssertion {
      let authenticatorData: Data? = credential.rawAuthenticatorData
      let signature: Data? = credential.signature
      let userHandle: Data? = credential.userID
      guard let authenticatorData = authenticatorData, let signature = signature else {
        finish(nil, PasskeyErrorCode.failed, "The system gave no signature")
        return
      }
      var attachment: String?
      if #available(iOS 16.6, *) {
        attachment = credential.attachment == .platform ? "platform" : "cross-platform"
      }
      var prfResults: PasskeyPrfValues?
      if #available(iOS 18.0, *), let prf = credential.prf {
        prfResults = PasskeyPrfValues(
          first: PasskeyAuthorization.data(prf.first),
          second: prf.second.map { PasskeyAuthorization.data($0) }
        )
      }
      let response = PasskeyResponseBuilder.assertion(
        credentialId: credential.credentialID,
        clientDataJSON: credential.rawClientDataJSON,
        authenticatorData: authenticatorData,
        signature: signature,
        userHandle: userHandle,
        attachment: attachment,
        prfResults: prfResults
      )
      finishWith(response)
      return
    }

    finish(nil, PasskeyErrorCode.failed, "The system gave another kind of credential")
  }

  func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
    let nsError = error as NSError
    let underlying = nsError.userInfo[NSUnderlyingErrorKey] as? NSError
    let text = [
      nsError.localizedDescription,
      nsError.localizedFailureReason ?? "",
      underlying?.localizedDescription ?? "",
      underlying?.localizedFailureReason ?? "",
    ].joined(separator: " ")
    let code = PasskeyErrorMapper.code(domain: nsError.domain, code: nsError.code, text: text)
    finish(nil, code, "\(nsError.domain) \(nsError.code): \(nsError.localizedDescription)")
  }

  private func finishWith(_ response: String?) {
    if let response = response {
      finish(response, nil, nil)
    } else {
      finish(nil, PasskeyErrorCode.failed, "The response could not be written as JSON")
    }
  }
}

/* Entry points (called by PasskeyModule.m) ==================================================================== */
@objc class Passkey: NSObject {
  // Platform passkeys: iOS 16 and later. The deployment target is iOS 15.
  @objc static func isSupported() -> Bool {
    if #available(iOS 16.0, *) {
      return true
    }
    return false
  }

  // The PRF extension: iOS 18 and later.
  @objc static func isPrfSupported() -> Bool {
    if #available(iOS 18.0, *) {
      return true
    }
    return false
  }

  @objc static func create(_ json: String, completion: @escaping PasskeyCompletion) {
    guard #available(iOS 16.0, *) else {
      completion(nil, PasskeyErrorCode.notSupported, "Passkeys need iOS 16 or later")
      return
    }

    let options: PasskeyCreationOptions
    do {
      options = try PasskeyOptionsParser.creation(json: json)
    } catch let failure as PasskeyFailure {
      completion(nil, failure.code, failure.message)
      return
    } catch {
      completion(nil, PasskeyErrorCode.invalidOptions, "The options could not be read")
      return
    }

    if options.prfRequested && !isPrfSupported() {
      completion(nil, PasskeyErrorCode.prfNotSupported, "The PRF extension needs iOS 18 or later")
      return
    }

    DispatchQueue.main.async {
      let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: options.rpId)
      let request = provider.createCredentialRegistrationRequest(
        challenge: options.challenge,
        name: options.userName,
        userID: options.userId
      )
      if let displayName = options.displayName {
        request.displayName = displayName
      }
      if let userVerification = options.userVerification {
        request.userVerificationPreference =
          ASAuthorizationPublicKeyCredentialUserVerificationPreference(rawValue: userVerification)
      }
      if #available(iOS 17.4, *), !options.excludeCredentials.isEmpty {
        request.excludedCredentials = options.excludeCredentials.map {
          ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0)
        }
      }
      if #available(iOS 18.0, *), options.prfRequested {
        if let eval = options.prfEval {
          request.prf = .inputValues(.init(saltInput1: eval.first, saltInput2: eval.second))
        } else {
          request.prf = .checkForSupport
        }
      }
      PasskeyAuthorization.start(request: request, preferImmediatelyAvailable: false, completion: completion)
    }
  }

  @objc static func get(_ json: String, preferImmediatelyAvailable: Bool, completion: @escaping PasskeyCompletion) {
    guard #available(iOS 16.0, *) else {
      completion(nil, PasskeyErrorCode.notSupported, "Passkeys need iOS 16 or later")
      return
    }

    let options: PasskeyRequestOptions
    do {
      options = try PasskeyOptionsParser.request(json: json)
    } catch let failure as PasskeyFailure {
      completion(nil, failure.code, failure.message)
      return
    } catch {
      completion(nil, PasskeyErrorCode.invalidOptions, "The options could not be read")
      return
    }

    if options.prfRequested && !isPrfSupported() {
      completion(nil, PasskeyErrorCode.prfNotSupported, "The PRF extension needs iOS 18 or later")
      return
    }

    DispatchQueue.main.async {
      let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: options.rpId)
      let request = provider.createCredentialAssertionRequest(challenge: options.challenge)
      if !options.allowCredentials.isEmpty {
        request.allowedCredentials = options.allowCredentials.map {
          ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0)
        }
      }
      if let userVerification = options.userVerification {
        request.userVerificationPreference =
          ASAuthorizationPublicKeyCredentialUserVerificationPreference(rawValue: userVerification)
      }
      if #available(iOS 18.0, *), options.prfRequested {
        var byCredential: [Data: ASAuthorizationPublicKeyCredentialPRFAssertionInput.InputValues] = [:]
        for (credentialId, values) in options.prfEvalByCredential {
          byCredential[credentialId] = .init(saltInput1: values.first, saltInput2: values.second)
        }
        if let eval = options.prfEval {
          request.prf = .inputValues(
            .init(saltInput1: eval.first, saltInput2: eval.second),
            perCredentialInputValues: byCredential.isEmpty ? nil : byCredential
          )
        } else if !byCredential.isEmpty {
          request.prf = .perCredentialInputValues(byCredential)
        }
      }
      PasskeyAuthorization.start(
        request: request,
        preferImmediatelyAvailable: preferImmediatelyAvailable,
        completion: completion
      )
    }
  }
}
