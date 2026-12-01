//
//  PasskeyTest.swift
//  XamanTests
//
//  The parts of the passkey module that need no system sheet: base64url, the WebAuthn options, the error values
//  and the WebAuthn responses.
//

import AuthenticationServices
import XCTest
@testable import Xaman

class PasskeyTest: XCTestCase {
  let authorizationDomain = "com.apple.AuthenticationServices.AuthorizationError"

  func creationJson(_ change: (inout [String: Any]) -> Void = { _ in }) -> String {
    var options: [String: Any] = [
      "rp": ["id": "xaman.app", "name": "Xaman"],
      "user": ["id": "AQIDBA", "name": "rTest", "displayName": "Test account"],
      "challenge": "AAECAwQFBgcICQoLDA0ODw",
      "pubKeyCredParams": [["type": "public-key", "alg": -7], ["type": "public-key", "alg": -257]],
    ]
    change(&options)
    return String(data: try! JSONSerialization.data(withJSONObject: options), encoding: .utf8)!
  }

  func requestJson(_ change: (inout [String: Any]) -> Void = { _ in }) -> String {
    var options: [String: Any] = [
      "rpId": "xaman.app",
      "challenge": "AAECAwQFBgcICQoLDA0ODw",
    ]
    change(&options)
    return String(data: try! JSONSerialization.data(withJSONObject: options), encoding: .utf8)!
  }

  func failure(_ run: () throws -> Any) -> PasskeyFailure? {
    do {
      _ = try run()
      return nil
    } catch {
      return error as? PasskeyFailure
    }
  }

  /* base64url ==================================================================== */
  func testBase64UrlEncode() {
    XCTAssertEqual("", PasskeyBase64Url.encode(Data()))
    XCTAssertEqual("AA", PasskeyBase64Url.encode(Data([0])))
    XCTAssertEqual("AAE", PasskeyBase64Url.encode(Data([0, 1])))
    XCTAssertEqual("AAEC", PasskeyBase64Url.encode(Data([0, 1, 2])))
    // the two characters that differ from base64, and no padding
    XCTAssertEqual("-_-_", PasskeyBase64Url.encode(Data([0xFB, 0xFF, 0xBF])))
    XCTAssertEqual("_w", PasskeyBase64Url.encode(Data([0xFF])))
  }

  func testBase64UrlDecode() {
    XCTAssertEqual(Data(), PasskeyBase64Url.decode(""))
    XCTAssertEqual(Data([0]), PasskeyBase64Url.decode("AA"))
    XCTAssertEqual(Data([0, 1]), PasskeyBase64Url.decode("AAE"))
    XCTAssertEqual(Data([0xFB, 0xFF, 0xBF]), PasskeyBase64Url.decode("-_-_"))
    XCTAssertEqual(Data([0xFF]), PasskeyBase64Url.decode("_w"))
  }

  func testBase64UrlDecodeRefusesOtherText() {
    // plain base64 characters, padding, white space, a length no encoder gives
    XCTAssertNil(PasskeyBase64Url.decode("+/+/"))
    XCTAssertNil(PasskeyBase64Url.decode("AA=="))
    XCTAssertNil(PasskeyBase64Url.decode("AA E"))
    XCTAssertNil(PasskeyBase64Url.decode("AAECA"))
    XCTAssertNil(PasskeyBase64Url.decode("é"))
  }

  func testBase64UrlRoundTrip() {
    for length in 0 ..< 70 {
      let data = Data((0 ..< length).map { UInt8(($0 * 37 + length) % 256) })
      XCTAssertEqual(data, PasskeyBase64Url.decode(PasskeyBase64Url.encode(data)))
    }
  }

  /* create options ==================================================================== */
  func testCreationOptions() throws {
    let options = try PasskeyOptionsParser.creation(json: creationJson())
    XCTAssertEqual("xaman.app", options.rpId)
    XCTAssertEqual(Data([1, 2, 3, 4]), options.userId)
    XCTAssertEqual("rTest", options.userName)
    XCTAssertEqual("Test account", options.displayName)
    XCTAssertEqual(Data((0 ..< 16).map { UInt8($0) }), options.challenge)
    XCTAssertNil(options.userVerification)
    XCTAssertEqual([], options.excludeCredentials)
    XCTAssertFalse(options.prfRequested)
    XCTAssertNil(options.prfEval)
  }

