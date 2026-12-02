//
//  VaultStore.swift
//  Xaman
//
//  A secure key-value store and hardware-bound keys for JS (docs/vault-store.md).
//
//  Key-value store: one keychain item per key. Class generic password, service `app.xaman.vaultstore`,
//  account = KEY#GENERATION, in the access group of the vaults (group.app.xaman), protection class
//  WhenUnlockedThisDeviceOnly: the class that the vault items have. With `requireAuthentication` the item also
//  has an access control of "user presence" (biometrics or the device passcode) for every read.
//
//  A write never puts the value of before at risk: it adds a new item with the next generation number, and
//  deletes the item of before only after that. (An update in place would ask for authentication when the item
//  of before needs it.) The item with the highest generation is the value; '#' cannot be in a key.
//
//  Hardware-bound keys: P-256 keys made in the Secure Enclave. The private key never leaves it.
//
//  Namespace: every query here names the service (items) or an application tag with a fixed prefix (keys).
//  The vault entries and the storage encryption key are internet password items, the device identifier is a
//  generic password of another service: no call of this file can read, list, change or delete them.
//  Nothing here runs before JS calls the module. No error text of this file holds a key name or a stored
//  value; the text of a system error goes through the filter of the crypto primitives.
//

import Foundation
import CryptoKit
import LocalAuthentication
import Security

@objc(VaultStore)
final class VaultStore: NSObject {
  /* Error values (the same on Android) */
  static let invalidInput = "INVALID_INPUT"
  static let notFound = "NOT_FOUND"
  static let alreadyExists = "ALREADY_EXISTS"
  static let notSupported = "NOT_SUPPORTED"
  static let authCancelled = "AUTH_CANCELLED"
  static let authFailed = "AUTH_FAILED"
  static let authNotAvailable = "AUTH_NOT_AVAILABLE"
  static let operationFailed = "OPERATION_FAILED"

  /* Limits (the same on Android) */
  static let maxKeyLength = 128
  static let maxValueBytes = 8192
  static let maxKeyIdLength = 64

  /* Names */
  static let service = "app.xaman.vaultstore"
  static let keyTagPrefix = "app.xaman.vaultstore.key."
  private static let labelPrefix = "app.xaman.vaultstore.key"

  @objc static let errorDomain = "XamanVaultStore"

  struct Failure: Error {
    let code: String
    let message: String
    var osStatus: Int32?
    var nativeDomain: String?
    var nativeCode: Int?
    var nativeMessage: String?

    init(_ code: String, _ message: String, osStatus: Int32? = nil, native: Error? = nil) {
      self.code = code
      self.message = message
      self.osStatus = osStatus
      if let native = native {
        let error = native as NSError
        nativeDomain = error.domain
        nativeCode = error.code
        nativeMessage = CryptoPrimitives.scrub(error.localizedDescription)
        if error.domain == NSOSStatusErrorDomain {
          self.osStatus = Int32(truncatingIfNeeded: error.code)
        }
      }
    }

    func nsError(operation: String) -> NSError {
      var info: [String: Any] = [
        NSLocalizedDescriptionKey: message,
        "code": code,
        "operation": operation,
        "platform": "ios",
      ]
      if let osStatus = osStatus { info["osStatus"] = Int(osStatus) }
      if let nativeDomain = nativeDomain { info["nativeDomain"] = nativeDomain }
      if let nativeCode = nativeCode { info["nativeCode"] = nativeCode }
      if let nativeMessage = nativeMessage { info["nativeMessage"] = nativeMessage }
      return NSError(domain: VaultStore.errorDomain, code: 1, userInfo: info)
    }
  }

  /// The stable value for a keychain / Security / LocalAuthentication status.
  static func failure(_ operation: String, status: OSStatus) -> Failure {
    switch status {
    case errSecUserCanceled:
      return Failure(authCancelled, "\(operation): the authentication was cancelled", osStatus: status)
    case errSecAuthFailed:
      return Failure(authFailed, "\(operation): the authentication failed", osStatus: status)
    case errSecInteractionNotAllowed:
      return Failure(authFailed, "\(operation): the authentication is not possible now", osStatus: status)
    default:
      return Failure(operationFailed, "\(operation): failed", osStatus: status)
    }
  }

