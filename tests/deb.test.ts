import { describe, expect, it } from "vitest";

import { buildAr, ensureRootlessPayload, packTarGzip, parseAr, parseTar, buildTar, TarEntry } from "../lib/deb/archive";
import { buildDeb, parseDeb } from "../lib/deb/deb";

const text = (value: string) => new TextEncoder().encode(value);
const decode = (value: Uint8Array) => new TextDecoder().decode(value);

describe("Debian package round-trip", () => {
  it("builds a valid ar .deb and reads control and payload back", () => {
    const payload: TarEntry[] = [
      { name: "var/jb/Library/Example/sample.txt", data: text("hello"), mode: 0o644, typeFlag: "0" },
    ];
    const deb = buildDeb({
      Package: "com.example.sample",
      Name: "Sample",
      Version: "1.2.3",
      Architecture: "iphoneos-arm64",
      Rootless: "yes",
      Description: "Test package",
    }, payload);

    expect(decode(deb.subarray(0, 8))).toBe("!<arch>\n");
    expect(parseAr(deb).map((member) => member.name)).toEqual(["debian-binary", "control.tar.gz", "data.tar.gz"]);
    const parsed = parseDeb(deb);
    expect(parsed.fields.Package).toBe("com.example.sample");
    expect(parsed.fields.Rootless).toBe("yes");
    expect(parsed.payloadEntries[0].name).toBe("var/jb/Library/Example/sample.txt");
    expect(decode(parsed.payloadEntries[0].data)).toBe("hello");
  });

  it("reads a .deb whose payload is data.tar.lzma (legacy Cydia format)", () => {
    const controlTar = packTarGzip([
      { name: "control", data: text("Package: com.example.lzma\nVersion: 1.0\nArchitecture: iphoneos-arm64\n"), mode: 0o644, typeFlag: "0" },
    ]);
    // LZMA-Alone compressed tar containing var/jb/Library/Example/lzma.txt ("lzma payload").
    const dataTarLzma = Uint8Array.from(
      Buffer.from(
        "XQAAgAD//////////wA7GEqnJZxZsj9tF26L2D+/CU2H+lxSk9oNtc6bH1hWokRK+dSR4aNOOxDn8iO4FhD6mvX+/6HRYVe3B53n58u/3tbN5PMAwUx+azDf1psedTeU/TaZlHDN03RXzQby7ohtWN9VZoCm4/ZfctVQHA+mGxH2GAo9w12KgVHaf///hS/AAA==",
        "base64",
      ),
    );
    const deb = buildAr([
      { name: "debian-binary", data: text("2.0\n") },
      { name: "control.tar.gz", data: controlTar },
      { name: "data.tar.lzma", data: dataTarLzma },
    ]);
    const parsed = parseDeb(deb);
    expect(parsed.dataMemberName).toBe("data.tar.lzma");
    expect(parsed.fields.Package).toBe("com.example.lzma");
    expect(decode(parsed.payloadEntries[0].data)).toBe("lzma payload");
  });

  it("reads a .deb whose payload is data.tar.zst", () => {
    const controlTar = packTarGzip([
      { name: "control", data: text("Package: com.example.zstd\nVersion: 1.0\nArchitecture: iphoneos-arm64\n"), mode: 0o644, typeFlag: "0" },
    ]);
    const dataTarZst = Uint8Array.from(
      Buffer.from(
        "KLUv/QRYPQMAkkQQFpBZBwQLWWzAUt+K21RTssB35DWz1jJrEwa3mdUu/snbTrlJAaXgnP8/Qun/s18Dq13UgjVk36CQl5VBqDqUdwkNAIEF8JBgAoBOAKAgwQQAyDAG+APioXD4WQyAY+UyCBQ8AbaPf0k=",
        "base64",
      ),
    );
    const deb = buildAr([
      { name: "debian-binary", data: text("2.0\n") },
      { name: "control.tar.gz", data: controlTar },
      { name: "data.tar.zst", data: dataTarZst },
    ]);
    const parsed = parseDeb(deb);
    expect(parsed.dataMemberName).toBe("data.tar.zst");
    expect(parsed.payloadEntries[0].name).toBe("var/jb/Library/Example/zstd.txt");
    expect(decode(parsed.payloadEntries[0].data)).toBe("zstd payload");
  });

  it("adds the /var/jb installation prefix exactly once", () => {
    const entries: TarEntry[] = [
      { name: "././Library/MobileSubstrate/DynamicLibraries/Test.dylib", data: text("dylib"), mode: 0o644 },
      { name: "var/jb/Library/Already/there", data: text("ok"), mode: 0o644 },
    ];
    const converted = ensureRootlessPayload(entries);
    expect(converted.map((entry) => entry.name)).toEqual([
      "var/jb/Library/MobileSubstrate/DynamicLibraries/Test.dylib",
      "var/jb/Library/Already/there",
    ]);
  });

  it("rejects path traversal in a tar payload", () => {
    expect(() => ensureRootlessPayload([{ name: "../../tmp/payload", data: text("x"), mode: 0o644 }])).toThrow(/不安全路徑/);
  });

  it("reads and writes a ustar path using the prefix field", () => {
    const source: TarEntry[] = [{ name: "var/jb/Library/Application Support/DebForge/file.txt", data: text("roundtrip"), mode: 0o644 }];
    const roundtrip = parseTar(buildTar(source));
    expect(roundtrip[0].name).toBe(source[0].name);
    expect(decode(roundtrip[0].data)).toBe("roundtrip");
  });
});