  func testCreationOptionsWithAllParts() throws {
    let options = try PasskeyOptionsParser.creation(json: creationJson {
      $0["authenticatorSelection"] = [
        "authenticatorAttachment": "platform", "residentKey": "required", "userVerification": "required",
      ]
      $0["excludeCredentials"] = [
        ["type": "public-key", "id": "AQID"],
        ["type": "something-else", "id": "not base64url, and ignored"],
        ["type": "public-key", "id": "BAUG", "transports": ["internal"]],
      ]
      $0["extensions"] = ["prf": ["eval": ["first": "AQ", "second": "Ag"]]]
      $0["timeout"] = 60000
      $0["attestation"] = "none"
    })
    XCTAssertEqual("required", options.userVerification)
    XCTAssertEqual([Data([1, 2, 3]), Data([4, 5, 6])], options.excludeCredentials)
    XCTAssertTrue(options.prfRequested)
    XCTAssertEqual(PasskeyPrfValues(first: Data([1]), second: Data([2])), options.prfEval)
  }

  func testCreationPrfSupportCheckOnly() throws {
    let options = try PasskeyOptionsParser.creation(json: creationJson { $0["extensions"] = ["prf": [:] as [String: Any]] })
    XCTAssertTrue(options.prfRequested)
    XCTAssertNil(options.prfEval)
  }

  func testCreationUnknownUserVerificationCountsAsNotGiven() throws {
    let options = try PasskeyOptionsParser.creation(json: creationJson {
      $0["authenticatorSelection"] = ["userVerification": "always"]
    })
    XCTAssertNil(options.userVerification)
  }

  func testCreationInvalidOptions() {
    let cases: [(String, String)] = [
      ("not json", "{"),
      ("a list", "[]"),
      ("no rp", creationJson { $0["rp"] = nil }),
      ("no rp.id", creationJson { $0["rp"] = ["name": "Xaman"] }),
      ("empty rp.id", creationJson { $0["rp"] = ["id": "", "name": "Xaman"] }),
      ("no user", creationJson { $0["user"] = nil }),
      ("no user.id", creationJson { $0["user"] = ["name": "rTest"] }),
      ("user.id not base64url", creationJson { $0["user"] = ["id": "AQ==", "name": "rTest"] }),
      ("user.id too long", creationJson {
        $0["user"] = ["id": PasskeyBase64Url.encode(Data(repeating: 1, count: 65)), "name": "rTest"]
      }),
      ("no user.name", creationJson { $0["user"] = ["id": "AQIDBA"] }),
      ("user.displayName a number", creationJson { $0["user"] = ["id": "AQIDBA", "name": "rTest", "displayName": 1] }),
      ("no challenge", creationJson { $0["challenge"] = nil }),
      ("challenge not base64url", creationJson { $0["challenge"] = "a+b/" }),
      ("challenge a number", creationJson { $0["challenge"] = 12 }),
      ("pubKeyCredParams an object", creationJson { $0["pubKeyCredParams"] = ["alg": -7] }),
      ("authenticatorSelection a string", creationJson { $0["authenticatorSelection"] = "platform" }),
      ("excludeCredentials an object", creationJson { $0["excludeCredentials"] = ["id": "AQID"] }),
      ("excludeCredentials entry a string", creationJson { $0["excludeCredentials"] = ["AQID"] }),
      ("excludeCredentials id not base64url", creationJson {
        $0["excludeCredentials"] = [["type": "public-key", "id": "A Q"]]
      }),
      ("extensions a list", creationJson { $0["extensions"] = ["prf"] }),
      ("prf a string", creationJson { $0["extensions"] = ["prf": "yes"] }),
      ("prf eval without first", creationJson { $0["extensions"] = ["prf": ["eval": ["second": "AQ"]]] }),
      ("prf eval first not base64url", creationJson { $0["extensions"] = ["prf": ["eval": ["first": "="]]] }),
      ("prf eval second not base64url", creationJson {
        $0["extensions"] = ["prf": ["eval": ["first": "AQ", "second": "="]]]
      }),
      ("prf evalByCredential in create", creationJson {
        $0["extensions"] = ["prf": ["evalByCredential": ["AQID": ["first": "AQ"]]]]
      }),
    ]
    for (name, json) in cases {
      let result = failure { try PasskeyOptionsParser.creation(json: json) }
      XCTAssertEqual(PasskeyErrorCode.invalidOptions, result?.code, name)
    }
  }