  static func failure(_ operation: String, error: Error?) -> Failure {
    guard let error = error else {
      return Failure(operationFailed, "\(operation): failed")
    }
    let nsError = error as NSError
    if nsError.domain == LAError.errorDomain {
      switch LAError.Code(rawValue: nsError.code) {
      case .userCancel, .systemCancel, .appCancel:
        return Failure(authCancelled, "\(operation): the authentication was cancelled", native: error)
      case .passcodeNotSet, .biometryNotAvailable, .biometryNotEnrolled:
        return Failure(authNotAvailable, "\(operation): the device has no authentication", native: error)
      default:
        return Failure(authFailed, "\(operation): the authentication failed", native: error)
      }
    }
    if nsError.domain == NSOSStatusErrorDomain {
      var failure = VaultStore.failure(operation, status: OSStatus(truncatingIfNeeded: nsError.code))
      failure.nativeDomain = nsError.domain
      failure.nativeCode = nsError.code
      failure.nativeMessage = CryptoPrimitives.scrub(nsError.localizedDescription)
      return failure
    }
    return Failure(operationFailed, "\(operation): failed", native: error)
  }

  /* Parameters ==================================================================== */

  /// Key names and key ids: A-Z a-z 0-9 . _ - only. The same rule on Android, where the name is part of a
  /// preferences key and of a Keystore alias.
  static func checkName(_ name: String?, _ what: String, _ maxLength: Int) throws -> String {
    guard let name = name, !name.isEmpty, name.utf8.count <= maxLength else {
      throw Failure(invalidInput, "\(what): 1 to \(maxLength) characters are required")
    }
    for char in name.utf8 {
      let isLetter = (char >= 65 && char <= 90) || (char >= 97 && char <= 122)
      let isDigit = char >= 48 && char <= 57
      guard isLetter || isDigit || char == 46 || char == 95 || char == 45 else {
        throw Failure(invalidInput, "\(what): only A-Z a-z 0-9 . _ - are accepted")
      }
    }
    return name
  }

  private static func flag(_ options: NSDictionary?, _ name: String) throws -> Bool {
    guard let value = options?[name], !(value is NSNull) else { return false }
    guard CFGetTypeID(value as CFTypeRef) == CFBooleanGetTypeID(), let flag = value as? Bool else {
      throw Failure(invalidInput, "\(name): true or false")
    }
    return flag
  }

  private static func text(_ options: NSDictionary?, _ name: String) throws -> String? {
    guard let value = options?[name], !(value is NSNull) else { return nil }
    guard let text = value as? String else {
      throw Failure(invalidInput, "\(name): a string is required")
    }
    return text
  }

  private static func choice(_ options: NSDictionary?, _ name: String, _ fallback: String?, _ allowed: [String]) throws -> String {
    guard let text = try text(options, name) else {
      if let fallback = fallback { return fallback }
      throw Failure(invalidInput, "\(name): not a known value")
    }
    guard allowed.contains(text) else {
      throw Failure(invalidInput, "\(name): not a known value")
    }
    return text
  }

  /// The context of a call that can show the system authentication. `prompt` is the reason that iOS shows.
  private static func authenticationContext(_ options: NSDictionary?) throws -> LAContext {
    let context = LAContext()
    let prompt = try text(options, "prompt") ?? ""
    context.localizedReason = prompt.isEmpty ? "Authenticate" : String(prompt.prefix(200))
    return context
  }

  #if DEBUG
  /// Test seam (Debug builds only): a context that never shows the system authentication.
  static var contextForTests: LAContext?
  #endif

  private static func context(_ options: NSDictionary?) throws -> LAContext {
    #if DEBUG
    if let context = contextForTests { return context }
    #endif
    return try authenticationContext(options)
  }

  /* Key-value store ==================================================================== */

