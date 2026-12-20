// One-time local setup. Keep the key in pipes and the user's Keychain only.
import Foundation
import Security

func check(_ status: OSStatus) throws {
    if status != errSecSuccess {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
    }
}

func openssl(_ args: [String], input: Data = Data()) throws -> Data {
    let task = Process(), source = Pipe(), output = Pipe()
    task.executableURL = URL(fileURLWithPath: "/usr/bin/openssl")
    task.arguments = args
    task.standardInput = source
    task.standardOutput = output
    try task.run()
    source.fileHandleForWriting.write(input)
    source.fileHandleForWriting.closeFile()
    let result = output.fileHandleForReading.readDataToEndOfFile()
    task.waitUntilExit()
    guard task.terminationStatus == 0, !result.isEmpty else { exit(1) }
    return result
}

func createIdentity(_ name: String) throws {
    var keychain: SecKeychain?
    try check(SecKeychainCopyDefault(&keychain))
    var codesign: SecTrustedApplication?
    try check(SecTrustedApplicationCreateFromPath("/usr/bin/codesign", &codesign))
    var access: SecAccess?
    try check(SecAccessCreate(name as CFString, [codesign!] as CFArray, &access))

    var pem = try openssl(["genrsa", "3072"])
    defer { pem.resetBytes(in: 0..<pem.count) }
    let certificate = try openssl([
        "req", "-new", "-x509", "-key", "/dev/stdin", "-sha256", "-days", "3650",
        "-subj", "/CN=" + name, "-addext", "basicConstraints=critical,CA:FALSE",
        "-addext", "keyUsage=critical,digitalSignature", "-addext", "extendedKeyUsage=critical,codeSigning"
    ], input: pem)
    pem.append(certificate)

    var format = SecExternalFormat.formatPEMSequence
    var type = SecExternalItemType.itemTypeAggregate
    var params = SecItemImportExportKeyParameters()
    // Omit kSecAttrIsExtractable. There is no trust override or system-wide CA.
    let usage = [kSecAttrCanSign] as CFArray
    let attributes = [kSecAttrIsPermanent, kSecAttrIsSensitive] as CFArray
    params.keyUsage = .passUnretained(usage)
    params.keyAttributes = .passUnretained(attributes)
    params.accessRef = .passUnretained(access!)
    try withExtendedLifetime((access, usage, attributes)) {
        try check(SecItemImport(pem as CFData, nil, &format, &type, [], &params, keychain, nil))
    }
}

do {
    try createIdentity(CommandLine.arguments[1])
} catch {
    fputs(error.localizedDescription + "\n", stderr)
    exit(1)
}