  func testCreationNotSupported() {
    let noEs256 = failure {
      try PasskeyOptionsParser.creation(json: self.creationJson {
        $0["pubKeyCredParams"] = [["type": "public-key", "alg": -257]]
      })
    }
    XCTAssertEqual(PasskeyErrorCode.notSupported, noEs256?.code)

    // true is not the number -7, and 1 is not either
    let booleanAlg = failure {
      try PasskeyOptionsParser.creation(json: self.creationJson {
        $0["pubKeyCredParams"] = [["type": "public-key", "alg": true]]
      })
    }
    XCTAssertEqual(PasskeyErrorCode.notSupported, booleanAlg?.code)

    let crossPlatform = failure {
      try PasskeyOptionsParser.creation(json: self.creationJson {
        $0["authenticatorSelection"] = ["authenticatorAttachment": "cross-platform"]
      })
    }
    XCTAssertEqual(PasskeyErrorCode.notSupported, crossPlatform?.code)
  }

  func testCreationWithoutPubKeyCredParamsIsEs256() throws {
    XCTAssertNoThrow(try PasskeyOptionsParser.creation(json: creationJson { $0["pubKeyCredParams"] = nil }))
    XCTAssertNoThrow(try PasskeyOptionsParser.creation(json: creationJson { $0["pubKeyCredParams"] = [Any]() }))
  }

  /* get options ==================================================================== */
  func testRequestOptions() throws {
    let options = try PasskeyOptionsParser.request(json: requestJson())
    XCTAssertEqual("xaman.app", options.rpId)
    XCTAssertEqual(Data((0 ..< 16).map { UInt8($0) }), options.challenge)
    XCTAssertEqual([], options.allowCredentials)
    XCTAssertNil(options.userVerification)
    XCTAssertFalse(options.prfRequested)
    XCTAssertNil(options.prfEval)
    XCTAssertEqual([:], options.prfEvalByCredential)
  }

  func testRequestOptionsWithAllParts() throws {
    let options = try PasskeyOptionsParser.request(json: requestJson {
      $0["allowCredentials"] = [["type": "public-key", "id": "AQID"], ["type": "public-key", "id": "BAUG"]]
      $0["userVerification"] = "discouraged"
      $0["extensions"] = [
        "prf": [
          "eval": ["first": "AQ"],
          "evalByCredential": ["BAUG": ["first": "Ag", "second": "Aw"]],
        ],
      ]
    })
    XCTAssertEqual([Data([1, 2, 3]), Data([4, 5, 6])], options.allowCredentials)
    XCTAssertEqual("discouraged", options.userVerification)
    XCTAssertTrue(options.prfRequested)
    XCTAssertEqual(PasskeyPrfValues(first: Data([1]), second: nil), options.prfEval)
    XCTAssertEqual([Data([4, 5, 6]): PasskeyPrfValues(first: Data([2]), second: Data([3]))], options.prfEvalByCredential)
  }

  func testRequestInvalidOptions() {
    let cases: [(String, String)] = [
      ("not json", "nope"),
      ("no rpId", requestJson { $0["rpId"] = nil }),
      ("rpId a number", requestJson { $0["rpId"] = 5 }),
      ("no challenge", requestJson { $0["challenge"] = nil }),
      ("challenge with padding", requestJson { $0["challenge"] = "AAECAw==" }),
      ("allowCredentials a string", requestJson { $0["allowCredentials"] = "AQID" }),
      ("allowCredentials id missing", requestJson { $0["allowCredentials"] = [["type": "public-key"]] }),
      ("evalByCredential without allowCredentials", requestJson {
        $0["extensions"] = ["prf": ["evalByCredential": ["AQID": ["first": "AQ"]]]]
      }),
      ("evalByCredential for a credential that is not allowed", requestJson {
        $0["allowCredentials"] = [["type": "public-key", "id": "AQID"]]
        $0["extensions"] = ["prf": ["evalByCredential": ["BAUG": ["first": "AQ"]]]]
      }),
      ("evalByCredential key not base64url", requestJson {
        $0["allowCredentials"] = [["type": "public-key", "id": "AQID"]]
        $0["extensions"] = ["prf": ["evalByCredential": ["AQ+D": ["first": "AQ"]]]]
      }),
      ("evalByCredential a list", requestJson {
        $0["allowCredentials"] = [["type": "public-key", "id": "AQID"]]
        $0["extensions"] = ["prf": ["evalByCredential": ["AQID"]]]
      }),
    ]
    for (name, json) in cases {
      let result = failure { try PasskeyOptionsParser.request(json: json) }
      XCTAssertEqual(PasskeyErrorCode.invalidOptions, result?.code, name)
    }
  }