  private static func itemQuery(_ account: String?) -> [CFString: Any] {
    var query: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: service,
    ]
    if let account = account { query[kSecAttrAccount] = account }
    return query
  }

  #if DEBUG
  /// Test seam (Debug builds only): the status that the keychain gives for the add of a new item.
  static var addStatusForTests: OSStatus?
  #endif

  private static func addItem(_ attributes: [CFString: Any]) -> OSStatus {
    #if DEBUG
    if let status = addStatusForTests { return status }
    #endif
    // the access group of the vaults; the default group in a build without the app group (Keychain.addItem)
    return Keychain.addItem(attributes as [AnyHashable: Any])
  }

  /// The accounts of all items of the store. Reads attributes only: never shows the system authentication.
  private static func accounts(_ operation: String) throws -> [String] {
    var query = itemQuery(nil)
    query[kSecMatchLimit] = kSecMatchLimitAll
    query[kSecReturnAttributes] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound {
      return []
    }
    guard status == errSecSuccess, let items = result as? [[String: Any]] else {
      throw failure(operation, status: status)
    }
    return Array(Set(items.compactMap { $0[kSecAttrAccount as String] as? String }))
  }

  /// KEY#GENERATION -> (key, generation); nil for an account in another form.
  private static func parse(_ account: String) -> (key: String, generation: Int)? {
    guard let at = account.lastIndex(of: "#"), let generation = Int(account[account.index(after: at)...]), generation > 0 else {
      return nil
    }
    return (String(account[..<at]), generation)
  }

  private static func account(_ key: String, _ generation: Int) -> String {
    return "\(key)#\(String(format: "%010d", generation))"
  }

  /// The generations of one key that are in the keychain, lowest first. The last one is the value.
  private static func generations(_ operation: String, _ key: String) throws -> [Int] {
    return try accounts(operation).compactMap { parse($0) }.filter { $0.key == key }.map { $0.generation }.sorted()
  }

  /// Deletes the item of one generation, in every access group of the app (an item of a build without the app
  /// group is in the default group).
  private static func deleteItem(_ operation: String, _ key: String, _ generation: Int) throws {
    let status = SecItemDelete(itemQuery(account(key, generation)) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw failure(operation, status: status)
    }
  }

  static func setItem(_ key: String?, _ value: String?, _ options: NSDictionary?) throws {
    let key = try checkName(key, "key", maxKeyLength)
    guard let value = value else {
      throw Failure(invalidInput, "value: a string is required")
    }
    let data = Data(value.utf8)
    guard data.count <= maxValueBytes else {
      throw Failure(invalidInput, "value: at most \(maxValueBytes) bytes (UTF-8)")
    }
    let requireAuthentication = try flag(options, "requireAuthentication")

    let before = try generations("setItem", key)
    var attributes = itemQuery(account(key, (before.last ?? 0) + 1))
    attributes[kSecValueData] = data
    if requireAuthentication {
      // without a device passcode nobody could read the item again
      var policyError: NSError?
      guard LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &policyError) else {
        throw Failure(authNotAvailable, "setItem: the device has no passcode", native: policyError)
      }
      var error: Unmanaged<CFError>?
      guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .userPresence, &error) else {
        throw failure("setItem", error: error?.takeRetainedValue())
      }
      attributes[kSecAttrAccessControl] = access
    } else {
      attributes[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    }

    // 1. the new item. The item of before is not touched: when this fails, its value can still be read.
    let status = addItem(attributes)
    guard status == errSecSuccess else {
      throw failure("setItem", status: status)
    }
    // 2. the new item is stored: the items of before go. A failure here leaves an old item that no read uses
    //    (the highest generation is the value); the next write or removeItem deletes it.
    for generation in before {
      try? deleteItem("setItem", key, generation)
    }
  }

  /// The value, or nil when there is no item with this key.
  static func getItem(_ key: String?, _ options: NSDictionary?) throws -> String? {
    let key = try checkName(key, "key", maxKeyLength)
    guard let generation = try generations("getItem", key).last else {
      return nil
    }
    var query = itemQuery(account(key, generation))
    query[kSecReturnData] = true
    query[kSecMatchLimit] = kSecMatchLimitOne
    query[kSecUseAuthenticationContext] = try context(options)
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound {
      return nil
    }
    guard status == errSecSuccess, let data = result as? Data, let value = String(data: data, encoding: .utf8) else {
      throw failure("getItem", status: status == errSecSuccess ? errSecDecode : status)
    }
    return value
  }

  static func removeItem(_ key: String?) throws -> Bool {
    let key = try checkName(key, "key", maxKeyLength)
    let all = try generations("removeItem", key)
    // the value (the highest generation) last: when a delete fails, the item is still what it was
    for generation in all {
      try deleteItem("removeItem", key, generation)
    }
    return !all.isEmpty
  }

  /// True also for an item that needs authentication: this call never shows the system authentication.
  static func hasItem(_ key: String?) throws -> Bool {
    let key = try checkName(key, "key", maxKeyLength)
    return !(try generations("hasItem", key).isEmpty)
  }

  /// The keys of all items, sorted. Reads attributes only: never shows the system authentication.
  static func listKeys() throws -> [String] {
    return Array(Set(try accounts("listKeys").compactMap { parse($0)?.key })).sorted()
  }

  /* Hardware-bound keys ==================================================================== */

  private static func keyTag(_ keyId: String) -> Data {
    return Data((keyTagPrefix + keyId).utf8)
  }

  private static func keyQuery(_ keyId: String?) -> [CFString: Any] {
    var query: [CFString: Any] = [
      kSecClass: kSecClassKey,
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeyClass: kSecAttrKeyClassPrivate,
    ]
    if let keyId = keyId { query[kSecAttrApplicationTag] = keyTag(keyId) }
    return query
  }

  /// True on a device with a Secure Enclave. A simulator has none: there the keys are software keys of the
  /// keychain, so that the code paths can be tested (compiled for the simulator only).
  static var hasSecureEnclave: Bool {
    #if targetEnvironment(simulator)
    return false
    #else
    return SecureEnclave.isAvailable
    #endif
  }

  private static func keyAttributes(_ keyId: String) throws -> [String: Any]? {
    var query = keyQuery(keyId)
    query[kSecMatchLimit] = kSecMatchLimitOne
    query[kSecReturnAttributes] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound {
      return nil
    }
    guard status == errSecSuccess, let attributes = result as? [String: Any] else {
      throw failure("hardwareKey", status: status)
    }
    return attributes
  }

  private static func keyReference(_ operation: String, _ keyId: String, _ context: LAContext?) throws -> SecKey {
    var query = keyQuery(keyId)
    query[kSecMatchLimit] = kSecMatchLimitOne
    query[kSecReturnRef] = true
    if let context = context { query[kSecUseAuthenticationContext] = context }
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound {
      throw Failure(notFound, "\(operation): no key with this id")
    }
    guard status == errSecSuccess, let reference = result else {
      throw failure(operation, status: status)
    }
    // swiftlint:disable:next force_cast
    return reference as! SecKey
  }

  /// purpose and requireAuthentication are kept in the label of the key: `app.xaman.vaultstore.key:sign:1`.
  private static func describe(_ keyId: String, _ attributes: [String: Any], _ publicKey: Data?) -> [String: Any] {
    let parts = ((attributes[kSecAttrLabel as String] as? String) ?? "").components(separatedBy: ":")
    let inEnclave = (attributes[kSecAttrTokenID as String] as? String) == (kSecAttrTokenIDSecureEnclave as String)
    var info: [String: Any] = [
      "keyId": keyId,
      "algorithm": "p256",
      "purpose": parts.count == 3 ? parts[1] : "sign",
      "requireAuthentication": parts.count == 3 && parts[2] == "1",
      "hardware": inEnclave ? "secureEnclave" : "software",
    ]
    if let publicKey = publicKey {
      info["publicKey"] = CryptoPrimitives.hex(publicKey)
    }
    return info
  }

  private static func publicKeyData(_ operation: String, _ key: SecKey) throws -> Data {
    var error: Unmanaged<CFError>?
    guard let publicKey = SecKeyCopyPublicKey(key), let data = SecKeyCopyExternalRepresentation(publicKey, &error) as Data? else {
      throw failure(operation, error: error?.takeRetainedValue())
    }
    return data
  }

  static func createKey(_ keyId: String?, _ options: NSDictionary?) throws -> [String: Any] {
    let keyId = try checkName(keyId, "keyId", maxKeyIdLength)
    let purpose = try choice(options, "purpose", nil, ["sign", "keyAgreement"])
    let requireAuthentication = try flag(options, "requireAuthentication")
    guard try keyAttributes(keyId) == nil else {
      throw Failure(alreadyExists, "hardwareKeyCreate: a key with this id exists")
    }
    if requireAuthentication {
      var policyError: NSError?
      guard LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &policyError) else {
        throw Failure(authNotAvailable, "hardwareKeyCreate: the device has no passcode", native: policyError)
      }
    }

    var privateAttributes: [CFString: Any] = [
      kSecAttrIsPermanent: true,
      kSecAttrApplicationTag: keyTag(keyId),
      kSecAttrLabel: "\(labelPrefix):\(purpose):\(requireAuthentication ? "1" : "0")",
    ]
    var attributes: [CFString: Any] = [
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits: 256,
    ]
    #if targetEnvironment(simulator)
    // no Secure Enclave in a simulator: a software key with the protection class of the vault items
    if requireAuthentication {
      var error: Unmanaged<CFError>?
      guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .userPresence, &error) else {
        throw failure("hardwareKeyCreate", error: error?.takeRetainedValue())
      }
      privateAttributes[kSecAttrAccessControl] = access
    } else {
      privateAttributes[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    }
    #else
    guard SecureEnclave.isAvailable else {
      throw Failure(notSupported, "hardwareKeyCreate: this device has no Secure Enclave")
    }
    var accessError: Unmanaged<CFError>?
    let flags: SecAccessControlCreateFlags = requireAuthentication ? [.privateKeyUsage, .userPresence] : [.privateKeyUsage]
    guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, flags, &accessError) else {
      throw failure("hardwareKeyCreate", error: accessError?.takeRetainedValue())
    }
    privateAttributes[kSecAttrAccessControl] = access
    attributes[kSecAttrTokenID] = kSecAttrTokenIDSecureEnclave
    #endif

    // the access group of the vaults first; the default group in a build without the app group
    var key: SecKey?
    var lastError: Error?
    for group in [XamanKeychainSharedGroup as String?, nil] {
      var withGroup = privateAttributes
      if let group = group { withGroup[kSecAttrAccessGroup] = group }
      attributes[kSecPrivateKeyAttrs] = withGroup
      var error: Unmanaged<CFError>?
      key = SecKeyCreateRandomKey(attributes as CFDictionary, &error)
      if key != nil { break }
      lastError = error?.takeRetainedValue()
    }
    guard let created = key else {
      throw failure("hardwareKeyCreate", error: lastError)
    }
    let publicKey = try publicKeyData("hardwareKeyCreate", created)
    guard let stored = try keyAttributes(keyId) else {
      throw Failure(operationFailed, "hardwareKeyCreate: the key was not stored")
    }
    return describe(keyId, stored, publicKey)
  }

  /// The facts of a key, or nil when there is no key with this id. Never shows the system authentication.
  static func keyInfo(_ keyId: String?) throws -> [String: Any]? {
    let keyId = try checkName(keyId, "keyId", maxKeyIdLength)
    guard let attributes = try keyAttributes(keyId) else {
      return nil
    }
    let context = LAContext()
    context.interactionNotAllowed = true
    let key = try keyReference("hardwareKeyGetInfo", keyId, context)
    return describe(keyId, attributes, try publicKeyData("hardwareKeyGetInfo", key))
  }

  static func deleteKey(_ keyId: String?) throws -> Bool {
    let keyId = try checkName(keyId, "keyId", maxKeyIdLength)
    let status = SecItemDelete(keyQuery(keyId) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw failure("hardwareKeyDelete", status: status)
    }
    return status == errSecSuccess
  }

  static func listKeyIds() throws -> [String] {
    var query = keyQuery(nil)
    query[kSecMatchLimit] = kSecMatchLimitAll
    query[kSecReturnAttributes] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound {
      return []
    }
    guard status == errSecSuccess, let items = result as? [[String: Any]] else {
      throw failure("hardwareKeyList", status: status)
    }
    // only the keys of this store: the tag prefix (the key of the biometric module has another tag)
    let ids = items.compactMap { item -> String? in
      guard let tag = item[kSecAttrApplicationTag as String] as? Data, let text = String(data: tag, encoding: .utf8),
            text.hasPrefix(keyTagPrefix) else { return nil }
      return String(text.dropFirst(keyTagPrefix.count))
    }
    return Array(Set(ids)).sorted()
  }

  private static func usableKey(_ operation: String, _ keyId: String?, _ purpose: String, _ options: NSDictionary?) throws -> SecKey {
    let keyId = try checkName(keyId, "keyId", maxKeyIdLength)
    guard let attributes = try keyAttributes(keyId) else {
      throw Failure(notFound, "\(operation): no key with this id")
    }
    guard describe(keyId, attributes, nil)["purpose"] as? String == purpose else {
      throw Failure(invalidInput, "\(operation): the key was made for another purpose")
    }
    return try keyReference(operation, keyId, try context(options))
  }

  private static func binary(_ operation: String, _ name: String, _ value: String?, _ options: NSDictionary?) throws -> Data {
    let encoding = try choice(options, "encoding", "hex", ["hex", "base64"])
    guard let value = value else {
      throw Failure(invalidInput, "\(name): a string is required")
    }
    let chars = Array(value.utf8)
    if encoding == "base64" {
      guard CryptoPrimitives.isBase64(chars), let data = Data(base64Encoded: value) else {
        throw Failure(invalidInput, "\(name): not base64")
      }
      return data
    }
    guard chars.count % 2 == 0 else {
      throw Failure(invalidInput, "\(name): not hex")
    }
    var out = [UInt8]()
    out.reserveCapacity(chars.count / 2)
    var index = 0
    while index < chars.count {
      guard let high = CryptoPrimitives.nibble(chars[index]), let low = CryptoPrimitives.nibble(chars[index + 1]) else {
        throw Failure(invalidInput, "\(name): not hex")
      }
      out.append((high << 4) | low)
      index += 2
    }
    return Data(out)
  }

  private static func encoded(_ data: Data, _ options: NSDictionary?) throws -> String {
    return try choice(options, "encoding", "hex", ["hex", "base64"]) == "base64" ? data.base64EncodedString() : CryptoPrimitives.hex(data)
  }

  /// ECDSA with the key. hash sha256 (default): of the data; hash none: the data is a 32-byte digest.
  /// format raw (default): r | s, 64 bytes; der: the ASN.1 form.
  static func sign(_ keyId: String?, _ data: String?, _ options: NSDictionary?) throws -> String {
    let hash = try choice(options, "hash", "sha256", ["sha256", "none"])
    let format = try choice(options, "format", "raw", ["raw", "der"])
    let message = try binary("hardwareKeySign", "data", data, options)
    guard message.count <= CryptoPrimitives.maxDataBytes else {
      throw Failure(invalidInput, "data: at most \(CryptoPrimitives.maxDataBytes) bytes")
    }
    guard hash == "sha256" || message.count == 32 else {
      throw Failure(invalidInput, "data: with hash none, a 32-byte digest is required")
    }
    let key = try usableKey("hardwareKeySign", keyId, "sign", options)
    let algorithm: SecKeyAlgorithm = hash == "none" ? .ecdsaSignatureDigestX962SHA256 : .ecdsaSignatureMessageX962SHA256
    var error: Unmanaged<CFError>?
    guard let der = SecKeyCreateSignature(key, algorithm, message as CFData, &error) as Data? else {
      throw failure("hardwareKeySign", error: error?.takeRetainedValue())
    }
    guard let parsed = EcdsaSignature.parse(der, format: "der") else {
      throw Failure(operationFailed, "hardwareKeySign: the system gave an unknown signature form")
    }
    return try encoded(EcdsaSignature.encode(parsed, format: format), options)
  }

  /// ECDH with the key and a P-256 public key (65 bytes, uncompressed): the 32-byte x coordinate.
  static func keyAgreement(_ keyId: String?, _ publicKey: String?, _ options: NSDictionary?) throws -> String {
    let peer = try binary("hardwareKeyAgreement", "publicKey", publicKey, options)
    guard peer.count == 65, peer[peer.startIndex] == 0x04 else {
      throw Failure(invalidInput, "publicKey: the 65-byte uncompressed point is required")
    }
    guard (try? P256.KeyAgreement.PublicKey(x963Representation: peer)) != nil else {
      throw Failure(invalidInput, "publicKey: not a point of this curve")
    }
    let attributes: [CFString: Any] = [
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeyClass: kSecAttrKeyClassPublic,
      kSecAttrKeySizeInBits: 256,
    ]
    var error: Unmanaged<CFError>?
    guard let peerKey = SecKeyCreateWithData(peer as CFData, attributes as CFDictionary, &error) else {
      throw Failure(invalidInput, "publicKey: not a point of this curve")
    }
    let key = try usableKey("hardwareKeyAgreement", keyId, "keyAgreement", options)
    guard let shared = SecKeyCopyKeyExchangeResult(key, .ecdhKeyExchangeStandard, peerKey, [:] as CFDictionary, &error) as Data? else {
      throw failure("hardwareKeyAgreement", error: error?.takeRetainedValue())
    }
    return try encoded(shared, options)
  }

  /* Facts and wipe ==================================================================== */

  static func info() -> [String: Any] {
    let context = LAContext()
    var error: NSError?
    let canAuthenticate = context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error)
    let os = ProcessInfo.processInfo.operatingSystemVersion
    return [
      "version": 1,
      "platform": "ios",
      "osVersion": "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)",
      "maxKeyLength": maxKeyLength,
      "maxValueBytes": maxValueBytes,
      "maxKeyIdLength": maxKeyIdLength,
      // a device passcode is set: items and keys with requireAuthentication are possible
      "authentication": canAuthenticate,
      // true: a wipe of the app could not remove all of the store (the store tries again at each call)
      "clearPending": clearPending,
      "hardwareKeys": [
        "available": hasSecureEnclave,
        "hardware": hasSecureEnclave ? "secureEnclave" : "software",
        "algorithms": ["p256"],
        "purposes": ["sign", "keyAgreement"],
      ] as [String: Any],
    ]
  }

  /// A wipe that could not remove all of the store: the next call of the store tries again first.
  private static var clearPending = false

  /// Removes every item and key of this store, in every access group of the app. Part of the wipe of the app
  /// (VaultManagerModule clearStorage / wipeLocalDatastore). It never throws: a problem here must not stop the
  /// wipe of the vaults. Returns false when something of the store is left; `clearPending` is then set.
  @objc @discardableResult static func clear() -> Bool {
    var complete = true
    let status = SecItemDelete(itemQuery(nil) as CFDictionary)
    if status != errSecSuccess && status != errSecItemNotFound {
      complete = false
    }
    if let keyIds = try? listKeyIds() {
      for keyId in keyIds {
        let keyStatus = SecItemDelete(keyQuery(keyId) as CFDictionary)
        if keyStatus != errSecSuccess && keyStatus != errSecItemNotFound {
          complete = false
        }
      }
    } else {
      complete = false
    }
    clearPending = !complete
    return complete
  }

  /* Entry point of the module ==================================================================== */

  /// One call of the JS API. Returns NSString, NSNumber, NSArray, NSDictionary or NSNull (no item / no key).
  /// A failure is an NSError of the domain XamanVaultStore (see Failure.nsError).
  @objc static func perform(_ operation: String, arguments: NSArray) throws -> NSObject {
    func string(_ index: Int) -> String? { return arguments.count > index ? arguments[index] as? String : nil }
    func options(_ index: Int) -> NSDictionary? { return arguments.count > index ? arguments[index] as? NSDictionary : nil }
    do {
      if clearPending {
        // a wipe could not remove all of the store: finish it before anything is read or written
        clear()
      }
      switch operation {
      case "storeGetInfo":
        return info() as NSDictionary
      case "storeSetItem":
        try setItem(string(0), string(1), options(2))
        return NSNumber(value: true)
      case "storeGetItem":
        return (try getItem(string(0), options(1)) as NSString?) ?? NSNull()
      case "storeRemoveItem":
        return NSNumber(value: try removeItem(string(0)))
      case "storeHasItem":
        return NSNumber(value: try hasItem(string(0)))
      case "storeListKeys":
        return try listKeys() as NSArray
      case "hardwareKeyCreate":
        return try createKey(string(0), options(1)) as NSDictionary
      case "hardwareKeyGetInfo":
        return (try keyInfo(string(0)) as NSDictionary?) ?? NSNull()
      case "hardwareKeySign":
        return try sign(string(0), string(1), options(2)) as NSString
      case "hardwareKeyAgreement":
        return try keyAgreement(string(0), string(1), options(2)) as NSString
      case "hardwareKeyDelete":
        return NSNumber(value: try deleteKey(string(0)))
      case "hardwareKeyList":
        return try listKeyIds() as NSArray
      default:
        throw Failure(notSupported, "operation: not supported")
      }
    } catch let failure as Failure {
      throw failure.nsError(operation: operation)
    } catch {
      throw Failure(operationFailed, "\(operation): failed", native: error).nsError(operation: operation)
    }
  }
}
