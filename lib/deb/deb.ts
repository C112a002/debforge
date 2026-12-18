import { buildAr, packTarGzip, parseAr, TarEntry, unpackTarMember } from "./archive";
import { ControlFields, parseControl, serializeControl } from "./control";

export type ParsedDeb = {
  fields: ControlFields;
  controlEntries: TarEntry[];
  payloadEntries: TarEntry[];
  controlMemberName: string;
  dataMemberName: string;
};

function memberName(name: string): string {
  return name.replace(/^\.\//, "").replace(/\/$/, "");
}

function getTarName(name: string, kind: "control" | "data"): string {
  const match = name.match(new RegExp(`^${kind}\\.tar(?:\\.(gz|xz|zst|bz2|lzma))?$`));
  if (!match) throw new Error(`.deb 缺少有效的 ${kind}.tar 成員（實際成員名稱：${name}）。`);
  if (match[1] === "xz" || match[1] === "bz2") {
    const format = match[1] === "xz" ? "xz" : "bzip2";
    throw new Error(`${kind}.tar 使用 ${format} 壓縮；目前版本支援 gzip、lzma、zstd 或未壓縮 tar。`);
  }
  return name;
}

export function parseDeb(bytes: Uint8Array): ParsedDeb {
  const members = parseAr(bytes).map((member) => ({ ...member, name: memberName(member.name) }));
  const debianBinary = members.find((member) => member.name === "debian-binary");
  if (!debianBinary || !new TextDecoder().decode(debianBinary.data).startsWith("2.0")) {
    throw new Error("找不到有效的 debian-binary 2.0 成員；檔案不是支援的 Debian 套件。");
  }
  const control = members.find((member) => member.name.startsWith("control.tar"));
  const data = members.find((member) => member.name.startsWith("data.tar"));
  if (!control || !data) {
    const found = members.map((member) => member.name).join("、") || "（無）";
    throw new Error(`.deb 缺少 control.tar 或 data.tar 成員；實際成員：${found}。`);
  }
  const controlMemberName = getTarName(control.name, "control");
  const dataMemberName = getTarName(data.name, "data");
  const controlEntries = unpackTarMember(control.data, controlMemberName);
  const payloadEntries = unpackTarMember(data.data, dataMemberName);
  const controlFile = controlEntries.find((entry) => entry.name.replace(/^\.\//, "").replace(/\/$/, "") === "control");
  if (!controlFile) throw new Error("control.tar 中找不到必要的 control 檔案。");
  return {
    fields: parseControl(controlFile.data),
    controlEntries,
    payloadEntries,
    controlMemberName,
    dataMemberName,
  };
}

export function buildDeb(fields: ControlFields, payloadEntries: TarEntry[], previousControlEntries: TarEntry[] = []): Uint8Array {
  const controlFile = { name: "control", data: serializeControl(fields), mode: 0o644, typeFlag: "0" };
  const controlEntries = [
    controlFile,
    ...previousControlEntries.filter((entry) => entry.name.replace(/^\.\//, "").replace(/\/$/, "") !== "control"),
  ];
  const controlTar = packTarGzip(controlEntries);
  const dataTar = packTarGzip(payloadEntries.filter((entry) => entry.name !== "."));
  const result = buildAr([
    { name: "debian-binary", data: new TextEncoder().encode("2.0\n") },
    { name: "control.tar.gz", data: controlTar },
    { name: "data.tar.gz", data: dataTar },
  ]);
  return result;
}

export function normalizePackageControl(fields: ControlFields, packageId: string, displayName: string, version: string): ControlFields {
  return {
    ...fields,
    Package: packageId.trim(),
    Name: displayName.trim(),
    Version: version.trim(),
    Architecture: "iphoneos-arm64",
    Rootless: "yes",
  };
}