  /* error values ==================================================================== */
  func testErrorMapping() {
    let cases: [(Int, String, String)] = [
      (1001, "The operation couldn’t be completed.", PasskeyErrorCode.cancelled),
      (1001, "No credentials available for login.", PasskeyErrorCode.noCredential),
      (
        1004,
        "Application with identifier LK5BBJNJZ6.com.xrpllabs.xumm is not associated with domain xaman.app",
        PasskeyErrorCode.domainNotAssociated
      ),
      (1004, "The operation couldn’t be completed.", PasskeyErrorCode.failed),
      (1006, "", PasskeyErrorCode.credentialExcluded),
      (1010, "", PasskeyErrorCode.notConfigured),
      (1000, "", PasskeyErrorCode.failed),
      (1002, "", PasskeyErrorCode.failed),
      (1003, "", PasskeyErrorCode.failed),
      (1005, "", PasskeyErrorCode.failed),
      (4242, "", PasskeyErrorCode.failed),
    ]
    for (code, text, expected) in cases {
      XCTAssertEqual(expected, PasskeyErrorMapper.code(domain: authorizationDomain, code: code, text: text), "\(code) \(text)")
    }
  }

  func testErrorMappingOfAnotherDomainIsFailed() {
    XCTAssertEqual(
      PasskeyErrorCode.failed,
      PasskeyErrorMapper.code(domain: "NSCocoaErrorDomain", code: 1001, text: "No credentials available for login.")
    )
  }

  func testErrorDomainIsTheSystemOne() {
    XCTAssertEqual(ASAuthorizationErrorDomain, PasskeyErrorMapper.authorizationErrorDomain)
    XCTAssertEqual(1001, ASAuthorizationError.canceled.rawValue)
    XCTAssertEqual(1004, ASAuthorizationError.failed.rawValue)
  }

  /* responses ==================================================================== */
  func json(_ text: String?) -> [String: Any] {
    guard let text = text, let parsed = try? JSONSerialization.jsonObject(with: text.data(using: .utf8)!) else {
      return [:]
    }
    return parsed as? [String: Any] ?? [:]
  }

  func testRegistrationResponse() {
    let result = json(PasskeyResponseBuilder.registration(
      credentialId: Data([0xFB, 0xFF, 0xBF]),
      clientDataJSON: Data("{}".utf8),
      attestationObject: Data([1, 2, 3]),
      attachment: "platform",
      prfEnabled: nil,
      prfResults: nil
    ))
    XCTAssertEqual("-_-_", result["id"] as? String)
    XCTAssertEqual("-_-_", result["rawId"] as? String)
    XCTAssertEqual("public-key", result["type"] as? String)
    XCTAssertEqual("platform", result["authenticatorAttachment"] as? String)
    let response = result["response"] as? [String: Any]
    XCTAssertEqual("e30", response?["clientDataJSON"] as? String)
    XCTAssertEqual("AQID", response?["attestationObject"] as? String)
    XCTAssertEqual(["internal", "hybrid"], response?["transports"] as? [String])
    XCTAssertEqual(0, (result["clientExtensionResults"] as? [String: Any])?.count)
  }

  func testRegistrationResponseWithPrf() {
    let enabledOnly = json(PasskeyResponseBuilder.registration(
      credentialId: Data([1]), clientDataJSON: Data([2]), attestationObject: Data([3]), attachment: nil,
      prfEnabled: true, prfResults: nil
    ))
    XCTAssertNil(enabledOnly["authenticatorAttachment"])
    let prf = (enabledOnly["clientExtensionResults"] as? [String: Any])?["prf"] as? [String: Any]
    XCTAssertEqual(true, prf?["enabled"] as? Bool)
    XCTAssertNil(prf?["results"])

    let withResults = json(PasskeyResponseBuilder.registration(
      credentialId: Data([1]), clientDataJSON: Data([2]), attestationObject: Data([3]), attachment: nil,
      prfEnabled: true, prfResults: PasskeyPrfValues(first: Data([0xFF]), second: Data([0xFE]))
    ))
    let results = ((withResults["clientExtensionResults"] as? [String: Any])?["prf"] as? [String: Any])?["results"]
      as? [String: Any]
    XCTAssertEqual("_w", results?["first"] as? String)
    XCTAssertEqual("_g", results?["second"] as? String)
  }

  func testAssertionResponse() {
    let result = json(PasskeyResponseBuilder.assertion(
      credentialId: Data([1, 2, 3]),
      clientDataJSON: Data("{}".utf8),
      authenticatorData: Data([4, 5, 6]),
      signature: Data([7, 8, 9]),
      userHandle: Data([1, 2, 3, 4]),
      attachment: "platform",
      prfResults: PasskeyPrfValues(first: Data([0xFF]), second: nil)
    ))
    XCTAssertEqual("AQID", result["id"] as? String)
    XCTAssertEqual("AQID", result["rawId"] as? String)
    XCTAssertEqual("public-key", result["type"] as? String)
    let response = result["response"] as? [String: Any]
    XCTAssertEqual("e30", response?["clientDataJSON"] as? String)
    XCTAssertEqual("BAUG", response?["authenticatorData"] as? String)
    XCTAssertEqual("BwgJ", response?["signature"] as? String)
    XCTAssertEqual("AQIDBA", response?["userHandle"] as? String)
    let prf = (result["clientExtensionResults"] as? [String: Any])?["prf"] as? [String: Any]
    XCTAssertNil(prf?["enabled"])
    XCTAssertEqual("_w", (prf?["results"] as? [String: Any])?["first"] as? String)
    XCTAssertNil((prf?["results"] as? [String: Any])?["second"])
  }

  func testAssertionResponseWithoutUserHandleAndPrf() {
    let result = json(PasskeyResponseBuilder.assertion(
      credentialId: Data([1]), clientDataJSON: Data([2]), authenticatorData: Data([3]), signature: Data([4]),
      userHandle: nil, attachment: nil, prfResults: nil
    ))
    XCTAssertNil((result["response"] as? [String: Any])?["userHandle"])
    XCTAssertEqual(0, (result["clientExtensionResults"] as? [String: Any])?.count)
  }

  /* entry points ==================================================================== */
  func testSupportFollowsTheSystemVersion() {
    if #available(iOS 16.0, *) {
      XCTAssertTrue(Passkey.isSupported())
    } else {
      XCTAssertFalse(Passkey.isSupported())
    }
    if #available(iOS 18.0, *) {
      XCTAssertTrue(Passkey.isPrfSupported())
    } else {
      XCTAssertFalse(Passkey.isPrfSupported())
    }
  }

  func testInvalidOptionsEndBeforeTheSystemSheet() {
    let createDone = expectation(description: "create")
    Passkey.create("{") { response, code, _ in
      XCTAssertNil(response)
      if #available(iOS 16.0, *) {
        XCTAssertEqual(PasskeyErrorCode.invalidOptions, code)
      } else {
        XCTAssertEqual(PasskeyErrorCode.notSupported, code)
      }
      createDone.fulfill()
    }
    let getDone = expectation(description: "get")
    Passkey.get("{}", preferImmediatelyAvailable: false) { response, code, _ in
      XCTAssertNil(response)
      if #available(iOS 16.0, *) {
        XCTAssertEqual(PasskeyErrorCode.invalidOptions, code)
      } else {
        XCTAssertEqual(PasskeyErrorCode.notSupported, code)
      }
      getDone.fulfill()
    }
    wait(for: [createDone, getDone], timeout: 5)
  }
}
